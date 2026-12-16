/**
 * Stage J5.1: transactional outbox, durable delivery, vehicle Restrict.
 * Synthetic rows on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Run: npx tsx scripts/test-j5-lifecycle.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NotificationChannel } from "@prisma/client";
import { takeMockDeliveries } from "../src/modules/notifications/mock-transport.js";
import { classifyExternalHost } from "./local-regression-guard.js";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));

function email(label: string) {
  return `j5-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:j5-${stamp}:`;
  process.env.NOTIFICATION_TRANSPORT = "mock";
  process.env.OUTBOX_INLINE_DRAIN = "true";
  process.env.OUTBOX_WORKER_ENABLED = "false";
  process.env.NOTIFICATION_SCHEDULER_ENABLED = "false";
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const migrations = readdirSync(resolve(here, "../prisma/migrations")).filter((name) =>
    existsSync(resolve(here, "../prisma/migrations", name, "migration.sql"))
  );
  assert.equal(migrations.includes("20261210210000_authenticated_shopping_cart"), true);
  assert.equal(migrations.includes("20261212180000_bigie_j41_vehicles_custody"), true);
  assert.equal(migrations.includes("20261212200000_j51_outbox_delivery"), true);
  const j51Outbox = migrations.filter((name) => name.includes("j51_outbox"));
  assert.equal(j51Outbox.length, 1);
  check("I/J migrations preserved; one J5.1 outbox migration");

  assert.equal(classifyExternalHost("exp.host"), "expo-push");
  assert.equal(classifyExternalHost("fcm.googleapis.com"), "fcm");
  assert.equal(classifyExternalHost("api.push.apple.com"), "apns");
  check("Expo Push, FCM, and APNS are classified as blocked destinations");

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { setSocketServer } = await import("../src/lib/socket.js");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  await connectRedis();

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j5-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", { fullName: "J5 Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" });
  const customer = await person("customer", { fullName: "J5 Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" });
  const helper = await person("helper", {
    fullName: "J5 Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const walkerProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
  await prisma.bigieTransportProfile.create({
    data: { userId: helper.id, helperProfileId: walkerProfile.id, method: "WALKER", status: "APPROVED" }
  });
  const j5Pin = { latitude: -17.825, longitude: 31.0522 };
  await prisma.user.update({
    where: { id: helper.id },
    data: { latitude: j5Pin.latitude, longitude: j5Pin.longitude }
  });
  process.env.BIGIE_PILOT_USER_IDS = [customer.id, helper.id, admin.id].join(",");

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  setSocketServer(io);
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const ns = `j5-${stamp}`;
  const helperToken = issueToken(helper);
  const customerToken = issueToken(customer);
  const adminToken = issueToken(admin);

  async function call(path: string, init: RequestInit = {}, token: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", ns);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body };
  }

  try {
    const ordersBefore = await prisma.commerceOrder.count();
    const paymentsBefore = await prisma.payment.count();
    const gigsBefore = await prisma.gig.count();

    const task = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j5-${stamp}-goods`,
        status: "OPEN_FOR_OFFERS",
        category: "PICKUP",
        description: "J5 parcel",
        publicDescription: "J5 parcel",
        locationArea: "Avondale",
        locationCity: "Harare",
        locationLat: j5Pin.latitude,
        locationLng: j5Pin.longitude,
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        itemCategory: "PACKAGE",
        recommendTransport: true,
        customerOfferCents: 1500,
        goodsMovement: true
      }
    });

    takeMockDeliveries();
    const offer1 = await call(
      `/v1/bigie/tasks/${task.id}/offers`,
      { method: "POST", body: JSON.stringify({ amountCents: 1500, currency: "usd", transportMethod: "WALKER" }) },
      helperToken
    );
    assert.equal(offer1.status, 201);
    const inbox1 = await call("/v1/notifications", {}, customerToken);
    assert.equal(inbox1.status, 200);
    const notes1 = (inbox1.body?.notifications as Array<{ title: string; body: string }>) ?? [];
    assert.equal(notes1.length, 1, `inbox length ${notes1.length}`);
    assert.match(notes1[0]?.body ?? "", /offer/i);
    assert.equal(/\+?\d[\d\s-]{7,}/.test(notes1[0]?.body ?? ""), false);
    await new Promise((resolveWait) => setTimeout(resolveWait, 80));
    const mocks = takeMockDeliveries();
    const pushRows = await prisma.notification.count({
      where: { userId: customer.id, channel: NotificationChannel.PUSH }
    });
    assert.equal(pushRows >= 1 || mocks.some((row) => row.kind === "push"), true, "mock or persisted push row");
    check("offer persists an in-app notification and uses mock push");

    const offerAgain = await call(
      `/v1/bigie/tasks/${task.id}/offers`,
      { method: "POST", body: JSON.stringify({ amountCents: 1500, currency: "usd", transportMethod: "WALKER" }) },
      helperToken
    );
    assert.equal(offerAgain.status, 200);
    const inboxDup = await call("/v1/notifications", {}, customerToken);
    const notesDup = (inboxDup.body?.notifications as unknown[]) ?? [];
    assert.equal(notesDup.length, 1);
    check("identical offer retry is suppressed");

    const offerRevise = await call(
      `/v1/bigie/tasks/${task.id}/offers`,
      {
        method: "POST",
        body: JSON.stringify({
          amountCents: 1800,
          currency: "usd",
          transportMethod: "WALKER",
          kind: "COUNTER",
          expectedRevision: 1
        })
      },
      helperToken
    );
    assert.equal(offerRevise.status, 200);
    const inboxRev = await call("/v1/notifications", {}, customerToken);
    const notesRev = (inboxRev.body?.notifications as unknown[]) ?? [];
    assert.equal(notesRev.length, 2);
    check("price change creates a new in-app notification");

    const offerId = (offerRevise.body?.offer as { id: string }).id;
    const accepted = await call(
      `/v1/bigie/tasks/${task.id}/offers/${offerId}/accept`,
      {
        method: "POST",
        body: JSON.stringify({
          offerId,
          amountCents: 1800,
          currency: "usd",
          transportMethod: "WALKER",
          expectedRevision: 2
        })
      },
      customerToken
    );
    assert.equal(accepted.status, 200);
    const helperInbox = await call("/v1/notifications", {}, helperToken);
    const helperNotes = (helperInbox.body?.notifications as Array<{ type: string }>) ?? [];
    assert.equal(helperNotes.some((row) => row.type === "BIGIE_OFFER_ACCEPTED"), true);
    check("accept notifies the helper in-app");

    await call(`/v1/bigie/tasks/${task.id}/start`, { method: "POST", body: JSON.stringify({}) }, helperToken);
    const collected = await call(
      `/v1/bigie/tasks/${task.id}/custody`,
      { method: "POST", body: JSON.stringify({ kind: "COLLECTION" }) },
      helperToken
    );
    assert.equal(collected.status, 201);
    const customerAfterCollect = await call("/v1/notifications", {}, customerToken);
    const collectNotes = (customerAfterCollect.body?.notifications as Array<{ body: string }>) ?? [];
    assert.equal(collectNotes.some((row) => /reported collection/i.test(row.body)), true);
    assert.equal(collectNotes.some((row) => /independently verified/i.test(row.body)), true);
    check("collection notice uses reported-not-verified copy");

    const unsafe = await prisma.bigieSupportReview.create({
      data: {
        taskId: task.id,
        reason: "PROVIDER_UNSAFE",
        status: "OPEN",
        openedByUserId: helper.id,
        openedByRole: "HELPER"
      }
    });
    const alerts = await call("/v1/admin/operations/alerts", {}, adminToken);
    assert.equal(alerts.status, 200);
    const counts = alerts.body?.counts as { open: number; unsafe: number };
    assert.equal(typeof counts.open, "number");
    assert.equal(counts.unsafe >= 1, true);
    const alertRows = (alerts.body?.alerts as Array<{ id: string; kind: string }>) ?? [];
    const unsafeAlert = alertRows.find((row) => row.kind === "unsafe");
    assert.ok(unsafeAlert);
    const ack = await call(
      `/v1/admin/operations/alerts/${encodeURIComponent(unsafeAlert!.id)}/ack`,
      { method: "POST", body: JSON.stringify({}) },
      adminToken
    );
    assert.equal(ack.status, 200);
    assert.equal(ack.body?.resolved, false);
    const stillOpen = await prisma.bigieSupportReview.findUniqueOrThrow({ where: { id: unsafe.id } });
    assert.equal(stillOpen.status, "OPEN");
    check("operational alerts use live counts; ack does not resolve support");

    const fakeToken = `ExponentPushToken[j5-${stamp}]`;
    const register = await call(
      "/v1/push/register",
      { method: "POST", body: JSON.stringify({ token: fakeToken, platform: "android" }) },
      helperToken
    );
    assert.equal(register.status, 201);
    const other = await person("other", { fullName: "J5 Other", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" });
    const otherToken = issueToken(other);
    const steal = await call(
      "/v1/push/register",
      { method: "POST", body: JSON.stringify({ token: fakeToken, platform: "android" }) },
      otherToken
    );
    assert.equal(steal.status, 201);
    const helperInboxAfter = await call("/v1/notifications", {}, helperToken);
    const otherInbox = await call("/v1/notifications", {}, otherToken);
    const helperIds = ((helperInboxAfter.body?.notifications as Array<{ id: string }>) ?? []).map((row) => row.id);
    const otherIds = ((otherInbox.body?.notifications as Array<{ id: string }>) ?? []).map((row) => row.id);
    assert.equal(helperIds.some((id) => otherIds.includes(id)), false);
    check("shared-device token switch does not leak another account's in-app inbox");

    const secondToken = "ExponentPushToken[j5synthetictoken0002]";
    await call(
      "/v1/push/register",
      { method: "POST", body: JSON.stringify({ token: secondToken, platform: "ios" }) },
      otherToken
    );
    await call("/v1/auth/logout", { method: "POST", body: JSON.stringify({}) }, otherToken);
    const stillEnabled = await prisma.devicePushToken.count({ where: { userId: other.id, enabled: true } });
    assert.equal(stillEnabled >= 1, true);
    const stolen = await prisma.devicePushToken.findUnique({ where: { token: fakeToken } });
    assert.equal(stolen?.userId, other.id);
    check("logout of one session does not disable unrelated devices; stolen token belongs to the new account");

    const { evaluateExpiredDocumentReminders } = await import("../src/modules/notifications/document-reminder.service.js");
    const reminders = await evaluateExpiredDocumentReminders();
    assert.equal(typeof reminders.created, "number");
    const again = await evaluateExpiredDocumentReminders();
    assert.equal(again.created, 0);
    check("document expiry reminders are idempotent per document version");

    const { runNotificationSchedulerPass, releaseNotificationSchedulerLease } = await import(
      "../src/modules/notifications/scheduler.js"
    );
    await releaseNotificationSchedulerLease();
    const firstPass = await runNotificationSchedulerPass();
    assert.equal(firstPass.ran, true);
    const secondPass = await runNotificationSchedulerPass();
    assert.equal(secondPass.skippedDuplicate, true);
    await releaseNotificationSchedulerLease();
    check("scheduler lease prevents duplicate concurrent effects");

    const guest = await fetch(`http://127.0.0.1:${port}/v1/notifications`);
    assert.equal(guest.status, 401);
    check("inbox requires auth");

    const ordersAfter = await prisma.commerceOrder.count();
    const paymentsAfter = await prisma.payment.count();
    const gigsAfter = await prisma.gig.count();
    assert.equal(ordersAfter, ordersBefore);
    assert.equal(paymentsAfter, paymentsBefore);
    assert.equal(gigsAfter, gigsBefore);
    check("notification processing did not create CommerceOrder, Gig, or Payment");

    const outboxRows = await prisma.outboxEvent.findMany({
      where: { recipientUserId: { in: createdUsers } },
      select: { id: true }
    });
    assert.equal(outboxRows.length >= 1, true);
    const attempts = await prisma.deliveryAttempt.count({
      where: { outboxEventId: { in: outboxRows.map((row) => row.id) } }
    });
    assert.equal(attempts >= 1, true);
    check("OutboxEvent and DeliveryAttempt rows exist for Bigie producers");

    const vehicle = await prisma.bigieTransportVehicle.create({
      data: {
        transportProfileId: (await prisma.bigieTransportProfile.findFirstOrThrow({ where: { userId: helper.id } })).id,
        userId: helper.id,
        method: "CAR",
        plateLast4: "9999",
        plateFingerprint: `j5-${stamp}-plate`,
        status: "APPROVED"
      }
    });
    await prisma.bigieOffer.updateMany({
      where: { helperId: helper.id },
      data: { selectedVehicleId: vehicle.id }
    });
    let restrictWorked = false;
    try {
      await prisma.bigieTransportVehicle.delete({ where: { id: vehicle.id } });
    } catch {
      restrictWorked = true;
    }
    assert.equal(restrictWorked, true);
    await prisma.bigieTransportVehicle.update({
      where: { id: vehicle.id },
      data: { status: "SUSPENDED", statusReason: "j5-archive" }
    });
    check("vehicle FK Restrict blocks delete; deactivate is used instead");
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
    await prisma.bigieCustodyEvent.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    }).catch(() => undefined);
    await prisma.bigieSupportReview.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    }).catch(() => undefined);
    await prisma.bigieOffer.deleteMany({
      where: { OR: [{ helperId: { in: createdUsers } }, { task: { customerId: { in: createdUsers } } }] }
    }).catch(() => undefined);
    await prisma.bigieTask.deleteMany({
      where: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] }
    }).catch(() => undefined);
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:j5-${stamp}:`).catch(() => 0);
    await closeLocalTestResources({ server: httpServer, io });
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
  }

  console.log(`J5 lifecycle passed ${passed.length} checks`);
}

void main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "j5 lifecycle failed";
    console.error(message);
    process.exitCode = 1;
  });
