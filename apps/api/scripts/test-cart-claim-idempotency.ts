/**
 * I8.1 guest-cart claim ledger and rate-limit isolation.
 * Synthetic user on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-cart-claim-idempotency.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  const stamp = Date.now();
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:i81-${stamp}:`;
  process.env.RATE_LIMIT_MAX = "8";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { claimGuestCartIdentity } = await import("../src/modules/commerce/cart-claim.service.js");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  const user = await prisma.user.create({
    data: {
      email: `i81-cart-${stamp}@example.test`,
      fullName: "I81 Cart",
      passwordHash: "i81-cart-hash",
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    }
  });
  const guestCartId = `g1:${stamp.toString(16).padStart(8, "0")}:12`;
  const ns = `i81-cart-${stamp}`;
  let server: Server | undefined;
  let ioServer: { close: (cb?: (err?: Error) => void) => void } | undefined;

  try {
    const first = await claimGuestCartIdentity(user.id, guestCartId);
    assert.equal(first.applied, true);
    assert.equal(first.alreadyClaimed, false);
    const second = await claimGuestCartIdentity(user.id, guestCartId);
    assert.equal(second.applied, false);
    assert.equal(second.alreadyClaimed, true);
    const otherBasket = await claimGuestCartIdentity(user.id, `${guestCartId}x`);
    assert.equal(otherBasket.applied, true);
    check("same guest-basket identity claims once; a different identity still applies");

    const httpServer = createServer();
    const io = new SocketServer(httpServer, { cors: { origin: true } });
    ioServer = io;
    const app = createApp(io);
    httpServer.removeAllListeners("request");
    httpServer.on("request", app);
    server = httpServer;
    await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (httpServer.address() as AddressInfo).port;
    const token = issueToken(user);

    async function call(path: string, init: RequestInit = {}, testNs = ns) {
      const headers = new Headers(init.headers);
      if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
      headers.set("authorization", `Bearer ${token}`);
      headers.set("x-duts-test-ns", testNs);
      return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    }

    const claimA = await call("/v1/commerce/cart/claim", {
      method: "POST",
      body: JSON.stringify({ guestCartId: `g1:http${stamp}:20` })
    });
    assert.equal(claimA.status, 200, `claim A ${claimA.status}`);
    const bodyA = (await claimA.json()) as { applied: boolean; alreadyClaimed: boolean };
    assert.equal(bodyA.applied, true);
    const claimAAgain = await call("/v1/commerce/cart/claim", {
      method: "POST",
      body: JSON.stringify({ guestCartId: `g1:http${stamp}:20` })
    });
    const bodyAgain = (await claimAAgain.json()) as { applied: boolean; alreadyClaimed: boolean };
    assert.equal(claimAAgain.status, 200);
    assert.equal(bodyAgain.alreadyClaimed, true);
    check("HTTP claim of the same guest cart is idempotent");

    const statuses: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      const res = await call("/v1/commerce/public-config", {}, `i81-rl-${stamp}`);
      statuses.push(res.status);
    }
    assert.equal(statuses.includes(429), true, "over-limit requests still return 429");
    const otherNs = await call("/v1/commerce/public-config", {}, `i81-rl-other-${stamp}`);
    assert.equal(otherNs.status, 200, `isolated namespace is not blocked ${otherNs.status}`);
    check("real over-limit still 429; a different test namespace is unaffected");
  } finally {
    await prisma.user.deleteMany({ where: { id: user.id } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:i81-${stamp}:`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:i81-cart-${stamp}`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:i81-rl-${stamp}`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`cart:claim:${user.id}`).catch(() => undefined);
    await closeLocalTestResources({ server, io: ioServer });
  }

  console.log(`I8.1 cart claim passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "cart claim failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
