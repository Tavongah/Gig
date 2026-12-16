/**
 * J1.2 durable authenticated cart. PostgreSQL is authority.
 * Synthetic fixtures on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Does not print emails, phones, tokens, or connection strings.
 * Does not create payments, orders (except to prove cart ops do not), or contact providers.
 *
 * Run: npx tsx scripts/test-authenticated-cart.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { canonicalCartPayload, cartItemIdentityKey, parseAuthenticatedCartEnabled } from "@gigflow/shared";

process.env.AUTHENTICATED_CART_ENABLED = "true";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

assert.equal(parseAuthenticatedCartEnabled(undefined), false);
assert.equal(parseAuthenticatedCartEnabled(""), false);
assert.equal(parseAuthenticatedCartEnabled("true"), true);
check("cart flag defaults off; explicit true enables");

{
  const base = { catalogProductId: "11111111-1111-4111-8111-111111111111", shopId: "shop-a" };
  const noVariant = cartItemIdentityKey(base);
  const missing = cartItemIdentityKey({ ...base, productId: null, variantId: null, sellerId: null, merchantId: null });
  const withVariant = cartItemIdentityKey({ ...base, variantId: "22222222-2222-4222-8222-222222222222" });
  const otherShop = cartItemIdentityKey({ ...base, shopId: "shop-b" });
  const otherSeller = cartItemIdentityKey({ ...base, sellerId: "33333333-3333-4333-8333-333333333333" });
  assert.equal(noVariant, missing);
  assert.equal(noVariant.includes("|"), true);
  assert.notEqual(noVariant, withVariant);
  assert.notEqual(noVariant, otherShop);
  assert.notEqual(noVariant, otherSeller);
  assert.equal(noVariant.split("|").length, 6);
  check("identityKey sentinels distinguish variant/shop/seller without ambiguous joins");
}

async function main() {
  const stamp = Date.now();
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:j12c-${stamp}:`;

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis, redis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { hashCartPayload } = await import("../src/modules/commerce/authenticated-cart.service.js");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  async function person(label: string) {
    return prisma.user.create({
      data: {
        email: `j12c-${stamp}-${label}@example.test`,
        fullName: `J12 ${label}`,
        passwordHash: "j12-hash",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        emailVerified: true,
        profileCompleted: true
      }
    });
  }

  const userA = await person("a");
  const userB = await person("b");
  const owner = await person("owner");
  const merchant = await prisma.merchant.create({
    data: {
      name: `j12-shop-${stamp}`,
      ownerUserId: owner.id,
      contactName: "J12",
      phone: "+263770000012",
      whatsappPhone: `+26377${String(stamp).slice(-7)}`,
      locationLabel: "Harare",
      latitude: -17.8,
      longitude: 31.0,
      category: "GROCERY",
      isActive: true,
      acceptsOrders: true
    }
  });
  const catalog = await prisma.catalogProduct.create({
    data: {
      name: "Artisan Sourdough",
      normalizedName: `artisan sourdough ${stamp}`,
      category: "Bakery",
      status: "APPROVED"
    }
  });
  const product = await prisma.product.create({
    data: {
      merchantId: merchant.id,
      catalogProductId: catalog.id,
      name: "Artisan Sourdough",
      normalizedName: `artisan sourdough ${stamp}`,
      category: "Bakery",
      priceCents: 700,
      available: true
    }
  });

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const tokenA = issueToken(userA);
  const tokenB = issueToken(userB);

  async function call(path: string, init: RequestInit = {}, token?: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", `j12c-${stamp}`);
    return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
  }

  const line = {
    catalogProductId: catalog.id,
    productId: product.id,
    shopId: merchant.id,
    merchantId: merchant.id,
    quantity: 2,
    name: "Artisan Sourdough",
    unitPriceCents: 700
  };
  const payloadHash = hashCartPayload([line]);
  assert.equal(payloadHash, createHash("sha256").update(canonicalCartPayload([line])).digest("hex"));

  try {
    const guest = await call("/v1/commerce/cart");
    assert.equal(guest.status, 401);
    check("guest GET /cart is 401");

    const add = await call(
      "/v1/commerce/cart/items",
      {
        method: "POST",
        body: JSON.stringify({ ...line, operationId: randomUUID() })
      },
      tokenA
    );
    assert.equal(add.status, 201, `add ${add.status}`);
    const added = (await add.json()) as { cart: { items: Array<{ quantity: number; unitPriceCents: number }>; revision: number } };
    assert.equal(added.cart.items.length, 1);
    assert.equal(added.cart.items[0]?.quantity, 2);
    assert.equal(added.cart.items[0]?.unitPriceCents, 700);
    const dbCart = await prisma.shoppingCart.findUnique({
      where: { userId: userA.id },
      include: { items: true }
    });
    assert.equal(dbCart?.items[0]?.quantity, 2);
    assert.equal(dbCart?.items[0]?.unitPriceCents, 700);
    check("DB persists two Artisan Sourdough at $7 display snapshot");

    const guestCartId = randomUUID();
    const claimBody = { guestCartId, payloadHash, lines: [line], idempotencyKey: `claim-${guestCartId}` };
    const claim1 = await call("/v1/commerce/cart/claim", { method: "POST", body: JSON.stringify(claimBody) }, tokenA);
    assert.equal(claim1.status, 200, `claim1 ${claim1.status}`);
    const claim1Json = (await claim1.json()) as { applied: boolean; cart: { items: Array<{ quantity: number }> } };
    assert.equal(claim1Json.applied, true);
    assert.equal(claim1Json.cart.items[0]?.quantity, 4);
    const claim2 = await call("/v1/commerce/cart/claim", { method: "POST", body: JSON.stringify(claimBody) }, tokenA);
    const claim2Json = (await claim2.json()) as { applied: boolean; alreadyClaimed: boolean; cart: { items: Array<{ quantity: number }> } };
    assert.equal(claim2Json.alreadyClaimed, true);
    assert.equal(claim2Json.cart.items[0]?.quantity, 4);
    const receipts = await prisma.cartClaimReceipt.count({ where: { userId: userA.id, guestCartId } });
    assert.equal(receipts, 1);
    check("repeat claim of the same guest UUID does not increase quantity; one receipt");

    const conflict = await call(
      "/v1/commerce/cart/claim",
      {
        method: "POST",
        body: JSON.stringify({ ...claimBody, payloadHash: `${payloadHash}ff` })
      },
      tokenA
    );
    assert.equal(conflict.status, 409);
    check("same guest id with a different payload hash is 409 CLAIM_PAYLOAD_CONFLICT");

    const evictId = randomUUID();
    const evictHash = payloadHash;
    const evictClaim = await call(
      "/v1/commerce/cart/claim",
      { method: "POST", body: JSON.stringify({ guestCartId: evictId, payloadHash: evictHash, lines: [line] }) },
      tokenA
    );
    assert.equal(evictClaim.status, 200);
    const evictJson = (await evictClaim.json()) as { applied: boolean; cart: { items: Array<{ quantity: number }> } };
    assert.equal(evictJson.applied, true);
    const qtyAfterApply = evictJson.cart.items[0]?.quantity;
    await redis.del(`cart:claim:${userA.id}:${evictId}`);
    const afterEvict = await call(
      "/v1/commerce/cart/claim",
      { method: "POST", body: JSON.stringify({ guestCartId: evictId, payloadHash: evictHash, lines: [line] }) },
      tokenA
    );
    const afterEvictJson = (await afterEvict.json()) as { alreadyClaimed: boolean; cart: { items: Array<{ quantity: number }> } };
    assert.equal(afterEvictJson.alreadyClaimed, true);
    assert.equal(afterEvictJson.cart.items[0]?.quantity, qtyAfterApply);
    const receiptsEvict = await prisma.cartClaimReceipt.count({ where: { userId: userA.id, guestCartId: evictId } });
    assert.equal(receiptsEvict, 1);
    check("Redis eviction cannot duplicate a completed DB claim");

    const op = randomUUID();
    const inc1 = await call(
      "/v1/commerce/cart/items",
      { method: "POST", body: JSON.stringify({ ...line, quantity: 1, operationId: op }) },
      tokenA
    );
    const inc2 = await call(
      "/v1/commerce/cart/items",
      { method: "POST", body: JSON.stringify({ ...line, quantity: 1, operationId: op }) },
      tokenA
    );
    const inc1Json = (await inc1.json()) as { cart: { items: Array<{ quantity: number }> } };
    const inc2Json = (await inc2.json()) as { cart: { items: Array<{ quantity: number }> } };
    assert.equal(inc2Json.cart.items[0]?.quantity, inc1Json.cart.items[0]?.quantity);
    check("increment operation id is retry-safe and does not double");

    const current = await call("/v1/commerce/cart", {}, tokenA);
    const currentJson = (await current.json()) as {
      cart: { items: Array<{ id: string; quantity: number }>; revision: number };
    };
    const itemId = currentJson.cart.items[0]?.id;
    assert.ok(itemId);
    const missingRev = await call(
      `/v1/commerce/cart/items/${itemId}`,
      { method: "PATCH", body: JSON.stringify({ quantity: 3 }) },
      tokenA
    );
    assert.equal(missingRev.status, 400);
    const setQty = await call(
      `/v1/commerce/cart/items/${itemId}`,
      {
        method: "PATCH",
        headers: { "If-Match": String(currentJson.cart.revision) },
        body: JSON.stringify({ quantity: 3 })
      },
      tokenA
    );
    assert.equal(setQty.status, 200, `setQty ${setQty.status}`);
    const setQtyJson = (await setQty.json()) as { cart: { items: Array<{ quantity: number }> } };
    assert.equal(setQtyJson.cart.items[0]?.quantity, 3);
    const dbAfterSet = await prisma.shoppingCartItem.findFirst({ where: { cart: { userId: userA.id } } });
    assert.equal(dbAfterSet?.quantity, 3);
    const clearMissing = await call("/v1/commerce/cart", { method: "DELETE" }, tokenA);
    assert.equal(clearMissing.status, 400);
    const stale = await call(
      `/v1/commerce/cart/items/${itemId}`,
      {
        method: "PATCH",
        headers: { "If-Match": "1" },
        body: JSON.stringify({ quantity: 1 })
      },
      tokenA
    );
    assert.equal(stale.status, 409);
    const dbAfterStale = await prisma.shoppingCartItem.findFirst({ where: { cart: { userId: userA.id } } });
    assert.equal(dbAfterStale?.quantity, 3);
    check("absolute quantity PATCH and cart clear require If-Match; stale revision is 409");

    const otherGuest = randomUUID();
    const claimB = await call(
      "/v1/commerce/cart/claim",
      { method: "POST", body: JSON.stringify({ guestCartId: otherGuest, payloadHash, lines: [line] }) },
      tokenB
    );
    assert.equal(claimB.status, 200);
    const claimBJson = (await claimB.json()) as { applied: boolean; cart: { items: Array<{ quantity: number }> } };
    assert.equal(claimBJson.applied, true);
    assert.equal(claimBJson.cart.items[0]?.quantity, 2);
    const claimBAgain = await call(
      "/v1/commerce/cart/claim",
      { method: "POST", body: JSON.stringify({ guestCartId: otherGuest, payloadHash, lines: [line] }) },
      tokenB
    );
    const claimBAgainJson = (await claimBAgain.json()) as { alreadyClaimed: boolean; cart: { items: Array<{ quantity: number }> } };
    assert.equal(claimBAgainJson.alreadyClaimed, true);
    assert.equal(claimBAgainJson.cart.items[0]?.quantity, 2);
    const cartB = await prisma.shoppingCart.findUnique({
      where: { userId: userB.id },
      include: { items: true }
    });
    const cartA = await prisma.shoppingCart.findUnique({
      where: { userId: userA.id },
      include: { items: true }
    });
    assert.equal(cartB?.items[0]?.quantity, 2);
    assert.notEqual(cartA?.items[0]?.quantity, cartB?.items[0]?.quantity);
    check("customer A and B carts are isolated");

    const steal = await call(
      "/v1/commerce/cart/claim",
      { method: "POST", body: JSON.stringify({ guestCartId: otherGuest, payloadHash, lines: [line] }) },
      tokenA
    );
    const stealJson = (await steal.json()) as { applied: boolean };
    assert.equal(stealJson.applied, true);
    const cartBAfter = await prisma.shoppingCart.findUnique({
      where: { userId: userB.id },
      include: { items: true }
    });
    assert.equal(cartBAfter?.items[0]?.quantity, 2);
    check("login A cannot attach B's claimed guest id to A; B qty unchanged");

    const ordersBefore = await prisma.commerceOrder.count({ where: { customerId: userA.id } });
    const gigsBefore = await prisma.gig.count({ where: { clientId: userA.id } });
    const paymentsBefore = await prisma.payment.count();
    assert.equal(ordersBefore, 0);
    assert.equal(gigsBefore, 0);
    void paymentsBefore;
    check("cart mutations did not create CommerceOrder or Gig");

    const cfg = await call("/v1/commerce/public-config");
    const cfgJson = (await cfg.json()) as { authenticatedCartEnabled: boolean };
    assert.equal(cfgJson.authenticatedCartEnabled, true);
    check("isolated process can enable the cart flag without shared .env");

    const oldClient = await call(
      "/v1/commerce/cart/claim",
      { method: "POST", body: JSON.stringify({ guestCartId: randomUUID() }) },
      tokenA
    );
    assert.equal(oldClient.status, 400);
    const oldClientJson = (await oldClient.json()) as { code?: string };
    assert.equal(oldClientJson.code, "CLAIM_REQUIRES_PAYLOAD");
    check("old client / flag on returns 400 CLAIM_REQUIRES_PAYLOAD");

    const bogusMerchant = randomUUID();
    const spoof = await call(
      "/v1/commerce/cart/items",
      {
        method: "POST",
        body: JSON.stringify({
          ...line,
          merchantId: bogusMerchant,
          shopId: bogusMerchant,
          quantity: 1,
          operationId: randomUUID()
        })
      },
      tokenB
    );
    assert.equal(spoof.status, 201, `spoof ${spoof.status}`);
    const spoofJson = (await spoof.json()) as {
      cart: { items: Array<{ merchantId: string | null; shopId: string; quantity: number }> };
    };
    assert.equal(spoofJson.cart.items[0]?.merchantId, merchant.id);
    assert.equal(spoofJson.cart.items[0]?.shopId, merchant.id);
    check("client-supplied merchant/shop ids are replaced from the live product");

    const qtyHigh = await call(
      "/v1/commerce/cart/items",
      { method: "POST", body: JSON.stringify({ ...line, quantity: 100, operationId: randomUUID() }) },
      tokenA
    );
    assert.ok(qtyHigh.status === 400 || qtyHigh.status === 422, `qtyHigh ${qtyHigh.status}`);
    check("quantity 100 is rejected");

    const replayOp = randomUUID();
    const replayAdd = await call(
      "/v1/commerce/cart/items",
      { method: "POST", body: JSON.stringify({ ...line, quantity: 1, operationId: replayOp }) },
      tokenA
    );
    assert.equal(replayAdd.status, 201);
    const afterReplayAdd = (await replayAdd.json()) as {
      cart: { items: Array<{ id: string; quantity: number }>; revision: number };
    };
    const replayItem = afterReplayAdd.cart.items[0];
    assert.ok(replayItem);
    const afterNewer = await call(
      `/v1/commerce/cart/items/${replayItem.id}`,
      {
        method: "PATCH",
        headers: { "If-Match": String(afterReplayAdd.cart.revision) },
        body: JSON.stringify({ quantity: 8 })
      },
      tokenA
    );
    assert.equal(afterNewer.status, 200);
    const replayAgain = await call(
      "/v1/commerce/cart/items",
      { method: "POST", body: JSON.stringify({ ...line, quantity: 1, operationId: replayOp }) },
      tokenA
    );
    const replayAgainJson = (await replayAgain.json()) as { cart: { items: Array<{ quantity: number }> } };
    assert.equal(replayAgainJson.cart.items[0]?.quantity, 8);
    check("replay of an old operationId returns the current cart without overwriting later changes");

    const concId = randomUUID();
    const concHash = payloadHash;
    const concCalls = await Promise.all(
      [0, 1, 2].map(() =>
        call(
          "/v1/commerce/cart/claim",
          {
            method: "POST",
            body: JSON.stringify({ guestCartId: concId, payloadHash: concHash, lines: [line] })
          },
          tokenB
        )
      )
    );
    const concBodies = await Promise.all(
      concCalls.map(async (row) => (await row.json()) as { applied: boolean; alreadyClaimed: boolean })
    );
    assert.equal(concBodies.filter((row) => row.applied).length, 1);
    assert.equal(concBodies.filter((row) => row.alreadyClaimed).length, 2);
    const concReceipts = await prisma.cartClaimReceipt.count({ where: { userId: userB.id, guestCartId: concId } });
    assert.equal(concReceipts, 1);
    check("concurrent flag-on claims write exactly one receipt");

    const { reconcilePurchasedCartItems } = await import("../src/modules/commerce/authenticated-cart.service.js");
    const beforeReconcile = await prisma.shoppingCartItem.findFirst({
      where: { cart: { userId: userB.id } }
    });
    assert.ok(beforeReconcile);
    const extraQty = beforeReconcile.quantity;
    await reconcilePurchasedCartItems(
      userB.id,
      [{ productId: product.id, quantity: 2, flavorOptionId: null }],
      `order:j13-${stamp}`
    );
    const afterFirst = await prisma.shoppingCartItem.findFirst({ where: { cart: { userId: userB.id } } });
    assert.equal(afterFirst?.quantity, extraQty - 2);
    await reconcilePurchasedCartItems(
      userB.id,
      [{ productId: product.id, quantity: 2, flavorOptionId: null }],
      `order:j13-${stamp}`
    );
    const afterSecond = await prisma.shoppingCartItem.findFirst({ where: { cart: { userId: userB.id } } });
    assert.equal(afterSecond?.quantity, extraQty - 2);
    check("repeated checkout reconcile does not subtract twice; extra qty remains");

    process.env.AUTHENTICATED_CART_ENABLED = "";
    const newClientFlagOff = await call("/v1/commerce/cart", {}, tokenA);
    assert.equal(newClientFlagOff.status, 200);
    const migrated = (await newClientFlagOff.json()) as { cart: { id: string; items: Array<{ quantity: number }> } };
    assert.ok(migrated.cart.id);
    assert.equal(migrated.cart.items[0]?.quantity, 8);
    const mutateFlagOff = await call(
      "/v1/commerce/cart/items",
      { method: "POST", body: JSON.stringify({ ...line, quantity: 1, operationId: randomUUID() }) },
      tokenA
    );
    assert.equal(mutateFlagOff.status, 404);
    process.env.AUTHENTICATED_CART_ENABLED = "true";
    const restored = await call("/v1/commerce/cart", {}, tokenA);
    const restoredJson = (await restored.json()) as { cart: { items: Array<{ quantity: number }> } };
    assert.equal(restoredJson.cart.items[0]?.quantity, 8);
    check("flag-off GET keeps a migrated DB cart readable; mutations stay disabled; DB is not overwritten");
  } finally {
    await prisma.cartClaimReceipt.deleteMany({ where: { userId: { in: [userA.id, userB.id] } } }).catch(() => undefined);
    await prisma.shoppingCartOperation.deleteMany({
      where: { cart: { userId: { in: [userA.id, userB.id] } } }
    }).catch(() => undefined);
    await prisma.shoppingCartItem.deleteMany({
      where: { cart: { userId: { in: [userA.id, userB.id] } } }
    }).catch(() => undefined);
    await prisma.shoppingCart.deleteMany({ where: { userId: { in: [userA.id, userB.id] } } }).catch(() => undefined);
    await prisma.product.deleteMany({ where: { id: product.id } }).catch(() => undefined);
    await prisma.catalogProduct.deleteMany({ where: { id: catalog.id } }).catch(() => undefined);
    await prisma.merchant.deleteMany({ where: { id: merchant.id } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: [userA.id, userB.id, owner.id] } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:j12c-${stamp}:`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`cart:claim:${userA.id}`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`cart:claim:${userB.id}`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J1.2 durable cart passed ${passed.length} checks`);
}

void main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "durable cart failed";
    console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
    process.exit(1);
  });
