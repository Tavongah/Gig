/**
 * Optional listing variations. A quote without variationId keeps the listing price.
 * Run: npx tsx scripts/test-listing-variations.ts
 */
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { cartLineIdentity, upsertProductSchema } from "@gigflow/shared";
import { CommercePaymentMethod } from "@prisma/client";

const legacy = upsertProductSchema.parse({ name: "Bread", priceCents: 100 });
assert.equal(legacy.variations, undefined);
assert.equal(cartLineIdentity("p1", null), "p1::ANY");
assert.equal(cartLineIdentity("p1", null, "var-1"), "p1::ANY::var-1");
assert.throws(() => upsertProductSchema.parse({ name: "Shirt", priceCents: 100, variations: [{ priceCents: 200 }] }));

const { prisma } = await import("../src/config/prisma.js");
const { replaceListingVariations } = await import("../src/modules/commerce/listing-variations.js");
const { getProductDetailNear, quoteCart } = await import("../src/modules/commerce/customer-commerce.service.js");
const { createConfirmedCommerceOrder } = await import("../src/modules/commerce/order.service.js");

const token = `zvar${Date.now().toString(36)}`;
const lat = -17.8252;
const lng = 31.0335;
const phone = `+26378${String(Date.now()).slice(-7)}`;
const merchant = await prisma.merchant.create({
  data: {
    name: `Option shop ${token}`,
    contactName: "Listing Test",
    phone: "0770000012",
    whatsappPhone: phone,
    locationLabel: "Harare",
    latitude: lat,
    longitude: lng,
    isActive: true,
    acceptsOrders: true
  }
});
const { coverWithBicycle } = await import("./cover-fixture.js");
await coverWithBicycle(prisma, lat, lng, "listing-variations");
const simple = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    name: `Plain ${token}`,
    normalizedName: `plain ${token}`,
    priceCents: 400,
    available: true,
    category: "Groceries"
  }
});
const shirt = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    name: `Shirt ${token}`,
    normalizedName: `shirt ${token}`,
    priceCents: 1000,
    available: true,
    category: "Fashion"
  }
});

let customerId: string | null = null;
let orderId: string | null = null;

try {
  await replaceListingVariations(shirt.id, [
    { color: "Red", size: "M", priceCents: 1200, quantity: 3, available: true },
    { color: "Blue", size: "M", priceCents: 1500, quantity: 0, available: true }
  ]);
  const stored = await prisma.productVariation.findMany({ where: { productId: shirt.id }, orderBy: { sortOrder: "asc" } });
  assert.equal(stored.length, 2);
  const red = stored[0]!;
  const blue = stored[1]!;

  const detail = await getProductDetailNear({ productId: shirt.id, lat, lng });
  assert.equal(detail.product.variations?.length, 2);
  assert.equal(detail.product.variations?.[0]?.label, "Red / M");
  assert.equal(detail.product.variations?.[0]?.available, true);
  assert.equal(detail.product.variations?.[1]?.available, false);

  const plain = await getProductDetailNear({ productId: simple.id, lat, lng });
  assert.equal(plain.product.variations?.length, 0);

  const baseQuote = await quoteCart({ lat, lng, lines: [{ productId: shirt.id, quantity: 1 }] });
  assert.equal(baseQuote.lines[0]?.unitPriceCents, 1000);
  assert.equal(baseQuote.lines[0]?.variationId ?? null, null);

  const optionQuote = await quoteCart({
    lat,
    lng,
    lines: [{ productId: shirt.id, quantity: 1, variationId: red.id }]
  });
  assert.equal(optionQuote.lines[0]?.unitPriceCents, 1200);
  assert.equal(optionQuote.lines[0]?.variationLabel, "Red / M");

  await assert.rejects(
    () => quoteCart({ lat, lng, lines: [{ productId: shirt.id, quantity: 1, variationId: blue.id }] }),
    (err: unknown) => (err as { code?: string }).code === "VARIATION_UNAVAILABLE"
  );

  const { ensureWhatsAppCommerceCustomer } = await import("../src/modules/commerce/commerce-customer.service.js");
  const customer = await ensureWhatsAppCommerceCustomer(phone, "Variation Tester");
  customerId = customer.id;
  const order = await createConfirmedCommerceOrder({
    orderSource: "WHATSAPP",
    commerceCustomerId: customer.id,
    merchantId: merchant.id,
    lines: optionQuote.lines,
    deliveryLabel: "Harare",
    deliveryLatitude: lat,
    deliveryLongitude: lng,
    customerWhatsAppPhone: phone,
    paymentMethod: CommercePaymentMethod.CASH
  });
  orderId = order.id;
  assert.equal(order.items[0]?.variationId, red.id);
  assert.equal(order.items[0]?.variationLabelSnapshot, "Red / M");
  assert.equal(order.items[0]?.unitPriceCents, 1200);

  const oldOrder = await createConfirmedCommerceOrder({
    orderSource: "WHATSAPP",
    commerceCustomerId: customer.id,
    merchantId: merchant.id,
    lines: [
      {
        productId: simple.id,
        productName: simple.name,
        quantity: 1,
        unitPriceCents: simple.priceCents,
        lineTotalCents: simple.priceCents,
        merchantId: merchant.id
      }
    ],
    deliveryLabel: "Harare",
    deliveryLatitude: lat,
    deliveryLongitude: lng,
    customerWhatsAppPhone: phone,
    paymentMethod: CommercePaymentMethod.CASH
  });
  assert.equal(oldOrder.items[0]?.variationId, null);
  assert.equal(oldOrder.items[0]?.unitPriceCents, 400);
} finally {
  if (orderId || customerId) {
    await prisma.commerceOrder.deleteMany({ where: { merchantId: merchant.id } });
  }
  await prisma.product.deleteMany({ where: { merchantId: merchant.id } });
  await prisma.merchant.delete({ where: { id: merchant.id } });
  if (customerId) {
    await prisma.commerceCustomer.delete({ where: { id: customerId } }).catch(() => undefined);
  }
  await prisma.$disconnect();
}

console.log(JSON.stringify({ ok: true }, null, 2));
