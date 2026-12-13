/**
 * Checkpoint I3 authorization checks.
 * Synthetic users on 127.0.0.1:55432/duts_gig_dev and the loopback API.
 * Does not print tokens, emails, phones, or connection strings.
 *
 * Run: npx tsx scripts/test-auth-security.ts
 */
import "./local-regression-isolate.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io, type Socket } from "socket.io-client";
import { Server as SocketServer } from "socket.io";
import { AccountStatus } from "@prisma/client";
import { env } from "../src/config/env.js";
import { prisma } from "../src/config/prisma.js";
import { connectRedis } from "../src/config/redis.js";
import { createApp } from "../src/app.js";
import { setSocketServer } from "../src/lib/socket.js";
import { configureRealtime } from "../src/modules/realtime/realtime.service.js";
import { issueToken } from "../src/modules/auth/auth.service.js";
import { requireActiveBigieAccount } from "../src/modules/bigie/bigie-guard.js";

const here = dirname(fileURLToPath(import.meta.url));
let API = "http://127.0.0.1:9/v1";
let apiUrl = new URL(API);

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

function read(rel: string) {
  return readFileSync(resolve(here, rel), "utf8");
}

type Json = Record<string, unknown>;

const TEST_NS = `i3-${Date.now()}`;

async function request(path: string, token?: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  if (!headers.has("x-duts-test-ns")) headers.set("x-duts-test-ns", TEST_NS);
  const res = await fetch(`${API}${path}`, { ...init, headers });
  const body = (await res.json().catch(() => ({}))) as Json;
  return { status: res.status, body };
}

function claims(token: string) {
  const part = token.split(".")[1];
  assert.ok(part, "token missing payload");
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as { iat?: number; exp?: number };
}

function connectSocket(token: string): Socket {
  const origin = `${apiUrl.protocol}//${apiUrl.host}`;
  return io(origin, {
    auth: { token },
    transports: ["websocket"],
    reconnection: false,
    timeout: 8000,
    forceNew: true
  });
}

