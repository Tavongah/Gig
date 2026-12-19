/**
 * Phase 6: international verification, parcel safety, and route readiness.
 * Booking and purchase funding stay disabled. Local regression database only.
 *
 * Run: npx tsx scripts/test-bigie-international-readiness.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import { INTERNATIONAL_BOOKING_AVAILABLE, bigieStripeChargePermitted } from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_STRIPE_NETWORK = "";
process.env.BIGIE_STRIPE_CHARGES = "";
if (!process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY) {
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
}

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");

  let server: Server | undefined;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  const emails = [
    "phase6-customer@example.com",
    "phase6-traveller@example.com",
    "phase6-stranger@example.com",
    "phase6-admin@example.com"
  ];

  try {
    assert.equal(INTERNATIONAL_BOOKING_AVAILABLE, false);
    assert.equal(bigieStripeChargePermitted({ key: "sk_test_abcdefghijklmnopqrst" }), false);
    assert.equal(bigieStripeChargePermitted({ key: "sk_live_abcdefghijklmnopqrst" }), false);
    check("international booking and live charges stay off");

    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin", adminRouter);
    app.use((error: unknown, _req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
      const text = await response.text();
      return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
    }
    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const market = await prisma.countryMarket.findUniqueOrThrow({ where: { code: "ZW" } });
    const currency = market.defaultCurrency.toLowerCase();
    const paymentsBefore = await prisma.payment.count();
    const attemptsBefore = await prisma.commercePaymentAttempt.count();
    const importsBefore = await prisma.crossBorderRequest.count();
    const earningsBefore = await prisma.workerEarningsTransaction.count();

    async function person(email: string, name: string, roles: Array<"CLIENT" | "ADMIN"> = ["CLIENT"]) {
      return prisma.user.create({ data: { email, fullName: name, roles, defaultRole: roles[0], accountStatus: "ACTIVE", country: "ZW" } });
    }
    const customer = await person(emails[0]!, "Phase6 Customer");
    const traveller = await person(emails[1]!, "Phase6 Traveller");
    await prisma.helperProfile.create({ data: { userId: traveller.id, status: "APPROVED" } });
    process.env.BIGIE_PILOT_USER_IDS = traveller.id;
    const stranger = await person(emails[2]!, "Phase6 Stranger");
    const admin = await person(emails[3]!, "Phase6 Admin", ["ADMIN"]);
    const customerHeader = authHeader(customer.id);
    const travellerHeader = authHeader(traveller.id);
    const strangerHeader = authHeader(stranger.id);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);
    const roles = await prisma.user.findUniqueOrThrow({ where: { id: traveller.id }, select: { roles: true, defaultRole: true } });
    assert.deepEqual(roles.roles, ["CLIENT"]);
    assert.equal(roles.defaultRole, "CLIENT");
    check("one account keeps the client role");

    const draft = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: `phase6-send-${Date.now()}` }) });
    assert.equal(draft.status, 201);
    const taskId = String((draft.body?.task as Json).id);
    const patched = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        category: "PICKUP",
        handoff: true,
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        preferredTime: "As soon as possible",
        location: { label: "Avondale counter", line: "Avondale counter", city: "Harare", country: "ZW" },
        destination: { label: "Borrowdale", line: "Borrowdale", city: "Harare", country: "ZW" },
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 400
      })
    });
    assert.equal(patched.status, 200);
    const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(confirmed.status, 200);
    const domesticDeclaration = await call("/v1/bigie/readiness/declarations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        taskId,
        contentsDescription: "Sealed documents",
        quantity: 1,
        weightGrams: 400,
        declaredValueMinor: 1000,
        currency
      })
    });
    assert.equal(domesticDeclaration.status, 201);
    assert.equal((domesticDeclaration.body?.declaration as Json).legallyCleared, false);
    check("domestic send and deliver does not require customs fields");

    const { openBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
    await openBuyAndDeliverIntakeForIsolatedTest(admin.id);
    const purchase = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ taskId, productDescription: "Two litres of milk", quantity: 2, estimatedProductAmountMinor: 500, currency })
    });
    assert.equal(purchase.status, 201);
    assert.equal((purchase.body?.purchase as Json).purchasePermitted, false);
    const purchaseId = String((purchase.body?.purchase as Json).id);
    const available = await call(`/v1/bigie/purchases/${purchaseId}/availability`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ availableQuantity: 2, actualProductAmountMinor: 500, expectedDeliveryAmountMinor: 400, shopName: "Corner shop" })
    });
    assert.equal(available.status, 200, JSON.stringify(available.body));
    const quoteId = String(((available.body?.purchase as Json).quotes as Json[])[0]?.id);
    const approved = await call(`/v1/bigie/purchases/${purchaseId}/approve`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ quoteId })
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const execute = await call(`/v1/bigie/purchases/${purchaseId}/execute`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(execute.status, 409);
    assert.equal(execute.body?.code, "PURCHASE_FUNDING_UNAVAILABLE");
    check("buy and deliver funding stays blocked");

    const departure = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString();
    const arrival = new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString();
    const tripBody = {
      originCountryCode: "ZW",
      originCity: "Harare",
      destinationCountryCode: "ZW",
      destinationCity: "Bulawayo",
      originTimezone: "Africa/Harare",
      destinationTimezone: "Africa/Harare",
      departureAt: departure,
      arrivalAt: arrival,
      transportMethod: "CAR",
      weightCapacityGrams: 5000,
      maxParcelSize: "MEDIUM",
      acceptedCategories: ["PACKAGE"],
      pricingModel: "PER_PARCEL",
      askingPriceCents: 700,
      currency: "USD",
      stops: [
        { countryCode: "ZW", city: "Harare" },
        { countryCode: "ZW", city: "Bulawayo" }
      ]
    };
    const trip = await call("/v1/bigie/trips", { method: "POST", headers: travellerHeader, body: JSON.stringify(tripBody) });
    assert.equal(trip.status, 201, JSON.stringify(trip.body));
    const tripId = String((trip.body?.trip as Json).id);
    const stops = (trip.body?.trip as { stops: Array<{ id: string }> }).stops;
    const published = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(published.status, 200);
    async function book(key: string) {
      const { bookTrip } = await import("../src/modules/bigie/trip.service.js");
      return bookTrip(customer.id, tripId, {
        pickupStopId: stops[0]?.id ?? "",
        dropoffStopId: stops[1]?.id ?? "",
        parcelDescription: "Sealed documents",
        parcelQuantity: 1,
        weightGrams: 500,
        parcelSize: "SMALL",
        category: "PACKAGE",
        idempotencyKey: key
      });
    }
    const booking = await book(`phase6-book-${Date.now()}`);
    const bookingId = booking.booking.id;
    const pin = String(booking.secrets?.pickupPin ?? "");
    const unpaid = await call(`/v1/bigie/trips/bookings/${bookingId}/pickup-pin`, { method: "POST", headers: travellerHeader, body: JSON.stringify({ pin }) });
    assert.equal(unpaid.status, 409);
    assert.equal(unpaid.body?.code, "SETTLEMENT_NOT_READY");
    check("domestic traveller eligibility and pickup security stay in place");

    const submitted = await call("/v1/bigie/readiness/verification", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({
        residenceCountryCode: "ZW",
        departureCountryCode: "ZW",
        destinationCountryCode: "ZA",
        departureAt: departure,
        arrivalAt: arrival,
        transportMethod: "CAR"
      })
    });
    assert.equal(submitted.status, 201);
    assert.equal((submitted.body?.verification as Json).automatedIdentityVerification, false);
    assert.equal(submitted.body?.internationalBookingAvailable, false);
    const verificationId = String((submitted.body?.verification as Json).id);
    const selfReview = await call(`/v1/admin/traveller-verifications/${verificationId}/review`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ decision: "APPROVED", expiresAt: new Date(Date.now() + 86_400_000).toISOString() })
    });
    assert.equal(selfReview.status, 403);
    const adminOwn = await call("/v1/bigie/readiness/verification", { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(adminOwn.status, 201);
    const adminOwnId = String((adminOwn.body?.verification as Json).id);
    const selfAdmin = await call(`/v1/admin/traveller-verifications/${adminOwnId}/review`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ decision: "APPROVED", expiresAt: new Date(Date.now() + 86_400_000).toISOString() })
    });
    assert.equal(selfAdmin.status, 403);
    assert.equal(selfAdmin.body?.code, "VERIFICATION_SELF_APPROVAL");
    const reviewed = await call(`/v1/admin/traveller-verifications/${verificationId}/review`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({
        decision: "APPROVED",
        expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
        identityStatus: "VERIFIED",
        travelDocumentStatus: "VERIFIED",
        proofOfTravelStatus: "VERIFIED"
      })
    });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    assert.equal((reviewed.body?.verification as Json).manualReview, true);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: verificationId, action: "bigie.verification.review" } });
    assert.ok(audit);
    const preview = await call("/v1/bigie/readiness/verification/commitment", { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(preview.status, 200);
    assert.equal(preview.body?.commitmentAuthorized, false);
    assert.equal(preview.body?.internationalBookingAvailable, false);
    check("manual review cannot approve itself or open a booking");

    const document = await call("/v1/bigie/readiness/verification/documents", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({
        kind: "TRAVEL_DOCUMENT",
        file: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
        claimedType: "image/png"
      })
    });
    assert.equal(document.status, 201);
    assert.equal((document.body?.document as Json).objectKey, undefined);
    const documentId = String((document.body?.document as Json).id);
    const strangerDoc = await call(`/v1/bigie/readiness/verification/documents/${documentId}`, { headers: strangerHeader });
    assert.equal(strangerDoc.status, 404);
    const adminDoc = await call(`/v1/admin/verification-documents/${documentId}`, { headers: adminHeader });
    assert.equal(adminDoc.status, 200);
    const storedKey = String((adminDoc.body?.document as Json).objectKey);
    assert.match(storedKey, /^bigie-docs\//);
    assert.equal(/^https?:/i.test(storedKey), false);
    const tripView = await call(`/v1/bigie/trips/${tripId}`, { headers: customerHeader });
    assert.equal(JSON.stringify(tripView.body).includes(storedKey), false);
    check("document references stay off public trip reads");

    await prisma.bigieTravellerVerification.update({ where: { id: verificationId }, data: { expiresAt: new Date(Date.now() - 60_000) } });
    const expired = await call("/v1/bigie/readiness/verification/commitment", { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(expired.status, 403);
    assert.equal(expired.body?.code, "VERIFICATION_EXPIRED");
    const kept = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: bookingId } });
    assert.equal(kept.status, "ACCEPTED");
    const helper = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: traveller.id } });
    assert.equal(helper.status, "APPROVED");
    check("expired review blocks a new commitment and leaves the domestic booking");

    const readiness = await call("/v1/admin/route-readiness", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        destinationCountryCode: "ZA",
        transportMethods: ["AIR"],
        verificationRequired: true,
        parcelPolicyReady: true,
        customsReady: true,
        paymentProviderReady: true,
        payoutProviderReady: true,
        supportReady: true,
        bookingAvailable: true
      })
    });
    assert.equal(readiness.status, 422);
    const recorded = await call("/v1/admin/route-readiness", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        destinationCountryCode: "ZA",
        transportMethods: ["AIR"],
        verificationRequired: true,
        parcelPolicyReady: true,
        customsReady: true,
        paymentProviderReady: true,
        payoutProviderReady: true,
        supportReady: true
      })
    });
    assert.equal(recorded.status, 200, JSON.stringify(recorded.body));
    assert.equal(recorded.body?.liveBookingEnabled, false);
    assert.equal(recorded.body?.purchaseFundingEnabled, false);
    const closed = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ ...tripBody, destinationCountryCode: "ZA", destinationCity: "Johannesburg", stops: [{ countryCode: "ZW", city: "Harare" }, { countryCode: "ZA", city: "Johannesburg" }] })
    });
    assert.equal(closed.status, 201, JSON.stringify(closed.body));
    const closedPublish = await call(`/v1/bigie/trips/${String((closed.body?.trip as Json).id)}/publish`, {
      method: "POST",
      headers: travellerHeader,
      body: "{}"
    });
    assert.equal(closedPublish.status, 409);
    assert.equal(closedPublish.body?.code, "CORRIDOR_NOT_APPROVED");
    check("a Zimbabwe journey can be registered before corridor approval, and publishing plus card booking stay off");

    const missingPolicy = await call("/v1/bigie/readiness/declarations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        contentsDescription: "Clothing",
        quantity: 1,
        weightGrams: 800,
        declaredValueMinor: 2000,
        currency: "usd",
        originCountryCode: "ZW",
        destinationCountryCode: "ZA",
        purpose: "Gift"
      })
    });
    assert.equal(missingPolicy.status, 409);
    assert.equal(missingPolicy.body?.code, "ROUTE_POLICY_INCOMPLETE");
    await call("/v1/admin/route-requirements", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ originCountryCode: "ZW", destinationCountryCode: "ZA", requirePurpose: true })
    });
    const incomplete = await call("/v1/bigie/readiness/declarations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        contentsDescription: "Clothing",
        quantity: 1,
        weightGrams: 800,
        declaredValueMinor: 2000,
        currency: "usd",
        originCountryCode: "ZW",
        destinationCountryCode: "ZA"
      })
    });
    assert.equal(incomplete.status, 422);
    await call("/v1/admin/parcel-policies", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ scope: "GENERAL", itemCode: "LITHIUM_BATTERY", classification: "PROHIBITED", description: "Configured prohibited item" })
    });
    await call("/v1/admin/parcel-policies", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ scope: "GENERAL", itemCode: "MEDICINE", classification: "RESTRICTED", description: "Configured restricted item" })
    });
    const prohibited = await call("/v1/bigie/readiness/declarations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        contentsDescription: "Battery",
        quantity: 1,
        weightGrams: 300,
        declaredValueMinor: 1500,
        currency: "usd",
        originCountryCode: "ZW",
        destinationCountryCode: "ZA",
        purpose: "Gift",
        itemCode: "LITHIUM_BATTERY"
      })
    });
    assert.equal(prohibited.status, 409);
    assert.equal(prohibited.body?.code, "PARCEL_PROHIBITED");
    const restricted = await call("/v1/bigie/readiness/declarations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        contentsDescription: "Medicine",
        quantity: 1,
        weightGrams: 200,
        declaredValueMinor: 900,
        currency: "usd",
        originCountryCode: "ZW",
        destinationCountryCode: "ZA",
        purpose: "Personal use",
        itemCode: "MEDICINE"
      })
    });
    assert.equal(restricted.status, 201);
    assert.equal((restricted.body?.declaration as Json).status, "REVIEW_REQUIRED");
    assert.equal((restricted.body?.declaration as Json).legallyCleared, false);
    check("parcel policy is configurable and is not customs clearance");

    const customs = await call("/v1/bigie/readiness/customs-acknowledgements", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ role: "SENDER", originCountryCode: "ZW", destinationCountryCode: "ZA" })
    });
    assert.equal(customs.status, 201);
    assert.equal((customs.body?.acknowledgement as Json).brokerClaim, false);
    assert.equal((customs.body?.acknowledgement as Json).dutiesCollected, false);
    assert.equal((customs.body?.acknowledgement as Json).clearanceGuaranteed, false);
    check("customs acknowledgement does not collect duties");

    const second = await book(`phase6-book-2-${Date.now()}`);
    const secondId = second.booking.id;
    await prisma.bigieTripBooking.update({ where: { id: bookingId }, data: { status: "COLLECTED" } });
    const collectedRefusal = await call(`/v1/bigie/readiness/bookings/${bookingId}/refuse`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ reason: "DECLARATION_MISMATCH" })
    });
    assert.equal(collectedRefusal.status, 409);
    assert.equal(collectedRefusal.body?.code, "PARCEL_ALREADY_COLLECTED");
    const stillCollected = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: bookingId } });
    assert.equal(stillCollected.status, "COLLECTED");
    assert.equal(stillCollected.reservedWeightGrams, 500);
    const refused = await call(`/v1/bigie/readiness/bookings/${secondId}/refuse`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ reason: "UNIDENTIFIED" })
    });
    assert.equal(refused.status, 200, JSON.stringify(refused.body));
    assert.equal(refused.body?.penaltyApplied, false);
    assert.equal(refused.body?.helperStatus, "APPROVED");
    const refusalRow = await prisma.bigieSafetyRefusal.findFirstOrThrow({ where: { bookingId: secondId } });
    assert.equal(refusalRow.previousStatus, "ACCEPTED");
    assert.equal(refusalRow.capacityReleased, true);
    const released = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: secondId } });
    assert.equal(released.reservedWeightGrams, 0);
    const helperAfter = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: traveller.id } });
    assert.equal(helperAfter.status, "APPROVED");
    const incident = await call("/v1/bigie/readiness/incidents", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ kind: "SUSPECTED_PROHIBITED", note: "Contents did not match the declaration.", bookingId: secondId })
    });
    assert.equal(incident.status, 201);
    assert.equal(incident.body?.refundExecuted, false);
    const customerIncidents = await call("/v1/bigie/readiness/incidents", { headers: customerHeader });
    assert.equal(((customerIncidents.body?.incidents as unknown[]) ?? []).length, 0);
    const adminIncidents = await call("/v1/admin/safety-incidents", { headers: adminHeader });
    assert.equal(((adminIncidents.body?.incidents as unknown[]) ?? []).length >= 1, true);
    check("safety refusal keeps the booking record and does not penalize the traveller");

    const removed = await call(`/v1/admin/verification-documents/${documentId}/delete`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(removed.status, 200);
    const afterDelete = await call(`/v1/admin/verification-documents/${documentId}`, { headers: adminHeader });
    assert.equal(afterDelete.status, 404);
    const listed = await call("/v1/bigie/tasks", { headers: customerHeader });
    assert.equal(JSON.stringify(listed.body).includes(taskId), true);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptsBefore);
    assert.equal(await prisma.crossBorderRequest.count(), importsBefore);
    assert.equal(await prisma.workerEarningsTransaction.count(), earningsBefore);
    check("historical records and existing financial rows stay unchanged");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    const { prisma } = await import("../src/config/prisma.js");
    const intakeAdmin = await prisma.user.findUnique({ where: { email: emails.find((email) => email.includes("admin")) ?? "" }, select: { id: true } });
    if (intakeAdmin) {
      const { closeBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
      await closeBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id).catch(() => undefined);
    }
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (ids.length) {
      await prisma.bigieSafetyIncident.deleteMany({ where: { reporterUserId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieSafetyRefusal.deleteMany({ where: { travellerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieParcelDeclaration.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieCustomsAcknowledgement.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieVerificationDocument.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTravellerVerification.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTripBooking.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { trip: { travellerId: { in: ids } } }] } }).catch(() => undefined);
      await prisma.bigiePublishedTrip.deleteMany({ where: { travellerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    await prisma.bigieParcelPolicy.deleteMany({ where: { itemCode: { in: ["LITHIUM_BATTERY", "MEDICINE"] } } }).catch(() => undefined);
    await prisma.bigieRouteRequirement.deleteMany({ where: { originCountryCode: "ZW", destinationCountryCode: "ZA" } }).catch(() => undefined);
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "ZA", activated: false, operational: false } }).catch(() => undefined);
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "phase 6 readiness failed");
  process.exitCode = 1;
});
