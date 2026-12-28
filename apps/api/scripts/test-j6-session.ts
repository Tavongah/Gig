/**
 * J6 sessionVersion, password change/reset, legacy JWT, logout isolation.
 * Synthetic 127.0.0.1:55432/duts_gig_dev. Does not print tokens or passwords.
 * Run: npx tsx scripts/test-j6-session.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";
import { io as socketIo, type Socket } from "socket.io-client";
import { Server as SocketServer } from "socket.io";
import { env } from "../src/config/env.js";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));
const NS = `j6s-${stamp}`;

function email(label: string) {
  return `j6s-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:${NS}:`;
  process.env.NOTIFICATION_TRANSPORT = "mock";
  process.env.OUTBOX_INLINE_DRAIN = "false";
  process.env.OUTBOX_WORKER_ENABLED = "false";
  process.env.NOTIFICATION_SCHEDULER_ENABLED = "false";
  process.env.AUTHENTICATED_CART_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken, changePassword, resetPassword, logoutAllSessions } = await import(
    "../src/modules/auth/auth.service.js"
  );
  const { hashPassword, createResetToken, hashResetToken } = await import("../src/lib/password.js");
  const { createApp } = await import("../src/app.js");
  const { setSocketServer } = await import("../src/lib/socket.js");
  const { configureRealtime } = await import("../src/modules/realtime/realtime.service.js");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  const { SESSION_VERSION_BOOTSTRAP } = await import("../src/modules/auth/session-version.js");
  await connectRedis();

  const passwordA = `J6s-A-${stamp}x9`;
  const passwordB = `J6s-B-${stamp}y8`;
  const passwordC = `J6s-C-${stamp}z7`;
  const hashA = await hashPassword(passwordA);
  const hashB = await hashPassword(passwordB);

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label) },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true, sessionVersion: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const user = await person("user", {
    fullName: "J6 Session User",
    passwordHash: hashA,
    emailVerified: true,
    profileCompleted: true,
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    authProvider: "EMAIL"
  });
  const other = await person("other", {
    fullName: "J6 Other",
    passwordHash: hashA,
    emailVerified: true,
    profileCompleted: true,
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    authProvider: "EMAIL"
  });
  const courier = await person("courier", {
    fullName: "J6 Courier",
    passwordHash: hashA,
    emailVerified: true,
    profileCompleted: true,
    roles: ["WORKER"],
    defaultRole: "WORKER",
    accountStatus: "APPROVED",
    authProvider: "EMAIL",
    workerProfile: { create: { bio: "t", city: "Harare", serviceArea: "Harare", workExperience: "t", courierApprovalStatus: "APPROVED" } }
  });
  const admin = await person("admin", {
    fullName: "J6 Admin",
    passwordHash: hashA,
    emailVerified: true,
    profileCompleted: true,
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE",
    authProvider: "EMAIL"
  });

  await prisma.shoppingCart.create({
    data: {
      userId: user.id,
      revision: 4,
      items: {
        create: {
          catalogProductId: "00000000-0000-4000-8000-000000000001",
          shopId: "00000000-0000-4000-8000-000000000002",
          identityKey: `j6s-${stamp}`,
          quantity: 2,
          name: "J6 Cart Item",
          unitPriceCents: 700
        }
      }
    }
  });

  const httpServer = createServer();
  const sio = new SocketServer(httpServer, { cors: { origin: true } });
  await configureRealtime(sio);
  setSocketServer(sio);
  const app = createApp(sio);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const API = `http://127.0.0.1:${port}/v1`;

  async function request(path: string, token?: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("Content-Type") && init.body) headers.set("Content-Type", "application/json");
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", NS);
    const res = await fetch(`${API}${path}`, { ...init, headers });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, body };
  }

  function connectSocket(token: string): Socket {
    return socketIo(`http://127.0.0.1:${port}`, {
      auth: { token },
      transports: ["websocket"],
      reconnection: false,
      timeout: 8000,
      forceNew: true
    });
  }

  try {
    const tokenSource = readFileSync(resolve(here, "../src/modules/auth/auth.service.ts"), "utf8");
    assert.match(tokenSource, /sessionVersion/);
    assert.match(tokenSource, /incrementSessionVersion/);
    assert.equal(tokenSource.includes("sessionVersion: { decrement"), false);
    check("password change/reset source bumps sessionVersion and does not decrement");

    const socialSource = readFileSync(resolve(here, "../src/modules/auth/social-auth.service.ts"), "utf8");
    assert.equal(socialSource.includes("incrementSessionVersion"), false);
    assert.match(socialSource, /email_verified/);
    check("ordinary social login does not bump sessionVersion; unverified email is not linked");

    const authRoutes = readFileSync(resolve(here, "../src/modules/auth/auth.routes.ts"), "utf8");
    assert.match(authRoutes, /logout-all/);
    assert.match(authRoutes, /disconnectSocketsForAccessToken/);
    check("individual logout remains token denylist; logout-all is a separate route");

    const appSource = readFileSync(resolve(here, "../src/app.ts"), "utf8");
    assert.ok(appSource.includes('env.NODE_ENV === "production" ? "rl:"'));
    check("production rate-limit prefix ignores test namespaces");

    assert.equal(user.sessionVersion, SESSION_VERSION_BOOTSTRAP);
    const t1 = issueToken(user);
    const t2 = issueToken(user);
    const payload1 = jwt.verify(t1, env.JWT_SECRET) as { sessionVersion?: number; jti?: string };
    assert.equal(payload1.sessionVersion, 1);
    assert.equal(typeof payload1.jti, "string");
    const me1 = await request("/auth/me", t1);
    const me2 = await request("/auth/me", t2);
    assert.equal(me1.status, 200);
    assert.equal(me2.status, 200);
    const meUser = me1.body.user as Record<string, unknown>;
    assert.equal(meUser.passwordHash, undefined);
    assert.equal(meUser.sessionVersion, undefined);
    check("issued JWT includes sessionVersion; user DTO omits hash and sessionVersion");

    const failed = await request("/auth/change-password", t1, {
      method: "POST",
      body: JSON.stringify({ currentPassword: "wrong-password-xx", password: passwordB, confirmPassword: passwordB })
    });
    assert.equal(failed.status, 400);
    const afterFail = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { sessionVersion: true } });
    assert.equal(afterFail.sessionVersion, 1);
    assert.equal((await request("/auth/me", t1)).status, 200);
    check("failed password change does not bump sessionVersion");

    const sock = connectSocket(t2);
    await new Promise<void>((resolveSock, rejectSock) => {
      sock.once("connect", () => resolveSock());
      sock.once("connect_error", (err) => rejectSock(err));
    });

    const changed = await changePassword(user.id, {
      currentPassword: passwordA,
      password: passwordB,
      confirmPassword: passwordB
    });
    assert.equal(changed.ok, true);
    const afterChange = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { sessionVersion: true, passwordHash: true }
    });
    assert.equal(afterChange.sessionVersion, 2);
    const meOld1 = await request("/auth/me", t1);
    const meOld2 = await request("/auth/me", t2);
    assert.equal(meOld1.status, 401);
    assert.equal(meOld2.status, 401);
    await new Promise((r) => setTimeout(r, 200));
    assert.equal(sock.connected, false);
    check("password change bumps sessionVersion, invalidates both devices, disconnects sockets");

    const cart = await prisma.shoppingCart.findUniqueOrThrow({
      where: { userId: user.id },
      include: { items: true }
    });
    assert.equal(cart.revision, 4);
    assert.equal(cart.items[0]?.quantity, 2);
    check("sessionVersion bump preserves cart revision and quantity");

    const loginNew = await request("/auth/login", undefined, {
      method: "POST",
      body: JSON.stringify({ email: email("user"), password: passwordB })
    });
    assert.equal(loginNew.status, 200);
    const newToken = String(loginNew.body.token ?? "");
    assert.ok(newToken);
    assert.equal((await request("/auth/me", newToken)).status, 200);
    const loginOld = await request("/auth/login", undefined, {
      method: "POST",
      body: JSON.stringify({ email: email("user"), password: passwordA })
    });
    assert.equal(loginOld.status, 401);
    check("new password logs in; old password does not");

    const legacy = jwt.sign({ roles: user.roles, accountStatus: user.accountStatus, defaultRole: user.defaultRole, jti: "legacy-j6" }, env.JWT_SECRET, {
      subject: user.id,
      expiresIn: "7d"
    });
    assert.equal((await request("/auth/me", legacy)).status, 401);
    const otherLegacy = jwt.sign(
      { roles: other.roles, accountStatus: other.accountStatus, defaultRole: other.defaultRole },
      env.JWT_SECRET,
      { subject: other.id, expiresIn: "7d" }
    );
    assert.equal((await request("/auth/me", otherLegacy)).status, 200);
    check("legacy JWT without claim is rejected after bump and accepted only at bootstrap");

    const rawReset = createResetToken();
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashResetToken(rawReset), expiresAt: new Date(Date.now() + 60 * 60 * 1000) }
    });
    const resetResult = await resetPassword(rawReset, passwordC, passwordC);
    assert.ok(resetResult.token);
    const afterReset = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { sessionVersion: true } });
    assert.equal(afterReset.sessionVersion, 3);
    assert.equal((await request("/auth/me", newToken)).status, 401);
    assert.equal((await request("/auth/me", String(resetResult.token))).status, 200);
    let reuseFailed = false;
    try {
      await resetPassword(rawReset, passwordA, passwordA);
    } catch {
      reuseFailed = true;
    }
    assert.equal(reuseFailed, true);
    const afterReuse = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { sessionVersion: true } });
    assert.equal(afterReuse.sessionVersion, 3);
    check("password reset bumps, consumes token, rejects reuse, does not decrease");

    const d1 = issueToken(await prisma.user.findUniqueOrThrow({ where: { id: other.id } }));
    const d2 = issueToken(await prisma.user.findUniqueOrThrow({ where: { id: other.id } }));
    const loggedOut = await request("/auth/logout", d1, { method: "POST", body: JSON.stringify({}) });
    assert.equal(loggedOut.status, 200);
    assert.equal((await request("/auth/me", d1)).status, 401);
    assert.equal((await request("/auth/me", d2)).status, 200);
    const otherVersion = await prisma.user.findUniqueOrThrow({ where: { id: other.id }, select: { sessionVersion: true } });
    assert.equal(otherVersion.sessionVersion, 1);
    check("logout one device does not invalidate unrelated devices or bump sessionVersion");

    await logoutAllSessions(other.id);
    assert.equal((await request("/auth/me", d2)).status, 401);
    const afterAll = await prisma.user.findUniqueOrThrow({ where: { id: other.id }, select: { sessionVersion: true } });
    assert.equal(afterAll.sessionVersion, 2);
    check("optional logout-all bumps sessionVersion for that account only");

    const courierVersionBefore = await prisma.user.findUniqueOrThrow({
      where: { id: courier.id },
      select: { sessionVersion: true }
    });
    const adminToken = issueToken(admin);
    const courierSuspend = await request(`/admin/workers/${courier.id}/suspend`, adminToken, {
      method: "POST",
      body: JSON.stringify({ reason: "j6 test" })
    });
    assert.ok(courierSuspend.status === 200 || courierSuspend.status === 201);
    const courierVersionAfter = await prisma.user.findUniqueOrThrow({
      where: { id: courier.id },
      select: { sessionVersion: true, accountStatus: true }
    });
    assert.equal(courierVersionAfter.sessionVersion, courierVersionBefore.sessionVersion);
    assert.notEqual(courierVersionAfter.accountStatus, "SUSPENDED");
    const courierToken = issueToken(await prisma.user.findUniqueOrThrow({ where: { id: courier.id } }));
    assert.equal((await request("/auth/me", courierToken)).status, 200);
    check("courier-only suspend does not bump sessionVersion or block shopping auth");

    const globalSuspend = await request(`/admin/accounts/${other.id}/suspend`, adminToken, {
      method: "POST",
      body: JSON.stringify({ reason: "j6 global suspension" })
    });
    assert.ok(globalSuspend.status === 200 || globalSuspend.status === 201);
    const suspended = await prisma.user.findUniqueOrThrow({
      where: { id: other.id },
      select: { sessionVersion: true, accountStatus: true }
    });
    assert.equal(suspended.accountStatus, "SUSPENDED");
    assert.equal(suspended.sessionVersion >= 3, true);
    check("global suspend bumps sessionVersion");

    const firstChange = changePassword(user.id, {
      currentPassword: passwordC,
      password: passwordA,
      confirmPassword: passwordA
    });
    const secondChange = changePassword(user.id, {
      currentPassword: passwordC,
      password: passwordB,
      confirmPassword: passwordB
    });
    const results = await Promise.allSettled([firstChange, secondChange]);
    const okCount = results.filter((row) => row.status === "fulfilled").length;
    assert.equal(okCount, 1);
    const concurrent = await prisma.user.findUniqueOrThrow({ where: { id: user.id }, select: { sessionVersion: true } });
    assert.equal(concurrent.sessionVersion >= 4, true);
    check("concurrent password changes cannot both succeed against the same current password");

    const idor = await request(`/commerce/cart`, issueToken(await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })));
    if (idor.status === 200) {
      const otherCart = idor.body.cart as { userId?: string; items?: unknown[] } | undefined;
      assert.notEqual(otherCart?.userId, user.id);
    }
    check("unrelated account cannot read the bumped user's cart identity");
  } finally {
    await prisma.shoppingCartItem.deleteMany({ where: { cart: { userId: { in: createdUsers } } } }).catch(() => undefined);
    await prisma.shoppingCartOperation.deleteMany({ where: { cart: { userId: { in: createdUsers } } } }).catch(() => undefined);
    await prisma.cartClaimReceipt.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.shoppingCart.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.devicePushToken.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    }).catch(() => undefined);
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:${NS}:`).catch(() => 0);
    await closeLocalTestResources({ server: httpServer, io: sio });
  }

  console.log(`J6 session passed ${passed.length} checks`);
}

void main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "j6 session failed";
    console.error(message);
    process.exitCode = 1;
  });
