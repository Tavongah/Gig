/**
 * Merchant-stated delivery windows. Missing fields stay unknown.
 * Run: npx tsx scripts/test-listing-delivery.ts
 */
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { CommercePaymentMethod } from "@prisma/client";
import {
  formatListingDeliveryEstimate,
  newGroceryListingEstimateError,
  suggestListingDelivery,
  upsertProductSchema
} from "@gigflow/shared";

const legacy = upsertProductSchema.parse({ name: "Bread", priceCents: 100 });
assert.equal(legacy.deliveryEstimateMin, undefined);
assert.equal(legacy.fulfillmentType, undefined);
assert.throws(() =>
  upsertProductSchema.parse({ name: "Bread", priceCents: 100, deliveryEstimateMin: 1 })
);

assert.equal(formatListingDeliveryEstimate({ min: null, max: null, unit: null, fulfillmentType: null }), null);
assert.equal(
  formatListingDeliveryEstimate({ min: 1, max: 3, unit: "HOURS", fulfillmentType: "LOCAL_STOCK" }),
  "Local stock · 1–3 hours"
);
assert.equal(
  formatListingDeliveryEstimate({ min: null, max: null, unit: null, fulfillmentType: "IMPORTED" }),
  "Imported"
);
assert.equal(
  formatListingDeliveryEstimate({ min: null, max: null, unit: null, fulfillmentType: "PREORDER" }),
  "Preorder"
);
const groceries = suggestListingDelivery("Groceries");
assert.equal(groceries?.min, 1);
assert.equal(groceries?.max, 3);
assert.equal(groceries?.unit, "HOURS");
assert.equal(suggestListingDelivery("Imported fashion")?.fulfillmentType, "IMPORTED");
assert.equal(suggestListingDelivery("Imported fashion")?.min, null);
assert.equal(newGroceryListingEstimateError({ category: "Household" }), null);
assert.ok(newGroceryListingEstimateError({ category: "Groceries" }));
assert.equal(newGroceryListingEstimateError({ category: "Groceries", fulfillmentType: "IMPORTED" }), null);
assert.equal(
  newGroceryListingEstimateError({ category: "Groceries", min: 20, max: 40, unit: "MINUTES" }),
  null
);
assert.ok(newGroceryListingEstimateError({ category: "Groceries", min: 3, max: 7, unit: "DAYS" }));

const { prisma } = await import("../src/config/prisma.js");
const { getProductDetailNear, quoteCart } = await import("../src/modules/commerce/customer-commerce.service.js");
const { createConfirmedCommerceOrder } = await import("../src/modules/commerce/order.service.js");

const token = `zdel${Date.now().toString(36)}`;
const lat = -17.8252;
const lng = 31.0335;
const phone = `+26379${String(Date.now()).slice(-7)}`;
const merchant = await prisma.merchant.create({
  data: {
    name: `Delivery shop ${token}`,
    contactName: "Listing Test",
    phone: "0770000013",
    whatsappPhone: phone,
    locationLabel: "Harare",
    latitude: lat,
    longitude: lng,
    isActive: true,
    acceptsOrders: true
  }
});
const { coverWithBicycle } = await import("./cover-fixture.js");
await coverWithBicycle(prisma, lat, lng, "listing-delivery");
const unknown = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    name: `Old grocery ${token}`,
    normalizedName: `old grocery ${token}`,
    priceCents: 250,
    available: true,
    category: "Groceries"
  }
});
const stated = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    name: `Stated ${token}`,
    normalizedName: `stated ${token}`,
    priceCents: 500,
    available: true,
    category: "Groceries",
    deliveryEstimateMin: 1,
    deliveryEstimateMax: 3,
    deliveryEstimateUnit: "HOURS",
    fulfillmentType: "LOCAL_STOCK"
  }
});

let customerId: string | null = null;

