/**
 * Stage J3 Bigie cancel-after-start, disagreement, and participant status.
 * Synthetic rows on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-j3-lifecycle.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));
const STREET = "99 J3 Secret Lane";
const PHONE = "+263770009931";
const INTERNAL = "ops-only-internal-note";

function email(label: string) {
  return `j3-${stamp}-${label}@example.test`;
}

function leaked(value: unknown, needle: string): boolean {
  return JSON.stringify(value).includes(needle);
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j3-${stamp}:`;
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  const migrations = readdirSync(resolve(here, "../prisma/migrations")).filter((name) =>
    existsSync(resolve(here, "../prisma/migrations", name, "migration.sql"))
  );
  assert.equal(migrations.includes("20261210210000_authenticated_shopping_cart"), true);
  assert.equal(migrations.some((name) => name.toLowerCase().includes("j3")), false);
  const supportSource = readFileSync(resolve(here, "../src/modules/bigie/support-review.service.ts"), "utf8");
  const lifecycleSource = readFileSync(resolve(here, "../src/modules/bigie/task-lifecycle.service.ts"), "utf8");
  for (const banned of ["prisma.payment", "prisma.gig", "prisma.commerceOrder"]) {
    assert.equal(supportSource.includes(banned), false, banned);
    assert.equal(lifecycleSource.includes(banned), false, banned);
  }
  check("no J3 migration and support/lifecycle stay off payments");

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j3-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", {
    fullName: "J3 Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const customer = await person("customer", {
    fullName: "J3 Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const stranger = await person("stranger", {
    fullName: "J3 Stranger",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const helper = await person("helper", {
    fullName: "J3 Walker Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const otherHelper = await person("other-helper", {
    fullName: "J3 Other Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
  await prisma.bigieTransportProfile.create({
    data: {
      userId: helper.id,
      helperProfileId: helperProfile.id,
      method: "WALKER",
      status: "APPROVED"
    }
  });

  process.env.BIGIE_PILOT_USER_IDS = [customer.id, stranger.id, helper.id, otherHelper.id].join(",");

  async function seedTask(
    key: string,
    status: "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION" | "OFFER_ACCEPTED" | "COMPLETED",
    helperId: string,
    amount: number
  ) {
    const task = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j3-${stamp}-${key}`,
        status,
        category: "ERRAND",
        description: "Synthetic J3 task",
        publicDescription: "Collect a sealed parcel",
        privateInstructions: "gate 12",
        contactNumber: PHONE,
        locationLine: STREET,
        locationCity: "Harare",
        confirmedPriceCents: amount,
        confirmedAt: new Date(),
        acceptedHelperId: helperId,
        acceptedTransportMethod: "WALKER",
        startedAt: status === "OFFER_ACCEPTED" ? null : new Date(),
        helperFinishedAt:
          status === "AWAITING_CUSTOMER_CONFIRMATION" || status === "COMPLETED" ? new Date() : null,
        customerConfirmedAt: status === "COMPLETED" ? new Date() : null
      }
    });
    const offer = await prisma.bigieOffer.create({
      data: {
        taskId: task.id,
        helperId,
        amountCents: amount,
        currency: "usd",
        status: "CONFIRMED",
        transportMethod: "WALKER",
        kind: "MATCH",
        revision: 1
      }
    });
    await prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
    return task;
  }

  const running = await seedTask("running", "IN_PROGRESS", helper.id, 2400);
  const awaiting = await seedTask("awaiting", "AWAITING_CUSTOMER_CONFIRMATION", helper.id, 2600);
  const forceTask = await seedTask("force", "IN_PROGRESS", helper.id, 2200);
  const beforeStart = await seedTask("before", "OFFER_ACCEPTED", helper.id, 1500);
  const finished = await seedTask("finished", "COMPLETED", helper.id, 1800);

  const ordersBefore = await prisma.commerceOrder.count();
  const paymentsBefore = await prisma.payment.count();
  const gigsBefore = await prisma.gig.count();

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const ns = `j3-${stamp}`;
  const customerToken = issueToken(customer);
  const helperToken = issueToken(helper);
  const otherHelperToken = issueToken(otherHelper);
  const strangerToken = issueToken(stranger);
  const adminToken = issueToken(admin);

  async function call(path: string, init: RequestInit = {}, auth?: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    if (auth) headers.set("authorization", `Bearer ${auth}`);
    headers.set("x-duts-test-ns", ns);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body };
  }

  try {
    const guest = await call(`/v1/bigie/tasks/${running.id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: "Need to stop." })
    });
    assert.equal(guest.status, 401);
    const otherCancel = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Need to stop." }) },
      strangerToken
    );
    assert.equal(otherCancel.status, 404);
    const helperCancel = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Need to stop." }) },
      helperToken
    );
    assert.equal(helperCancel.status, 404);
    check("only the task owner can request cancel-after-start");

    const first = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Need to stop after start." }) },
      customerToken
    );
    assert.equal(first.status, 200);
    assert.equal(first.body?.reviewRecorded, true);
    assert.equal((first.body?.supportReview as { reason: string }).reason, "CANCEL_AFTER_START");
    assert.equal((first.body?.supportReview as { status: string }).status, "OPEN");
    assert.equal((first.body?.task as { status: string }).status, "IN_PROGRESS");
    assert.equal((first.body?.task as { confirmedPriceCents: number }).confirmedPriceCents, 2400);
    assert.equal(leaked(first.body, INTERNAL), false);
    assert.equal(leaked(first.body, "internalNote"), false);
    const firstId = (first.body?.supportReview as { id: string }).id;
    const retry = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "A different later reason." }) },
      customerToken
    );
    assert.equal(retry.status, 200);
    assert.equal((retry.body?.supportReview as { id: string }).id, firstId);
    const still = await prisma.bigieTask.findUniqueOrThrow({ where: { id: running.id } });
    assert.equal(still.status, "IN_PROGRESS");
    assert.equal(still.cancelledAt, null);
    assert.equal(still.cancellationReason, null);
    assert.equal(still.confirmedPriceCents, 2400);
    assert.equal(still.acceptedTransportMethod, "WALKER");
    assert.equal(
      await prisma.bigieSupportReview.count({
        where: { taskId: running.id, reason: "CANCEL_AFTER_START", status: "OPEN" }
      }),
      1
    );
    check("cancel after start opens one CANCEL_AFTER_START review without cancelling");

    const owned = await call(`/v1/bigie/tasks/${running.id}`, {}, customerToken);
    assert.equal(owned.status, 200);
    const reviews = ((owned.body?.task as { supportReviews?: Array<{ reason: string; status: string }> }).supportReviews) ?? [];
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0]?.reason, "CANCEL_AFTER_START");
    assert.equal(reviews[0]?.status, "OPEN");
    assert.equal(leaked(owned.body, INTERNAL), false);
    assert.equal(leaked(owned.body, "internalNote"), false);
    assert.equal(leaked(owned.body, "resolutionNote"), false);
    check("customer sees open status without internal notes");

    const helperSeen = await call(`/v1/bigie/helpers/jobs/${running.id}`, {}, helperToken);
    assert.equal(helperSeen.status, 200);
    const helperReviews =
      ((helperSeen.body?.job as { supportReviews?: Array<{ reason: string }> }).supportReviews) ?? [];
    assert.equal(helperReviews.some((row) => row.reason === "CANCEL_AFTER_START"), true);
    assert.equal(leaked(helperSeen.body, INTERNAL), false);
    const outsider = await call(`/v1/bigie/helpers/jobs/${running.id}`, {}, otherHelperToken);
    assert.equal(outsider.status, 200);
    assert.equal((outsider.body?.job as { availability?: string }).availability, "unavailable");
    check("accepted Walker helper sees status; unrelated helper does not");

    const listed = await call("/v1/admin/bigie/support-reviews?status=OPEN&reason=CANCEL_AFTER_START", {}, adminToken);
    assert.equal(listed.status, 200);
    const listedRow = ((listed.body?.reviews as Array<{ taskId: string; openedByParticipant?: boolean }>) ?? []).find(
      (row) => row.taskId === running.id
    );
    assert.ok(listedRow);
    assert.equal(listedRow?.openedByParticipant, true);
    const detail = await call(`/v1/admin/bigie/support-reviews/${firstId}`, {}, adminToken);
    assert.equal(detail.status, 200);
    assert.equal((detail.body?.review as { participantNote?: string }).participantNote, "Need to stop after start.");
    assert.equal((detail.body?.review as { taskStatus?: string }).taskStatus, "IN_PROGRESS");
    check("participant cancel appears in J2 support queue with original explanation");

    const note = await call(
      `/v1/admin/bigie/support-reviews/${firstId}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          assignToSelf: true,
          internalNote: INTERNAL,
          expectedUpdatedAt: (detail.body?.review as { expectedUpdatedAt: string }).expectedUpdatedAt
        })
      },
      adminToken
    );
    assert.equal(note.status, 200);
    const afterNote = await call(`/v1/bigie/tasks/${running.id}`, {}, customerToken);
    assert.equal(leaked(afterNote.body, INTERNAL), false);
    const helperAfterNote = await call(`/v1/bigie/helpers/jobs/${running.id}`, {}, helperToken);
    assert.equal(leaked(helperAfterNote.body, INTERNAL), false);
    check("internal notes stay off participant payloads");

    const helperDisagree = await call(
      `/v1/bigie/tasks/${awaiting.id}/completion-disagreement`,
      { method: "POST", body: JSON.stringify({ note: "Still outside" }) },
      helperToken
    );
    assert.equal(helperDisagree.status, 404);
    const disagreed = await call(
      `/v1/bigie/tasks/${awaiting.id}/completion-disagreement`,
      { method: "POST", body: JSON.stringify({ note: "It's not finished." }) },
      customerToken
    );
    assert.equal(disagreed.status, 200);
    assert.equal((disagreed.body?.task as { status: string }).status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal((disagreed.body?.supportReview as { reason: string }).reason, "COMPLETION_DISAGREEMENT");
    const awaitingRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: awaiting.id } });
    assert.equal(awaitingRow.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal(awaitingRow.customerConfirmedAt, null);
    assert.equal(awaitingRow.confirmedPriceCents, 2600);
    assert.equal(awaitingRow.acceptedTransportMethod, "WALKER");
    const disagreeAgain = await call(
      `/v1/bigie/tasks/${awaiting.id}/completion-disagreement`,
      { method: "POST", body: JSON.stringify({ note: "Changed note" }) },
      customerToken
    );
    assert.equal(
      (disagreeAgain.body?.supportReview as { id: string }).id,
      (disagreed.body?.supportReview as { id: string }).id
    );
    check("completion disagreement does not fabricate confirmation");

    const disagreeId = (disagreed.body?.supportReview as { id: string }).id;
    const beforeResolve = await prisma.bigieTask.findUniqueOrThrow({ where: { id: awaiting.id } });
    const resolveDetail = await call(`/v1/admin/bigie/support-reviews/${disagreeId}`, {}, adminToken);
    const resolved = await call(
      `/v1/admin/bigie/support-reviews/${disagreeId}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({
          resolutionNote: "Spoke with both parties.",
          expectedUpdatedAt: (resolveDetail.body?.review as { expectedUpdatedAt: string }).expectedUpdatedAt
        })
      },
      adminToken
    );
    assert.equal(resolved.status, 200);
    const afterResolve = await prisma.bigieTask.findUniqueOrThrow({ where: { id: awaiting.id } });
    assert.equal(afterResolve.status, beforeResolve.status);
    assert.equal(afterResolve.confirmedPriceCents, beforeResolve.confirmedPriceCents);
    assert.equal(afterResolve.acceptedTransportMethod, beforeResolve.acceptedTransportMethod);
    assert.equal(afterResolve.customerConfirmedAt, null);
    const customerAfterResolve = await call(`/v1/bigie/tasks/${awaiting.id}`, {}, customerToken);
    assert.equal(leaked(customerAfterResolve.body, "Spoke with both parties."), false);
    const resolvedReview = (
      (customerAfterResolve.body?.task as { supportReviews: Array<{ reason: string; status: string }> }).supportReviews
    ).find((row) => row.reason === "COMPLETION_DISAGREEMENT");
    assert.equal(resolvedReview?.status, "RESOLVED");
    check("resolving a review does not complete, cancel, or expose resolution text");

    const early = await call(
      `/v1/bigie/tasks/${beforeStart.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Changed my mind before start." }) },
      customerToken
    );
    assert.equal(early.status, 200);
    assert.equal((early.body?.task as { status: string }).status, "CANCELLED");
    assert.equal(await prisma.bigieSupportReview.count({ where: { taskId: beforeStart.id } }), 0);
    const lateFinished = await call(
      `/v1/bigie/tasks/${finished.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Too late." }) },
      customerToken
    );
    assert.equal(lateFinished.status, 409);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: finished.id } })).status, "COMPLETED");
    check("before-start cancel still cancels; completed history is not reopened");

    const partyTask = await seedTask("party-admin", "IN_PROGRESS", admin.id, 1900);
    const partyReview = await prisma.bigieSupportReview.create({
      data: {
        taskId: partyTask.id,
        reason: "CANCEL_AFTER_START",
        status: "OPEN",
        openedByUserId: customer.id
      }
    });
    const partyDetail = await call(`/v1/admin/bigie/support-reviews/${partyReview.id}`, {}, adminToken);
    const partyAdmin = await call(
      `/v1/admin/bigie/support-reviews/${partyReview.id}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({
          resolutionNote: "Should not work.",
          expectedUpdatedAt: (partyDetail.body?.review as { expectedUpdatedAt: string }).expectedUpdatedAt
        })
      },
      adminToken
    );
    assert.equal(partyAdmin.status, 403);
    assert.equal(partyAdmin.body?.code, "SELF_APPROVAL");
    check("admin who is a party cannot resolve the participant complaint");

    const taskDetail = await call(`/v1/admin/bigie/tasks/${forceTask.id}`, {}, adminToken);
    const forced = await call(
      `/v1/admin/bigie/tasks/${forceTask.id}/force-cancel`,
      {
        method: "POST",
        body: JSON.stringify({
          reason: "Stranded after start.",
          expectedUpdatedAt: ((taskDetail.body as { task: { expectedUpdatedAt: string } }).task).expectedUpdatedAt
        })
      },
      adminToken
    );
    assert.equal(forced.status, 200);
    assert.equal((forced.body?.task as { status: string }).status, "CANCELLED");
    assert.equal((forced.body?.task as { confirmedPriceCents: number }).confirmedPriceCents, 2200);
    assert.ok(String(forced.body?.notice ?? "").toLowerCase().includes("refund"));
    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.gig.count(), gigsBefore);
    check("force-cancel keeps price and creates no payments, gigs, or orders");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.bigieSupportReview.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    });
    await prisma.bigieOffer.deleteMany({
      where: { OR: [{ helperId: { in: createdUsers } }, { task: { customerId: { in: createdUsers } } }] }
    });
    await prisma.bigieTranscriptEntry
      .deleteMany({ where: { task: { customerId: { in: createdUsers } } } })
      .catch(() => undefined);
    await prisma.bigieTask.deleteMany({
      where: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] }
    });
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j3-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J3 lifecycle passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j3 lifecycle failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
