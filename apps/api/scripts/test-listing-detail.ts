/**
 * Seller-specific listing cards and detail.
 * Run: npx tsx scripts/test-listing-detail.ts
 */
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { partitionListingRecommendations } from "../src/modules/commerce/listing-detail.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const skipped: string[] = [];

const milk = { id: "a", catalogProductId: "cat-milk", normalizedName: "milk", category: "Groceries" };
const otherShop = { id: "b", catalogProductId: "cat-milk", normalizedName: "milk", category: "Groceries" };
const bread = { id: "c", catalogProductId: "cat-bread", normalizedName: "bread", category: "Groceries" };
const soap = { id: "d", catalogProductId: "cat-soap", normalizedName: "soap", category: "Household" };
const part = partitionListingRecommendations(milk, [milk, otherShop, bread, soap]);
assert.deepEqual(part.similar.map((row) => row.id), ["b"]);
assert.deepEqual(part.related.map((row) => row.id), ["c"]);
assert.equal(part.similar.some((row) => row.id === "a"), false);
assert.equal(part.related.some((row) => row.id === "a" || row.id === "b"), false);

const unlinkedA = { id: "u1", catalogProductId: null, normalizedName: "mazoe", category: "Drinks" };
const unlinkedB = { id: "u2", catalogProductId: null, normalizedName: "mazoe", category: "Drinks" };
const unlinkedOther = { id: "u3", catalogProductId: null, normalizedName: "coke", category: "Drinks" };
const unlinked = partitionListingRecommendations(unlinkedA, [unlinkedB, unlinkedOther]);
assert.deepEqual(unlinked.similar.map((row) => row.id), ["u2"]);
assert.deepEqual(unlinked.related.map((row) => row.id), ["u3"]);

const service = readFileSync(resolve(here, "../src/modules/commerce/customer-commerce.service.ts"), "utf8");
assert.equal(service.includes("existing.merchantOfferCount += 1"), false, "listings are not collapsed by catalog id");
assert.ok(service.includes("getMerchantListingDetail"), "detail with productId is the merchant listing");
assert.ok(service.includes("productId: string;"), "quote still accepts a product id");
assert.ok(service.includes("quantity: number;"), "quote still accepts a quantity");
assert.ok(service.includes("variationId?: string | null"), "variation id stays optional for old clients");

const wa = readFileSync(resolve(here, "../src/modules/commerce/merchant.service.ts"), "utf8");
assert.ok(wa.includes("searchProductsNear"), "WhatsApp nearby search stays on merchant products");

const routes = readFileSync(resolve(here, "../src/modules/commerce/customer-commerce.routes.ts"), "utf8");
const quoteSchema = routes.slice(routes.indexOf("const quoteSchema"), routes.indexOf("const claimCartSchema"));
assert.ok(quoteSchema.includes("productId: z.string().uuid()"), "old quote body still requires a product id");
assert.ok(
  quoteSchema.includes("variationId: z.string().uuid().nullable().optional()"),
  "quote accepts productId without a variation id"
);

const screen = readFileSync(
  resolve(here, "../../mobile/src/screens/commerce/ProductDetailScreen.tsx"),
  "utf8"
);
assert.equal(screen.includes("Choose a shop"), false);
assert.ok(screen.includes("Similar Products"));
assert.ok(screen.includes("Related Products"));
assert.ok(screen.includes("productId: offer.productId"));

