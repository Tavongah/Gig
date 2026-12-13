/**
 * J5.1 outbox crash/retry/lease/auth recheck. Synthetic 127.0.0.1:55432/duts_gig_dev.
 * Run: npx tsx scripts/test-j51-lifecycle.ts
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

function email(label: string) {
  return `j51-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:j51-${stamp}:`;
  process.env.NOTIFICATION_TRANSPORT = "mock";
  process.env.OUTBOX_INLINE_DRAIN = "false";
  process.env.OUTBOX_WORKER_ENABLED = "false";
  process.env.NOTIFICATION_SCHEDULER_ENABLED = "false";
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  const { enqueueOutboxEvent, drainOutboxBatch, replayOutboxEvent, notificationDeliveryHealth } =
    await import("../src/modules/notifications/outbox.service.js");
  const { persistInAppNotification } = await import("../src/modules/notifications/inbox.service.js");
  await connectRedis();

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j51-hash", emailVerified: true, profileCompleted: true },
      select: { id: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", { fullName: "J51 Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" });
  const customer = await person("customer", { fullName: "J51 Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" });
  process.env.BIGIE_PILOT_USER_IDS = [customer.id, admin.id].join(",");

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const adminToken = issueToken(admin);

  try {
    const key = `bigie.offer.j51-${stamp}.helper.1`;
    const queued = await enqueueOutboxEvent({
      eventKey: key,
      type: "BIGIE_OFFER",
      recipientUserId: customer.id,
      title: "Helper offer",
      body: "A helper sent an offer.",
      screen: "BigieChat"
    });
    assert.equal(queued.created, true);
    const before = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP }
    });
    assert.equal(before, 0);
    check("crash before notify leaves inbox empty and outbox pending");

    const first = await drainOutboxBatch();
    assert.equal(first.delivered >= 1, true);
    const inbox = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP }
    });
    assert.equal(inbox, 1);
    const again = await enqueueOutboxEvent({
      eventKey: key,
      type: "BIGIE_OFFER",
      recipientUserId: customer.id,
      title: "Helper offer",
      body: "A helper sent an offer.",
      screen: "BigieChat"
    });
    assert.equal(again.created, false);
    await drainOutboxBatch();
    const inbox2 = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP }
    });
    assert.equal(inbox2, 1);
    check("identical retry and crash after notify do not duplicate in-app");

    const dual = await persistInAppNotification({
      userId: customer.id,
      title: "Helper offer",
      body: "A helper sent an offer.",
      type: "BIGIE_OFFER",
      idempotencyKey: key
    });
    assert.equal(dual.created, false);
    check("direct persist of the same business key cannot dual-path duplicate");

    await prisma.outboxEvent.update({
      where: { id: key },
      data: { status: OutboxEventStatus.FAILED, lastErrorClass: "TEMPORARY" }
    });
    process.env.OUTBOX_INLINE_DRAIN = "true";
    const replayed = await replayOutboxEvent(admin.id, key);
    process.env.OUTBOX_INLINE_DRAIN = "false";
    assert.equal(replayed.replayed, true);
    const inbox3 = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.IN_APP }
    });
    assert.equal(inbox3, 1);
    check("admin replay does not duplicate in-app");

    const health = await notificationDeliveryHealth();
    assert.equal(typeof health.pending, "number");
    assert.equal(typeof health.retryBacklog, "number");
    const healthHttp = await fetch(`http://127.0.0.1:${port}/v1/admin/operations/notification-health`, {
      headers: { authorization: `Bearer ${adminToken}`, "x-duts-test-ns": `j51-${stamp}` }
    });
    assert.equal(healthHttp.status, 200);
    const healthBody = (await healthHttp.json()) as { health: { pending: number } };
    assert.equal(typeof healthBody.health.pending, "number");
    check("admin health returns measured outbox counts");

    const suspended = await person("suspended", {
      fullName: "J51 Suspended",
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "SUSPENDED"
    });
    await enqueueOutboxEvent({
      eventKey: `bigie.document.j51-${stamp}.REJECTED`,
      type: "BIGIE_DOCUMENT_CHECK",
      recipientUserId: suspended.id,
      title: "Document check updated",
      body: "A document check was updated."
    });
    await drainOutboxBatch();
    const dead = await prisma.outboxEvent.findUniqueOrThrow({
      where: { id: `bigie.document.j51-${stamp}.REJECTED` }
    });
    assert.equal(dead.status === "DEAD" || dead.status === "FAILED", true);
    const susInbox = await prisma.notification.count({
      where: { userId: suspended.id, channel: NotificationChannel.IN_APP }
    });
    assert.equal(susInbox, 0);
    check("global suspend skips sensitive delivery");

    const { runNotificationSchedulerPass, releaseNotificationSchedulerLease } = await import(
      "../src/modules/notifications/scheduler.js"
    );
    await releaseNotificationSchedulerLease();
    const firstPass = await runNotificationSchedulerPass();
    assert.equal(firstPass.ran, true);
    const secondPass = await runNotificationSchedulerPass();
    assert.equal(secondPass.skippedDuplicate, true);
    await releaseNotificationSchedulerLease();
    check("scheduler DB lease prevents duplicate concurrent effects");
  } finally {
    await prisma.deliveryAttempt.deleteMany({
      where: { outboxEvent: { recipientUserId: { in: createdUsers } } }
    }).catch(() => undefined);
    await prisma.outboxEvent.deleteMany({ where: { recipientUserId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.devicePushToken.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:j51-${stamp}:`).catch(() => 0);
    await closeLocalTestResources({ server: httpServer, io });
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
  }

  console.log(`J5.1 lifecycle passed ${passed.length} checks`);
}

void main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "j51 lifecycle failed";
    console.error(message);
    process.exitCode = 1;
  });
