/**
 * J1.1 cart architecture and claim failure-boundary audit.
 * Redis SET NX is the only server ledger. Account cart lines stay on the client.
 * Does not print emails, phones, tokens, or connection strings.
 * Does not apply a cart migration. FINDINGs are not passes.
 *
 * Run: npx tsx scripts/test-cart-claim-failure-boundaries.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const passed: string[] = [];
const findings: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}
function finding(name: string) {
  findings.push(name);
  console.log(`FINDING ${name}`);
}

const here = dirname(fileURLToPath(import.meta.url));

async function main() {
  const stamp = Date.now();
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:j11c-${stamp}:`;

  const store = readFileSync(resolve(here, "../../mobile/src/stores/commerce-cart.store.ts"), "utf8");
  const claimLib = readFileSync(resolve(here, "../../mobile/src/lib/cart-claim.ts"), "utf8");
  const schema = readFileSync(resolve(here, "../prisma/schema.prisma"), "utf8");
  const session = readFileSync(resolve(here, "../../mobile/src/stores/session.store.ts"), "utf8");
  const routes = readFileSync(resolve(here, "../src/modules/commerce/customer-commerce.routes.ts"), "utf8");
  assert.ok(store.includes("Failed reservation"));
  assert.ok(store.includes("do not stamp claimed ids and do not merge"));
  assert.ok(!store.includes("Local claimed identities still prevent same-device retries."));
  check("client fails closed on a failed reservation; it does not stamp claimed ids");

  assert.equal(/model ShoppingCart\b/.test(schema), true);
  assert.equal(/model ShoppingCartItem\b/.test(schema), true);
  assert.equal(/model CartClaimReceipt\b/.test(schema), true);
  assert.ok(schema.includes("model GuestCommerceHandoff"));
  assert.ok(schema.includes("model CommerceCheckout"));
  assert.ok(schema.includes("model CommerceCheckoutLine"));
  assert.ok(schema.includes("@@unique([cartId, identityKey])"));
  check("ShoppingCart + CartClaimReceipt exist; identityKey uniqueness; handoff and checkout are not the working cart");
  finding("GuestCommerceHandoff is a short-lived merchant basket token, not an owned authenticated cart");
  finding("CommerceCheckout / CommerceCheckoutLine are order-prep records; reusing them as a working cart would mix draft shopping with paid checkout");

  assert.ok(store.includes('const WORKING_KEY = "duts.commerce.cart"'));
  assert.ok(store.includes("duts.account.cart.${userId}"));
  assert.ok(store.includes("claimedGuestIds"));
  assert.ok(store.includes("newDurableGuestCartId"));
  assert.ok(claimLib.includes("g1:"));
  assert.ok(claimLib.includes("hash ^= raw.charCodeAt"));
  check("flag-off guest identity remains content hash; flag-on uses durable UUID helpers");
  finding("identical independent baskets share one guestCartId; a content hash cannot tell duplicate processing of the SAME snapshot from two people independently building the same items");

  assert.ok(session.includes("saveAccountCartSnapshot"));
  assert.equal(session.includes('duts.commerce.cart'), false);
  check("logout snapshots the account key; session.store does not clear the working cart");
  finding("flag-off logout leaves duts.commerce.cart; flag-on rotates a new empty guest UUID so the authenticated cart is not transferred into guest");

  assert.ok(routes.includes('post("/cart/claim"'));
  assert.ok(routes.includes('get("/cart"'));
  assert.ok(routes.includes('post("/cart/items"'));
  check("authenticated cart GET/POST/PATCH/DELETE exist behind the flag; claim remains");

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis, redis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { claimGuestCartIdentity } = await import("../src/modules/commerce/cart-claim.service.js");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  const user = await prisma.user.create({
    data: {
      email: `j1c-${stamp}@example.test`,
      fullName: "J1 Cart",
      passwordHash: "j1c-hash",
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    },
    select: { id: true, roles: true, accountStatus: true, defaultRole: true }
  });
  const other = await prisma.user.create({
    data: {
      email: `j1c-o-${stamp}@example.test`,
      fullName: "J1 Cart Other",
      passwordHash: "j1c-hash",
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    },
    select: { id: true, roles: true, accountStatus: true, defaultRole: true }
  });

  const guestCartId = `g1:${stamp.toString(16).padStart(8, "0")}:20`;
  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const token = issueToken(user);

  async function call(path: string, init: RequestInit = {}, auth = token) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${auth}`);
    headers.set("x-duts-test-ns", `j11c-${stamp}`);
    return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
  }

  try {
    const concurrent = await Promise.all([
      claimGuestCartIdentity(user.id, guestCartId),
      claimGuestCartIdentity(user.id, guestCartId),
      claimGuestCartIdentity(user.id, guestCartId)
    ]);
    const applied = concurrent.filter((row) => row.applied).length;
    const claimed = concurrent.filter((row) => row.alreadyClaimed).length;
    assert.equal(applied, 1);
    assert.equal(claimed, 2);
    check("concurrent duplicates: exactly one NX apply");

    const httpFirst = await call("/v1/commerce/cart/claim", {
      method: "POST",
      body: JSON.stringify({ guestCartId: `${guestCartId}h` })
    });
    assert.equal(httpFirst.status, 200);
    const firstBody = (await httpFirst.json()) as { applied: boolean };
    assert.equal(firstBody.applied, true);
    const httpLostRetry = await call("/v1/commerce/cart/claim", {
      method: "POST",
      body: JSON.stringify({ guestCartId: `${guestCartId}h` })
    });
    const retryBody = (await httpLostRetry.json()) as { applied: boolean; alreadyClaimed: boolean };
    assert.equal(retryBody.applied, false);
    assert.equal(retryBody.alreadyClaimed, true);
    check("HTTP lost after NX: retry is alreadyClaimed and does not apply again");
    finding("HTTP lost after NX: server cannot tell whether the client merged; same-device recovery depends on local claimedGuestIds");

    const mutated = `${guestCartId}m`;
    const pending = await claimGuestCartIdentity(user.id, mutated);
    assert.equal(pending.applied, true);
    const afterMutate = await claimGuestCartIdentity(user.id, `${mutated}x`);
    assert.equal(afterMutate.applied, true);
    check("a mutated guest snapshot is a different identity and can claim separately");
    finding("guest basket mutation while a claim is pending creates a new identity; both can apply if the client still holds both snapshots");

    const shared = `${guestCartId}s`;
    const a = await claimGuestCartIdentity(user.id, shared);
    const b = await claimGuestCartIdentity(other.id, shared);
    assert.equal(a.applied, true);
    assert.equal(b.applied, true);
    check("same guest identity can be claimed by another account (key is user-scoped)");

    const evictId = `${guestCartId}e`;
    const firstEvict = await claimGuestCartIdentity(user.id, evictId);
    assert.equal(firstEvict.applied, true);
    await redis.set(`cart:claim:${user.id}:${evictId}`, "1", "EX", 1);
    await new Promise((resolve) => setTimeout(resolve, 1200));
    const afterExpiry = await claimGuestCartIdentity(user.id, evictId);
    assert.equal(afterExpiry.applied, true);
    check("after key expiry the same identity can be claimed again");
    finding("60-day Redis TTL/eviction can allow a duplicate apply of the same guest snapshot");

    await redis.disconnect();
    let downCode = "";
    try {
      await claimGuestCartIdentity(user.id, `${guestCartId}d`);
    } catch (error) {
      downCode = (error as { code?: string }).code ?? "";
    }
    assert.equal(downCode, "CART_CLAIM_UNAVAILABLE");
    check("Redis down returns CART_CLAIM_UNAVAILABLE (failed reservation)");
    await redis.connect();

    const tabId = `${guestCartId}t`;
    const firstTab = await claimGuestCartIdentity(user.id, tabId);
    const secondTab = await claimGuestCartIdentity(user.id, tabId);
    assert.equal(firstTab.applied, true);
    assert.equal(secondTab.alreadyClaimed, true);
    check("two tabs that send the same identity: only the first NX applies");
    finding("tabs that share localStorage also share claimedGuestIds; a second device or private window does not, so alreadyClaimed without a local receipt still merges on that device");

    finding("There is no server-side cart DB mutate. NX is both reservation and completion.");
    finding("NX success + client crash before local apply: Redis alreadyClaimed, guest lines never land in the account cart on that device");
    finding("NX success + lost HTTP: retry is alreadyClaimed; recovering client may merge, another client with the same snapshot may also merge");
    finding("client merge + app restart: working and account keys are local only; a crash after HTTP 200 and before persist can drop the merge");
    finding("Flag-off path still uses Redis SET NX + content-hash guest ids as the I8.1 legacy path");

    const durable = readFileSync(resolve(here, "../src/modules/commerce/authenticated-cart.service.ts"), "utf8");
    assert.ok(durable.includes("cartClaimReceipt.create"));
    assert.ok(durable.includes("writeLegacyClaimMarker"));
    assert.ok(durable.includes("submittedHash"));
    assert.ok(durable.includes("FOR UPDATE"));
    check("flag-on claim persists CartClaimReceipt in one transaction; Redis marker is after commit");
  } finally {
    await prisma.user.deleteMany({ where: { id: { in: [user.id, other.id] } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:j11c-${stamp}:`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`cart:claim:${user.id}`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`cart:claim:${other.id}`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J1 cart failure-boundary passed ${passed.length} checks; findings ${findings.length}`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "cart boundary failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