try {
  const oldDetail = await getProductDetailNear({ productId: unknown.id, lat, lng });
  assert.equal(oldDetail.product.deliveryEstimateLabel, null);
  assert.equal(oldDetail.similarProducts.every((row) => row.deliveryEstimateLabel == null || row.productId !== unknown.id), true);

  const browse = await (await import("../src/modules/commerce/customer-commerce.service.js")).browseNearbyProducts({
    lat,
    lng,
    q: token
  });
  const oldCard = browse.products.find((row) => row.productId === unknown.id);
  const statedCard = browse.products.find((row) => row.productId === stated.id);
  assert.equal(oldCard?.deliveryEstimateLabel ?? null, null);
  assert.equal(statedCard?.deliveryEstimateLabel, "Local stock · 1–3 hours");

  const quote = await quoteCart({ lat, lng, lines: [{ productId: stated.id, quantity: 1 }] });
  assert.equal(quote.lines[0]?.unitPriceCents, 500);
  assert.equal(quote.lines[0]?.deliveryEstimateLabel, "Local stock · 1–3 hours");

  const bare = await quoteCart({ lat, lng, lines: [{ productId: unknown.id, quantity: 1 }] });
  assert.equal(bare.lines[0]?.unitPriceCents, 250);
  assert.equal(bare.lines[0]?.deliveryEstimateLabel, null);

  const { ensureWhatsAppCommerceCustomer } = await import("../src/modules/commerce/commerce-customer.service.js");
  const customer = await ensureWhatsAppCommerceCustomer(phone, "Delivery Tester");
  customerId = customer.id;
  const order = await createConfirmedCommerceOrder({
    orderSource: "WHATSAPP",
    commerceCustomerId: customer.id,
    merchantId: merchant.id,
    lines: quote.lines,
    deliveryLabel: "Harare",
    deliveryLatitude: lat,
    deliveryLongitude: lng,
    customerWhatsAppPhone: phone,
    paymentMethod: CommercePaymentMethod.CASH
  });
  assert.equal(order.items[0]?.deliveryEstimateMinSnapshot, 1);
  assert.equal(order.items[0]?.deliveryEstimateMaxSnapshot, 3);
  assert.equal(order.items[0]?.deliveryEstimateUnitSnapshot, "HOURS");
  assert.equal(order.items[0]?.fulfillmentTypeSnapshot, "LOCAL_STOCK");

  await prisma.product.update({
    where: { id: stated.id },
    data: { deliveryEstimateMin: 5, deliveryEstimateMax: 7, deliveryEstimateUnit: "DAYS", fulfillmentType: "IMPORTED" }
  });
  const stored = await prisma.commerceOrderItem.findFirstOrThrow({ where: { orderId: order.id } });
  assert.equal(stored.deliveryEstimateMinSnapshot, 1);
  assert.equal(stored.fulfillmentTypeSnapshot, "LOCAL_STOCK");

  const unknownOrder = await createConfirmedCommerceOrder({
    orderSource: "WHATSAPP",
    commerceCustomerId: customer.id,
    merchantId: merchant.id,
    lines: [
      {
        productId: unknown.id,
        productName: unknown.name,
        quantity: 1,
        unitPriceCents: unknown.priceCents,
        lineTotalCents: unknown.priceCents,
        merchantId: merchant.id
      }
    ],
    deliveryLabel: "Harare",
    deliveryLatitude: lat,
    deliveryLongitude: lng,
    customerWhatsAppPhone: phone,
    paymentMethod: CommercePaymentMethod.CASH
  });
  assert.equal(unknownOrder.items[0]?.deliveryEstimateMinSnapshot, null);
  assert.equal(unknownOrder.items[0]?.fulfillmentTypeSnapshot, null);

  const { upsertProductForMerchant } = await import("../src/modules/commerce/merchant.service.js");
  const { AppError } = await import("../src/lib/errors.js");
  await assert.rejects(
    () =>
      upsertProductForMerchant(merchant.id, {
        name: `Gate ${token}`,
        priceCents: 100,
        category: "Groceries"
      }),
    (error: unknown) => error instanceof AppError && error.code === "GROCERY_ESTIMATE_REQUIRED"
  );
  await upsertProductForMerchant(merchant.id, {
    name: `Gate ${token}`,
    priceCents: 100,
    category: "Groceries",
    deliveryEstimateMin: 20,
    deliveryEstimateMax: 40,
    deliveryEstimateUnit: "MINUTES"
  });
  await upsertProductForMerchant(merchant.id, {
    name: `Import ${token}`,
    priceCents: 3200,
    category: "Groceries",
    fulfillmentType: "IMPORTED",
    deliveryEstimateMin: 3,
    deliveryEstimateMax: 7,
    deliveryEstimateUnit: "DAYS"
  });
  await upsertProductForMerchant(
    merchant.id,
    { name: unknown.name, priceCents: unknown.priceCents, category: "Groceries" },
    unknown.id
  );
  const stillBlank = await prisma.product.findUniqueOrThrow({ where: { id: unknown.id } });
  assert.equal(stillBlank.deliveryEstimateMin, null);
  assert.equal(stillBlank.deliveryEstimateUnit, null);
} finally {
  await prisma.commerceOrder.deleteMany({ where: { merchantId: merchant.id } });
  await prisma.product.deleteMany({ where: { merchantId: merchant.id } });
  await prisma.merchant.delete({ where: { id: merchant.id } });
  if (customerId) await prisma.commerceCustomer.delete({ where: { id: customerId } }).catch(() => undefined);
  await prisma.$disconnect();
}

console.log(JSON.stringify({ ok: true }, null, 2));