async function maybeDb() {
  if (!process.env.DATABASE_URL) {
    skipped.push("DATABASE_URL");
    return;
  }
  const { browseNearbyProducts, getProductDetailNear, quoteCart } = await import(
    "../src/modules/commerce/customer-commerce.service.js"
  );
  const { prisma } = await import("../src/config/prisma.js");
  const token = `zlisting${Date.now().toString(36)}`;
  const lat = -17.8252;
  const lng = 31.0335;
  const name = `Milk ${token}`;
  const normalizedName = name.toLowerCase();
  const shopA = await prisma.merchant.create({
    data: {
      name: `Shop A ${token}`,
      contactName: "Listing Test",
      phone: "0770000001",
      whatsappPhone: `+26377${String(Date.now()).slice(-7)}1`,
      locationLabel: "Harare",
      latitude: lat,
      longitude: lng,
      isActive: true,
      acceptsOrders: true
    }
  });
  const shopB = await prisma.merchant.create({
    data: {
      name: `Shop B ${token}`,
      contactName: "Listing Test",
      phone: "0770000002",
      whatsappPhone: `+26377${String(Date.now()).slice(-7)}2`,
      locationLabel: "Harare",
      latitude: lat,
      longitude: lng,
      isActive: true,
      acceptsOrders: true
    }
  });
  const productA = await prisma.product.create({
    data: {
      merchantId: shopA.id,
      name,
      normalizedName,
      description: "Shop A description",
      priceCents: 250,
      imageUrl: "https://example.com/shop-a.jpg",
      available: true,
      category: "Groceries"
    }
  });
  const productB = await prisma.product.create({
    data: {
      merchantId: shopB.id,
      name,
      normalizedName,
      description: "Shop B description",
      priceCents: 400,
      imageUrl: "https://example.com/shop-b.jpg",
      available: true,
      category: "Groceries"
    }
  });
  try {
    const found = await browseNearbyProducts({ lat, lng, q: token, limit: 24, offset: 0 });
    const cards = found.products.filter((row) => row.name === name);
    assert.equal(cards.length, 2, "two merchants with the same name stay separate cards");
    assert.deepEqual(
      cards.map((row) => row.productId).sort(),
      [productA.id, productB.id].sort()
    );
    assert.equal(cards.every((row) => row.merchantOfferCount === 1), true);
    const detailA = await getProductDetailNear({ productId: productA.id, lat, lng });
    assert.equal(detailA.listingScoped, true);
    assert.equal(detailA.offers.length, 1);
    assert.equal(detailA.offers[0]?.productId, productA.id);
    assert.equal(detailA.offers[0]?.priceCents, 250);
    assert.equal(detailA.product.description, "Shop A description");
    assert.equal(detailA.product.imageUrl?.includes("shop-a.jpg"), true);
    assert.equal(detailA.product.merchantName, shopA.name);
    assert.equal(
      detailA.similarProducts.some((row) => row.productId === productB.id),
      true
    );
    assert.equal(
      detailA.similarProducts.some((row) => row.productId === productA.id),
      false
    );
    assert.equal(
      detailA.relatedProducts.some((row) => row.productId === productA.id || row.productId === productB.id),
      false
    );
    const detailB = await getProductDetailNear({ productId: productB.id, lat, lng });
    assert.equal(detailB.offers[0]?.priceCents, 400);
    assert.equal(detailB.product.imageUrl?.includes("shop-b.jpg"), true);
    const legacyQuote = await quoteCart({
      lat,
      lng,
      lines: [{ productId: productA.id, quantity: 1 }]
    });
    assert.equal(legacyQuote.lines[0]?.productId, productA.id);
    assert.equal(legacyQuote.lines[0]?.unitPriceCents, 250);
  } finally {
    await prisma.product.deleteMany({ where: { id: { in: [productA.id, productB.id] } } });
    await prisma.merchant.deleteMany({ where: { id: { in: [shopA.id, shopB.id] } } });
  }
  const page = await browseNearbyProducts({ limit: 48, offset: 0 });
  const ids = page.products.map((row) => row.productId).filter((id): id is string => Boolean(id));
  assert.equal(new Set(ids).size, ids.length, "purchasable cards use distinct listing ids");
  for (const row of page.products) {
    if (!row.purchasable) {
      assert.equal(row.productId, null);
      assert.equal(row.fromPriceCents, null);
      continue;
    }
    assert.equal(row.merchantOfferCount, 1);
    assert.ok(row.productId);
    assert.ok(row.merchantId);
  }
  const sample = page.products.find((row) => row.purchasable && row.productId);
  if (sample?.productId) {
    const detail = await getProductDetailNear({ productId: sample.productId });
    assert.equal(detail.listingScoped, true);
    assert.ok(detail.offers.length <= 1);
    if (detail.offers[0]) assert.equal(detail.offers[0].productId, sample.productId);
    assert.equal(
      detail.similarProducts.some((row) => row.productId === sample.productId),
      false
    );
    assert.equal(
      detail.relatedProducts.some((row) => row.productId === sample.productId),
      false
    );
    const oldShape = await getProductDetailNear({ productId: sample.productId });
    assert.equal(typeof oldShape.purchasable, "boolean");
    assert.ok(Array.isArray(oldShape.offers));
  }
  await prisma.$disconnect();
}

try {
  await maybeDb();
} catch (err) {
  const message = err instanceof Error ? err.message : "database check failed";
  if (/postgres(ql)?:\/\//i.test(message)) {
    skipped.push("database check failed");
  } else {
    throw err;
  }
}

console.log(JSON.stringify({ ok: true, skipped }, null, 2));
