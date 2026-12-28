/**
 * Checkpoint I4 courier authority, recovery, and overlap checks.
 * Synthetic rows on 127.0.0.1:55432/duts_gig_dev. Loopback API when it is up.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-courier-approval-i4.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { io as connectIo, type Socket } from "socket.io-client";
import { Server as SocketServer } from "socket.io";
import { AccountStatus, GigStatus } from "@prisma/client";
import { prisma } from "../src/config/prisma.js";
import { connectRedis } from "../src/config/redis.js";
import { createApp } from "../src/app.js";
import { setSocketServer } from "../src/lib/socket.js";
import { configureRealtime } from "../src/modules/realtime/realtime.service.js";
import { issueToken } from "../src/modules/auth/auth.service.js";
import { resolveLiveAccount } from "../src/middleware/auth.js";
import { getAccountCapabilities } from "../src/modules/account/capabilities.service.js";
import {
  approveWorker,
  reactivateWorker,
  suspendAccountGlobally,
  suspendWorker
} from "../src/modules/admin/worker-approval.service.js";
import { hashDeliveryPin, verifyDeliveryPinAndComplete } from "../src/modules/gigs/delivery.service.js";
import {
  actOnDeliveryRecovery,
  noteDeliveryRecovery,
  resolveDeliveryRecovery
} from "../src/modules/gigs/delivery-recovery.service.js";
import { updateGigStatus } from "../src/modules/gigs/gig.service.js";
import { expressWorkerInterest } from "../src/modules/gigs/gig-workflow.service.js";
import { runCourierApprovalBackfill } from "./courier-approval-backfill.js";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const createdGigs: string[] = [];
const createdMerchants: string[] = [];
const createdOrders: string[] = [];
let API = "http://127.0.0.1:9/v1";
const TEST_NS = `i4-${stamp}`;
let isolatedServer: ReturnType<typeof createServer> | undefined;
let isolatedIo: { close: (cb?: (err?: Error) => void) => void } | undefined;

function email(label: string) {
  return `i4-${stamp}-${label}@example.test`;
}

async function user(input: {
  label: string;
  roles: Array<"CLIENT" | "WORKER" | "ADMIN">;
  accountStatus: "ACTIVE" | "APPROVED" | "PENDING_APPROVAL" | "SUSPENDED" | "REJECTED";
  courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
  profile?: boolean;
  helper?: "APPROVED";
  deliveryEligible?: boolean;
}) {
  const row = await prisma.user.create({
    data: {
      email: email(input.label),
      fullName: `I4 ${input.label}`,
      passwordHash: "i4-fixture-hash",
      roles: input.roles,
      defaultRole: input.roles[0]!,
      accountStatus: input.accountStatus,
      emailVerified: true,
      profileCompleted: true,
      avatarUrl: "https://example.test/avatar.png",
      ...(input.profile === false
        ? {}
        : {
            workerProfile: {
              create: {
                bio: "i4 fixture",
                city: "Harare",
                serviceArea: "Harare",
                availabilityStatus: "OFFLINE",
                deliveryEligible: input.deliveryEligible ?? false,
                transportMode: input.deliveryEligible ? "BICYCLE" : null,
                ...(input.courier ? { courierApprovalStatus: input.courier } : {})
              }
            }
          }),
      ...(input.helper ? { helperProfile: { create: { status: input.helper } } } : {})
    }
  });
  createdUsers.push(row.id);
  return row;
}

async function categoryId() {
  const existing = await prisma.serviceCategory.findFirst({ select: { id: true } });
  if (existing) return existing.id;
  const created = await prisma.serviceCategory.create({
    data: {
      slug: `i4-${stamp}`,
      name: "I4 fixture",
      description: "Synthetic",
      iconName: "cube",
      baseRateCents: 1000,
      hourlyRateCents: 1000
    }
  });
  return created.id;
}

async function gig(input: {
  clientId: string;
  workerId?: string;
  status: GigStatus;
  category: string;
  pin?: string;
}) {
  const id = crypto.randomUUID();
  const row = await prisma.gig.create({
    data: {
      id,
      clientId: input.clientId,
      serviceCategoryId: input.category,
      title: "I4 fixture",
      description: "Synthetic delivery",
      status: input.status,
      fulfillmentType: input.status === GigStatus.POSTED ? "LOCAL_HELP" : "DELIVERY",
      assignedWorkerId: input.workerId ?? null,
      urgency: "STANDARD",
      size: "SMALL",
      estimatedHours: 1,
      distanceMiles: 1,
      startsAt: new Date(),
      addressLine1: "Fixture",
      city: "Harare",
      region: "Harare",
      postalCode: "0000",
      latitude: -17.8292,
      longitude: 31.0522,
      totalCents: 1000,
      platformFeeCents: 200,
      workerPayoutCents: 800,
      priceBreakdown: { totalCents: 1000 },
      deliveryPin: input.pin ? hashDeliveryPin(input.pin, id) : null
    }
  });
  if (input.workerId) {
    await prisma.gigAssignment.create({
      data: { gigId: row.id, workerId: input.workerId }
    });
  }
  createdGigs.push(row.id);
  return row;
}

async function cleanup() {
  if (createdGigs.length) {
    await prisma.deliveryRecovery.deleteMany({ where: { gigId: { in: createdGigs } } });
    await prisma.gigInterest.deleteMany({ where: { gigId: { in: createdGigs } } });
    await prisma.gigAssignment.deleteMany({ where: { gigId: { in: createdGigs } } });
    await prisma.gig.deleteMany({ where: { id: { in: createdGigs } } });
  }
  if (createdOrders.length) {
    await prisma.commerceOrderItem.deleteMany({ where: { orderId: { in: createdOrders } } });
    await prisma.commerceOrder.deleteMany({ where: { id: { in: createdOrders } } });
  }
  if (createdMerchants.length) {
    await prisma.merchant.deleteMany({ where: { id: { in: createdMerchants } } });
  }
  if (createdUsers.length) {
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.deliveryRecovery.deleteMany({ where: { courierUserId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
  }
}

function waitFor(socket: Socket, event: string) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), 8000);
    socket.once(event, (payload: unknown) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function main() {
  const category = await categoryId();
  const client = await user({ label: "client", roles: ["CLIENT"], accountStatus: "ACTIVE", profile: false });
  const admin = await user({ label: "admin", roles: ["ADMIN"], accountStatus: "ACTIVE", profile: false });
  const otherAdmin = await user({ label: "admin-2", roles: ["ADMIN"], accountStatus: "ACTIVE", profile: false });
  const courier = await user({
    label: "courier",
    roles: ["WORKER"],
    accountStatus: "APPROVED",
    courier: "APPROVED",
    deliveryEligible: true
  });
  const nullCourier = await user({
    label: "null-courier",
    roles: ["WORKER"],
    accountStatus: "APPROVED",
    courier: null
  });
  const conflict = await user({
    label: "conflict",
    roles: ["WORKER"],
    accountStatus: "APPROVED",
    courier: "REJECTED"
  });
  const ambiguous = await user({
    label: "ambiguous",
    roles: ["WORKER"],
    accountStatus: "SUSPENDED",
    courier: null
  });
  const dual = await user({
    label: "dual",
    roles: ["CLIENT", "WORKER"],
    accountStatus: "ACTIVE",
    courier: "APPROVED",
    helper: "APPROVED",
    deliveryEligible: true
  });
  const unaffected = await user({
    label: "unaffected",
    roles: ["WORKER"],
    accountStatus: "PENDING_APPROVAL",
    courier: "APPROVED",
    deliveryEligible: true
  });

  const merchant = await prisma.merchant.create({
    data: {
      name: `I4 ${stamp}`,
      contactName: "Counter",
      phone: `+26375${String(stamp).slice(-7)}`,
      whatsappPhone: `+26376${String(stamp).slice(-7)}`,
      locationLabel: "Harare",
      latitude: -17.82,
      longitude: 31.05
    }
  });
  createdMerchants.push(merchant.id);
  const order = await prisma.commerceOrder.create({
    data: {
      customerId: dual.id,
      merchantId: merchant.id,
      status: "CUSTOMER_CONFIRMED",
      subtotalCents: 500,
      deliveryFeeCents: 100,
      totalCents: 600,
      deliveryLabel: "Fixture",
      deliveryLatitude: -17.82,
      deliveryLongitude: 31.05,
      items: { create: { productNameSnapshot: "Bread", quantity: 2, unitPriceCents: 250, lineTotalCents: 500 } }
    }
  });
  createdOrders.push(order.id);
  const rolesBefore = [...dual.roles];
  const orderBefore = order.totalCents;

  process.env.BIGIE_ENABLED = "true";
  process.env.BIGIE_PILOT_USER_IDS = dual.id;
  const beforeSuspend = await getAccountCapabilities(dual.id);
  assert.equal(beforeSuspend.shopping.state, "APPROVED");
  assert.equal(beforeSuspend.courier.state, "APPROVED");
  assert.equal(beforeSuspend.bigie.provider.state, "APPROVED");
  assert.equal(beforeSuspend.bigie.available, true);
  assert.equal(beforeSuspend.globallyRestricted, false);
  check("dual-role capabilities keep shopping, courier, and allowlisted Bigie separate");

  const nullCaps = await getAccountCapabilities(nullCourier.id);
  assert.notEqual(nullCaps.courier.state, "APPROVED");
  assert.equal(nullCaps.courier.state, "NEEDS_REVIEW");
  check("null courierApprovalStatus is not approved");

  const copied = await runCourierApprovalBackfill(prisma);
  const conflictRow = await prisma.workerProfile.findUnique({ where: { userId: conflict.id } });
  assert.equal(conflictRow?.courierApprovalStatus, "REJECTED");
  assert.equal(typeof copied, "number");
  check("a disagreeing courierApprovalStatus is not overwritten");

  const ambiguousDecision = await resolveLiveAccount(ambiguous.id);
  assert.equal(ambiguousDecision.ok, false);
  check("an ambiguous suspended account stays globally restricted");

  await prisma.workerProfile.updateMany({
    where: { userId: { in: [courier.id, unaffected.id] } },
    data: {
      currentLatitude: -17.8292,
      currentLongitude: 31.0522,
      travelDistanceMiles: 25,
      availabilityStatus: "AVAILABLE"
    }
  });
  process.env.COURIER_LOCK_HOLD_MS = "1200";
  const active = await gig({
    clientId: client.id,
    workerId: courier.id,
    status: GigStatus.WORKER_ASSIGNED,
    category
  });
  const statusPromise = updateGigStatus(active.id, courier.id, GigStatus.WORKER_EN_ROUTE);
  await new Promise((resolve) => setTimeout(resolve, 200));
  await suspendWorker(courier.id, admin.id, "i4-status");
  const moved = await statusPromise;
  assert.equal(moved.status, GigStatus.WORKER_EN_ROUTE);
  await assert.rejects(() =>
    updateGigStatus(active.id, courier.id, GigStatus.WORKER_ARRIVED, undefined, {
      latitude: -17.8292,
      longitude: 31.0522,
      confirmNearby: true
    })
  );
  const courierAccount = await prisma.user.findUnique({ where: { id: courier.id } });
  assert.equal(courierAccount?.accountStatus, "APPROVED");
  check("suspend overlapped with a status update; the in-flight update finished and the next one failed");

  const posted = await gig({ clientId: client.id, status: GigStatus.POSTED, category });
  const interestPromise = expressWorkerInterest(posted.id, unaffected.id);
  await new Promise((resolve) => setTimeout(resolve, 200));
  const suspendedInterest = await Promise.all([interestPromise, suspendWorker(unaffected.id, admin.id, "i4-accept")]);
  assert.equal(suspendedInterest[0].status, "INTERESTED");
  assert.equal(suspendedInterest[1].workerProfile?.courierApprovalStatus, "SUSPENDED");
  await assert.rejects(() => expressWorkerInterest(posted.id, unaffected.id), (error: unknown) => {
    assert.equal((error as { code?: string }).code, "COURIER_SUSPENDED");
    return true;
  });
  delete process.env.COURIER_LOCK_HOLD_MS;
  await reactivateWorker(unaffected.id, admin.id);
  check("suspend overlapped with accept; the in-flight accept finished and the next one failed");
  const recovery = await prisma.deliveryRecovery.findFirst({
    where: { gigId: active.id, status: "OPEN" }
  });
  assert.ok(recovery);
  assert.equal(recovery.reason, "COURIER_SUSPENDED");
  const stillAssigned = await prisma.gig.findUnique({ where: { id: active.id } });
  assert.equal(stillAssigned?.status, GigStatus.WORKER_EN_ROUTE);
  assert.equal(stillAssigned?.assignedWorkerId, courier.id);
  check("suspend overlapped with a status update; the delivery stayed assigned and a recovery row opened");

  const noted = await noteDeliveryRecovery(recovery.id, otherAdmin.id, "manual review only");
  assert.equal(noted.status, "OPEN");
  await assert.rejects(() => resolveDeliveryRecovery(recovery.id, otherAdmin.id, "manual review only"));
  const notedAgain = await prisma.deliveryRecovery.findUnique({ where: { id: recovery.id } });
  assert.equal(notedAgain?.status, "OPEN");
  check("a note does not resolve a recovery");

  const releasable = await user({
    label: "releasable",
    roles: ["ADMIN", "WORKER"],
    accountStatus: "ACTIVE",
    courier: "APPROVED"
  });
  const beforePickup = await gig({
    clientId: client.id,
    workerId: releasable.id,
    status: GigStatus.WORKER_ASSIGNED,
    category
  });
  await suspendWorker(releasable.id, admin.id, "i4-before");
  const beforeRow = await prisma.deliveryRecovery.findFirstOrThrow({
    where: { gigId: beforePickup.id, status: "OPEN" }
  });
  assert.equal(beforeRow.custodyKnown, false);
  await assert.rejects(() => actOnDeliveryRecovery(beforeRow.id, releasable.id, "release_before_pickup"));
  const released = await actOnDeliveryRecovery(beforeRow.id, otherAdmin.id, "release_before_pickup");
  assert.equal(released.action, "release_before_pickup");
  const releasedGig = await prisma.gig.findUnique({ where: { id: beforePickup.id } });
  assert.equal(releasedGig?.assignedWorkerId, null);
  assert.equal(releasedGig?.status, GigStatus.SEARCHING_FOR_WORKER);
  const activeAssignments = await prisma.gigAssignment.count({
    where: { gigId: beforePickup.id, cancelledAt: null }
  });
  assert.equal(activeAssignments, 0);
  const resolved = await resolveDeliveryRecovery(beforeRow.id, otherAdmin.id, "RELEASED_BEFORE_PICKUP");
  assert.equal(resolved.status, "RESOLVED");
  check("before pickup, another admin can release the assignment and then resolve");

  await reactivateWorker(courier.id, admin.id);
  const held = await gig({
    clientId: client.id,
    workerId: courier.id,
    status: GigStatus.PACKAGE_COLLECTED,
    category
  });
  await suspendWorker(courier.id, admin.id, "i4-held");
  const heldRow = await prisma.deliveryRecovery.findFirstOrThrow({ where: { gigId: held.id, status: "OPEN" } });
  assert.equal(heldRow.custodyKnown, true);
  await assert.rejects(() => actOnDeliveryRecovery(heldRow.id, otherAdmin.id, "release_before_pickup"));
  const heldGig = await prisma.gig.findUnique({ where: { id: held.id } });
  assert.equal(heldGig?.status, GigStatus.PACKAGE_COLLECTED);
  assert.equal(heldGig?.assignedWorkerId, courier.id);
  check("after pickup the recovery stays open and the package is not reassigned");

  await suspendWorker(dual.id, admin.id, "i4-dual");
  const dualAfter = await prisma.user.findUnique({ where: { id: dual.id } });
  const dualOrder = await prisma.commerceOrder.findUnique({ where: { id: order.id } });
  const dualProfile = await prisma.workerProfile.findUnique({ where: { userId: dual.id } });
  assert.deepEqual(dualAfter?.roles, rolesBefore);
  assert.equal(dualAfter?.accountStatus, "ACTIVE");
  assert.equal(dualProfile?.courierApprovalStatus, "SUSPENDED");
  assert.equal(dualOrder?.totalCents, orderBefore);
  assert.equal(dualOrder?.status, "CUSTOMER_CONFIRMED");
  const dualCaps = await getAccountCapabilities(dual.id);
  assert.equal(dualCaps.shopping.state, "APPROVED");
  assert.equal(dualCaps.courier.state, "SUSPENDED");
  assert.equal(dualCaps.bigie.provider.state, "APPROVED");
  assert.equal(dualCaps.bigie.available, true);
  check("courier suspend leaves the cart, shopping, roles, and approved Bigie in place");

  const token = issueToken(dual);
  const decision = await resolveLiveAccount(dual.id);
  assert.equal(decision.ok, true);
  await suspendAccountGlobally(dual.id, admin.id, "i4 global suspension");
  const denied = await resolveLiveAccount(dual.id);
  assert.equal(denied.ok, false);
  if (denied.ok === false) assert.equal(denied.error, "ACCOUNT_SUSPENDED");
  const globalRow = await prisma.user.findUnique({ where: { id: dual.id } });
  assert.equal(globalRow?.accountStatus, "SUSPENDED");
  assert.equal(dualProfile?.courierApprovalStatus, "SUSPENDED");
  await assert.rejects(() => reactivateWorker(dual.id, otherAdmin.id));
  const stillGlobal = await prisma.user.findUnique({ where: { id: dual.id } });
  assert.equal(stillGlobal?.accountStatus, "SUSPENDED");
  check("global suspend denies the old identity and courier reactivate does not clear it");

  const pin = "4821";
  const completing = await gig({
    clientId: client.id,
    workerId: unaffected.id,
    status: GigStatus.ARRIVED_AT_DROPOFF,
    category,
    pin
  });
  const completed = await verifyDeliveryPinAndComplete(completing.id, unaffected.id, pin);
  assert.equal((completed as { status?: string }).status, GigStatus.WAITING_CUSTOMER_CONFIRMATION);
  const unaffectedAccount = await prisma.user.findUnique({ where: { id: unaffected.id } });
  assert.equal(unaffectedAccount?.accountStatus, "PENDING_APPROVAL");
  assert.deepEqual(unaffectedAccount?.roles, ["WORKER"]);
  check("an unaffected courier completes a synthetic delivery with the PIN, without a new role");

  const approvedAgain = await approveWorker(unaffected.id, admin.id);
  assert.equal(approvedAgain.accountStatus, "PENDING_APPROVAL");
  assert.equal(approvedAgain.workerProfile?.courierApprovalStatus, "APPROVED");
  assert.equal(approvedAgain.workerProfile?.deliveryEligible, true);
  check("admin approval writes courier status and does not turn on delivery eligibility or rewrite accountStatus");

  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:${TEST_NS}:`;
  await connectRedis();
  const httpServer = createServer();
  const ioServer = new SocketServer(httpServer, { cors: { origin: true } });
  isolatedServer = httpServer;
  isolatedIo = ioServer;
  await configureRealtime(ioServer);
  setSocketServer(ioServer);
  const app = createApp(ioServer);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  API = `http://127.0.0.1:${port}/v1`;
  const api = await fetch(`http://127.0.0.1:${port}/health`).catch(() => null);
  if (!api || !api.ok) throw new Error("Isolated loopback API is not accepting connections.");
  const oldToken = token;
  const suspendedCall = await fetch(`${API}/auth/me`, {
    headers: { authorization: `Bearer ${oldToken}`, "x-duts-test-ns": TEST_NS }
  });
  assert.equal(suspendedCall.status, 403);
  const shopper = await user({
    label: "shopper-courier",
    roles: ["CLIENT", "WORKER"],
    accountStatus: "ACTIVE",
    courier: "APPROVED"
  });
  const shopperToken = issueToken(shopper);
  const socket: Socket = connectIo(`http://127.0.0.1:${port}`, {
    auth: { token: shopperToken },
    transports: ["websocket"],
    reconnection: false,
    forceNew: true
  });
  await waitFor(socket, "connect");
  await suspendWorker(shopper.id, admin.id, "i4-socket");
  await new Promise((resolve) => setTimeout(resolve, 400));
  assert.equal(socket.connected, true);
  socket.emit("worker:available", { latitude: -17.82, longitude: 31.05 });
  await new Promise((resolve) => setTimeout(resolve, 400));
  const shopperProfile = await prisma.workerProfile.findUnique({ where: { userId: shopper.id } });
  assert.equal(shopperProfile?.availabilityStatus, "OFFLINE");
  const orders = await fetch(`${API}/commerce/orders`, {
    headers: { authorization: `Bearer ${shopperToken}`, "x-duts-test-ns": TEST_NS }
  });
  assert.equal(orders.status, 200);
  socket.removeAllListeners();
  socket.close();
  check("courier suspend keeps a shopper socket connected and shopping available on this process");

  delete process.env.BIGIE_ENABLED;
  delete process.env.BIGIE_PILOT_USER_IDS;
  console.log(`I4 courier authority passed (${passed.length})`);
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "i4 failed";
    console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
    process.exitCode = 1;
  })
  .finally(async () => {
    delete process.env.COURIER_LOCK_HOLD_MS;
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
    await cleanup().catch(() => undefined);
    const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
    await deleteTestOwnedRedisKeys(`rl:testns:${TEST_NS}`).catch(() => undefined);
    await closeLocalTestResources({ server: isolatedServer, io: isolatedIo });
  });
