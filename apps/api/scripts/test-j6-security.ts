/**
 * J6 object-level auth, input validation, secrets, cart integrity.
 * Run: npx tsx scripts/test-j6-security.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));
const NS = `j6x-${stamp}`;

function email(label: string) {
  return `j6x-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:${NS}:`;
  process.env.NOTIFICATION_TRANSPORT = "mock";
  process.env.OUTBOX_INLINE_DRAIN = "false";
  process.env.OUTBOX_WORKER_ENABLED = "false";
  process.env.AUTHENTICATED_CART_ENABLED = "true";
  const previousFlag = process.env.BIGIE_ENABLED;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken, changePassword } = await import("../src/modules/auth/auth.service.js");
  const { hashPassword } = await import("../src/lib/password.js");
  const { persistInAppNotification } = await import("../src/modules/notifications/inbox.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  await connectRedis();

  const password = `J6x-${stamp}Aa1`;
  const hash = await hashPassword(password);

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: hash, emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true, sessionVersion: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const owner = await person("owner", { fullName: "J6X Owner", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" });
  const stranger = await person("stranger", { fullName: "J6X Stranger", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" });
  process.env.BIGIE_PILOT_USER_IDS = [owner.id, stranger.id].join(",");

  const cart = await prisma.shoppingCart.create({
    data: {
      userId: owner.id,
      revision: 3,
      items: {
        create: {
          catalogProductId: "00000000-0000-4000-8000-000000000011",
          shopId: "00000000-0000-4000-8000-000000000012",
          identityKey: `j6x-${stamp}`,
          quantity: 2,
          name: "J6X Item",
          unitPriceCents: 700
        }
      }
    }
  });
  const note = await persistInAppNotification({
    userId: owner.id,
    title: "Private note",
    body: "Owner only",
    type: "TEST",
    idempotencyKey: `j6x-note-${stamp}`
  });

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const API = `http://127.0.0.1:${port}/v1`;
  const ownerToken = issueToken(owner);
  const strangerToken = issueToken(stranger);

  async function request(path: string, token?: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (!headers.has("Content-Type") && init.body) headers.set("Content-Type", "application/json");
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", NS);
    const res = await fetch(`${API}${path}`, { ...init, headers });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, body };
  }

  try {
    const me = await request("/auth/me", ownerToken);
    assert.equal(me.status, 200);
    const user = me.body.user as Record<string, unknown>;
    assert.equal(user.passwordHash, undefined);
    assert.equal(user.sessionVersion, undefined);
    check("auth/me omits passwordHash and sessionVersion");

    const strangerCart = await request("/commerce/cart", strangerToken);
    assert.equal(strangerCart.status, 200);
    const sCart = strangerCart.body.cart as { items?: unknown[]; userId?: string };
    assert.notEqual(sCart?.userId, owner.id);
    assert.equal((sCart?.items ?? []).length === 0 || sCart?.userId === stranger.id, true);
    check("stranger cannot read owner cart items");

    const noteId = "id" in note ? String((note as { id?: string }).id ?? "") : "";
    const listed = await request("/notifications", strangerToken);
    assert.equal(listed.status, 200);
    const rows = (listed.body.notifications ?? listed.body.items ?? listed.body) as unknown;
    const asArray = Array.isArray(rows) ? rows : [];
    const leaked = asArray.some((row) => {
      if (!row || typeof row !== "object") return false;
      const rec = row as { id?: string; userId?: string };
      return rec.id === noteId || rec.userId === owner.id;
    });
    assert.equal(leaked, false);
    check("stranger inbox does not include owner notifications");

    const extra = await request("/auth/login", undefined, {
      method: "POST",
      body: JSON.stringify({ email: email("owner"), password, unexpectedAdmin: true, roles: ["ADMIN"] })
    });
    assert.equal(extra.status, 200);
    const extraUser = (extra.body.user as Record<string, unknown>) ?? {};
    const extraRoles = extraUser.roles as string[] | undefined;
    assert.equal(extraRoles?.includes("ADMIN"), false);
    check("unexpected login fields cannot grant ADMIN");

    const long = await request("/auth/login", undefined, {
      method: "POST",
      body: JSON.stringify({ email: `${"a".repeat(500)}@example.test`, password: "x".repeat(5000) })
    });
    assert.ok(long.status === 400 || long.status === 401 || long.status === 413 || long.status === 422);
    check("oversized login payload is rejected");

    const negative = await request("/commerce/cart/items", ownerToken, {
      method: "POST",
      body: JSON.stringify({ catalogProductId: "not-a-uuid", quantity: -3 })
    });
    assert.ok(negative.status === 400 || negative.status === 404 || negative.status === 422);
    check("invalid cart quantity/id is rejected");

    await changePassword(owner.id, { currentPassword: password, password: `${password}2`, confirmPassword: `${password}2` });
    const cartAfter = await prisma.shoppingCart.findUniqueOrThrow({
      where: { userId: owner.id },
      include: { items: true }
    });
    assert.equal(cartAfter.id, cart.id);
    assert.equal(cartAfter.revision, 3);
    assert.equal(cartAfter.items[0]?.quantity, 2);
    check("password change does not delete or duplicate cart rows");

    const helmetSource = readFileSync(resolve(here, "../src/app.ts"), "utf8");
    assert.match(helmetSource, /helmet/);
    assert.match(helmetSource, /cors/);
    check("Helmet and CORS remain wired in the API app");

    const envSource = readFileSync(resolve(here, "../src/config/env.ts"), "utf8");
    assert.match(envSource, /CORS_ORIGINS: z.string\(\)\.default\("\*"\)/);
    assert.match(envSource, /selectCorsOrigin/);
    const { selectCorsOrigin, PRODUCTION_WEB_ORIGINS } = await import("../src/config/cors-origin.js");
    assert.equal(selectCorsOrigin({ corsOrigins: "*", nodeEnv: "development" }), true);
    assert.deepEqual(
      selectCorsOrigin({ corsOrigins: "*", nodeEnv: "production", appEnv: "production" }),
      [...PRODUCTION_WEB_ORIGINS]
    );
    check("development CORS * stays local-only; production ignores wildcard");
  } finally {
    await prisma.shoppingCartItem.deleteMany({ where: { cart: { userId: { in: createdUsers } } } }).catch(() => undefined);
    await prisma.shoppingCart.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.notification.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.passwordResetToken.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:${NS}:`).catch(() => 0);
    await closeLocalTestResources({ server: httpServer, io });
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
  }

  console.log(`J6 security passed ${passed.length} checks`);
}

void main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "j6 security failed";
    console.error(message);
    process.exitCode = 1;
  });
