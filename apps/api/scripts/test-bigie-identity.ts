/**
 * Mandatory Bigie identity verification.
 * Local regression database only. Sets BIGIE_IDENTITY_ENFORCEMENT=required.
 * Does not enable production uploads or change production rows.
 *
 * Run: npx tsx scripts/test-bigie-identity.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";

process.env.NODE_ENV = "test";
process.env.BIGIE_IDENTITY_ENFORCEMENT = "required";
process.env.BIGIE_ENABLED = "true";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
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
  const { AppError, mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { bigieAdminRouter } = await import("../src/modules/bigie/bigie-admin.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");
  const { assertVehicleEligibleForOffer } = await import("../src/modules/bigie/eligibility.service.js");
  const { attachReviewableIdentity } = await import("./bigie-identity-fixture.js");
  const { assertBigieIdentityConfiguration, bigieIdentityGateRequired } = await import("../src/modules/bigie/identity.service.js");
  const { assertBigiePrivateStorageConfiguration } = await import("../src/modules/bigie/private-storage.js");

  const savedNode = process.env.NODE_ENV;
  const savedApp = process.env.APP_ENV;
  const savedEnforcement = process.env.BIGIE_IDENTITY_ENFORCEMENT;
  const savedDriver = process.env.BIGIE_PRIVATE_STORAGE_DRIVER;
  const savedUploads = process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED;
  try {
    process.env.NODE_ENV = "production";
    process.env.APP_ENV = "production";
    delete process.env.BIGIE_IDENTITY_ENFORCEMENT;
    assert.equal(bigieIdentityGateRequired(), true);
    process.env.BIGIE_IDENTITY_ENFORCEMENT = "off";
    assert.equal(bigieIdentityGateRequired(), true);
    assert.throws(() => assertBigieIdentityConfiguration(), /Refusing to start/);
    process.env.NODE_ENV = "test";
    process.env.APP_ENV = "production";
    delete process.env.BIGIE_IDENTITY_ENFORCEMENT;
    assert.equal(bigieIdentityGateRequired(), true);
    process.env.APP_ENV = "test";
    assert.equal(bigieIdentityGateRequired(), false);
    process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = "true";
    process.env.NODE_ENV = "production";
    process.env.APP_ENV = "production";
    assert.throws(() => assertBigiePrivateStorageConfiguration(), /Refusing to start/);
    delete process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED;
    process.env.BIGIE_PRIVATE_STORAGE_DRIVER = "spaces";
    assert.throws(() => assertBigiePrivateStorageConfiguration(), /Refusing to start/);
  } finally {
    process.env.NODE_ENV = savedNode;
    if (savedApp === undefined) delete process.env.APP_ENV;
    else process.env.APP_ENV = savedApp;
    if (savedEnforcement === undefined) delete process.env.BIGIE_IDENTITY_ENFORCEMENT;
    else process.env.BIGIE_IDENTITY_ENFORCEMENT = savedEnforcement;
    if (savedDriver === undefined) delete process.env.BIGIE_PRIVATE_STORAGE_DRIVER;
    else process.env.BIGIE_PRIVATE_STORAGE_DRIVER = savedDriver;
    if (savedUploads === undefined) delete process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED;
    else process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = savedUploads;
  }
  check("production cannot disable identity verification or private document uploads");

  const checkoutSource = readFileSync(resolve(here, "../src/modules/bigie/international-checkout.service.ts"), "utf8");
  const lifecycleSource = readFileSync(resolve(here, "../src/modules/bigie/task-lifecycle.service.ts"), "utf8");
  assert.equal(checkoutSource.includes("reverseRetainedCommission"), true);
  assert.equal(lifecycleSource.includes("confirmBigieDeliveryPin"), true);
  check("payment reversal and delivery PIN code remain present");

  let server: Server | undefined;
  const stamp = Date.now();
  const emails = [
    `bigie-identity-${stamp}-applicant@example.test`,
    `bigie-identity-${stamp}-admin@example.test`,
    `bigie-identity-${stamp}-stranger@example.test`,
    `bigie-identity-${stamp}-historical@example.test`,
    `bigie-identity-${stamp}-corrections@example.test`,
    `bigie-identity-${stamp}-traveller@example.test`,
    `bigie-identity-${stamp}-customer@example.test`,
    `bigie-identity-${stamp}-motor@example.test`,
    `bigie-identity-${stamp}-badkey@example.test`
  ];
  let createdCorridor = false;

  try {
    const app = express();
    app.use(express.json({ limit: "2mb" }));
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin/bigie", bigieAdminRouter);
    app.use("/v1/commerce", customerCommerceRouter);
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
      return {
        status: response.status,
        body: text ? (JSON.parse(text) as Json) : null,
        cache: response.headers.get("cache-control"),
        type: response.headers.get("content-type")
      };
    }
    function authHeader(userId: string, roles: string[] = ["CLIENT"], defaultRole = roles[0] ?? "CLIENT") {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }
    async function person(email: string, name: string, roles: Array<"CLIENT" | "ADMIN"> = ["CLIENT"]) {
      return prisma.user.create({ data: { email, fullName: name, roles, defaultRole: roles[0], accountStatus: "ACTIVE" } });
    }

    const applicant = await person(emails[0]!, "Ada Applicant");
    const admin = await person(emails[1]!, "Identity Reviewer", ["ADMIN"]);
    const stranger = await person(emails[2]!, "Stranger Customer");
    const historical = await person(emails[3]!, "Old Approval");
    const corrections = await person(emails[4]!, "Correction Applicant");
    const traveller = await person(emails[5]!, "Travel Applicant");
    const customer = await person(emails[6]!, "Shopping Customer");
    const motor = await person(emails[7]!, "Motor Applicant");
    const badKey = await person(emails[8]!, "Bad Key Applicant");
    process.env.BIGIE_PILOT_USER_IDS = [applicant, admin, stranger, historical, corrections, traveller, customer, motor, badKey]
      .map((user) => user.id)
      .join(",");

    const applicantHeader = authHeader(applicant.id);
    const adminHeader = authHeader(admin.id, ["ADMIN"], "ADMIN");
    const strangerHeader = authHeader(stranger.id);
    const historicalHeader = authHeader(historical.id);
    const correctionsHeader = authHeader(corrections.id);
    const travellerHeader = authHeader(traveller.id);
    const customerHeader = authHeader(customer.id);

    const applied = await call("/v1/bigie/helpers/apply", { method: "POST", headers: applicantHeader, body: "{}" });
    assert.equal(applied.status, 201);
    assert.equal((applied.body?.profile as Json).status, "DRAFT");
    const underage = await call("/v1/bigie/helpers/application", {
      method: "PATCH",
      headers: applicantHeader,
      body: JSON.stringify({
        legalName: "Ada Applicant",
        dateOfBirth: "2015-06-01",
        idDocumentType: "PASSPORT",
        idIssuingCountry: "GB",
        residenceCountry: "GB",
        idExpiresOn: "2032-01-01",
        accuracyConfirmed: true,
        privacyAcknowledged: true,
        privacyNoticeVersion: "identity-us-transfer-v2"
      })
    });
    assert.equal(underage.status, 422);
    assert.equal(underage.body?.code, "AGE_BELOW_MINIMUM");
    check("underage applicants cannot save a date of birth under 18");

    const draft = await call("/v1/bigie/helpers/application", {
      method: "PATCH",
      headers: applicantHeader,
      body: JSON.stringify({
        legalName: "Ada Applicant",
        dateOfBirth: "1992-04-03",
        idDocumentType: "PASSPORT",
        idIssuingCountry: "GB",
        residenceCountry: "GB",
        idExpiresOn: "2032-01-01",
        accuracyConfirmed: true,
        privacyAcknowledged: true,
        privacyNoticeVersion: "identity-us-transfer-v2"
      })
    });
    assert.equal(draft.status, 200);
    const staleNotice = await call("/v1/bigie/helpers/application", {
      method: "PATCH",
      headers: applicantHeader,
      body: JSON.stringify({ privacyAcknowledged: true, privacyNoticeVersion: "old" })
    });
    assert.equal(staleNotice.status, 422);
    assert.equal(staleNotice.body?.code, "PRIVACY_NOTICE_REQUIRED");
    check("identity acknowledgement requires the current privacy notice");
    const incomplete = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: applicantHeader, body: "{}" });
    assert.equal(incomplete.status, 409);
    assert.equal(incomplete.body?.code, "IDENTITY_INCOMPLETE");
    check("missing identification blocks submission");

    const front = await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: applicantHeader,
      body: JSON.stringify({ kind: "IDENTITY_FRONT", file: PNG, claimedType: "image/png" })
    });
    assert.equal(front.status, 201);
    const frontId = String((front.body?.document as Json).id);
    const noPhoto = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: applicantHeader, body: "{}" });
    assert.equal(noPhoto.status, 409);
    assert.equal(noPhoto.body?.code, "IDENTITY_INCOMPLETE");
    check("missing profile photograph blocks submission");

    const forged = await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: applicantHeader,
      body: JSON.stringify({ kind: "PROFILE_PHOTO", objectKey: "https://example.invalid/face.jpg", file: PNG })
    });
    assert.equal(forged.status, 422);
    check("caller-supplied document keys are rejected");

    const photo = await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: applicantHeader,
      body: JSON.stringify({ kind: "PROFILE_PHOTO", file: PNG, claimedType: "image/png" })
    });
    assert.equal(photo.status, 201);
    const submitted = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: applicantHeader, body: "{}" });
    assert.equal(submitted.status, 200);
    assert.equal((submitted.body?.profile as Json).status, "PENDING");
    const profileId = String((await prisma.helperProfile.findUniqueOrThrow({ where: { userId: applicant.id } })).id);

    await prisma.user.update({ where: { id: applicant.id }, data: { roles: ["CLIENT", "ADMIN"] } });
    const selfHeader = authHeader(applicant.id, ["CLIENT", "ADMIN"], "CLIENT");
    const selfApprove = await call(`/v1/admin/bigie/helpers/${profileId}/approve`, { method: "POST", headers: selfHeader, body: "{}" });
    await prisma.user.update({ where: { id: applicant.id }, data: { roles: ["CLIENT"] } });
    assert.equal(selfApprove.status, 403);
    assert.equal(selfApprove.body?.code, "SELF_APPROVAL");
    check("applicants cannot approve themselves");

    const strangerDoc = await fetch(`http://127.0.0.1:${port}/v1/bigie/helpers/identity-documents/${frontId}/content`, { headers: strangerHeader });
    assert.equal(strangerDoc.status, 404);
    const publicDoc = await fetch(`http://127.0.0.1:${port}/v1/bigie/helpers/identity-documents/${frontId}/content`);
    assert.equal(publicDoc.status, 401);
    const ownerDoc = await fetch(`http://127.0.0.1:${port}/v1/bigie/helpers/identity-documents/${frontId}/content`, { headers: applicantHeader });
    assert.equal(ownerDoc.status, 200);
    assert.equal(ownerDoc.headers.get("cache-control"), "private, no-store");
    const adminDoc = await fetch(`http://127.0.0.1:${port}/v1/admin/bigie/helpers/${profileId}/identity-documents/${frontId}/content`, { headers: adminHeader });
    assert.equal(adminDoc.status, 200);
    assert.equal(adminDoc.headers.get("cache-control"), "private, no-store");
    check("private identity documents stay unavailable to other users");

    const approved = await call(`/v1/admin/bigie/helpers/${profileId}/approve`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(approved.status, 200);
    assert.equal((approved.body?.profile as Json).status, "APPROVED");
    const approvedRow = await prisma.helperProfile.findUniqueOrThrow({ where: { id: profileId } });
    assert.ok(approvedRow.identityVerifiedAt);
    assert.match(approvedRow.publicProfilePhotoKey ?? "", /^bigie-docs\//);
    const jobs = await call("/v1/bigie/helpers/jobs", { headers: applicantHeader });
    assert.equal(jobs.status, 200);
    check("a complete application can be approved and can open Bigie work");

    const publicPhoto = await fetch(`http://127.0.0.1:${port}/v1/bigie/helpers/${applicant.id}/public-photo`, { headers: customerHeader });
    assert.equal(publicPhoto.status, 200);
    assert.equal(publicPhoto.headers.get("cache-control"), "private, no-store");
    assert.match(publicPhoto.headers.get("content-type") ?? "", /^image\//);
    const task = await prisma.bigieTask.create({
      data: { customerId: customer.id, status: "OPEN_FOR_OFFERS", idempotencyKey: `identity-${stamp}`, customerOfferCents: 500 }
    });
    await prisma.bigieOffer.create({
      data: { taskId: task.id, helperId: applicant.id, amountCents: 500, transportMethod: "WALKER" }
    });
    const taskView = await call(`/v1/bigie/tasks/${task.id}`, { headers: customerHeader });
    const offer = ((taskView.body?.task as Json).offers as Json[])[0];
    assert.equal(offer?.helperName, "Ada");
    assert.equal(offer?.helperVerified, true);
    const offerJson = JSON.stringify(offer);
    assert.equal(offerJson.includes("dateOfBirth"), false);
    assert.equal(offerJson.includes("objectKey"), false);
    assert.equal(offerJson.includes("legalName"), false);
    check("customers see the first name, verified label, and no private identity fields");

    const correctionsApply = await call("/v1/bigie/helpers/apply", { method: "POST", headers: correctionsHeader, body: "{}" });
    assert.equal(correctionsApply.status, 201);
    await attachReviewableIdentity(corrections.id);
    await prisma.helperProfile.update({ where: { userId: corrections.id }, data: { status: "PENDING" } });
    const correctionsProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: corrections.id } });
    const missingReason = await call(`/v1/admin/bigie/helpers/${correctionsProfile.id}/corrections`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(missingReason.status, 422);
    assert.equal(missingReason.body?.code, "REASON_REQUIRED");
    const sentBack = await call(`/v1/admin/bigie/helpers/${correctionsProfile.id}/corrections`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Photograph is unclear" })
    });
    assert.equal(sentBack.status, 200);
    assert.equal((sentBack.body?.profile as Json).status, "CORRECTIONS_REQUIRED");
    const resubmitted = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: correctionsHeader, body: "{}" });
    assert.equal(resubmitted.status, 200);
    assert.equal((resubmitted.body?.profile as Json).status, "PENDING");
    check("corrections require a reason and the same application can be resubmitted");

    await prisma.helperProfile.create({ data: { userId: historical.id, status: "DRAFT" } });
    await attachReviewableIdentity(historical.id);
    await prisma.helperProfile.update({
      where: { userId: historical.id },
      data: { status: "PENDING", dateOfBirth: new Date("2014-01-01T00:00:00.000Z") }
    });
    const youngProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: historical.id } });
    const youngSubmit = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: historicalHeader, body: "{}" });
    assert.equal(youngSubmit.status, 409);
    assert.equal(youngSubmit.body?.code, "IDENTITY_INCOMPLETE");
    const youngApprove = await call(`/v1/admin/bigie/helpers/${youngProfile.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(youngApprove.status, 409);
    assert.equal(youngApprove.body?.code, "IDENTITY_INCOMPLETE");
    await prisma.bigieIdentityDocument.deleteMany({ where: { userId: historical.id } });
    await prisma.helperProfile.update({
      where: { id: youngProfile.id },
      data: {
        status: "APPROVED",
        identityVerifiedAt: null,
        dateOfBirth: null,
        legalName: null,
        publicProfilePhotoKey: null
      }
    });
    check("underage applicants cannot be submitted or approved");
    const historicalJobs = await call("/v1/bigie/helpers/jobs", { headers: historicalHeader });
    assert.equal(historicalJobs.status, 403);
    assert.equal(historicalJobs.body?.code, "IDENTITY_NOT_VERIFIED");
    const customerJobs = await call("/v1/bigie/helpers/jobs", { headers: customerHeader });
    assert.equal(customerJobs.status, 403);
    assert.equal(customerJobs.body?.code, "HELPER_NOT_APPROVED");
    check("historical approval and unverified accounts cannot open Bigie work");

    const suspended = await call(`/v1/admin/bigie/helpers/${profileId}/suspend`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Account review" })
    });
    assert.equal(suspended.status, 200);
    const suspendedJobs = await call("/v1/bigie/helpers/jobs", { headers: applicantHeader });
    assert.equal(suspendedJobs.status, 403);
    assert.equal(suspendedJobs.body?.code, "HELPER_SUSPENDED");
    const history = await call("/v1/bigie/helpers/accepted", { headers: applicantHeader });
    assert.equal(history.status, 200);
    check("suspension blocks new work and leaves accepted history readable");

    const badApply = await call("/v1/bigie/helpers/apply", { method: "POST", headers: authHeader(badKey.id), body: "{}" });
    assert.equal(badApply.status, 201);
    await attachReviewableIdentity(badKey.id);
    const badProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: badKey.id } });
    await prisma.bigieIdentityDocument.create({
      data: {
        helperProfileId: badProfile.id,
        userId: badKey.id,
        kind: "IDENTITY_BACK",
        objectKey: "https://evil.test/passport",
        contentType: "image/png",
        byteSize: 8,
        retentionUntil: new Date(Date.now() + 86_400_000)
      }
    });
    await prisma.helperProfile.update({ where: { id: badProfile.id }, data: { status: "PENDING" } });
    const badApprove = await call(`/v1/admin/bigie/helpers/${badProfile.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(badApprove.status, 409);
    assert.equal(badApprove.body?.code, "IDENTITY_DOCUMENT_INVALID");
    check("an invalid document reference cannot be approved");

    const travelApply = await call("/v1/bigie/helpers/apply", { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(travelApply.status, 201);
    await attachReviewableIdentity(traveller.id);
    await prisma.helperProfile.update({
      where: { userId: traveller.id },
      data: { status: "APPROVED", identityVerifiedAt: new Date() }
    });
    const existingCorridor = await prisma.internationalRoute.findUnique({
      where: { originCountry_destinationCountry: { originCountry: "ZW", destinationCountry: "GB" } }
    });
    if (!existingCorridor) {
      await prisma.internationalRoute.create({
        data: { originCountry: "ZW", destinationCountry: "GB", activated: true, operational: true, currencies: ["USD"] }
      });
      createdCorridor = true;
    }
    const departure = new Date(Date.now() + 86_400_000);
    const arrival = new Date(Date.now() + 2 * 86_400_000);
    const trip = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "GB",
        destinationCity: "London",
        originTimezone: "Africa/Harare",
        destinationTimezone: "UTC",
        departureAt: departure.toISOString(),
        arrivalAt: arrival.toISOString(),
        transportMethod: "BUS",
        weightCapacityGrams: 5000,
        parcelCapacity: 1,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 2000,
        currency: "USD",
        description: "Space for one sealed parcel",
        stops: [
          { countryCode: "ZW", city: "Harare" },
          { countryCode: "GB", city: "London" }
        ]
      })
    });
    assert.equal(trip.status, 201, JSON.stringify(trip.body));
    const tripId = String(((trip.body?.trip as Json).id));
    const published = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(published.status, 403);
    assert.equal(published.body?.code, "TRAVEL_REVIEW_REQUIRED");
    const travellerProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: traveller.id } });
    const international = await call(`/v1/admin/bigie/helpers/${travellerProfile.id}/international`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(international.status, 200, JSON.stringify(international.body));
    const publishedAfter = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(publishedAfter.status, 200, JSON.stringify(publishedAfter.body));
    check("an international journey requires approved passport identity and can publish without paid checkout");

    const motorApply = await call("/v1/bigie/helpers/apply", { method: "POST", headers: authHeader(motor.id), body: "{}" });
    assert.equal(motorApply.status, 201);
    await attachReviewableIdentity(motor.id);
    const motorProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: motor.id } });
    const transport = await prisma.bigieTransportProfile.create({
      data: { helperProfileId: motorProfile.id, userId: motor.id, method: "CAR", status: "APPROVED" }
    });
    const vehicle = await prisma.bigieTransportVehicle.create({
      data: { transportProfileId: transport.id, userId: motor.id, method: "CAR", status: "APPROVED", plateLast4: "1234" }
    });
    let vehicleError: unknown;
    try {
      await assertVehicleEligibleForOffer(prisma, { userId: motor.id, method: "CAR", vehicleId: vehicle.id });
    } catch (error) {
      vehicleError = error;
    }
    assert.ok(vehicleError instanceof AppError);
    assert.equal(vehicleError.code, "VEHICLE_NOT_ELIGIBLE");
    check("motorized work still requires verified vehicle documents");

    const orders = await call("/v1/commerce/orders", { headers: customerHeader });
    assert.equal(orders.status, 200);
    assert.ok(Array.isArray(orders.body?.orders));
    const suspendedShop = await call("/v1/commerce/orders", { headers: applicantHeader });
    assert.equal(suspendedShop.status, 200);
    check("ordinary shopping stays available");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    delete process.env.BIGIE_PILOT_USER_IDS;
    delete process.env.BIGIE_IDENTITY_ENFORCEMENT;
    const { prisma } = await import("../src/config/prisma.js");
    if (createdCorridor) {
      await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "GB" } }).catch(() => undefined);
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server?.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
