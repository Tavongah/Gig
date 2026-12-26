/**
 * Bigie Stage D task progress.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Creates only bigie-stage-d-* users and deletes them. No paid orders, resets, or reseeds.
 *
 * Run: npx tsx scripts/test-bigie-stage-d.ts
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

const SECRET = "22 StageD Secret Close";
const DEST = "8 StageD Drop Road";
const PHONE = "+263770009911";
const LEAK_EMAIL = "staged-leak@example.com";
const LAT = -17.829901;
const LNG = 31.049901;

const lifecycleSource = readFileSync(resolve(here, "../src/modules/bigie/task-lifecycle.service.ts"), "utf8");
const migration = readFileSync(resolve(here, "../prisma/migrations/20261122220000_bigie_task_lifecycle/migration.sql"), "utf8");
for (const banned of ["prisma.gig", "prisma.payment", "prisma.commerceOrder", "prisma.commercePaymentAttempt", "WhatsApp", "GigStatus"]) {
  assert.equal(lifecycleSource.includes(banned), false, banned);
}
assert.equal(migration.includes("ALTER TABLE \"Gig\""), false);
assert.equal(migration.includes("ALTER TABLE \"Payment\""), false);
assert.equal(migration.includes("ALTER TABLE \"CommerceOrder\""), false);
check("lifecycle code stays off gigs, payments, and commerce");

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

  let server: Server | undefined;
  const emails = [
    "bigie-stage-d-customer@example.com",
    "bigie-stage-d-helper@example.com",
    "bigie-stage-d-other-helper@example.com",
    "bigie-stage-d-suspended@example.com",
    "bigie-stage-d-stranger@example.com"
  ];

  try {
    const columns = await prisma.$queryRaw<Array<{ column_name: string }>>`
      SELECT column_name::text AS column_name FROM information_schema.columns
      WHERE table_name = 'BigieTask'
        AND column_name IN (
          'startedAt', 'helperFinishedAt', 'customerConfirmedAt', 'cancelledAt',
          'cancellationReason', 'cancelledByUserId', 'completionDisagreementAt', 'completionDisagreementNote'
        )
    `;
    assert.equal(columns.length, 8);
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    assert.ok(migrations.some((row) => row.migration_name === "20261122220000_bigie_task_lifecycle"));
    check("stage D columns are on duts_gig_dev");

    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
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
      if (text) {
        try {
          body = JSON.parse(text) as Json;
        } catch {
          body = { raw: text };
        }
      }
      return { status: response.status, body };
    }

    function authHeader(userId: string) {
      const token = jwt.sign({ sub: userId, roles: ["CLIENT"], accountStatus: "ACTIVE", defaultRole: "CLIENT" }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    delete process.env.BIGIE_ENABLED;
    const disabled = await call("/v1/bigie/tasks/00000000-0000-4000-8000-000000000001/start", {
      method: "POST",
      body: "{}"
    });
    assert.equal(disabled.status, 404);
    assert.equal(disabled.body?.code, "FEATURE_DISABLED");
    check("flag off hides task progress");

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });

    const customer = await prisma.user.create({
      data: {
        email: emails[0]!,
        fullName: "Chipo Secretname",
        phoneNumber: PHONE,
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE"
      }
    });
    const helper = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Tafadzwa Dube", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const otherHelper = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Rudo Ncube", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const suspended = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Suspended Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const stranger = await prisma.user.create({
      data: { email: emails[4]!, fullName: "Other Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    await prisma.helperProfile.createMany({
      data: [
        { userId: helper.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") },
        { userId: otherHelper.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") },
        { userId: suspended.id, status: "SUSPENDED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") }
      ]
    });

    const customerHeader = authHeader(customer.id);
    const helperHeader = authHeader(helper.id);
    const otherHeader = authHeader(otherHelper.id);
    const suspendedHeader = authHeader(suspended.id);
    const strangerHeader = authHeader(stranger.id);
    const userIds = [customer.id, helper.id, otherHelper.id, suspended.id, stranger.id];
    process.env.BIGIE_PILOT_USER_IDS = userIds.join(",");

    const gigBefore = await prisma.gig.count();
    const orderBefore = await prisma.commerceOrder.count();
    const paymentBefore = await prisma.payment.count();
    const attemptBefore = await prisma.commercePaymentAttempt.count();

    async function audits(taskId: string, action: string) {
      return prisma.auditLog.count({ where: { entity: "BigieTask", entityId: taskId, action } });
    }

    async function seedAccepted(key: string, helperId: string, status: "OFFER_ACCEPTED" | "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION" | "COMPLETED" = "OFFER_ACCEPTED", amount = 1800) {
      const task = await prisma.bigieTask.create({
        data: {
          customerId: customer.id,
          idempotencyKey: key,
          status,
          category: "ERRAND",
          description: "Collect a sealed parcel from the counter.",
          instructions: `Ask for the parcel. Call ${PHONE} or ${LEAK_EMAIL}.`,
          preferredTime: "As soon as possible",
          locationLabel: SECRET,
          locationLine: SECRET,
          locationArea: "Avondale",
          locationCity: "Harare",
          locationCountry: "ZW",
          locationLat: LAT,
          locationLng: LNG,
          destinationLabel: DEST,
          destinationLine: DEST,
          destinationArea: "Borrowdale",
          destinationCity: "Harare",
          destinationCountry: "ZW",
          confirmedPriceCents: amount,
          acceptedHelperId: helperId,
          confirmedAt: new Date(),
          startedAt: status === "OFFER_ACCEPTED" ? null : new Date("2026-11-22T12:00:00.000Z")
        }
      });
      const offer = await prisma.bigieOffer.create({
        data: { taskId: task.id, helperId, amountCents: amount, currency: "usd", status: "CONFIRMED" }
      });
      await prisma.bigieOffer.create({
        data: { taskId: task.id, helperId: otherHelper.id, amountCents: amount + 200, currency: "usd", status: "SUPERSEDED" }
      });
      return prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
    }

    const main = await seedAccepted("bigie-stage-d-main", helper.id);
    const strangerRead = await call(`/v1/bigie/tasks/${main.id}`, { headers: strangerHeader });
    assert.equal(strangerRead.status, 404);
    assert.equal(leaked(strangerRead.body, SECRET), false);
    const customerStart = await call(`/v1/bigie/tasks/${main.id}/start`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(customerStart.status, 404);
    const otherStart = await call(`/v1/bigie/tasks/${main.id}/start`, { method: "POST", headers: otherHeader, body: "{}" });
    assert.equal(otherStart.status, 404);
    assert.equal(leaked(otherStart.body, SECRET), false);
    const forced = await call(`/v1/bigie/tasks/${main.id}/start`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ status: "COMPLETED" })
    });
    assert.equal(forced.status, 200);
    assert.equal((forced.body?.task as Json).status, "IN_PROGRESS");
    assert.notEqual((forced.body?.task as Json).status, "COMPLETED");
    assert.equal(leaked(forced.body, SECRET), true);
    assert.equal(leaked(forced.body, DEST), true);
    assert.equal(leaked(forced.body, PHONE), false);
    assert.equal(leaked(forced.body, LEAK_EMAIL), false);
    assert.equal(leaked(forced.body, "Secretname"), false);
    assert.equal(leaked(forced.body, customer.email), false);
    const started = await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } });
    assert.equal(started.status, "IN_PROGRESS");
    assert.ok(started.startedAt);
    assert.equal(await audits(main.id, "bigie.task.start"), 1);
    const startAudit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: main.id, action: "bigie.task.start" } });
    assert.deepEqual(Object.keys(startAudit.metadata as Json).sort(), ["status", "taskId"]);
    assert.equal(leaked(startAudit.metadata, SECRET), false);
    assert.equal(leaked(startAudit.metadata, PHONE), false);
    assert.equal(leaked(startAudit.metadata, LEAK_EMAIL), false);

    const startAgain = await call(`/v1/bigie/tasks/${main.id}/start`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(startAgain.status, 200);
    assert.equal((startAgain.body?.task as Json).status, "IN_PROGRESS");
    assert.equal(await audits(main.id, "bigie.task.start"), 1);

    const earlyFinish = await call(`/v1/bigie/tasks/${(await seedAccepted("bigie-stage-d-early-finish", helper.id)).id}/finish`, {
      method: "POST",
      headers: helperHeader,
      body: "{}"
    });
    assert.equal(earlyFinish.status, 409);
    assert.equal(earlyFinish.body?.code, "INVALID_STATUS_TRANSITION");

    const helperComplete = await call(`/v1/bigie/tasks/${main.id}/confirm-completion`, {
      method: "POST",
      headers: helperHeader,
      body: "{}"
    });
    assert.equal(helperComplete.status, 404);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } })).status, "IN_PROGRESS");

    const finish = await call(`/v1/bigie/tasks/${main.id}/finish`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(finish.status, 200);
    assert.equal((finish.body?.task as Json).status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.notEqual((finish.body?.task as Json).status, "COMPLETED");
    const finished = await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } });
    assert.equal(finished.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.ok(finished.helperFinishedAt);
    assert.equal(finished.customerConfirmedAt, null);
    assert.equal(await audits(main.id, "bigie.task.finish"), 1);
    const finishAgain = await call(`/v1/bigie/tasks/${main.id}/finish`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(finishAgain.status, 200);
    assert.equal(await audits(main.id, "bigie.task.finish"), 1);

    const tooSoon = await call(`/v1/bigie/tasks/${main.id}/start`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(tooSoon.status, 409);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } })).status, "AWAITING_CUSTOMER_CONFIRMATION");

    const ownerComplete = await call(`/v1/bigie/tasks/${main.id}/confirm-completion`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(ownerComplete.status, 200);
    assert.equal((ownerComplete.body?.task as Json).status, "COMPLETED");
    const completed = await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } });
    assert.equal(completed.status, "COMPLETED");
    assert.ok(completed.customerConfirmedAt);
    assert.equal(await audits(main.id, "bigie.task.complete"), 1);
    const completeAgain = await call(`/v1/bigie/tasks/${main.id}/confirm-completion`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(completeAgain.status, 200);
    assert.equal(await audits(main.id, "bigie.task.complete"), 1);
    const completeAudit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: main.id, action: "bigie.task.complete" } });
    assert.equal(leaked(completeAudit.metadata, SECRET), false);
    assert.equal(leaked(completeAudit.metadata, PHONE), false);
    check("valid lifecycle, helper cannot complete, and repeats do not duplicate audits");

    const hiddenJob = await call(`/v1/bigie/helpers/jobs/${main.id}`, { headers: otherHeader });
    assert.equal(hiddenJob.status, 200);
    assert.equal((hiddenJob.body?.job as Json).availability, "unavailable");
    assert.equal(leaked(hiddenJob.body, SECRET), false);
    assert.equal(leaked(hiddenJob.body, DEST), false);
    assert.equal(leaked(hiddenJob.body, String(LAT)), false);
    assert.equal(Object.prototype.hasOwnProperty.call(hiddenJob.body?.job, "location"), false);
    const openList = await call("/v1/bigie/helpers/jobs?limit=50", { headers: otherHeader });
    assert.equal(((openList.body?.jobs as Json[]) ?? []).some((job) => job.id === main.id), false);
    check("unselected helper still gets no street");

    const race = await seedAccepted("bigie-stage-d-race-start", helper.id);
    const [raceA, raceB] = await Promise.all([
      call(`/v1/bigie/tasks/${race.id}/start`, { method: "POST", headers: helperHeader, body: "{}" }),
      call(`/v1/bigie/tasks/${race.id}/start`, { method: "POST", headers: helperHeader, body: "{}" })
    ]);
    assert.equal(raceA.status, 200);
    assert.equal(raceB.status, 200);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: race.id } })).status, "IN_PROGRESS");
    assert.equal(await audits(race.id, "bigie.task.start"), 1);

    const raceDone = await seedAccepted("bigie-stage-d-race-complete", helper.id, "AWAITING_CUSTOMER_CONFIRMATION");
    const [doneA, doneB] = await Promise.all([
      call(`/v1/bigie/tasks/${raceDone.id}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" }),
      call(`/v1/bigie/tasks/${raceDone.id}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" })
    ]);
    assert.equal(doneA.status, 200);
    assert.equal(doneB.status, 200);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: raceDone.id } })).status, "COMPLETED");
    assert.equal(await audits(raceDone.id, "bigie.task.complete"), 1);
    check("concurrent start and complete each advance once");

    const suspendedTask = await seedAccepted("bigie-stage-d-suspended", suspended.id);
    await prisma.helperProfile.update({ where: { userId: suspended.id }, data: { status: "SUSPENDED" } });
    const deniedStart = await call(`/v1/bigie/tasks/${suspendedTask.id}/start`, {
      method: "POST",
      headers: suspendedHeader,
      body: "{}"
    });
    assert.equal(deniedStart.status, 403);
    assert.equal(deniedStart.body?.code, "HELPER_SUSPENDED");
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: suspendedTask.id } })).status, "OFFER_ACCEPTED");
    assert.equal(await audits(suspendedTask.id, "bigie.task.start"), 0);
    await prisma.helperProfile.update({ where: { userId: suspended.id }, data: { status: "APPROVED" } });
    const resumed = await call(`/v1/bigie/tasks/${suspendedTask.id}/start`, { method: "POST", headers: suspendedHeader, body: "{}" });
    assert.equal(resumed.status, 200);
    await prisma.helperProfile.update({ where: { userId: suspended.id }, data: { status: "SUSPENDED" } });
    const deniedFinish = await call(`/v1/bigie/tasks/${suspendedTask.id}/finish`, {
      method: "POST",
      headers: suspendedHeader,
      body: "{}"
    });
    assert.equal(deniedFinish.status, 403);
    assert.equal(deniedFinish.body?.code, "HELPER_SUSPENDED");
    const held = await prisma.bigieTask.findUniqueOrThrow({ where: { id: suspendedTask.id } });
    assert.equal(held.status, "IN_PROGRESS");
    assert.equal(held.helperFinishedAt, null);
    assert.equal(await audits(suspendedTask.id, "bigie.task.finish"), 0);
    check("suspended helper cannot start or finish and the task stays put");

    const cancelTask = await seedAccepted("bigie-stage-d-cancel", helper.id, "OFFER_ACCEPTED", 2500);
    const emptyCancel = await call(`/v1/bigie/tasks/${cancelTask.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.notEqual(emptyCancel.status, 200);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: cancelTask.id } })).status, "OFFER_ACCEPTED");
    const cancelled = await call(`/v1/bigie/tasks/${cancelTask.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Plans changed before anyone started." })
    });
    assert.equal(cancelled.status, 200);
    assert.equal((cancelled.body?.task as Json).status, "CANCELLED");
    const storedCancel = await prisma.bigieTask.findUniqueOrThrow({ where: { id: cancelTask.id }, include: { offers: true } });
    assert.equal(storedCancel.status, "CANCELLED");
    assert.equal(storedCancel.confirmedPriceCents, 2500);
    assert.equal(storedCancel.acceptedOfferId != null, true);
    assert.ok(storedCancel.cancelledAt);
    assert.equal(storedCancel.cancelledByUserId, customer.id);
    assert.equal(storedCancel.offers.find((offer) => offer.status === "CONFIRMED")?.amountCents, 2500);
    assert.equal(storedCancel.offers.find((offer) => offer.status === "SUPERSEDED")?.amountCents, 2700);
    assert.equal(await audits(cancelTask.id, "bigie.task.cancel"), 1);
    const cancelAgain = await call(`/v1/bigie/tasks/${cancelTask.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Plans changed before anyone started." })
    });
    assert.equal(cancelAgain.status, 200);
    assert.equal(await audits(cancelTask.id, "bigie.task.cancel"), 1);
    const helperSeen = await call("/v1/bigie/helpers/accepted", { headers: helperHeader });
    const seen = ((helperSeen.body?.tasks as Json[]) ?? []).find((task) => task.id === cancelTask.id);
    assert.ok(seen);
    assert.equal(seen?.status, "CANCELLED");
    assert.equal(leaked(seen, SECRET), false);
    assert.equal(leaked(seen, DEST), false);
    assert.equal(leaked(seen, String(LAT)), false);
    assert.equal(seen?.area, "Avondale");
    assert.equal(seen?.city, "Harare");
    assert.equal(leaked(seen, PHONE), false);
    assert.equal(leaked(seen, LEAK_EMAIL), false);
    const otherSeen = await call("/v1/bigie/helpers/accepted", { headers: otherHeader });
    assert.equal(((otherSeen.body?.tasks as Json[]) ?? []).some((task) => task.id === cancelTask.id), false);
    assert.equal(leaked(otherSeen.body, SECRET), false);
    const lateOffer = await call(`/v1/bigie/tasks/${cancelTask.id}/offers`, {
      method: "POST",
      headers: otherHeader,
      body: JSON.stringify({ amountCents: 3000, currency: "usd" })
    });
    assert.equal(lateOffer.status, 409);
    assert.equal(lateOffer.body?.code, "TASK_NOT_OPEN");
    const draft = await prisma.bigieTask.create({
      data: { customerId: customer.id, idempotencyKey: "bigie-stage-d-draft", status: "DRAFT", locationCountry: "ZW" }
    });
    const draftCancel = await call(`/v1/bigie/tasks/${draft.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Never mind." })
    });
    assert.equal(draftCancel.status, 200);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: draft.id } })).status, "CANCELLED");
    const open = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: "bigie-stage-d-open",
        status: "OPEN_FOR_OFFERS",
        category: "ERRAND",
        description: "Collect a sealed parcel from the counter.",
        locationLabel: "Open StageD Lane",
        locationCountry: "ZW"
      }
    });
    await prisma.bigieOffer.create({
      data: { taskId: open.id, helperId: helper.id, amountCents: 900, currency: "usd", status: "PROPOSED" }
    });
    const openCancel = await call(`/v1/bigie/tasks/${open.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Closing it before a helper starts." })
    });
    assert.equal(openCancel.status, 200);
    assert.equal((await prisma.bigieOffer.findFirstOrThrow({ where: { taskId: open.id } })).status, "PROPOSED");
    check("cancel before start keeps offer history and blocks new offers");

    const running = await seedAccepted("bigie-stage-d-running", helper.id);
    await call(`/v1/bigie/tasks/${running.id}/start`, { method: "POST", headers: helperHeader, body: "{}" });
    const lateCancel = await call(`/v1/bigie/tasks/${running.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Too late." })
    });
    assert.equal(lateCancel.status, 200);
    assert.equal(lateCancel.body?.reviewRecorded, true);
    assert.equal((lateCancel.body?.supportReview as Json).reason, "CANCEL_AFTER_START");
    assert.equal((lateCancel.body?.supportReview as Json).status, "OPEN");
    assert.equal((lateCancel.body?.task as Json).status, "IN_PROGRESS");
    assert.equal(leaked(lateCancel.body, "fee"), false);
    const stillRunning = await prisma.bigieTask.findUniqueOrThrow({ where: { id: running.id } });
    assert.equal(stillRunning.status, "IN_PROGRESS");
    assert.equal(stillRunning.cancelledAt, null);
    assert.equal(stillRunning.confirmedPriceCents, 1800);
    assert.equal(await audits(running.id, "bigie.task.cancel"), 0);
    assert.equal(
      await prisma.bigieSupportReview.count({ where: { taskId: running.id, reason: "CANCEL_AFTER_START", status: "OPEN" } }),
      1
    );
    check("cancel after start records one review and the status stays");

    const waiting = await seedAccepted("bigie-stage-d-disagree", helper.id, "AWAITING_CUSTOMER_CONFIRMATION");
    const helperDisagree = await call(`/v1/bigie/tasks/${waiting.id}/completion-disagreement`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ note: `call ${PHONE}` })
    });
    assert.equal(helperDisagree.status, 404);
    const disagreed = await call(`/v1/bigie/tasks/${waiting.id}/completion-disagreement`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: `Still outside. Call ${PHONE}.` })
    });
    assert.equal(disagreed.status, 200);
    assert.equal((disagreed.body?.task as Json).status, "AWAITING_CUSTOMER_CONFIRMATION");
    const disagreedRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: waiting.id } });
    assert.equal(disagreedRow.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.ok(disagreedRow.completionDisagreementAt);
    assert.equal(disagreedRow.customerConfirmedAt, null);
    assert.equal(await audits(waiting.id, "bigie.task.completion_disagreement"), 1);
    assert.equal(await audits(waiting.id, "bigie.task.complete"), 0);
    const disagreeAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: waiting.id, action: "bigie.task.completion_disagreement" }
    });
    assert.equal(leaked(disagreeAudit.metadata, PHONE), false);
    assert.equal(leaked(disagreeAudit.metadata, SECRET), false);
    const disagreeAgain = await call(`/v1/bigie/tasks/${waiting.id}/completion-disagreement`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: "A different note" })
    });
    assert.equal(disagreeAgain.status, 200);
    assert.equal((disagreeAgain.body?.task as Json).status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal(await audits(waiting.id, "bigie.task.completion_disagreement"), 1);
    assert.equal(
      (await prisma.bigieTask.findUniqueOrThrow({ where: { id: waiting.id } })).completionDisagreementNote,
      `Still outside. Call ${PHONE}.`
    );
    check("disagreement stays awaiting, does not complete, and does not write a second audit");

    assert.equal(await prisma.gig.count(), gigBefore);
    assert.equal(await prisma.commerceOrder.count(), orderBefore);
    assert.equal(await prisma.payment.count(), paymentBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptBefore);
    assert.equal(await prisma.gig.count({ where: { clientId: { in: userIds } } }), 0);
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: { in: userIds } } }), 0);
    check("stage D writes no gig, order, or payment");

    delete process.env.BIGIE_ENABLED;
    const hidden = await call(`/v1/bigie/helpers/accepted`, { headers: helperHeader });
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "FEATURE_DISABLED");
    check("flag off hides accepted tasks again");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } }).catch(() => []);
    const ids = users.map((user) => user.id);
    if (ids.length) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => undefined);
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
