/**
 * Marketplace checkout for a Zimbabwean address without coordinates.
 * Run: npx tsx scripts/test-manual-marketplace-delivery.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

process.env.NODE_ENV = "test";
process.env.AUTHENTICATED_CART_ENABLED = "false";
assertLocalRegressionDatabase();

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type Headers = Record<string, string>;
let passed = 0;
const check = (name: string) => {
  passed += 1;
  console.log(`PASS ${name}`);
};

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");
  const { manualDeliveryAdminRouter } = await import("../src/modules/commerce/manual-delivery.routes.js");
  const { createCatalogProduct, linkCatalogProductToMerchant } = await import("../src/modules/commerce/catalog.service.js");
  const orders = await import("../src/modules/commerce/order.service.js");
  const { getMarketplaceSettings } = await import("../src/modules/commerce/merchant.service.js");
  const { proposeMerchantPriceForCheckout } = await import("../src/modules/commerce/quote-proposal.service.js");
  const { MockCommercePaymentProvider } = await import("../src/modules/commerce/payments/mock.provider.js");
  const payments = await import("../src/modules/commerce/payments/payment.service.js");
  const { processOutboxEvent } = await import("../src/modules/notifications/outbox.service.js");

  const stamp = Date.now() % 10_000_000;
  const GWERU = { lat: -19.455, lng: 29.812 };
  const phone = (n: number) => `+2637${String(stamp + n).padStart(8, "0").slice(-8)}`;
  const userIds: string[] = [];
  let merchantId = "";
  let catalogId = "";
  let server: Server | undefined;
  let seq = 0;

  try {
    payments.setCommercePaymentProviderForTests(new MockCommercePaymentProvider());
    const app = express();
    app.use(express.json());
    app.use("/v1/commerce", customerCommerceRouter);
    app.use("/v1/admin/manual-deliveries", manualDeliveryAdminRouter);
    app.use((error: unknown, _req: unknown, res: Json, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      if (mapped.status >= 500) console.error(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", () => done()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
    const call = async (headers: Headers, path: string, body?: unknown) => {
      const response = await fetch(base + path, { method: body === undefined ? "GET" : "POST", headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: response.status, body: (await response.json()) as Json };
    };
    const ok = async (headers: Headers, path: string, body?: unknown): Promise<Json> => {
      const result = await call(headers, path, body);
      assert.ok(result.status < 300, `${path} -> ${result.status} ${JSON.stringify(result.body)}`);
      return result.body;
    };
    const fails = async (status: number, headers: Headers, path: string, body?: unknown, code?: string) => {
      const result = await call(headers, path, body);
      assert.equal(result.status, status, `${path} -> ${result.status} ${JSON.stringify(result.body)}`);
      if (code) assert.equal(result.body.code, code);
    };
    const person = async (n: number, role: "CLIENT" | "ADMIN" = "CLIENT") => {
      const user = await prisma.user.create({ data: { email: `manual-${n}-${stamp}@duts.test`, fullName: `Manual ${n}`, phoneNumber: phone(n), roles: [role], defaultRole: role, accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" } });
      userIds.push(user.id);
      const token = jwt.sign({ sub: user.id, roles: [role], accountStatus: "ACTIVE", defaultRole: role }, env.JWT_SECRET, { expiresIn: "1h" });
      return { id: user.id, h: { authorization: `Bearer ${token}`, "content-type": "application/json" } as Headers };
    };
    const customer = await person(1);
    const stranger = await person(2);
    const admin = await person(3, "ADMIN");
    const cover = await prisma.user.create({
      data: {
        email: `manual-cover-${stamp}@duts.test`, fullName: "Cover", phoneNumber: phone(4), accountStatus: "ACTIVE", roles: ["WORKER"], passwordHash: "test", emailVerified: true, profileCompleted: true,
        workerProfile: { create: { bio: "cover", deliveryEligible: true, transportMode: "BICYCLE", courierApprovalStatus: "APPROVED", availabilityStatus: "AVAILABLE", currentLatitude: GWERU.lat, currentLongitude: GWERU.lng, locationUpdatedAt: new Date() } }
      }
    });
    userIds.push(cover.id);
    merchantId = (await prisma.merchant.create({ data: { name: `Manual Shop ${stamp}`, contactName: "Tester", phone: phone(5), whatsappPhone: phone(5), locationLabel: "Gweru", latitude: GWERU.lat, longitude: GWERU.lng, category: "TUCK_SHOP" } })).id;
    catalogId = (await createCatalogProduct({ name: `Manual Cola ${stamp}`, category: "Drinks", sizeLabel: "2L" })).id;
    await prisma.catalogProduct.update({ where: { id: catalogId }, data: { status: "APPROVED" } });
    const product = await linkCatalogProductToMerchant(merchantId, { catalogProductId: catalogId, priceCents: 250, currency: "usd", available: true });
    const { serviceFeeCents } = await getMarketplaceSettings();
    const gigsBefore = await prisma.gig.count();

    const lines = [{ productId: product.id, quantity: 2 }];
    const body = (extra: object = {}) => ({ address: "Behind the school", city: "Lalapanzi", country: "ZW", contactPhone: "0771234567", idempotencyKey: `manual-${stamp}-${++seq}`, lines, ...extra });
    const M = "/commerce/cart/manual-delivery";
    const A = "/admin/manual-deliveries";
    const act = async (id: string, input: object) => (await ok(admin.h, `${A}/${id}/actions`, input)).request;
    const quote = (id: string, deliveryFeeCents = 700, extra: object = {}) => act(id, { action: "QUOTE", deliveryFeeCents, arrangement: "Courier by bus", ...extra });
    const view = (id: string) => ok(customer.h, `/commerce/orders/${id}`);
    const approval = async (id: string) => {
      const v = await view(id);
      return { approvalId: v.approvalId as string, quoteVersion: v.quoteVersion as number };
    };
    const row = (id: string) => prisma.commerceCheckout.findUniqueOrThrow({ where: { id }, include: { orders: true } });

    // ---------- request ----------
    const first = body();
    await fails(401, { "content-type": "application/json" }, M, first);
    await fails(422, customer.h, M, body({ country: "ZA" }));
    await fails(422, customer.h, M, body({ deliveryFeeCents: 1 }));
    await fails(422, customer.h, "/commerce/cart/checkout", { deliveryLabel: "Lalapanzi", lines });
    const sent = await ok(customer.h, M, first);
    const id: string = sent.checkoutId;
    assert.equal(sent.payable, false);
    assert.equal((await ok(customer.h, M, first)).checkoutId, id);
    let saved = await row(id);
    assert.deepEqual([saved.deliveryLatitude, saved.deliveryLongitude, saved.deliveryFeeCents, saved.totalCents, saved.orders.length], [null, null, 0, 0, 0]);
    assert.equal(saved.deliveryLabel, "Behind the school, Lalapanzi");
    assert.equal((await proposeMerchantPriceForCheckout(id)).outcome, "NOT_PRICED");
    await assert.rejects(prisma.commerceCheckout.update({ where: { id }, data: { manualDelivery: false } }));
    await assert.rejects(
      orders.createConfirmedCommerceOrder({ customerId: customer.id, merchantId, lines: [{ productId: product.id, productName: "x", quantity: 1, unitPriceCents: 250, lineTotalCents: 250, merchantId }], deliveryLabel: "x", deliveryLatitude: null, deliveryLongitude: null }),
      (error: Json) => error.code === "MANUAL_DELIVERY_REQUIRED"
    );
    const listed = (await ok(customer.h, "/commerce/orders")).orders.find((o: Json) => o.id === id);
    assert.deepEqual([listed.hideMerchandiseTotal, listed.statusLabel, listed.itemCount], [true, "Arranging delivery", 2]);
    const adminNotice = await prisma.outboxEvent.findFirstOrThrow({ where: { recipientUserId: admin.id, screen: "AdminManualDelivery" } });
    assert.equal(await processOutboxEvent(adminNotice), "delivered");
    check("a request without coordinates is stored with no coordinates, fee or order, and operations are told");

    // ---------- fee ----------
    await fails(403, customer.h, A);
    await fails(403, customer.h, `${A}/${id}/actions`, { action: "QUOTE", deliveryFeeCents: 1, arrangement: "myself" });
    const queued = (await ok(admin.h, A)).requests.find((r: Json) => r.id === id);
    assert.deepEqual([queued.deliveryFeeCents, queued.itemsSubtotalCents], [null, 500]);
    await quote(id, 900);
    const stale = await approval(id);
    await quote(id, 700);
    const current = await approval(id);
    const shown = await view(id);
    assert.deepEqual([shown.priceProposed, shown.deliveryFeeCents, shown.totalCents], [true, 700, 1200 + serviceFeeCents]);
    assert.equal(JSON.stringify(shown).includes("Courier by bus"), false);
    const notice = await prisma.outboxEvent.findFirstOrThrow({ where: { recipientUserId: customer.id, title: "Confirm your delivery fee" } });
    assert.equal(await processOutboxEvent(notice), "delivered");
    assert.ok(await prisma.notification.findFirst({ where: { userId: customer.id, title: "Confirm your delivery fee" } }));
    await fails(409, customer.h, `/commerce/orders/${id}/handoff`, { ...current, paymentMethod: "CASH" }, "QUOTE_NOT_APPROVED");
    await fails(409, customer.h, `/commerce/orders/${id}/approve`, stale, "QUOTE_STALE_APPROVAL");
    await fails(404, stranger.h, `/commerce/orders/${id}/approve`, current);
    await fails(404, stranger.h, `/commerce/orders/${id}`);
    await ok(customer.h, `/commerce/orders/${id}/approve`, current);
    check("the customer must confirm the exact fee set by operations before paying");

    // ---------- cash ----------
    await ok(customer.h, `/commerce/orders/${id}/handoff`, { ...current, paymentMethod: "CASH" });
    saved = await row(id);
    const order = saved.orders[0]!;
    assert.deepEqual([order.paymentStatus, order.deliveryFeeCents, order.totalCents, order.deliveryLatitude], ["DUE_ON_DELIVERY", 700, 1200 + serviceFeeCents, null]);
    await fails(409, admin.h, `${A}/${id}/actions`, { action: "DISPATCH", arrangement: "Courier by bus" });
    await orders.merchantAcceptOrder(merchantId, order.id);
    await orders.merchantMarkReadyForPickup(merchantId, order.id, null as Json);
    assert.equal((await orders.merchantMarkReadyForPickup(merchantId, order.id, null as Json)).delivery.idempotentReplay, true);
    await act(id, { action: "DISPATCH", arrangement: "Courier by bus" });
    assert.equal((await view(id)).order.status, "OUT_FOR_DELIVERY");
    await act(id, { action: "DELIVERED" });
    assert.equal((await view(id)).order.status, "DELIVERED");
    assert.equal(await prisma.gig.count(), gigsBefore);
    assert.equal(await prisma.auditLog.count({ where: { entityId: id } }), 4);
    check("cash on delivery works and operations complete the delivery without an automatic courier job");

    // ---------- EcoCash with catalog items ----------
    const second: string = (await ok(customer.h, M, body({ lines: undefined, items: [{ catalogProductId: catalogId, quantity: 1 }] }))).checkoutId;
    assert.equal((await view(second)).lines[0].lineTotalCents, null);
    await fails(409, admin.h, `${A}/${second}/actions`, { action: "QUOTE", deliveryFeeCents: 500, arrangement: "Courier" }, "SHOP_REQUIRED");
    await quote(second, 500, { merchantId });
    const eco = await approval(second);
    await ok(customer.h, `/commerce/orders/${second}/approve`, eco);
    const started = await ok(customer.h, `/commerce/orders/${second}/handoff`, { ...eco, paymentMethod: "ECOCASH", payerPhone: "0771234567" });
    assert.equal(started.paymentStatus, "PAYMENT_PENDING");
    await fails(409, admin.h, `${A}/${second}/actions`, { action: "CANCEL", reason: "Too early" });
    const attempt = await prisma.commercePaymentAttempt.findFirstOrThrow({ where: { commerceCheckoutId: second } });
    assert.equal(attempt.amountCents, 750 + serviceFeeCents);
    await payments.applyProviderPaymentResult({ providerPaymentId: attempt.providerPaymentId!, commerceOrderId: started.orderId, amountCents: attempt.amountCents, status: "PAID" });
    await orders.merchantAcceptOrder(merchantId, started.orderId);
    await act(second, { action: "DISPATCH", arrangement: "Courier" });
    assert.equal((await act(second, { action: "DELIVERED" })).status, "DELIVERED");
    check("EcoCash charges the confirmed total for a shopping-list request");

    // ---------- changes and cancellation ----------
    const third: string = (await ok(customer.h, M, body())).checkoutId;
    await quote(third);
    const old = await approval(third);
    await prisma.product.update({ where: { id: product.id }, data: { priceCents: 300 } });
    await fails(409, customer.h, `/commerce/orders/${third}/approve`, old, "QUOTE_SOURCE_CHANGED");
    assert.equal((await view(third)).acceptedRequest, true);
    await quote(third);
    await prisma.commerceCheckout.update({ where: { id: third }, data: { quoteExpiresAt: new Date(Date.now() - 1000) } });
    assert.deepEqual([(await view(third)).expired, (await view(third)).priceProposed], [true, false]);
    await fails(409, stranger.h, `/commerce/orders/${third}/cancel-request`, {});
    await ok(customer.h, `/commerce/orders/${third}/cancel-request`, {});
    assert.match((await view(third)).message, /cancelled/);
    const fourth: string = (await ok(customer.h, M, body())).checkoutId;
    await act(fourth, { action: "CANCEL", reason: "No courier available." });
    assert.match((await view(fourth)).message, /No courier available/);
    check("changed prices and expired fees go back to operations, and requests can be cancelled");

    // ---------- automatic pricing ----------
    const place = { ...GWERU, deliveryLabel: "Senga, Gweru", lines };
    const auto = await ok(customer.h, "/commerce/cart/prepare", place);
    assert.ok(auto.deliveryFeeCents > 0);
    const placed = await ok(customer.h, "/commerce/cart/checkout", { ...place, paymentMethod: "CASH", confirmFeeCents: auto.deliveryFeeCents, confirmTotalCents: auto.totalCents });
    const autoOrder = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: placed.order.id } });
    assert.deepEqual([autoOrder.deliveryFeeCents, Number(autoOrder.deliveryLatitude)], [auto.deliveryFeeCents, GWERU.lat]);
    check("addresses with coordinates keep automatic pricing");
    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    if (server) await new Promise<void>((done) => server!.close(() => done()));
    const mine = { customerId: { in: userIds } };
    const checkouts = await prisma.commerceCheckout.findMany({ where: mine, select: { id: true } });
    for (const { id } of checkouts) await prisma.outboxEvent.deleteMany({ where: { id: { startsWith: `commerce.manual.${id}.` } } });
    await prisma.commercePaymentAttempt.deleteMany({ where: { commerceOrder: mine } });
    await prisma.commerceNotificationAttempt.deleteMany({ where: { commerceOrder: mine } });
    await prisma.commerceOrder.deleteMany({ where: mine });
    await prisma.commerceCheckout.deleteMany({ where: mine });
    if (merchantId) await prisma.merchant.deleteMany({ where: { id: merchantId } });
    if (catalogId) await prisma.catalogProduct.deleteMany({ where: { id: catalogId } });
    await prisma.outboxEvent.deleteMany({ where: { recipientUserId: { in: userIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