function waitFor(socket: Socket, event: string, ms = 8000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${event}`)), ms);
    socket.once(event, (payload: unknown) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

async function closeSocket(socket: Socket | null) {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
}

const createdIds: string[] = [];
let isolatedServer: ReturnType<typeof createServer> | undefined;
let isolatedIo: { close: (cb?: (err?: Error) => void) => void } | undefined;

async function makeUser(input: {
  label: string;
  roles: Array<"CLIENT" | "WORKER" | "ADMIN">;
  accountStatus: "ACTIVE" | "APPROVED" | "PENDING_APPROVAL" | "SUSPENDED";
  profile?: boolean;
  deliveryEligible?: boolean;
  transportMode?: "WALKING" | "BICYCLE" | "PUBLIC_TRANSPORT";
  courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
  helper?: "PENDING" | "APPROVED" | "SUSPENDED";
}) {
  const stamp = Date.now();
  const email = `i3-${stamp}-${input.label}-${createdIds.length}@example.test`;
  const user = await prisma.user.create({
    data: {
      email,
      fullName: `I3 ${input.label}`,
      passwordHash: "i3-fixture-hash",
      roles: input.roles,
      defaultRole: input.roles[0]!,
      accountStatus: input.accountStatus,
      emailVerified: true,
      profileCompleted: true,
      ...(input.profile === false
        ? {}
        : input.roles.includes("WORKER")
          ? {
              workerProfile: {
                create: {
                  bio: "i3 fixture",
                  deliveryEligible: input.deliveryEligible ?? false,
                  ...(input.transportMode ? { transportMode: input.transportMode } : {}),
                  ...(input.courier ? { courierApprovalStatus: input.courier } : {})
                }
              }
            }
          : {}),
      ...(input.helper ? { helperProfile: { create: { status: input.helper } } } : {})
    }
  });
  createdIds.push(user.id);
  return user;
}

async function cleanup() {
  if (createdIds.length === 0) return;
  await prisma.auditLog.deleteMany({
    where: { OR: [{ actorId: { in: createdIds } }, { entityId: { in: createdIds } }] }
  });
  await prisma.user.deleteMany({ where: { id: { in: createdIds } } });
}

async function main() {
  const authSource = read("../src/middleware/auth.ts");
  const issueSource = read("../src/modules/auth/auth.service.ts");
  const authoritySource = read("../src/modules/gigs/courier-authority.ts");
  const approvalSource = read("../src/modules/admin/worker-approval.service.ts");
  assert.equal(authSource.includes("payload.accountStatus ??"), false);
  assert.equal(authSource.includes("AccountStatus.ACTIVE"), false);
  assert.match(issueSource, /expiresIn:\s*"7d"/);
  assert.match(authoritySource, /courierApprovalStatus/);
  assert.match(approvalSource, /courierApprovalStatus/);
  assert.match(approvalSource, /does not cancel, reassign/);
  assert.match(authSource, /disconnects sockets that presented that same token/);
  assert.match(authSource, /Other devices keep working unless they share that token/);
  assert.match(authSource, /deny\(res, 401, "INVALID_TOKEN"\)/);
  assert.match(authSource, /status: 403,\s*error: "ACCOUNT_SUSPENDED"/);
  assert.equal(authoritySource.includes("accountStatus !== AccountStatus.APPROVED"), false);
  check("source keeps 7-day tokens, ignores stale status claims, and uses courierApprovalStatus");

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
  apiUrl = new URL(API);
  const health = await fetch(`${API}/commerce/products`).catch(() => null);
  if (!health || health.status >= 500) {
    throw new Error("Isolated loopback API is not accepting connections.");
  }

  const customer = await makeUser({ label: "customer", roles: ["CLIENT"], accountStatus: "ACTIVE", profile: false });
  const other = await makeUser({ label: "other", roles: ["CLIENT"], accountStatus: "ACTIVE", profile: false });
  const worker = await makeUser({
    label: "worker",
    roles: ["WORKER"],
    accountStatus: "APPROVED",
    deliveryEligible: false,
    courier: "SUSPENDED"
  });
  const pending = await makeUser({
    label: "pending",
    roles: ["WORKER"],
    accountStatus: "PENDING_APPROVAL"
  });
  const selfAdmin = await makeUser({
    label: "self-admin",
    roles: ["ADMIN", "WORKER"],
    accountStatus: "APPROVED"
  });
  const otherAdmin = await makeUser({
    label: "other-admin",
    roles: ["ADMIN"],
    accountStatus: "ACTIVE",
    profile: false
  });
  const helperShopper = await makeUser({
    label: "helper-shopper",
    roles: ["CLIENT"],
    accountStatus: "ACTIVE",
    profile: false,
    helper: "SUSPENDED"
  });
  const deleted = await makeUser({ label: "deleted", roles: ["CLIENT"], accountStatus: "ACTIVE", profile: false });

  const customerToken = issueToken(customer);
  const otherToken = issueToken(other);
  const workerToken = issueToken(worker);
  const selfAdminToken = issueToken(selfAdmin);
  const otherAdminToken = issueToken(otherAdmin);
  const helperToken = issueToken(helperShopper);
  const deletedToken = issueToken(deleted);
  const lifetime = claims(customerToken);
  assert.equal((lifetime.exp ?? 0) - (lifetime.iat ?? 0), 7 * 24 * 60 * 60);
  check("issued token keeps the 7-day lifetime");

  const guest = await request("/commerce/products");
  assert.equal(guest.status, 200);
  const categories = await request("/gigs/categories");
  assert.equal(categories.status, 200);
  check("guest product browse and categories stay public");

  const me = await request("/auth/me", customerToken);
  assert.equal(me.status, 200);
  const missingStatus = jwt.sign({ roles: ["CLIENT"], defaultRole: "CLIENT" }, env.JWT_SECRET, {
    subject: customer.id,
    expiresIn: "7d"
  });
  const missingMe = await request("/auth/me", missingStatus);
  assert.equal(missingMe.status, 200);
  const forgedAdmin = jwt.sign(
    { roles: ["ADMIN"], accountStatus: "ACTIVE", defaultRole: "ADMIN" },
    env.JWT_SECRET,
    { subject: customer.id, expiresIn: "7d" }
  );
  const forged = await request("/admin/overview", forgedAdmin);
  assert.equal(forged.status, 403);
  const badSignature = await request("/auth/me", `${customerToken}x`);
  assert.equal(badSignature.status, 401);
  const expired = jwt.sign({ roles: ["CLIENT"], defaultRole: "CLIENT" }, env.JWT_SECRET, {
    subject: customer.id,
    expiresIn: -10
  });
  const expiredRes = await request("/auth/me", expired);
  assert.equal(expiredRes.status, 401);
  const unknown = jwt.sign({ roles: ["CLIENT"], defaultRole: "CLIENT" }, env.JWT_SECRET, {
    subject: "00000000-0000-4000-8000-000000000099",
    expiresIn: "7d"
  });
  const unknownRes = await request("/auth/me", unknown);
  assert.equal(unknownRes.status, 401);
  check("bad signature, expired token, unknown account, and forged role are denied; a valid row still loads");

  const earningsBefore = await request("/workers/earnings", workerToken);
  assert.equal(earningsBefore.status, 403);
  assert.equal(earningsBefore.body.error, "COURIER_SUSPENDED");
  const profile = await prisma.workerProfile.findUnique({ where: { userId: worker.id } });
  assert.equal(profile?.courierApprovalStatus, "SUSPENDED");
  assert.equal(profile?.deliveryEligible, false);
  const workerAccount = await prisma.user.findUnique({ where: { id: worker.id } });
  assert.equal(workerAccount?.accountStatus, "APPROVED");
  check("courier SUSPENDED blocks earnings while the global accountStatus stays APPROVED");

  await prisma.user.update({ where: { id: worker.id }, data: { accountStatus: AccountStatus.SUSPENDED } });
  const workerDenied = await request("/workers/earnings", workerToken);
  assert.equal(workerDenied.status, 403);
  assert.equal(workerDenied.body.error, "ACCOUNT_SUSPENDED");
  const nearbyDenied = await request("/gigs/nearby", workerToken);
  assert.equal(nearbyDenied.status, 403);
  check("suspended courier token is denied for earnings and discovery");

  const ordersBefore = await request("/commerce/orders", customerToken);
  assert.equal(ordersBefore.status, 200);
  await prisma.user.update({ where: { id: customer.id }, data: { accountStatus: AccountStatus.SUSPENDED } });
  const ordersDenied = await request("/commerce/orders", customerToken);
  assert.equal(ordersDenied.status, 403);
  const checkoutDenied = await request("/commerce/cart/checkout", customerToken, {
    method: "POST",
    body: "{}"
  });
  assert.equal(checkoutDenied.status, 403);
  const capabilitiesDenied = await request("/account/capabilities", customerToken);
  assert.equal(capabilitiesDenied.status, 403);
  const logout = await request("/auth/logout", customerToken, { method: "POST" });
  assert.equal(logout.status, 200);
  const stillDenied = await request("/auth/me", customerToken);
  assert.equal(stillDenied.status, 401);
  assert.equal(stillDenied.body.error, "INVALID_TOKEN");
  check("suspended customer token cannot shop, check out, or read capabilities; logout still responds");

  const otherMe = await request("/auth/me", otherToken);
  assert.equal(otherMe.status, 200);
  const otherLogout = await request("/auth/logout", otherToken, { method: "POST" });
  assert.equal(otherLogout.status, 200);
  const revokedOther = await request("/auth/me", otherToken);
  assert.equal(revokedOther.status, 401);
  assert.equal(revokedOther.body.error, "INVALID_TOKEN");
  const otherFresh = issueToken(await prisma.user.findUniqueOrThrow({ where: { id: other.id } }));
  const otherStill = await request("/auth/me", otherFresh);
  assert.equal(otherStill.status, 200);
  check("logout denylists the presented token; a still-valid account can use a different token");

  await prisma.user.update({ where: { id: worker.id }, data: { accountStatus: AccountStatus.APPROVED, roles: ["CLIENT"] } });
  const roleDenied = await request("/workers/earnings", workerToken);
  assert.equal(roleDenied.status, 403);
  assert.equal(roleDenied.body.error, "FORBIDDEN");
  check("removing WORKER in the database denies the old token");

  await prisma.user.update({
    where: { id: deleted.id },
    data: {
      accountStatus: AccountStatus.SUSPENDED,
      email: `deleted+${deleted.id}@deleted.local`,
      fullName: "Deleted User",
      passwordHash: null
    }
  });
  const deletedRes = await request("/auth/me", deletedToken);
  assert.equal(deletedRes.status, 401);
  assert.equal(deletedRes.body.error, "ACCOUNT_DELETED");
  check("deleted tombstone token is denied");

  const helperOrders = await request("/commerce/orders", helperToken);
  assert.equal(helperOrders.status, 200);
  const helperRow = await prisma.helperProfile.findUnique({ where: { userId: helperShopper.id } });
  assert.equal(helperRow?.status, "SUSPENDED");
  const helperAccount = await prisma.user.findUnique({ where: { id: helperShopper.id } });
  assert.equal(helperAccount?.accountStatus, "ACTIVE");
  check("helper suspension leaves shopping available");

  const bigie = await request("/bigie/tasks", otherToken);
  assert.equal(bigie.status, 404);
  let bigieStatus = 0;
  const bigieRes = {
    status(code: number) {
      bigieStatus = code;
      return this;
    },
    json() {
      return this;
    }
  };
  let bigieNext = false;
  await requireActiveBigieAccount(
    {
      auth: {
        userId: customer.id,
        roles: ["CLIENT"],
        accountStatus: AccountStatus.ACTIVE,
        defaultRole: "CLIENT"
      }
    } as never,
    bigieRes as never,
    () => {
      bigieNext = true;
    }
  );
  assert.equal(bigieNext, false);
  assert.equal(bigieStatus, 403);
  check("global suspension still blocks Bigie while the feature flag stays off");

  const selfReview = await request(`/admin/workers/${selfAdmin.id}/approve`, selfAdminToken, { method: "POST" });
  assert.equal(selfReview.status, 403);
  assert.equal(selfReview.body.code, "SELF_APPROVAL");
  const selfRow = await prisma.user.findUnique({ where: { id: selfAdmin.id } });
  assert.equal(selfRow?.accountStatus, "APPROVED");
  const audit = await prisma.auditLog.findFirst({
    where: { actorId: selfAdmin.id, action: "worker.self_review_denied", entityId: selfAdmin.id },
    orderBy: { createdAt: "desc" }
  });
  assert.ok(audit);
  const metadata = JSON.stringify(audit.metadata ?? {});
  assert.equal(metadata.includes("@"), false);
  assert.match(metadata, new RegExp(selfAdmin.id));
  assert.equal(Object.keys((audit.metadata ?? {}) as object).sort().join(","), "adminId,workerId");
  const allowed = await request(`/admin/workers/${pending.id}/approve`, otherAdminToken, { method: "POST" });
  assert.equal(allowed.status, 200);
  const pendingRow = await prisma.user.findUnique({ where: { id: pending.id } });
  const pendingProfile = await prisma.workerProfile.findUnique({ where: { userId: pending.id } });
  assert.equal(pendingRow?.accountStatus, "PENDING_APPROVAL");
  assert.equal(pendingProfile?.courierApprovalStatus, "APPROVED");
  check("admin cannot review their own worker profile; another admin writes courier approval only");

  await prisma.user.update({
    where: { id: worker.id },
    data: { roles: ["WORKER"], accountStatus: AccountStatus.APPROVED }
  });
  const reissued = issueToken(await prisma.user.findUniqueOrThrow({ where: { id: worker.id } }));
  const restricted: string[] = [];
  const liveWorker = connectSocket(reissued);
  const otherSocket = connectSocket(otherFresh);
  liveWorker.onAny((event, payload) => {
    const text = JSON.stringify(payload ?? {});
    if (/formattedAddress|addressLine1|street/i.test(text)) restricted.push(event);
  });
  await Promise.all([waitFor(liveWorker, "connect"), waitFor(otherSocket, "connect")]);
  const dropped = waitFor(liveWorker, "disconnect");
  await prisma.user.update({ where: { id: worker.id }, data: { accountStatus: AccountStatus.SUSPENDED } });
  liveWorker.emit("worker:available", {});
  liveWorker.emit("gig:join", { gigId: "00000000-0000-4000-8000-0000000000aa" });
  await dropped;
  assert.equal(otherSocket.connected, true);
  const rejected = connectSocket(reissued);
  const rejection = await waitFor(rejected, "connect_error");
  const reason = rejection instanceof Error ? rejection.message : String(rejection);
  assert.match(reason, /ACCOUNT_SUSPENDED|INVALID_TOKEN|AUTH_REQUIRED/);
  assert.equal(restricted.length, 0);
  await closeSocket(rejected);
  await closeSocket(otherSocket);
  await closeSocket(liveWorker);
  check("suspended socket is dropped, a new socket is rejected, and an unrelated socket stays up");

  const selfSuspend = await request(`/admin/workers/${selfAdmin.id}/suspend`, selfAdminToken, {
    method: "POST",
    body: JSON.stringify({ reason: "i3" })
  });
  assert.equal(selfSuspend.status, 403);
  assert.equal(selfSuspend.body.code, "SELF_APPROVAL");
  const pendingLive = await prisma.user.findUniqueOrThrow({ where: { id: pending.id } });
  const pendingToken = issueToken(pendingLive);
  const pendingSocket = connectSocket(pendingToken);
  await waitFor(pendingSocket, "connect");
  const pendingDropped = waitFor(pendingSocket, "disconnect");
  const suspendOther = await request(`/admin/workers/${pending.id}/suspend`, otherAdminToken, {
    method: "POST",
    body: JSON.stringify({ reason: "i3" })
  });
  assert.equal(suspendOther.status, 200);
  await pendingDropped;
  const pendingAgain = connectSocket(pendingToken);
  await waitFor(pendingAgain, "connect");
  pendingAgain.emit("worker:available", {});
  await new Promise((resolve) => setTimeout(resolve, 400));
  const suspendedProfile = await prisma.workerProfile.findUnique({ where: { userId: pending.id } });
  const suspendedAccount = await prisma.user.findUnique({ where: { id: pending.id } });
  assert.equal(suspendedProfile?.courierApprovalStatus, "SUSPENDED");
  assert.equal(suspendedProfile?.availabilityStatus, "OFFLINE");
  assert.equal(suspendedAccount?.accountStatus, "PENDING_APPROVAL");
  await closeSocket(pendingSocket);
  await closeSocket(pendingAgain);
  check("courier suspend drops a worker-only socket; reconnect is not a global suspension and availability stays off");

  console.log(`I3 auth security passed (${passed.length})`);
}

main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "auth security failed";
    console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
    process.exitCode = 1;
  })
  .finally(async () => {
    await cleanup().catch(() => undefined);
    const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
    await deleteTestOwnedRedisKeys(`rl:testns:${TEST_NS}:`).catch(() => undefined);
    await closeLocalTestResources({ server: isolatedServer, io: isolatedIo });
  });
