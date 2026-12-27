/**
 * Manual local and international identity verification.
 * Local regression database only. Synthetic documents. Does not enable production uploads.
 *
 * Run: npx tsx scripts/test-bigie-manual-identity.ts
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
process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = "true";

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
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { bigieAdminRouter } = await import("../src/modules/bigie/bigie-admin.routes.js");
  const { attachReviewableIdentity } = await import("./bigie-identity-fixture.js");

  const applySource = readFileSync(resolve(here, "../../mobile/src/screens/bigie/HelperApplyScreen.tsx"), "utf8");
  const adminSource = readFileSync(resolve(here, "../../admin/src/BigieOperationsPanels.tsx"), "utf8");
  const privacy = readFileSync(resolve(here, "../../mobile/src/screens/support/PrivacyPolicyScreen.tsx"), "utf8");
  assert.ok(applySource.includes("DRIVER_LICENSE"));
  assert.ok(applySource.includes("Country of residence"));
  assert.ok(applySource.includes("Add a passport"));
  assert.ok(adminSource.includes("Identity Verification"));
  assert.ok(adminSource.includes("Approve international traveler"));
  assert.ok(privacy.includes("are not being collected yet"));
  assert.ok(privacy.includes("Manual review does not guarantee"));
  check("applicant, admin, and privacy surfaces describe manual verification");

  let server: Server | undefined;
  const stamp = Date.now();
  const emails = [
    `bigie-manual-${stamp}-local@example.test`,
    `bigie-manual-${stamp}-admin@example.test`,
    `bigie-manual-${stamp}-other-admin@example.test`,
    `bigie-manual-${stamp}-reject@example.test`,
    `bigie-manual-${stamp}-intl@example.test`
  ];

  try {
    const app = express();
    app.use(express.json({ limit: "2mb" }));
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin/bigie", bigieAdminRouter);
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
    function authHeader(userId: string, roles: string[] = ["CLIENT"], defaultRole = roles[0] ?? "CLIENT") {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }
    async function person(email: string, name: string, roles: Array<"CLIENT" | "ADMIN"> = ["CLIENT"]) {
      return prisma.user.create({ data: { email, fullName: name, roles, defaultRole: roles[0], accountStatus: "ACTIVE" } });
    }

    const local = await person(emails[0]!, "Local Applicant");
    const admin = await person(emails[1]!, "Identity Reviewer", ["ADMIN"]);
    const otherAdmin = await person(emails[2]!, "Other Admin", ["ADMIN"]);
    const rejected = await person(emails[3]!, "Rejected Applicant");
    const intlApplicant = await person(emails[4]!, "International Applicant");
    process.env.BIGIE_PILOT_USER_IDS = [local, admin, otherAdmin, rejected, intlApplicant].map((user) => user.id).join(",");

    const localHeader = authHeader(local.id);
    const adminHeader = authHeader(admin.id, ["ADMIN"], "ADMIN");
    const otherAdminHeader = authHeader(otherAdmin.id, ["ADMIN"], "ADMIN");
    const rejectedHeader = authHeader(rejected.id);
    const internationalHeader = authHeader(intlApplicant.id);

    const applied = await call("/v1/bigie/helpers/apply", { method: "POST", headers: localHeader, body: "{}" });
    assert.equal(applied.status, 201);
    const expired = await call("/v1/bigie/helpers/application", {
      method: "PATCH",
      headers: localHeader,
      body: JSON.stringify({
        legalName: "Local Applicant",
        dateOfBirth: "1991-02-03",
        idDocumentType: "DRIVER_LICENSE",
        idIssuingCountry: "ZW",
        residenceCountry: "ZW",
        idExpiresOn: "2020-01-01",
        accuracyConfirmed: true,
        privacyAcknowledged: true,
        privacyNoticeVersion: "identity-us-transfer-v2"
      })
    });
    assert.equal(expired.status, 422);
    assert.equal(expired.body?.code, "DOCUMENT_EXPIRED");
    check("an expired identity document cannot be saved");

    const draft = await call("/v1/bigie/helpers/application", {
      method: "PATCH",
      headers: localHeader,
      body: JSON.stringify({
        legalName: "Local Applicant",
        dateOfBirth: "1991-02-03",
        idDocumentType: "DRIVER_LICENSE",
        idIssuingCountry: "ZW",
        residenceCountry: "ZW",
        idExpiresOn: "2031-02-03",
        accuracyConfirmed: true,
        privacyAcknowledged: true,
        privacyNoticeVersion: "identity-us-transfer-v2"
      })
    });
    assert.equal(draft.status, 200);
    await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: localHeader,
      body: JSON.stringify({ kind: "IDENTITY_FRONT", file: PNG, claimedType: "image/png" })
    });
    await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: localHeader,
      body: JSON.stringify({ kind: "PROFILE_PHOTO", file: PNG, claimedType: "image/png" })
    });
    const missingBack = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: localHeader, body: "{}" });
    assert.equal(missingBack.status, 409);
    assert.equal(missingBack.body?.code, "IDENTITY_INCOMPLETE");
    check("a driver's license requires both sides");

    await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: localHeader,
      body: JSON.stringify({ kind: "IDENTITY_BACK", file: PNG, claimedType: "image/png" })
    });
    const submitted = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: localHeader, body: "{}" });
    assert.equal(submitted.status, 200);
    const localProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: local.id } });
    assert.equal(localProfile.status, "PENDING");
    assert.equal(localProfile.identityVerifiedAt, null);
    check("uploading documents does not approve the applicant");

    const approved = await call(`/v1/admin/bigie/helpers/${localProfile.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const afterLocal = await prisma.helperProfile.findUniqueOrThrow({ where: { id: localProfile.id } });
    assert.ok(afterLocal.identityVerifiedAt);
    assert.equal(afterLocal.internationalEligibleAt, null);
    const jobs = await call("/v1/bigie/helpers/jobs", { headers: localHeader });
    assert.equal(jobs.status, 200);
    check("local approval grants delivery work on the same account");

    const departure = new Date(Date.now() + 86_400_000);
    const arrival = new Date(Date.now() + 2 * 86_400_000);
    const trip = await call("/v1/bigie/trips", {
      method: "POST",
      headers: localHeader,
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
    if (trip.status === 201) {
      const tripId = String((trip.body?.trip as Json).id);
      const blocked = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: localHeader, body: "{}" });
      assert.equal(blocked.status, 403);
      assert.equal(blocked.body?.code, "TRAVEL_REVIEW_REQUIRED");
    }
    const noPassport = await call(`/v1/admin/bigie/helpers/${localProfile.id}/international`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(noPassport.status, 409);
    assert.equal(noPassport.body?.code, "PASSPORT_REQUIRED");
    check("local approval does not grant international eligibility without a passport");

    const passport = await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: localHeader,
      body: JSON.stringify({ kind: "PASSPORT_PAGE", file: PNG, claimedType: "image/png" })
    });
    assert.equal(passport.status, 201, JSON.stringify(passport.body));
    const stillLocal = await prisma.helperProfile.findUniqueOrThrow({ where: { id: localProfile.id } });
    assert.equal(stillLocal.status, "APPROVED");
    assert.equal(stillLocal.internationalEligibleAt, null);
    const international = await call(`/v1/admin/bigie/helpers/${localProfile.id}/international`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(international.status, 200, JSON.stringify(international.body));
    const afterIntl = await prisma.helperProfile.findUniqueOrThrow({ where: { id: localProfile.id } });
    assert.ok(afterIntl.internationalEligibleAt);
    if (trip.status === 201) {
      const tripId = String((trip.body?.trip as Json).id);
      const published = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: localHeader, body: "{}" });
      assert.equal(published.status, 200, JSON.stringify(published.body));
    }
    check("a locally verified provider can add a passport without repeating registration");

    const front = await prisma.bigieIdentityDocument.findFirstOrThrow({
      where: { helperProfileId: localProfile.id, kind: "IDENTITY_FRONT", deletedAt: null }
    });
    process.env.BIGIE_IDENTITY_REVIEWER_IDS = admin.id;
    const denied = await fetch(`http://127.0.0.1:${port}/v1/admin/bigie/helpers/${localProfile.id}/identity-documents/${front.id}/content`, {
      headers: otherAdminHeader
    });
    assert.equal(denied.status, 403);
    const allowed = await fetch(`http://127.0.0.1:${port}/v1/admin/bigie/helpers/${localProfile.id}/identity-documents/${front.id}/content`, {
      headers: adminHeader
    });
    assert.equal(allowed.status, 200);
    delete process.env.BIGIE_IDENTITY_REVIEWER_IDS;
    const access = await prisma.auditLog.findFirst({
      where: { entity: "BigieIdentityDocument", entityId: front.id, action: "bigie.identity.access" }
    });
    assert.ok(access);
    check("identity documents stay restricted to authorized administrators and access is audited");

    const suspended = await call(`/v1/admin/bigie/helpers/${localProfile.id}/suspend`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Review" })
    });
    assert.equal(suspended.status, 200);
    const restored = await call(`/v1/admin/bigie/helpers/${localProfile.id}/restore`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(restored.status, 200);
    const revoked = await call(`/v1/admin/bigie/helpers/${localProfile.id}/revoke`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Document mismatch" })
    });
    assert.equal(revoked.status, 200);
    const revokedJobs = await call("/v1/bigie/helpers/jobs", { headers: localHeader });
    assert.equal(revokedJobs.status, 403);
    const audit = await prisma.auditLog.findMany({
      where: { entity: "HelperProfile", entityId: localProfile.id },
      select: { action: true }
    });
    const actions = new Set(audit.map((row) => row.action));
    assert.ok(actions.has("bigie.helper.approve"));
    assert.ok(actions.has("bigie.helper.international_approve"));
    assert.ok(actions.has("bigie.helper.suspend"));
    assert.ok(actions.has("bigie.helper.restore"));
    assert.ok(actions.has("bigie.helper.revoke"));
    check("suspension, restore, and revocation are audited and block work after revoke");

    const rejectApply = await call("/v1/bigie/helpers/apply", { method: "POST", headers: rejectedHeader, body: "{}" });
    assert.equal(rejectApply.status, 201);
    await attachReviewableIdentity(rejected.id);
    await prisma.helperProfile.update({ where: { userId: rejected.id }, data: { status: "PENDING" } });
    const rejectProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: rejected.id } });
    const reject = await call(`/v1/admin/bigie/helpers/${rejectProfile.id}/reject`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Photograph is unclear" })
    });
    assert.equal(reject.status, 200);
    const resubmitted = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: rejectedHeader, body: "{}" });
    assert.equal(resubmitted.status, 200);
    assert.equal((resubmitted.body?.profile as Json).status, "PENDING");
    check("a rejected applicant can correct and resubmit the same application");

    const savedUploads = process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED;
    process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = "false";
    const closed = await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: rejectedHeader,
      body: JSON.stringify({ kind: "PROFILE_PHOTO", file: PNG, claimedType: "image/png" })
    });
    assert.equal(closed.status, 403);
    assert.equal(closed.body?.code, "DOCUMENT_UPLOADS_DISABLED");
    check("document collection stays closed when uploads are disabled");

    const intlApply = await call("/v1/bigie/helpers/apply", { method: "POST", headers: internationalHeader, body: "{}" });
    assert.equal(intlApply.status, 201);
    const intlDraft = await call("/v1/bigie/helpers/application", {
      method: "PATCH",
      headers: internationalHeader,
      body: JSON.stringify({
        legalName: "International Applicant",
        dateOfBirth: "1990-05-06",
        idDocumentType: "PASSPORT",
        idIssuingCountry: "GB",
        residenceCountry: "GB",
        idExpiresOn: "2031-05-06",
        accuracyConfirmed: true,
        privacyAcknowledged: true,
        privacyNoticeVersion: "identity-us-transfer-v2"
      })
    });
    assert.equal(intlDraft.status, 200, JSON.stringify(intlDraft.body));
    const intlSubmit = await call("/v1/bigie/helpers/application/submit", { method: "POST", headers: internationalHeader, body: "{}" });
    assert.equal(intlSubmit.status, 200, JSON.stringify(intlSubmit.body));
    assert.equal((intlSubmit.body?.profile as Json).status, "PENDING");
    const intlMe = await call("/v1/bigie/helpers/me", { headers: internationalHeader });
    assert.equal((intlMe.body?.profile as Json).status, "PENDING");
    assert.equal((intlMe.body?.profile as Json).identityDocumentsComplete, false);
    const pendingList = await call("/v1/admin/bigie/helpers?status=PENDING", { headers: adminHeader });
    const pendingHelpers = (pendingList.body?.helpers as Array<Json>) ?? [];
    const intlListed = pendingHelpers.find((row) => row.userId === intlApplicant.id);
    assert.ok(intlListed, "submitted application without documents appears in the pending queue");
    assert.equal((intlListed?.identity as Json | undefined)?.documentsComplete, false);
    const intlProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: intlApplicant.id } });
    const blockedApprove = await call(`/v1/admin/bigie/helpers/${intlProfile.id}/approve`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(blockedApprove.status, 409);
    assert.equal(blockedApprove.body?.code, "IDENTITY_INCOMPLETE");
    const stillCustomer = await prisma.user.findUniqueOrThrow({ where: { id: intlApplicant.id } });
    assert.deepEqual(stillCustomer.roles, ["CLIENT"]);
    check("basic international applications can be submitted while uploads stay closed, and approval stays blocked");

    process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = "true";
    const resumedFront = await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: internationalHeader,
      body: JSON.stringify({ kind: "IDENTITY_FRONT", file: PNG, claimedType: "image/png" })
    });
    assert.equal(resumedFront.status, 201, JSON.stringify(resumedFront.body));
    const resumedPhoto = await call("/v1/bigie/helpers/identity-documents", {
      method: "POST",
      headers: internationalHeader,
      body: JSON.stringify({ kind: "PROFILE_PHOTO", file: PNG, claimedType: "image/png" })
    });
    assert.equal(resumedPhoto.status, 201, JSON.stringify(resumedPhoto.body));
    const resumedMe = await call("/v1/bigie/helpers/me", { headers: internationalHeader });
    assert.equal((resumedMe.body?.profile as Json).identityDocumentsComplete, true);
    const resumedDetail = await call(`/v1/admin/bigie/helpers/${intlProfile.id}`, { headers: adminHeader });
    assert.equal(((resumedDetail.body?.profile as Json).identity as Json).documentsComplete, true);
    check("a pending applicant can resume and upload identification after collection reopens");
    process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = savedUploads;

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    delete process.env.BIGIE_PILOT_USER_IDS;
    delete process.env.BIGIE_IDENTITY_ENFORCEMENT;
    delete process.env.BIGIE_IDENTITY_REVIEWER_IDS;
    const { prisma } = await import("../src/config/prisma.js");
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server?.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
