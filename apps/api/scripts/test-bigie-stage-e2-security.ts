/**
 * Bigie Stage E2.5 pilot allowlist and security hardening.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Creates only bigie-stage-e2-security-* users and deletes them. No paid orders, resets, or reseeds.
 *
 * Run: npx tsx scripts/test-bigie-stage-e2-security.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";

process.env.NODE_ENV = "test";
const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const migrationsDir = resolve(here, "../prisma/migrations");
const dropConfirmedOfferIndex =
  /drop\s+index\s+(concurrently\s+)?(if\s+exists\s+)?("BigieOffer_one_confirmed_per_task"|BigieOffer_one_confirmed_per_task)/i;
let createsConfirmedOfferIndex = false;
for (const entry of readdirSync(migrationsDir, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const sql = readFileSync(join(migrationsDir, entry.name, "migration.sql"), "utf8");
  const compact = sql.replace(/\s+/g, " ");
  assert.equal(dropConfirmedOfferIndex.test(compact), false, entry.name);
  if (compact.includes('CREATE UNIQUE INDEX "BigieOffer_one_confirmed_per_task"')) {
    createsConfirmedOfferIndex = true;
  }
}
assert.equal(createsConfirmedOfferIndex, true);
check("migration files do not drop BigieOffer_one_confirmed_per_task");

const helperSource = readFileSync(resolve(here, "../src/modules/bigie/helper.service.ts"), "utf8");
const adminSource = readFileSync(resolve(here, "../src/modules/bigie/bigie-admin.routes.ts"), "utf8");
const supportSource = readFileSync(resolve(here, "../src/modules/bigie/support-review.service.ts"), "utf8");
const routeSource = readFileSync(resolve(here, "../src/modules/bigie/bigie.routes.ts"), "utf8");
assert.equal(helperSource.includes("accountStatus"), false);
assert.equal(helperSource.includes("prisma.user"), false);
assert.equal(helperSource.includes("deliveryEligible"), false);
assert.ok(supportSource.includes("SELF_FORCE_CANCEL"));
assert.equal(adminSource.includes("requireBigiePilot"), false);
assert.equal(adminSource.includes("PILOT_NOT_ALLOWED"), false);
assert.ok(routeSource.includes("requireBigiePilot"));
assert.ok(routeSource.includes("requireActiveBigieAccount"));
assert.ok(routeSource.includes('requireBigieRateLimit("helper_apply")'));
assert.ok(routeSource.includes('requireBigieRateLimit("task_confirm")'));
assert.ok(routeSource.includes('requireBigieRateLimit("offer_submit")'));
check("admin routes stay off the allowlist, and helper review does not change the account");

assertLocalRegressionDatabase();

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { bigieAdminRouter } = await import("../src/modules/bigie/bigie-admin.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");
  const { mapHelperApplyConflict } = await import("../src/modules/bigie/helper.service.js");

  let server: Server | undefined;
  const previous = {
    BIGIE_ENABLED: process.env.BIGIE_ENABLED,
    BIGIE_PILOT_USER_IDS: process.env.BIGIE_PILOT_USER_IDS,
    BIGIE_RATE_HELPER_APPLY: process.env.BIGIE_RATE_HELPER_APPLY,
    BIGIE_RATE_TASK_CONFIRM: process.env.BIGIE_RATE_TASK_CONFIRM,
    BIGIE_RATE_OFFER_SUBMIT: process.env.BIGIE_RATE_OFFER_SUBMIT,
    BIGIE_MAX_OPEN_DRAFTS: process.env.BIGIE_MAX_OPEN_DRAFTS,
    BIGIE_MAX_TRANSCRIPT_ENTRIES: process.env.BIGIE_MAX_TRANSCRIPT_ENTRIES,
    BIGIE_REVIEW_TEST_DELAY_MS: process.env.BIGIE_REVIEW_TEST_DELAY_MS
  };
  const emails = [
    "bigie-stage-e2-security-listed@example.com",
    "bigie-stage-e2-security-outsider@example.com",
    "bigie-stage-e2-security-admin-a@example.com",
    "bigie-stage-e2-security-admin-b@example.com",
    "bigie-stage-e2-security-suspended@example.com",
    "bigie-stage-e2-security-provider@example.com",
    "bigie-stage-e2-security-active-helper@example.com",
    "bigie-stage-e2-security-rate-apply@example.com",
    "bigie-stage-e2-security-rate-confirm@example.com",
    "bigie-stage-e2-security-rate-offer@example.com",
    "bigie-stage-e2-security-rate-customer@example.com",
    "bigie-stage-e2-security-draft@example.com",
    "bigie-stage-e2-security-transcript@example.com",
    "bigie-stage-e2-security-p2002@example.com",
    "bigie-stage-e2-security-race-apply@example.com",
    "bigie-stage-e2-security-self@example.com",
    "bigie-stage-e2-security-race-applicant@example.com"
  ];

  function restoreEnv() {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }

  try {
    const app = express();
    app.use(express.json());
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
    const base = `http://127.0.0.1:${port}`;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`${base}${path}`, init);
      const text = await response.text();
      let body: Json | null = null;
      if (text) body = JSON.parse(text) as Json;
      return { status: response.status, body };
    }

    function authHeader(
      userId: string,
      roles: Array<"CLIENT" | "ADMIN">,
      defaultRole: "CLIENT" | "ADMIN" = roles[0] ?? "CLIENT"
    ) {
      const token = jwt.sign(
        { sub: userId, roles, accountStatus: "ACTIVE", defaultRole },
        env.JWT_SECRET,
        { expiresIn: "1h" }
      );
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
    const hiddenCustomer = await call("/v1/bigie/tasks");
    const hiddenAdmin = await call("/v1/admin/bigie/helpers");
    assert.equal(hiddenCustomer.status, 404);
    assert.equal(hiddenCustomer.body?.code, "FEATURE_DISABLED");
    assert.equal(hiddenAdmin.status, 404);
    assert.equal(hiddenAdmin.body?.code, "FEATURE_DISABLED");
    check("flag off hides customer and admin Bigie routes");

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });

    const listed = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Security Listed", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const outsider = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Security Outsider", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const adminA = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Security Admin A", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const adminB = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Security Admin B", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const suspendedAccount = await prisma.user.create({
      data: { email: emails[4]!, fullName: "Security Suspended Account", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "SUSPENDED" }
    });
    const providerSuspended = await prisma.user.create({
      data: { email: emails[5]!, fullName: "Security Provider Suspended", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const activeHelper = await prisma.user.create({
      data: { email: emails[6]!, fullName: "Security Active Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const rateApply = await prisma.user.create({
      data: { email: emails[7]!, fullName: "Security Rate Apply", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const rateConfirm = await prisma.user.create({
      data: { email: emails[8]!, fullName: "Security Rate Confirm", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const rateOffer = await prisma.user.create({
      data: { email: emails[9]!, fullName: "Security Rate Offer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const rateCustomer = await prisma.user.create({
      data: { email: emails[10]!, fullName: "Security Rate Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const draftUser = await prisma.user.create({
      data: { email: emails[11]!, fullName: "Security Draft User", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const transcriptUser = await prisma.user.create({
      data: { email: emails[12]!, fullName: "Security Transcript User", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const p2002User = await prisma.user.create({
      data: { email: emails[13]!, fullName: "Security P2002 User", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const raceApply = await prisma.user.create({
      data: { email: emails[14]!, fullName: "Security Race Apply", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const selfAdmin = await prisma.user.create({
      data: {
        email: emails[15]!,
        fullName: "Security Self Admin",
        roles: ["CLIENT", "ADMIN"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE"
      }
    });
    const raceApplicant = await prisma.user.create({
      data: { email: emails[16]!, fullName: "Security Race Applicant", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });

    await prisma.helperProfile.createMany({
      data: [
        { userId: suspendedAccount.id, status: "APPROVED" },
        { userId: providerSuspended.id, status: "SUSPENDED" },
        { userId: activeHelper.id, status: "APPROVED" },
        { userId: rateOffer.id, status: "APPROVED" }
      ]
    });
    const rateOfferProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: rateOffer.id } });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: rateOfferProfile.id, userId: rateOffer.id, method: "WALKER", status: "APPROVED" }
    });

    const listedHeader = authHeader(listed.id, ["CLIENT"]);
    const outsiderHeader = authHeader(outsider.id, ["CLIENT"]);
    const adminHeader = authHeader(adminA.id, ["ADMIN"], "ADMIN");
    const adminBHeader = authHeader(adminB.id, ["ADMIN"], "ADMIN");
    const suspendedHeader = authHeader(suspendedAccount.id, ["CLIENT"]);
    const providerHeader = authHeader(providerSuspended.id, ["CLIENT"]);
    const activeHelperHeader = authHeader(activeHelper.id, ["CLIENT"]);
    const selfHeader = authHeader(selfAdmin.id, ["CLIENT", "ADMIN"], "CLIENT");

    const emptyListed = await call("/v1/bigie/helpers/me", { headers: listedHeader });
    assert.equal(emptyListed.status, 403);
    assert.equal(emptyListed.body?.code, "PILOT_NOT_ALLOWED");
    const emptyAdmin = await call("/v1/admin/bigie/helpers", { headers: adminHeader });
    assert.equal(emptyAdmin.status, 200);
    const emptyConfig = await call("/v1/commerce/public-config", { headers: listedHeader });
    assert.equal(emptyConfig.status, 200);
    assert.deepEqual(emptyConfig.body?.bigie, {
      enabled: true,
      allowed: true,
      publicCustomers: false
    });
    assert.equal(JSON.stringify(emptyConfig.body).includes(listed.id), false);
    assert.equal(JSON.stringify(emptyConfig.body).includes(outsider.id), false);
    check("flag on with an empty allowlist still lets customers in and allows admin review");

    const pilotIds = [
      listed.id,
      suspendedAccount.id,
      providerSuspended.id,
      activeHelper.id,
      rateApply.id,
      rateConfirm.id,
      rateOffer.id,
      rateCustomer.id,
      draftUser.id,
      transcriptUser.id,
      p2002User.id,
      raceApply.id,
      selfAdmin.id
    ];
    process.env.BIGIE_PILOT_USER_IDS = pilotIds.join(",");

    const allowedMe = await call("/v1/bigie/helpers/me", { headers: listedHeader });
    assert.equal(allowedMe.status, 200);
    const deniedOther = await call("/v1/bigie/helpers/me", { headers: outsiderHeader });
    assert.equal(deniedOther.status, 403);
    assert.equal(deniedOther.body?.code, "PILOT_NOT_ALLOWED");
    const adminStill = await call("/v1/admin/bigie/helpers", { headers: adminHeader });
    assert.equal(adminStill.status, 200);
    assert.equal(JSON.stringify(adminStill.body).includes(listed.id), false);
    check("a listed caller passes, a different id does not, and admin stays off the list");

    const anonymousConfig = await call("/v1/commerce/public-config");
    assert.equal(anonymousConfig.body?.bigieEnabled, true);
    assert.equal(Object.prototype.hasOwnProperty.call(anonymousConfig.body, "bigie"), false);
    const listedConfig = await call("/v1/commerce/public-config", { headers: listedHeader });
    const outsiderConfig = await call("/v1/commerce/public-config", { headers: outsiderHeader });
    assert.deepEqual(listedConfig.body?.bigie, {
      enabled: true,
      allowed: true,
      publicCustomers: false
    });
    assert.deepEqual(outsiderConfig.body?.bigie, {
      enabled: true,
      allowed: true,
      publicCustomers: false
    });
    for (const body of [anonymousConfig.body, listedConfig.body, outsiderConfig.body]) {
      const encoded = JSON.stringify(body);
      for (const id of [listed.id, outsider.id, adminA.id, ...pilotIds]) {
        assert.equal(encoded.includes(id), false);
      }
      assert.equal(encoded.includes("BIGIE_PILOT_USER_IDS"), false);
      assert.equal(encoded.includes("pilotUserIds"), false);
    }
    delete process.env.BIGIE_ENABLED;
    const flagOffConfig = await call("/v1/commerce/public-config", { headers: listedHeader });
    assert.equal(flagOffConfig.body?.bigieEnabled, false);
    assert.deepEqual(flagOffConfig.body?.bigie, {
      enabled: false,
      allowed: false,
      publicCustomers: false
    });
    assert.equal(JSON.stringify(flagOffConfig.body).includes(listed.id), false);
    process.env.BIGIE_ENABLED = "true";
    check("public config reports one caller's access and does not echo the allowlist");

    const accountTasks = await call("/v1/bigie/tasks", { headers: suspendedHeader });
    const accountJobs = await call("/v1/bigie/helpers/jobs", { headers: suspendedHeader });
    assert.equal(accountTasks.status, 403);
    assert.equal(accountTasks.body?.code, "ACCOUNT_SUSPENDED");
    assert.equal(accountJobs.status, 403);
    assert.equal(accountJobs.body?.code, "ACCOUNT_SUSPENDED");
    const providerTasks = await call("/v1/bigie/tasks", { headers: providerHeader });
    const providerJobs = await call("/v1/bigie/helpers/jobs", { headers: providerHeader });
    assert.equal(providerTasks.status, 200);
    assert.equal(providerJobs.status, 403);
    assert.equal(providerJobs.body?.code, "HELPER_SUSPENDED");
    check("a suspended account is blocked even with an approved helper, and a suspended helper can still use customer routes");

    const beforeSuspend = await prisma.user.findUniqueOrThrow({
      where: { id: activeHelper.id },
      include: { workerProfile: { select: { id: true, deliveryEligible: true } } }
    });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: activeHelper.id } });
    const suspendedHelper = await call(`/v1/admin/bigie/helpers/${helperProfile.id}/suspend`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Security regression" })
    });
    assert.equal(suspendedHelper.status, 200);
    assert.equal((suspendedHelper.body?.profile as Json).status, "SUSPENDED");
    const afterSuspend = await prisma.user.findUniqueOrThrow({
      where: { id: activeHelper.id },
      include: { workerProfile: { select: { id: true, deliveryEligible: true } } }
    });
    assert.equal(afterSuspend.accountStatus, "ACTIVE");
    assert.deepEqual(afterSuspend.roles, beforeSuspend.roles);
    assert.equal(afterSuspend.workerProfile, null);
    assert.equal(beforeSuspend.accountStatus, "ACTIVE");
    const stillCustomer = await call("/v1/bigie/tasks", { headers: activeHelperHeader });
    const blockedJobs = await call("/v1/bigie/helpers/jobs", { headers: activeHelperHeader });
    const shopping = await call("/v1/commerce/orders", { headers: activeHelperHeader });
    assert.equal(stillCustomer.status, 200);
    assert.equal(blockedJobs.status, 403);
    assert.equal(blockedJobs.body?.code, "HELPER_SUSPENDED");
    assert.equal(shopping.status, 200);
    assert.ok(Array.isArray(shopping.body?.orders));
    check("suspending a helper does not suspend the account or shopping");

    process.env.BIGIE_RATE_HELPER_APPLY = "1";
    const firstApply = await call("/v1/bigie/helpers/apply", {
      method: "POST",
      headers: authHeader(rateApply.id, ["CLIENT"]),
      body: "{}"
    });
    const secondApply = await call("/v1/bigie/helpers/apply", {
      method: "POST",
      headers: authHeader(rateApply.id, ["CLIENT"]),
      body: "{}"
    });
    delete process.env.BIGIE_RATE_HELPER_APPLY;
    assert.equal(firstApply.status, 201);
    assert.equal(secondApply.status, 429);
    assert.equal(secondApply.body?.code, "BIGIE_RATE_LIMITED");
    assert.equal(await prisma.helperProfile.count({ where: { userId: rateApply.id } }), 1);

    process.env.BIGIE_RATE_TASK_CONFIRM = "1";
    const confirmDraft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: authHeader(rateConfirm.id, ["CLIENT"]),
      body: JSON.stringify({ idempotencyKey: "e2sec-rate-confirm" })
    });
    const confirmTaskId = String((confirmDraft.body?.task as Json).id);
    const firstConfirm = await call(`/v1/bigie/tasks/${confirmTaskId}/confirm`, {
      method: "POST",
      headers: authHeader(rateConfirm.id, ["CLIENT"]),
      body: "{}"
    });
    const secondConfirm = await call(`/v1/bigie/tasks/${confirmTaskId}/confirm`, {
      method: "POST",
      headers: authHeader(rateConfirm.id, ["CLIENT"]),
      body: "{}"
    });
    delete process.env.BIGIE_RATE_TASK_CONFIRM;
    assert.equal(firstConfirm.status, 400);
    assert.equal(secondConfirm.status, 429);
    assert.equal(secondConfirm.body?.code, "BIGIE_RATE_LIMITED");

    await prisma.user.update({
      where: { id: rateOffer.id },
      data: { latitude: -17.825, longitude: 31.0522 }
    });
    const offerTask = await prisma.bigieTask.create({
      data: {
        customerId: rateCustomer.id,
        idempotencyKey: "e2sec-rate-offer",
        status: "OPEN_FOR_OFFERS",
        category: "ERRAND",
        description: "Collect a sealed parcel from the counter.",
        locationLabel: "Avondale Post Office",
        locationCity: "Harare",
        locationCountry: "ZW",
        locationLat: -17.825,
        locationLng: 31.0522,
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        handlingNotes: "",
        recommendTransport: true,
        customerOfferCents: 1500
      }
    });
    process.env.BIGIE_RATE_OFFER_SUBMIT = "1";
    const offerHeader = authHeader(rateOffer.id, ["CLIENT"]);
    const firstOffer = await call(`/v1/bigie/tasks/${offerTask.id}/offers`, {
      method: "POST",
      headers: offerHeader,
      body: JSON.stringify({ amountCents: 1500, currency: "usd" })
    });
    const secondOffer = await call(`/v1/bigie/tasks/${offerTask.id}/offers`, {
      method: "POST",
      headers: offerHeader,
      body: JSON.stringify({ amountCents: 1600, currency: "usd" })
    });
    delete process.env.BIGIE_RATE_OFFER_SUBMIT;
    assert.equal(firstOffer.status, 201);
    assert.equal(secondOffer.status, 429);
    assert.equal(secondOffer.body?.code, "BIGIE_RATE_LIMITED");
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: offerTask.id, helperId: rateOffer.id } }), 1);
    check("helper apply, task confirm, and offer submit each return 429 at the configured limit");

    process.env.BIGIE_MAX_OPEN_DRAFTS = "2";
    const draftHeader = authHeader(draftUser.id, ["CLIENT"]);
    const draftOne = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: draftHeader,
      body: JSON.stringify({ idempotencyKey: "e2sec-draft-one" })
    });
    const draftTwo = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: draftHeader,
      body: JSON.stringify({ idempotencyKey: "e2sec-draft-two" })
    });
    const draftThree = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: draftHeader,
      body: JSON.stringify({ idempotencyKey: "e2sec-draft-three" })
    });
    const draftReplay = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: draftHeader,
      body: JSON.stringify({ idempotencyKey: "e2sec-draft-one" })
    });
    delete process.env.BIGIE_MAX_OPEN_DRAFTS;
    assert.equal(draftOne.status, 201);
    assert.equal(draftTwo.status, 201);
    assert.equal(draftThree.status, 409);
    assert.equal(draftThree.body?.code, "DRAFT_CAP_EXCEEDED");
    assert.equal((draftReplay.body?.task as Json).id, (draftOne.body?.task as Json).id);
    assert.equal(await prisma.bigieTask.count({ where: { customerId: draftUser.id, status: "DRAFT" } }), 2);
    check("open draft cap rejects a new draft and keeps the existing rows");

    process.env.BIGIE_MAX_TRANSCRIPT_ENTRIES = "2";
    const transcriptHeader = authHeader(transcriptUser.id, ["CLIENT"]);
    const transcriptDraft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: transcriptHeader,
      body: JSON.stringify({ idempotencyKey: "e2sec-transcript" })
    });
    const transcriptTaskId = String((transcriptDraft.body?.task as Json).id);
    const transcriptOk = await call(`/v1/bigie/tasks/${transcriptTaskId}`, {
      method: "PATCH",
      headers: transcriptHeader,
      body: JSON.stringify({
        transcript: [
          { step: "kind", speaker: "CUSTOMER", body: "Collect a sealed parcel" },
          { step: "kind", speaker: "SCRIPT", body: "What should the helper do?" }
        ]
      })
    });
    const transcriptOver = await call(`/v1/bigie/tasks/${transcriptTaskId}`, {
      method: "PATCH",
      headers: transcriptHeader,
      body: JSON.stringify({
        transcript: [{ step: "time", speaker: "CUSTOMER", body: "As soon as possible" }]
      })
    });
    delete process.env.BIGIE_MAX_TRANSCRIPT_ENTRIES;
    assert.equal(transcriptOk.status, 200);
    assert.equal(transcriptOver.status, 409);
    assert.equal(transcriptOver.body?.code, "TRANSCRIPT_CAP_EXCEEDED");
    assert.equal(await prisma.bigieTranscriptEntry.count({ where: { taskId: transcriptTaskId } }), 2);
    check("transcript cap rejects extra rows and does not delete existing ones");

    await prisma.helperProfile.create({ data: { userId: p2002User.id, status: "PENDING" } });
    let uniqueError: unknown;
    try {
      await prisma.helperProfile.create({ data: { userId: p2002User.id, status: "PENDING" } });
    } catch (error) {
      uniqueError = error;
    }
    const mapped = mapHelperApplyConflict(uniqueError);
    assert.equal(mapped?.statusCode, 409);
    assert.equal(mapped?.code, "HELPER_PROFILE_EXISTS");
    const raced = await Promise.all([
      call("/v1/bigie/helpers/apply", { method: "POST", headers: authHeader(raceApply.id, ["CLIENT"]), body: "{}" }),
      call("/v1/bigie/helpers/apply", { method: "POST", headers: authHeader(raceApply.id, ["CLIENT"]), body: "{}" })
    ]);
    const raceStatuses = raced.map((result) => result.status).sort();
    assert.deepEqual(raceStatuses, [201, 409]);
    assert.equal(raced.find((result) => result.status === 409)?.body?.code, "HELPER_PROFILE_EXISTS");
    assert.equal(await prisma.helperProfile.count({ where: { userId: raceApply.id } }), 1);
    check("P2002 on helper apply maps to 409 and a concurrent apply leaves one profile");

    const selfApplied = await call("/v1/bigie/helpers/apply", { method: "POST", headers: selfHeader, body: "{}" });
    assert.equal(selfApplied.status, 201);
    const selfProfileId = String((selfApplied.body?.profile as Json).id);
    const selfApprove = await call(`/v1/admin/bigie/helpers/${selfProfileId}/approve`, {
      method: "POST",
      headers: selfHeader,
      body: "{}"
    });
    const selfReject = await call(`/v1/admin/bigie/helpers/${selfProfileId}/reject`, {
      method: "POST",
      headers: selfHeader,
      body: JSON.stringify({ reason: "Own application" })
    });
    assert.equal(selfApprove.status, 403);
    assert.equal(selfApprove.body?.code, "SELF_APPROVAL");
    assert.equal(selfReject.status, 403);
    assert.equal(selfReject.body?.code, "SELF_APPROVAL");
    assert.equal((await prisma.helperProfile.findUniqueOrThrow({ where: { id: selfProfileId } })).status, "DRAFT");
    const { attachReviewableIdentity } = await import("./bigie-identity-fixture.js");
    await attachReviewableIdentity(selfAdmin.id);
    await prisma.helperProfile.update({ where: { id: selfProfileId }, data: { status: "PENDING" } });
    const approvedByOther = await call(`/v1/admin/bigie/helpers/${selfProfileId}/approve`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(approvedByOther.status, 200);
    const selfSuspend = await call(`/v1/admin/bigie/helpers/${selfProfileId}/suspend`, {
      method: "POST",
      headers: selfHeader,
      body: "{}"
    });
    assert.equal(selfSuspend.status, 403);
    assert.equal(selfSuspend.body?.code, "SELF_APPROVAL");
    assert.equal((await prisma.helperProfile.findUniqueOrThrow({ where: { id: selfProfileId } })).status, "APPROVED");
    const otherReview = await call("/v1/admin/bigie/helpers", { headers: adminHeader });
    assert.equal(otherReview.status, 200);
    check("an admin cannot approve, reject, or suspend their own helper profile");

    const raceProfile = await prisma.helperProfile.create({ data: { userId: raceApplicant.id, status: "PENDING" } });
    await attachReviewableIdentity(raceApplicant.id);
    process.env.BIGIE_REVIEW_TEST_DELAY_MS = "400";
    const [raceApprove, raceReject] = await Promise.all([
      call(`/v1/admin/bigie/helpers/${raceProfile.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" }),
      call(`/v1/admin/bigie/helpers/${raceProfile.id}/reject`, {
        method: "POST",
        headers: adminBHeader,
        body: JSON.stringify({ reason: "Other decision" })
      })
    ]);
    delete process.env.BIGIE_REVIEW_TEST_DELAY_MS;
    const raceResults = [raceApprove, raceReject];
    const winner = raceResults.find((result) => result.status === 200);
    const loser = raceResults.find((result) => result.status === 409);
    assert.ok(winner);
    assert.ok(loser);
    assert.equal(loser?.body?.code, "HELPER_REVIEW_CONFLICT");
    const raceStored = await prisma.helperProfile.findUniqueOrThrow({ where: { id: raceProfile.id } });
    assert.equal(raceStored.status, (winner?.body?.profile as Json).status);
    assert.ok(raceStored.status === "APPROVED" || raceStored.status === "REJECTED");
    const raceAudits = await prisma.auditLog.count({
      where: { entityId: raceProfile.id, action: { in: ["bigie.helper.approve", "bigie.helper.reject"] } }
    });
    assert.equal(raceAudits, 1);
    check("concurrent approve and reject have one winner");

    const touchedIds = [listed.id, activeHelper.id, rateCustomer.id, rateOffer.id];
    assert.equal(await prisma.gig.count({ where: { clientId: { in: touchedIds } } }), 0);
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: { in: touchedIds } } }), 0);
    assert.equal(await prisma.payment.count({ where: { gig: { clientId: { in: touchedIds } } } }), 0);
    assert.equal(
      await prisma.commercePaymentAttempt.count({ where: { commerceOrder: { customerId: { in: touchedIds } } } }),
      0
    );
    check("security checks write no gig, order, or payment for these users");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    restoreEnv();
    const { prisma } = await import("../src/config/prisma.js");
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } }).catch(() => []);
    const ids = users.map((user) => user.id);
    if (ids.length) {
      const profiles = await prisma.helperProfile.findMany({ where: { userId: { in: ids } }, select: { id: true } }).catch(() => []);
      const tasks = await prisma.bigieTask.findMany({ where: { customerId: { in: ids } }, select: { id: true } }).catch(() => []);
      const entityIds = [...profiles.map((profile) => profile.id), ...tasks.map((task) => task.id)];
      await prisma.auditLog
        .deleteMany({
          where: { OR: [{ actorId: { in: ids } }, ...(entityIds.length ? [{ entityId: { in: entityIds } }] : [])] }
        })
        .catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    if (server) await new Promise<void>((resolveClose) => server?.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
