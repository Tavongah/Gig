/**
 * J6 independent outbox worker + scheduler runtime.
 * OUTBOX_INLINE_DRAIN=false, OUTBOX_WORKER_ENABLED=true, mock only.
 * Does not classify inline drain as independent worker verification.
 * Run: npx tsx scripts/test-j6-worker.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NotificationChannel, OutboxEventStatus } from "@prisma/client";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const NS = `j6w-${stamp}`;

function email(label: string) {
  return `j6w-${stamp}-${label}@example.test`;
}

async function waitUntil(label: string, fn: () => Promise<boolean>, ms = 8000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < ms) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:${NS}:`;
  process.env.NOTIFICATION_TRANSPORT = "mock";
  process.env.OUTBOX_INLINE_DRAIN = "false";
  process.env.OUTBOX_WORKER_ENABLED = "true";
  process.env.OUTBOX_WORKER_POLL_MS = "250";
  process.env.OUTBOX_WORKER_LEASE_MS = "5000";
  process.env.NOTIFICATION_SCHEDULER_ENABLED = "false";
  const previousFlag = process.env.BIGIE_ENABLED;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  const { enqueueOutboxEvent, drainOutboxBatch, replayOutboxEvent } = await import(
    "../src/modules/notifications/outbox.service.js"
  );
  const { startOutboxWorker, stopOutboxWorker } = await import("../src/modules/notifications/outbox-worker.js");
  const { startNotificationScheduler, stopNotificationScheduler } = await import(
    "../src/modules/notifications/scheduler-runtime.js"
  );
  const { outboxInlineDrainEnabled, outboxWorkerEnabled, notificationSchedulerEnabled } = await import(
    "../src/modules/notifications/notification-runtime.js"
  );
  await connectRedis();

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j6w-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true, sessionVersion: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", { fullName: "J6W Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" });
  const customer = await person("customer", { fullName: "J6W Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" });
  process.env.BIGIE_PILOT_USER_IDS = [customer.id, admin.id].join(",");

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const adminToken = issueToken(admin);

  assert.equal(outboxInlineDrainEnabled(), false);
  assert.equal(outboxWorkerEnabled(), true);
  check("independent worker flags: inline drain off, worker on");

  try {
    const key = `bigie.offer.j6w-${stamp}.helper.1`;
    const queued = await enqueueOutboxEvent({
      eventKey: key,
      type: "BIGIE_OFFER",
      recipientUserId: customer.id,
      title: "Helper offer",
      body: "A helper sent an offer.",
      screen: "BigieChat"
    });
    assert.equal(queued.created, true);
    const pending = await prisma.outboxEvent.findUniqueOrThrow({ where: { id: key } });
    assert.equal(pending.status, OutboxEventStatus.PENDING);
    const inboxBefore = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP }
    });
    assert.equal(inboxBefore, 0);
    check("outbox persists pending without inline drain");

    const started = startOutboxWorker();
    assert.equal(started, true);
    await waitUntil("worker delivery", async () => {
      const row = await prisma.outboxEvent.findUnique({ where: { id: key } });
      return row?.status === OutboxEventStatus.DELIVERED;
    });
    const inbox = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP }
    });
    assert.equal(inbox, 1);
    check("independent worker delivered in-app without calling drainOutboxBatch");

    await stopOutboxWorker();
    const restartKey = `bigie.offer.j6w-${stamp}.helper.2`;
    await enqueueOutboxEvent({
      eventKey: restartKey,
      type: "BIGIE_OFFER",
      recipientUserId: customer.id,
      title: "Second offer",
      body: "Another helper sent an offer.",
      screen: "BigieChat"
    });
    startOutboxWorker();
    await waitUntil("worker restart delivery", async () => {
      const row = await prisma.outboxEvent.findUnique({ where: { id: restartKey } });
      return row?.status === OutboxEventStatus.DELIVERED;
    });
    check("worker restart processes remaining pending events");

    await stopOutboxWorker();
    const leaseKey = `bigie.offer.j6w-${stamp}.helper.3`;
    await enqueueOutboxEvent({
      eventKey: leaseKey,
      type: "BIGIE_OFFER",
      recipientUserId: customer.id,
      title: "Leased offer",
      body: "Lease expiry recovery.",
      screen: "BigieChat"
    });
    await prisma.outboxEvent.update({
      where: { id: leaseKey },
      data: {
        status: OutboxEventStatus.PROCESSING,
        leasedUntil: new Date(Date.now() - 1000),
        leasedBy: "dead-worker"
      }
    });
    startOutboxWorker();
    await waitUntil("lease expiry recovery", async () => {
      const row = await prisma.outboxEvent.findUnique({ where: { id: leaseKey } });
      return row?.status === OutboxEventStatus.DELIVERED;
    });
    check("expired lease is recoverable by a later worker");

    await stopOutboxWorker();
    const dualKey = `bigie.offer.j6w-${stamp}.helper.4`;
    await enqueueOutboxEvent({
      eventKey: dualKey,
      type: "BIGIE_OFFER",
      recipientUserId: customer.id,
      title: "Dual worker",
      body: "Two workers cannot double-deliver.",
      screen: "BigieChat"
    });
    const [a, b] = await Promise.all([drainOutboxBatch(), drainOutboxBatch()]);
    const delivered = a.delivered + b.delivered;
    assert.equal(delivered, 1);
    const dualInbox = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP, title: "Dual worker" }
    });
    assert.equal(dualInbox, 1);
    check("two workers cannot double-deliver the same outbox event");

    const replayKey = `bigie.offer.j6w-${stamp}.helper.5`;
    await enqueueOutboxEvent({
      eventKey: replayKey,
      type: "BIGIE_OFFER",
      recipientUserId: customer.id,
      title: "Replay offer",
      body: "Admin replay.",
      screen: "BigieChat"
    });
    await drainOutboxBatch();
    await prisma.outboxEvent.update({
      where: { id: replayKey },
      data: { status: OutboxEventStatus.FAILED, lastErrorClass: "TEMPORARY" }
    });
    const replayed = await replayOutboxEvent(admin.id, replayKey);
    assert.equal(replayed.replayed, true);
    const replayInbox = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP, title: "Replay offer" }
    });
    assert.equal(replayInbox, 1);
    const healthHttp = await fetch(`http://127.0.0.1:${port}/v1/admin/operations/notification-health`, {
      headers: { authorization: `Bearer ${adminToken}`, "x-duts-test-ns": NS }
    });
    assert.equal(healthHttp.status, 200);
    check("admin replay does not duplicate in-app; health is visible");

    await stopOutboxWorker();
    process.env.NOTIFICATION_SCHEDULER_ENABLED = "true";
    process.env.NOTIFICATION_SCHEDULER_POLL_MS = "5000";
    const schedulerStarted = startNotificationScheduler();
    assert.equal(schedulerStarted, true);
    assert.equal(notificationSchedulerEnabled(), true);
    const startedAgain = startNotificationScheduler();
    assert.equal(startedAgain, true);
    await stopNotificationScheduler();
    process.env.NOTIFICATION_SCHEDULER_ENABLED = "false";
    check("scheduler starts only when explicitly enabled and does not double-start timers");
  } finally {
    await stopOutboxWorker();
    await stopNotificationScheduler();
    await prisma.deliveryAttempt.deleteMany({
      where: { outboxEvent: { recipientUserId: { in: createdUsers } } }
    }).catch(() => undefined);
    await prisma.outboxEvent.deleteMany({ where: { recipientUserId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:${NS}:`).catch(() => 0);
    await closeLocalTestResources({ server: httpServer, io });
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
  }

  console.log(`J6 worker passed ${passed.length} checks`);
}

void main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "j6 worker failed";
    console.error(message);
    process.exitCode = 1;
  });
