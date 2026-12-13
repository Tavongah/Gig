/**
 * Listing photo gallery. Old products with only imageUrl keep working.
 * Run: npx tsx scripts/test-listing-images.ts
 */
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { LISTING_IMAGE_LIMIT, upsertProductSchema } from "@gigflow/shared";
import { presentListingImages } from "../src/modules/commerce/listing-images.js";

assert.equal(LISTING_IMAGE_LIMIT, 10);
const legacy = upsertProductSchema.parse({ name: "Bread", priceCents: 100 });
assert.equal(legacy.images, undefined);
assert.equal(legacy.imageUrl, undefined);

const single = presentListingImages([], "https://example.com/old.jpg");
assert.equal(single.length, 1);
assert.equal(single[0]?.isPrimary, true);
assert.equal(presentListingImages([], null).length, 0);

const ordered = presentListingImages(
  [
    { url: "https://example.com/b.jpg", sortOrder: 1, isPrimary: false },
    { url: "https://example.com/a.jpg", sortOrder: 0, isPrimary: true }
  ],
  "https://example.com/ignored.jpg"
);
assert.equal(ordered[0]?.url.includes("a.jpg"), true);
assert.equal(ordered[0]?.isPrimary, true);
assert.equal(ordered[1]?.url.includes("b.jpg"), true);

const { prisma } = await import("../src/config/prisma.js");
const { replaceListingImages } = await import("../src/modules/commerce/listing-images.js");
const { getProductDetailNear, quoteCart } = await import("../src/modules/commerce/customer-commerce.service.js");

const token = `zimg${Date.now().toString(36)}`;
const lat = -17.8252;
const lng = 31.0335;
const merchant = await prisma.merchant.create({
  data: {
    name: `Photo shop ${token}`,
    contactName: "Listing Test",
    phone: "0770000011",
    whatsappPhone: `+26378${String(Date.now()).slice(-7)}`,
    locationLabel: "Harare",
    latitude: lat,
    longitude: lng,
    isActive: true,
    acceptsOrders: true
  }
});
const legacyProduct = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    name: `Old ${token}`,
    normalizedName: `old ${token}`,
    priceCents: 100,
    imageUrl: "https://example.com/legacy-only.jpg",
    available: true,
    category: "Groceries"
  }
});
const galleryProduct = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    name: `Gallery ${token}`,
    normalizedName: `gallery ${token}`,
    priceCents: 300,
    imageUrl: "https://example.com/stale.jpg",
    available: true,
    category: "Groceries"
  }
});

try {
  await assert.rejects(
    () =>
      replaceListingImages(
        galleryProduct.id,
        Array.from({ length: 11 }, (_, index) => ({ url: `https://example.com/${index}.jpg` }))
      ),
    /10 photos/
  );
  await replaceListingImages(galleryProduct.id, [
    { url: "https://example.com/second.jpg", sortOrder: 1, isPrimary: false },
    { url: "https://example.com/first.jpg", sortOrder: 0, isPrimary: true },
    { url: "https://example.com/third.jpg", sortOrder: 2 }
  ]);
  const stored = await prisma.product.findUniqueOrThrow({
    where: { id: galleryProduct.id },
    include: { images: { orderBy: { sortOrder: "asc" } } }
  });
  assert.equal(stored.images.length, 3);
  assert.equal(stored.imageUrl, "https://example.com/first.jpg");
  assert.equal(stored.images[0]?.isPrimary, true);

  const detail = await getProductDetailNear({ productId: galleryProduct.id, lat, lng });
  assert.equal(detail.product.images?.length, 3);
  assert.equal(detail.product.images?.[0]?.url.includes("first.jpg"), true);
  assert.equal(detail.product.imageUrl?.includes("first.jpg"), true);

  const oldDetail = await getProductDetailNear({ productId: legacyProduct.id, lat, lng });
  assert.equal(oldDetail.product.images?.length, 1);
  assert.equal(oldDetail.product.images?.[0]?.url.includes("legacy-only.jpg"), true);

  const quote = await quoteCart({ lat, lng, lines: [{ productId: galleryProduct.id, quantity: 1 }] });
  assert.equal(quote.lines[0]?.unitPriceCents, 300);

  await replaceListingImages(galleryProduct.id, []);
  const cleared = await prisma.product.findUniqueOrThrow({ where: { id: galleryProduct.id } });
  assert.equal(cleared.imageUrl, null);
} finally {
  await prisma.product.deleteMany({ where: { merchantId: merchant.id } });
  await prisma.merchant.delete({ where: { id: merchant.id } });
  await prisma.$disconnect();
}

console.log(JSON.stringify({ ok: true }, null, 2));
