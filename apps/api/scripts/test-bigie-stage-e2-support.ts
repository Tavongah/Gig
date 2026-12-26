/**
 * Bigie Stage E2.4 admin support queue.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Creates only bigie-stage-e2-support-* users and deletes them. No paid orders, resets, or reseeds.
 *
 * Run: npx tsx scripts/test-bigie-stage-e2-support.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const STREET = "22 Support Secret Close";
const PHONE = "+263770001144";
const LEAK_EMAIL = "support-leak@example.com";
const PRIVATE_NOTE = "gate code 441 support";
const RECORDED = "A review was recorded. The request was not closed and the agreed price is unchanged.";

const supportSource = readFileSync(resolve(here, "../src/modules/bigie/support-review.service.ts"), "utf8");
const adminSource = readFileSync(resolve(here, "../src/modules/bigie/bigie-admin.routes.ts"), "utf8");
const sharedSource = readFileSync(resolve(here, "../../../packages/shared/src/bigie.ts"), "utf8");
const progressSource = readFileSync(resolve(here, "../../mobile/src/components/bigie/BigieProgressCard.tsx"), "utf8");
const migration = readFileSync(resolve(here, "../prisma/migrations/20261208160000_bigie_support_review/migration.sql"), "utf8");

for (const banned of [
  "prisma.user",
  "accountStatus",
  "deliveryEligible",
  "WorkerProfile",
  "prisma.payment",
  "prisma.gig",
  "prisma.commerceOrder",
  "prisma.commercePaymentAttempt"
]) {
  assert.equal(supportSource.includes(banned), false, banned);
}
assert.ok(migration.includes("Does not change BigieOffer_one_confirmed_per_task"));
assert.equal(migration.includes("ALTER TABLE \"Gig\""), false);
assert.equal(migration.includes("ALTER TABLE \"Payment\""), false);
assert.equal(migration.includes("DROP INDEX"), false);
assert.ok(adminSource.includes("staff the support queue"));
assert.ok(adminSource.includes("treat force-cancel as exceptional"));
assert.ok(adminSource.includes("confirm no Bigie payment is collected"));
assert.ok(adminSource.includes("does not suspend shopping, seller, or courier access"));
const supportCopy = sharedSource.match(/BIGIE_SUPPORT_REVIEW_COPY = "([^"]+)"/)?.[1] ?? "";
const recordedCopy = sharedSource.match(/BIGIE_REVIEW_RECORDED_COPY =\s*"([^"]+)"/)?.[1] ?? "";
const disagreementCopy = sharedSource.match(/BIGIE_DISAGREEMENT_COPY = "([^"]+)"/)?.[1] ?? "";
assert.equal(supportCopy, "Work has started. This request is still open.");
assert.equal(/will review|needs a support review|DUTS will review/i.test(supportCopy), false);
assert.equal(recordedCopy, RECORDED);
assert.equal(/refund|compensation|payment/i.test(recordedCopy), false);
assert.equal(/will review|support review/i.test(disagreementCopy), false);
assert.ok(progressSource.includes("BIGIE_REVIEW_RECORDED_COPY"));
assert.ok(progressSource.includes("supportReviews"));
assert.ok(progressSource.includes("needsSupport && !reviewRecorded"));
check("support queue stays off payments, and customer copy does not promise a review");

type Json = Record<string, unknown>;

function leaked(value: unknown, token: string) {
  return JSON.stringify(value).includes(token);
}

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { bigieAdminRouter } = await import("../src/modules/bigie/bigie-admin.routes.js");

  let server: Server | undefined;
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  const previousAcceptedHours = process.env.BIGIE_ACCEPTED_NOT_STARTED_HOURS;
  const previousProgressHours = process.env.BIGIE_IN_PROGRESS_OVERDUE_HOURS;
  const emails = [
    "bigie-stage-e2-support-customer@example.com",
    "bigie-stage-e2-support-helper@example.com",
    "bigie-stage-e2-support-admin@example.com",
    "bigie-stage-e2-support-owner@example.com",
    "bigie-stage-e2-support-stranger@example.com"
  ];

  try {
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    assert.ok(migrations.some((row) => row.migration_name === "20261208160000_bigie_support_review"));
    const table = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname::text AS indexname FROM pg_indexes
      WHERE indexname = 'BigieSupportReview_one_open_per_task_reason'
    `;
    assert.equal(table.length, 1);
    const offerIndex = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname::text AS indexname FROM pg_indexes
      WHERE indexname = 'BigieOffer_one_confirmed_per_task'
    `;
    assert.equal(offerIndex.length, 1);
    check("support review migration is on duts_gig_dev and the confirmed-offer index remains");

    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin/bigie", bigieAdminRouter);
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

    function authHeader(userId: string, roles: Array<"CLIENT" | "ADMIN">, defaultRole: "CLIENT" | "ADMIN" = roles[0] ?? "CLIENT") {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    delete process.env.BIGIE_ENABLED;
    const hidden = await call("/v1/admin/bigie/support-reviews");
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "FEATURE_DISABLED");
    check("flag off hides the support queue");

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });

    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Support Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const helper = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Support Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Support Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const ownerAdmin = await prisma.user.create({
      data: {
        email: emails[3]!,
        fullName: "Support Owner Admin",
        roles: ["CLIENT", "ADMIN"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE"
      }
    });
    const stranger = await prisma.user.create({
      data: { email: emails[4]!, fullName: "Support Stranger", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const helperProfile = await prisma.helperProfile.create({ data: { userId: helper.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } });

    const customerHeader = authHeader(customer.id, ["CLIENT"]);
    const adminHeader = authHeader(admin.id, ["ADMIN"], "ADMIN");
    const ownerHeader = authHeader(ownerAdmin.id, ["CLIENT", "ADMIN"], "CLIENT");
    const strangerHeader = authHeader(stranger.id, ["CLIENT"]);
    const userIds = [customer.id, helper.id, admin.id, ownerAdmin.id, stranger.id];
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, helper.id, ownerAdmin.id, stranger.id].join(",");

    const gigBefore = await prisma.gig.count();
    const orderBefore = await prisma.commerceOrder.count();
    const paymentBefore = await prisma.payment.count();
    const attemptBefore = await prisma.commercePaymentAttempt.count();

    async function seedTask(
      key: string,
      status: "OFFER_ACCEPTED" | "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION" | "COMPLETED",
      ownerId: string,
      amount: number,
      extra: { startedAt?: Date; helperFinishedAt?: Date } = {}
    ) {
      const task = await prisma.bigieTask.create({
        data: {
          customerId: ownerId,
          idempotencyKey: key,
          status,
          category: "ERRAND",
          description: "Collect a sealed parcel from the counter.",
          instructions: `Ask for the parcel. Email ${LEAK_EMAIL}.`,
          privateInstructions: PRIVATE_NOTE,
          contactShareConsent: true,
          contactNumber: PHONE,
          preferredTime: "As soon as possible",
          locationLabel: STREET,
          locationLine: STREET,
          locationArea: "Avondale",
          locationCity: "Harare",
          locationCountry: "ZW",
          confirmedPriceCents: amount,
          confirmedAt: new Date(),
          acceptedHelperId: helper.id,
          startedAt: extra.startedAt,
          helperFinishedAt: extra.helperFinishedAt
        }
      });
      const offer = await prisma.bigieOffer.create({
        data: { taskId: task.id, helperId: helper.id, amountCents: amount, currency: "usd", status: "CONFIRMED" }
      });
      await prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
      await prisma.bigieTranscriptEntry.create({
        data: { taskId: task.id, step: "summary", speaker: "SCRIPT", body: "Request confirmed." }
      });
      return task;
    }

    const waiting = await seedTask("bigie-e2-support-disagree", "AWAITING_CUSTOMER_CONFIRMATION", customer.id, 4100, {
      startedAt: new Date(),
      helperFinishedAt: new Date()
    });
    const disagreed = await call(`/v1/bigie/tasks/${waiting.id}/completion-disagreement`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: `Still outside. Call ${PHONE}.` })
    });
    assert.equal(disagreed.status, 200);
    assert.equal(disagreed.body?.reviewRecorded, true);
    assert.equal(disagreed.body?.message, RECORDED);
    assert.equal((disagreed.body?.task as Json).status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal((disagreed.body?.task as Json).confirmedPriceCents, 4100);
    const firstReview = disagreed.body?.supportReview as Json;
    assert.equal(firstReview.reason, "COMPLETION_DISAGREEMENT");
    assert.equal(firstReview.status, "OPEN");
    const storedDisagree = await prisma.bigieTask.findUniqueOrThrow({ where: { id: waiting.id } });
    assert.equal(storedDisagree.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal(storedDisagree.confirmedPriceCents, 4100);
    assert.equal(storedDisagree.customerConfirmedAt, null);
    const reviewRow = await prisma.bigieSupportReview.findFirstOrThrow({
      where: { taskId: waiting.id, reason: "COMPLETION_DISAGREEMENT", status: "OPEN" }
    });
    assert.equal(reviewRow.id, firstReview.id);
    assert.equal(reviewRow.internalNote, null);
    assert.equal(leaked(reviewRow, PHONE), false);
    assert.equal(leaked(reviewRow, STREET), false);
    assert.equal(leaked(reviewRow, LEAK_EMAIL), false);
    assert.equal(leaked(reviewRow, PRIVATE_NOTE), false);
    const disagreeAgain = await call(`/v1/bigie/tasks/${waiting.id}/completion-disagreement`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: "A different note" })
    });
    assert.equal(disagreeAgain.status, 200);
    assert.equal((disagreeAgain.body?.supportReview as Json).id, reviewRow.id);
    assert.equal(
      await prisma.bigieSupportReview.count({ where: { taskId: waiting.id, reason: "COMPLETION_DISAGREEMENT" } }),
      1
    );
    assert.equal(await prisma.auditLog.count({ where: { entityId: waiting.id, action: "bigie.task.completion_disagreement" } }), 1);
    assert.equal(
      (await prisma.bigieTask.findUniqueOrThrow({ where: { id: waiting.id } })).completionDisagreementNote,
      `Still outside. Call ${PHONE}.`
    );
    check("disagreement creates one open review and does not complete or reprice");

    const noted = await call(`/v1/admin/bigie/support-reviews/${reviewRow.id}`, {
      method: "PATCH",
      headers: adminHeader,
      body: JSON.stringify({ assignToSelf: true, internalNote: "Queue note for this request." })
    });
    assert.equal(noted.status, 200);
    assert.equal((noted.body?.review as Json).assignedAdminId, admin.id);
    assert.equal((noted.body?.review as Json).internalNote, "Queue note for this request.");
    const notedAgain = await call(`/v1/admin/bigie/support-reviews/${reviewRow.id}`, {
      method: "PATCH",
      headers: adminHeader,
      body: JSON.stringify({ assignToSelf: true, internalNote: "Queue note for this request." })
    });
    assert.equal(notedAgain.status, 200);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: waiting.id } }), 1);
    const resolved = await call(`/v1/admin/bigie/support-reviews/${reviewRow.id}/resolve`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ resolutionNote: "Customer can confirm when the parcel arrives." })
    });
    assert.equal(resolved.status, 200);
    assert.equal((resolved.body?.review as Json).status, "RESOLVED");
    assert.equal((resolved.body?.review as Json).resolvedById, admin.id);
    const afterResolve = await prisma.bigieTask.findUniqueOrThrow({ where: { id: waiting.id } });
    assert.equal(afterResolve.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal(afterResolve.confirmedPriceCents, 4100);
    const resolvedAt = (await prisma.bigieSupportReview.findUniqueOrThrow({ where: { id: reviewRow.id } })).resolvedAt;
    const resolvedAgain = await call(`/v1/admin/bigie/support-reviews/${reviewRow.id}/resolve`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ resolutionNote: "A second note that must not replace the first." })
    });
    assert.equal(resolvedAgain.status, 200);
    const resolvedRow = await prisma.bigieSupportReview.findUniqueOrThrow({ where: { id: reviewRow.id } });
    assert.equal(resolvedRow.resolutionNote, "Customer can confirm when the parcel arrives.");
    assert.equal(resolvedRow.resolvedAt?.toISOString(), resolvedAt?.toISOString());
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: waiting.id } }), 1);
    check("assign, note, and resolve reuse the same review and do not close the task");

    const running = await seedTask("bigie-e2-support-cancel", "IN_PROGRESS", customer.id, 6100, { startedAt: new Date() });
    const quiet = await call(`/v1/bigie/tasks/${running.id}`, { headers: customerHeader });
    assert.equal(quiet.status, 200);
    assert.equal(leaked(quiet.body, RECORDED), false);
    assert.equal(leaked(quiet.body, "needs a support review"), false);
    assert.equal(leaked(quiet.body, "DUTS will review"), false);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: running.id } }), 0);
    const lateCancel = await call(`/v1/bigie/tasks/${running.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Please stop." })
    });
    assert.equal(lateCancel.status, 200);
    assert.equal(lateCancel.body?.reviewRecorded, true);
    assert.equal(lateCancel.body?.message, RECORDED);
    assert.equal((lateCancel.body?.task as Json).status, "IN_PROGRESS");
    assert.equal((lateCancel.body?.task as Json).confirmedPriceCents, 6100);
    const cancelReviewId = (lateCancel.body?.supportReview as Json).id;
    const lateAgain = await call(`/v1/bigie/tasks/${running.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Please stop again." })
    });
    assert.equal((lateAgain.body?.supportReview as Json).id, cancelReviewId);
    const stillRunning = await prisma.bigieTask.findUniqueOrThrow({ where: { id: running.id }, include: { offers: true } });
    assert.equal(stillRunning.status, "IN_PROGRESS");
    assert.equal(stillRunning.confirmedPriceCents, 6100);
    assert.equal(stillRunning.cancelledAt, null);
    assert.equal(stillRunning.offers.length, 1);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: running.id, reason: "CANCEL_AFTER_START", status: "OPEN" } }), 1);
    check("cancel after start records one review and leaves the agreed price");

    const awaiting = await seedTask("bigie-e2-support-awaiting-cancel", "AWAITING_CUSTOMER_CONFIRMATION", customer.id, 6200, {
      startedAt: new Date(),
      helperFinishedAt: new Date()
    });
    const awaitingCancel = await call(`/v1/bigie/tasks/${awaiting.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Not what I asked for." })
    });
    assert.equal(awaitingCancel.status, 200);
    assert.equal((awaitingCancel.body?.task as Json).status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal(
      (await prisma.bigieTask.findUniqueOrThrow({ where: { id: awaiting.id } })).confirmedPriceCents,
      6200
    );
    check("cancel while awaiting confirmation records a review and does not cancel");

    const beforeStart = await seedTask("bigie-e2-support-before", "OFFER_ACCEPTED", customer.id, 1500);
    const earlyCancel = await call(`/v1/bigie/tasks/${beforeStart.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Changed my mind before they started." })
    });
    assert.equal(earlyCancel.status, 200);
    assert.equal((earlyCancel.body?.task as Json).status, "CANCELLED");
    assert.equal(leaked(earlyCancel.body, RECORDED), false);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: beforeStart.id } }), 0);
    const finished = await seedTask("bigie-e2-support-finished", "COMPLETED", customer.id, 1600, {
      startedAt: new Date(),
      helperFinishedAt: new Date()
    });
    const finishedCancel = await call(`/v1/bigie/tasks/${finished.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Too late." })
    });
    assert.equal(finishedCancel.status, 409);
    assert.equal(leaked(finishedCancel.body, "review"), false);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: finished.id } }), 0);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: finished.id } })).status, "COMPLETED");
    check("customer copy does not promise a review when no row exists");

    const listed = await call("/v1/admin/bigie/support-reviews?status=OPEN", { headers: adminHeader });
    assert.equal(listed.status, 200);
    assert.equal(leaked(listed.body, STREET), false);
    assert.equal(leaked(listed.body, PHONE), false);
    assert.equal(leaked(listed.body, LEAK_EMAIL), false);
    assert.equal(leaked(listed.body, PRIVATE_NOTE), false);
    const listedReviews = (listed.body?.reviews as Json[]) ?? [];
    const listedCancel = listedReviews.find((review) => review.taskId === running.id);
    assert.equal(listedCancel?.reason, "CANCEL_AFTER_START");
    assert.equal(listedCancel?.status, "OPEN");
    assert.equal(listedCancel?.taskStatus, "IN_PROGRESS");
    assert.equal(listed.body && "locationLine" in (listed.body as object), false);
    const detail = await call(`/v1/admin/bigie/support-reviews/${String(cancelReviewId)}`, { headers: adminHeader });
    assert.equal(detail.status, 200);
    assert.equal((detail.body?.review as Json).taskStatus, "IN_PROGRESS");
    assert.equal((detail.body?.review as Json).reason, "CANCEL_AFTER_START");
    assert.equal(leaked(detail.body, STREET), false);
    assert.equal(leaked(detail.body, PHONE), false);
    assert.equal(leaked(detail.body, LEAK_EMAIL), false);
    assert.equal(leaked(detail.body, PRIVATE_NOTE), false);
    check("admin list and detail keep task status and reason without street, phone, or email");

    const offersBefore = await prisma.bigieOffer.count({ where: { taskId: running.id } });
    const transcriptBefore = await prisma.bigieTranscriptEntry.count({ where: { taskId: running.id } });
    const reviewsBefore = await prisma.bigieSupportReview.count({ where: { taskId: running.id } });
    const forced = await call(`/v1/admin/bigie/tasks/${running.id}/force-cancel`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Stranded helper" })
    });
    assert.equal(forced.status, 200);
    assert.equal(forced.body?.idempotent, false);
    assert.equal((forced.body?.task as Json).status, "CANCELLED");
    assert.equal((forced.body?.task as Json).confirmedPriceCents, 6100);
    assert.equal(leaked(forced.body, STREET), false);
    assert.equal(leaked(forced.body, PHONE), false);
    const forcedRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: running.id } });
    assert.equal(forcedRow.status, "CANCELLED");
    assert.equal(forcedRow.confirmedPriceCents, 6100);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: running.id } }), offersBefore);
    assert.equal(await prisma.bigieTranscriptEntry.count({ where: { taskId: running.id } }), transcriptBefore);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: running.id } }), reviewsBefore);
    const forceAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: running.id, action: "bigie.task.force_cancel" }
    });
    const forceMeta = forceAudit.metadata as Json;
    assert.deepEqual(Object.keys(forceMeta).sort(), ["reason", "status", "taskId"]);
    assert.equal(forceMeta.status, "CANCELLED");
    assert.equal(forceMeta.reason, "Stranded helper");
    assert.equal(leaked(forceMeta, STREET), false);
    assert.equal(leaked(forceMeta, PHONE), false);
    const forcedAgain = await call(`/v1/admin/bigie/tasks/${running.id}/force-cancel`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Stranded helper" })
    });
    assert.equal(forcedAgain.status, 200);
    assert.equal(forcedAgain.body?.idempotent, true);
    const forcedTwice = await prisma.bigieTask.findUniqueOrThrow({ where: { id: running.id } });
    assert.equal(forcedTwice.cancelledAt?.toISOString(), forcedRow.cancelledAt?.toISOString());
    assert.equal(forcedTwice.confirmedPriceCents, 6100);
    assert.equal(await prisma.auditLog.count({ where: { entityId: running.id, action: "bigie.task.force_cancel" } }), 1);
    assert.equal(await prisma.gig.count(), gigBefore);
    assert.equal(await prisma.commerceOrder.count(), orderBefore);
    assert.equal(await prisma.payment.count(), paymentBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptBefore);
    check("force-cancel keeps price, offers, and reviews and writes no payment, gig, or order");

    const owned = await seedTask("bigie-e2-support-owned", "IN_PROGRESS", ownerAdmin.id, 7100, { startedAt: new Date() });
    const selfForce = await call(`/v1/admin/bigie/tasks/${owned.id}/force-cancel`, {
      method: "POST",
      headers: ownerHeader,
      body: JSON.stringify({ reason: "I also have admin" })
    });
    assert.equal(selfForce.status, 403);
    assert.equal(selfForce.body?.code, "SELF_FORCE_CANCEL");
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: owned.id } })).status, "IN_PROGRESS");
    assert.equal(await prisma.auditLog.count({ where: { entityId: owned.id, action: "bigie.task.force_cancel" } }), 0);
    check("task owner with admin cannot force-cancel their own task");

    const strangerList = await call("/v1/admin/bigie/support-reviews", { headers: strangerHeader });
    assert.equal(strangerList.status, 403);
    const strangerForce = await call(`/v1/admin/bigie/tasks/${owned.id}/force-cancel`, {
      method: "POST",
      headers: strangerHeader,
      body: JSON.stringify({ reason: "Not an admin" })
    });
    assert.equal(strangerForce.status, 403);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: owned.id } })).status, "IN_PROGRESS");
    check("non-admin cannot list or force-cancel");

    const active = await seedTask("bigie-e2-support-suspend", "IN_PROGRESS", customer.id, 5100, { startedAt: new Date() });
    const helperBefore = await prisma.user.findUniqueOrThrow({
      where: { id: helper.id },
      include: { workerProfile: { select: { id: true, deliveryEligible: true } } }
    });
    const suspended = await call(`/v1/admin/bigie/helpers/${helperProfile.id}/suspend`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Unavailable" })
    });
    assert.equal(suspended.status, 200);
    assert.equal((suspended.body?.profile as Json).status, "SUSPENDED");
    const suspendedTask = await prisma.bigieTask.findUniqueOrThrow({ where: { id: active.id } });
    assert.equal(suspendedTask.status, "IN_PROGRESS");
    assert.equal(suspendedTask.confirmedPriceCents, 5100);
    assert.equal(suspendedTask.customerConfirmedAt, null);
    assert.equal(
      await prisma.bigieSupportReview.count({ where: { taskId: active.id, reason: "PROVIDER_SUSPENDED", status: "OPEN" } }),
      1
    );
    const helperAfter = await prisma.user.findUniqueOrThrow({
      where: { id: helper.id },
      include: { workerProfile: { select: { id: true, deliveryEligible: true } } }
    });
    assert.deepEqual(helperAfter.roles, helperBefore.roles);
    assert.equal(helperAfter.accountStatus, helperBefore.accountStatus);
    assert.equal(helperAfter.workerProfile?.id ?? null, helperBefore.workerProfile?.id ?? null);
    assert.equal(helperAfter.workerProfile?.deliveryEligible ?? null, helperBefore.workerProfile?.deliveryEligible ?? null);
    check("suspending a helper opens a provider review and does not complete the task");

    process.env.BIGIE_ACCEPTED_NOT_STARTED_HOURS = "720";
    process.env.BIGIE_IN_PROGRESS_OVERDUE_HOURS = "720";
    const old = new Date(Date.now() - 40 * 24 * 60 * 60 * 1000);
    const staleAccepted = await seedTask("bigie-e2-support-stale-accepted", "OFFER_ACCEPTED", customer.id, 1800);
    await prisma.bigieTask.update({ where: { id: staleAccepted.id }, data: { confirmedAt: new Date() } });
    const staleOffer = await prisma.bigieOffer.findFirstOrThrow({ where: { taskId: staleAccepted.id, status: "CONFIRMED" } });
    await prisma.$executeRaw`UPDATE "BigieOffer" SET "updatedAt" = ${old} WHERE "id" = ${staleOffer.id}`;
    const freshAccepted = await seedTask("bigie-e2-support-fresh-accepted", "OFFER_ACCEPTED", customer.id, 1801);
    await prisma.bigieTask.update({ where: { id: freshAccepted.id }, data: { confirmedAt: old } });
    const staleRunning = await seedTask("bigie-e2-support-stale-running", "IN_PROGRESS", customer.id, 1802, { startedAt: old });
    const freshRunning = await seedTask("bigie-e2-support-fresh-running", "IN_PROGRESS", customer.id, 1803, {
      startedAt: new Date(Date.now() - 60 * 60 * 1000)
    });
    const fixtureIds = new Set([staleAccepted.id, freshAccepted.id, staleRunning.id, freshRunning.id, active.id, owned.id]);
    const reviewsBeforeScan = new Set((await prisma.bigieSupportReview.findMany({ select: { id: true } })).map((row) => row.id));
    const scan = await call("/v1/admin/bigie/support-reviews/scan", { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(scan.status, 200);
    assert.ok(Number(scan.body?.opened) >= 2);
    const scanAgain = await call("/v1/admin/bigie/support-reviews/scan", { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(scanAgain.status, 200);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: staleAccepted.id, reason: "ACCEPTED_NOT_STARTED" } }), 1);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: freshAccepted.id, reason: "ACCEPTED_NOT_STARTED" } }), 0);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: staleRunning.id, reason: "IN_PROGRESS_OVERDUE" } }), 1);
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: freshRunning.id, reason: "IN_PROGRESS_OVERDUE" } }), 0);
    assert.equal(scanAgain.body?.opened, 0);
    const createdByScan = await prisma.bigieSupportReview.findMany({
      where: { id: { notIn: [...reviewsBeforeScan] } },
      select: { id: true, taskId: true }
    });
    const stray = createdByScan.filter((row) => !fixtureIds.has(row.taskId));
    if (stray.length) {
      await prisma.auditLog.deleteMany({ where: { entityId: { in: stray.map((row) => row.id) } } });
      await prisma.bigieSupportReview.deleteMany({ where: { id: { in: stray.map((row) => row.id) } } });
    }
    assert.equal(stray.length, 0);
    check("scan opens accepted-not-started and in-progress-overdue once");

    assert.equal(await prisma.gig.count({ where: { clientId: { in: userIds } } }), 0);
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: { in: userIds } } }), 0);
    check("support queue writes no gig, order, or payment for these users");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    if (previousFlag === undefined) delete process.env.BIGIE_ENABLED;
    else process.env.BIGIE_ENABLED = previousFlag;
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    if (previousAcceptedHours === undefined) delete process.env.BIGIE_ACCEPTED_NOT_STARTED_HOURS;
    else process.env.BIGIE_ACCEPTED_NOT_STARTED_HOURS = previousAcceptedHours;
    if (previousProgressHours === undefined) delete process.env.BIGIE_IN_PROGRESS_OVERDUE_HOURS;
    else process.env.BIGIE_IN_PROGRESS_OVERDUE_HOURS = previousProgressHours;

    const { prisma } = await import("../src/config/prisma.js");
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } }).catch(() => []);
    const ids = users.map((user) => user.id);
    if (ids.length) {
      const tasks = await prisma.bigieTask.findMany({ where: { customerId: { in: ids } }, select: { id: true } }).catch(() => []);
      const taskIds = tasks.map((task) => task.id);
      const reviews = taskIds.length
        ? await prisma.bigieSupportReview.findMany({ where: { taskId: { in: taskIds } }, select: { id: true } }).catch(() => [])
        : [];
      const entityIds = [...taskIds, ...reviews.map((review) => review.id)];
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
