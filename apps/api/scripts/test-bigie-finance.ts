/**
 * Phase 7: commission quotes, snapshots, earnings, and payout readiness.
 * Live charges, purchase funding, and international booking stay off.
 *
 * Run: npx tsx scripts/test-bigie-finance.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import { INTERNATIONAL_BOOKING_AVAILABLE, bigieStripeChargePermitted, calculateCommission, percentageMinor } from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_STRIPE_NETWORK = "";
process.env.BIGIE_STRIPE_CHARGES = "";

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
  const emails = ["phase7-customer@example.com", "phase7-traveller@example.com", "phase7-stranger@example.com", "phase7-admin@example.com"];
  const policyIds: string[] = [];

  try {
    assert.equal(percentageMinor(10, 1500), 2);
    assert.equal(percentageMinor(1, 5000), 1);
    assert.equal(percentageMinor(1, 4999), 0);
    const percent = calculateCommission({ serviceAmountMinor: 1000, basis: "PERCENTAGE", percentageBps: 1500, fixedMinor: 0 });
    assert.equal(percent.ok && percent.commissionMinor, 150);
    assert.equal(percent.ok && percent.earningsMinor, 850);
    const fixed = calculateCommission({ serviceAmountMinor: 1000, basis: "FIXED", percentageBps: 0, fixedMinor: 250 });
    assert.equal(fixed.ok && fixed.commissionMinor, 250);
    const minimum = calculateCommission({
      serviceAmountMinor: 100,
      basis: "PERCENTAGE_WITH_MINIMUM",
      percentageBps: 1500,
      fixedMinor: 0,
      minimumMinor: 50
    });
    assert.equal(minimum.ok && minimum.commissionMinor, 50);
    const maximum = calculateCommission({
      serviceAmountMinor: 1000,
      basis: "PERCENTAGE",
      percentageBps: 5000,
      fixedMinor: 0,
      maximumMinor: 200
    });
    assert.equal(maximum.ok && maximum.commissionMinor, 200);
    const tooHigh = calculateCommission({ serviceAmountMinor: 40, basis: "FIXED", percentageBps: 0, fixedMinor: 50 });
    assert.equal(tooHigh.ok, false);
    assert.equal(INTERNATIONAL_BOOKING_AVAILABLE, false);
    assert.equal(bigieStripeChargePermitted({ key: "sk_live_abcdefghijklmnopqrst" }), false);
    check("rounding, caps, and blocked charges");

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
    const settingsBefore = await prisma.commissionSetting.count();
    const earningsBefore = await prisma.workerEarningsTransaction.count();

    async function person(email: string, name: string, roles: Array<"CLIENT" | "ADMIN"> = ["CLIENT"]) {
      return prisma.user.create({ data: { email, fullName: name, roles, defaultRole: roles[0], accountStatus: "ACTIVE", country: "ZW" } });
    }
    const customer = await person(emails[0]!, "Phase7 Customer");
    const traveller = await person(emails[1]!, "Phase7 Traveller");
    await prisma.helperProfile.create({ data: { userId: traveller.id, status: "APPROVED" } });
    process.env.BIGIE_PILOT_USER_IDS = traveller.id;
    const stranger = await person(emails[2]!, "Phase7 Stranger");
    const admin = await person(emails[3]!, "Phase7 Admin", ["ADMIN"]);
    const customerHeader = authHeader(customer.id);
    const travellerHeader = authHeader(traveller.id);
    const strangerHeader = authHeader(stranger.id);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);
    const effectiveFrom = new Date(Date.now() - 60_000).toISOString();

    async function draft(body: Json, header = adminHeader) {
      const response = await call("/v1/admin/commission-policies", { method: "POST", headers: header, body: JSON.stringify({ effectiveFrom, ...body }) });
      if (response.status === 201) policyIds.push(String((response.body?.policy as Json).id));
      return response;
    }
    async function activate(id: string) {
      const response = await call(`/v1/admin/commission-policies/${id}/activate`, { method: "POST", headers: adminHeader, body: "{}" });
      assert.equal(response.status, 200, JSON.stringify(response.body));
      return response;
    }

    const denied = await draft({ service: "SEND_AND_DELIVER", basis: "PERCENTAGE", currency: "usd", percentageBps: 1500, version: 1 }, customerHeader);
    assert.equal(denied.status, 403);
    const invalid = await draft({ service: "SEND_AND_DELIVER", basis: "PERCENTAGE", currency: "usd", percentageBps: 20000, version: 1 });
    assert.equal(invalid.status, 422);
    const backwards = await draft({
      service: "SEND_AND_DELIVER",
      basis: "PERCENTAGE_WITH_MINIMUM",
      currency: "usd",
      percentageBps: 1500,
      minimumMinor: 80,
      maximumMinor: 20,
      version: 9
    });
    assert.equal(backwards.status, 422);
    const send = await draft({ service: "SEND_AND_DELIVER", basis: "PERCENTAGE", currency: "usd", percentageBps: 1500, version: 1 });
    assert.equal(send.status, 201);
    assert.equal((send.body?.policy as Json).status, "DRAFT");
    await activate(String((send.body?.policy as Json).id));
    const audit = await prisma.auditLog.findFirst({ where: { entityId: String((send.body?.policy as Json).id), action: "bigie.commission.activate" } });
    assert.ok(audit);
    const manipulated = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ service: "SEND_AND_DELIVER", serviceAmountMinor: 1000, currency: "usd", countryCode: "ZW", commissionMinor: 1 })
    });
    assert.equal(manipulated.status, 422);
    const quoted = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ service: "SEND_AND_DELIVER", serviceAmountMinor: 1000, currency: "usd", countryCode: "ZW" })
    });
    assert.equal(quoted.status, 200, JSON.stringify(quoted.body));
    assert.equal(quoted.body?.commissionMinor, 150);
    assert.equal(quoted.body?.earningsMinor, 850);
    assert.equal(quoted.body?.customerTotalMinor, 1000);
    assert.equal(quoted.body?.withdrawable, false);
    assert.equal(quoted.body?.payoutAvailable, false);
    const yen = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ service: "SEND_AND_DELIVER", serviceAmountMinor: 10, currency: "jpy" })
    });
    assert.equal(yen.body?.code, "COMMISSION_POLICY_UNAVAILABLE");
    check("policies, audit, and customer quotes");

    const zw = await draft({ service: "MARKETPLACE_DELIVERY", basis: "PERCENTAGE", currency: "usd", countryCode: "ZW", percentageBps: 1000, version: 1 });
    const za = await draft({ service: "MARKETPLACE_DELIVERY", basis: "PERCENTAGE", currency: "usd", countryCode: "ZA", percentageBps: 2000, version: 1 });
    await activate(String((zw.body?.policy as Json).id));
    await activate(String((za.body?.policy as Json).id));
    const zwQuote = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ service: "MARKETPLACE_DELIVERY", serviceAmountMinor: 1000, currency: "usd", countryCode: "ZW" })
    });
    const zaQuote = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ service: "MARKETPLACE_DELIVERY", serviceAmountMinor: 1000, currency: "usd", countryCode: "ZA" })
    });
    assert.equal(zwQuote.body?.commissionMinor, 100);
    assert.equal(zaQuote.body?.commissionMinor, 200);
    const forward = await draft({
      service: "INTERNATIONAL_PUBLISHED_TRIP",
      basis: "PERCENTAGE",
      currency: "usd",
      originCountryCode: "ZW",
      destinationCountryCode: "ZA",
      percentageBps: 1500,
      version: 1
    });
    const reverse = await draft({
      service: "INTERNATIONAL_PUBLISHED_TRIP",
      basis: "PERCENTAGE",
      currency: "usd",
      originCountryCode: "ZA",
      destinationCountryCode: "ZW",
      percentageBps: 500,
      version: 1
    });
    await activate(String((forward.body?.policy as Json).id));
    await activate(String((reverse.body?.policy as Json).id));
    const forwardQuote = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        service: "INTERNATIONAL_PUBLISHED_TRIP",
        serviceAmountMinor: 1000,
        currency: "usd",
        originCountryCode: "ZW",
        destinationCountryCode: "ZA"
      })
    });
    const reverseQuote = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        service: "INTERNATIONAL_PUBLISHED_TRIP",
        serviceAmountMinor: 1000,
        currency: "usd",
        originCountryCode: "ZA",
        destinationCountryCode: "ZW"
      })
    });
    assert.equal(forwardQuote.body?.commissionMinor, 150);
    assert.equal(reverseQuote.body?.commissionMinor, 50);
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "ZA" } });
    await prisma.internationalRoute.create({
      data: { originCountry: "ZW", destinationCountry: "ZA", activated: false, operational: false, currencies: ["USD"] }
    });
    const closed = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZA",
        destinationCity: "Johannesburg",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Johannesburg",
        departureAt: new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString(),
        arrivalAt: new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString(),
        transportMethod: "CAR",
        weightCapacityGrams: 5000,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 700,
        currency: "USD",
        stops: [
          { countryCode: "ZW", city: "Harare" },
          { countryCode: "ZA", city: "Johannesburg" }
        ]
      })
    });
    assert.equal(closed.status, 201, JSON.stringify(closed.body));
    const closedPublish = await call(`/v1/bigie/trips/${String((closed.body?.trip as Json).id)}/publish`, {
      method: "POST",
      headers: travellerHeader,
      body: "{}"
    });
    assert.equal(closedPublish.status, 409);
    assert.equal(closedPublish.body?.code, "CORRIDOR_NOT_APPROVED");
    check("an unapproved Zimbabwe journey can be registered, and publishing stays closed without activating commission");

    const tripPolicy = await draft({
      service: "DOMESTIC_PUBLISHED_TRIP",
      basis: "PERCENTAGE_WITH_MINIMUM",
      currency: "usd",
      percentageBps: 1500,
      minimumMinor: 50,
      version: 1
    });
    await activate(String((tripPolicy.body?.policy as Json).id));
    const departure = new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString();
    const arrival = new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString();
    const trip = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({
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
        askingPriceCents: 1000,
        currency: "USD",
        stops: [
          { countryCode: "ZW", city: "Harare" },
          { countryCode: "ZW", city: "Bulawayo" }
        ]
      })
    });
    assert.equal(trip.status, 201, JSON.stringify(trip.body));
    const tripId = String((trip.body?.trip as Json).id);
    const beforePublish = await prisma.bigieEarning.count({ where: { helperId: traveller.id } });
    const published = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(published.status, 200);
    assert.equal(await prisma.bigieEarning.count({ where: { helperId: traveller.id } }), beforePublish);
    const stops = (trip.body?.trip as { stops: Array<{ id: string }> }).stops;
    const { bookTrip } = await import("../src/modules/bigie/trip.service.js");
    const booking = await bookTrip(customer.id, tripId, {
      pickupStopId: stops[0]?.id ?? "",
      dropoffStopId: stops[1]?.id ?? "",
      parcelDescription: "Sealed documents",
      parcelQuantity: 1,
      weightGrams: 500,
      parcelSize: "SMALL",
      category: "PACKAGE",
      idempotencyKey: `phase7-book-${Date.now()}`
    });
    const bookingId = booking.booking.id;
    const snapshot = await prisma.bigieFinancialSnapshot.findFirstOrThrow({ where: { bookingId } });
    assert.equal(snapshot.agreedServiceMinor, 1000);
    assert.equal(snapshot.commissionMinor, 150);
    assert.equal(snapshot.productAmountMinor, 0);
    const later = await draft({ service: "DOMESTIC_PUBLISHED_TRIP", basis: "PERCENTAGE", currency: "usd", percentageBps: 1000, version: 2 });
    await activate(String((later.body?.policy as Json).id));
    const kept = await prisma.bigieFinancialSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } });
    assert.equal(kept.commissionMinor, 150);
    assert.equal(kept.policyVersion, 1);
    const fresh = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ service: "DOMESTIC_PUBLISHED_TRIP", serviceAmountMinor: 1000, currency: "usd", countryCode: "ZW" })
    });
    assert.equal(fresh.body?.commissionMinor, 100);
    const earnings = await prisma.bigieEarning.findMany({ where: { helperId: traveller.id, customerId: customer.id } });
    assert.equal(earnings.length, 1);
    assert.equal(earnings[0]?.financiallySettled, false);
    const firstComplete = await call(`/v1/bigie/finance/earnings/${earnings[0]!.id}/complete`, { method: "POST", headers: travellerHeader, body: "{}" });
    const secondComplete = await call(`/v1/bigie/finance/earnings/${earnings[0]!.id}/complete`, { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(firstComplete.status, 200);
    assert.equal(secondComplete.body?.earning && (secondComplete.body.earning as Json).stage, "DELIVERY_COMPLETED");
    assert.equal(await prisma.bigieEarning.count({ where: { snapshotId: snapshot.id } }), 1);
    const settle = await call(`/v1/bigie/finance/earnings/${earnings[0]!.id}/settle`, { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(settle.status, 409);
    assert.equal(settle.body?.code, "FINANCIALLY_UNSETTLED");
    assert.equal((await prisma.bigieEarning.findUniqueOrThrow({ where: { id: earnings[0]!.id } })).financiallySettled, false);
    const hidden = await call(`/v1/bigie/finance/snapshots/${snapshot.id}`, { headers: strangerHeader });
    assert.equal(hidden.status, 404);
    const owner = await call(`/v1/bigie/finance/snapshots/${snapshot.id}`, { headers: customerHeader });
    assert.equal(owner.status, 200);
    const pin = String(booking.secrets?.pickupPin);
    const unpaid = await call(`/v1/bigie/trips/bookings/${bookingId}/pickup-pin`, { method: "POST", headers: travellerHeader, body: JSON.stringify({ pin }) });
    assert.equal(unpaid.status, 409);
    assert.equal(unpaid.body?.code, "SETTLEMENT_NOT_READY");
    check("snapshots, capacity, and settlement stay fixed");

    const buyPolicy = await draft({ service: "BUY_AND_DELIVER", basis: "PERCENTAGE", currency, percentageBps: 1500, version: 1 });
    await activate(String((buyPolicy.body?.policy as Json).id));
    const productPolicy = await draft({ service: "MERCHANT_PRODUCT", basis: "PERCENTAGE", currency, percentageBps: 0, version: 1 });
    await activate(String((productPolicy.body?.policy as Json).id));
    const productQuote = await call("/v1/bigie/finance/quotes", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ service: "MERCHANT_PRODUCT", serviceAmountMinor: 500, currency })
    });
    assert.equal(productQuote.body?.commissionMinor, 0);
    const draftTask = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: `phase7-send-${Date.now()}` }) });
    const taskId = String((draftTask.body?.task as Json).id);
    await call(`/v1/bigie/tasks/${taskId}`, {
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
    const { openBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
    await openBuyAndDeliverIntakeForIsolatedTest(admin.id);
    const purchase = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ taskId, productDescription: "Two litres of milk", quantity: 2, estimatedProductAmountMinor: 500, currency })
    });
    assert.equal(purchase.status, 201, JSON.stringify(purchase.body));
    const purchaseId = String((purchase.body?.purchase as Json).id);
    const available = await call(`/v1/bigie/purchases/${purchaseId}/availability`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ availableQuantity: 2, actualProductAmountMinor: 500, expectedDeliveryAmountMinor: 400, shopName: "Corner shop" })
    });
    assert.equal(available.status, 200, JSON.stringify(available.body));
    const quoteId = String(((available.body?.purchase as Json).quotes as Json[])[0]?.id);
    const approved = await call(`/v1/bigie/purchases/${purchaseId}/approve`, { method: "POST", headers: customerHeader, body: JSON.stringify({ quoteId }) });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const purchaseSnapshot = await prisma.bigieFinancialSnapshot.findFirstOrThrow({ where: { purchaseId } });
    assert.equal(purchaseSnapshot.productAmountMinor, 500);
    assert.equal(purchaseSnapshot.agreedServiceMinor, 400);
    assert.equal(purchaseSnapshot.commissionMinor, 60);
    assert.equal(purchaseSnapshot.customerTotalMinor, 900);
    const execute = await call(`/v1/bigie/purchases/${purchaseId}/execute`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(execute.status, 409);
    assert.equal(execute.body?.code, "PURCHASE_FUNDING_UNAVAILABLE");
    check("buy and deliver keeps the product amount separate");

    const provider = await call("/v1/admin/payout-readiness", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ countryCode: "ZW", currency: "usd", providerCode: "STRIPE_CONNECT", providerApproved: false, operational: false })
    });
    assert.equal(provider.status, 200, JSON.stringify(provider.body));
    assert.equal(provider.body?.payoutAvailable, false);
    assert.equal(provider.body?.transferCreated, false);
    const readiness = await call("/v1/bigie/finance/payout-readiness?country=ZW&currency=usd", { headers: travellerHeader });
    assert.equal(readiness.body?.status, "UNAVAILABLE");
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptsBefore);
    assert.equal(await prisma.crossBorderRequest.count(), importsBefore);
    assert.equal(await prisma.commissionSetting.count(), settingsBefore);
    assert.equal(await prisma.workerEarningsTransaction.count(), earningsBefore);
    check("payout stays unavailable and historical finance rows stay put");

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
      await prisma.bigieEarning.deleteMany({ where: { OR: [{ helperId: { in: ids } }, { customerId: { in: ids } }] } }).catch(() => undefined);
      await prisma.bigieFinancialSnapshot.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { helperId: { in: ids } }] } }).catch(() => undefined);
      await prisma.bigieTripBooking.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigiePublishedTrip.deleteMany({ where: { travellerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigiePurchase.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    if (policyIds.length) await prisma.bigieCommissionPolicy.deleteMany({ where: { id: { in: policyIds } } }).catch(() => undefined);
    await prisma.bigiePayoutProvider.deleteMany({ where: { providerCode: "STRIPE_CONNECT", countryCode: "ZW", currency: "usd" } }).catch(() => undefined);
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : "phase 7 finance failed");
  process.exitCode = 1;
});
