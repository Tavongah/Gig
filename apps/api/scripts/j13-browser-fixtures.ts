/**
 * J1.3 synthetic browser fixtures. Credentials go to the OS temp folder.
 * Does not print emails, phones, tokens, or connection strings.
 */
import "./local-regression-isolate.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";
import { cartItemIdentityKey } from "@gigflow/shared";

const password = "J13BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();
const dir = join(tmpdir(), "duts-j13");
mkdirSync(dir, { recursive: true });
mkdirSync(join(dir, "screenshots"), { recursive: true });

function email(label: string) {
  return `j13b-${stamp}-${label}@example.test`;
}

const PROTECTED_NULL = "1124c55d-61d2-47dd-b416-cdde46221712";
const beforeProtected = await prisma.workerProfile.findUnique({
  where: { userId: PROTECTED_NULL },
  select: { courierApprovalStatus: true, updatedAt: true }
});

async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
  return prisma.user.create({
    data: { ...data, email: email(label), passwordHash, emailVerified: true, profileCompleted: true },
    select: { id: true }
  });
}

const shopOwner = await person("owner", {
  fullName: "J13 Shop Owner",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const emptyShopper = await person("empty", {
  fullName: "J13 Empty Shopper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const shopperB = await person("b", {
  fullName: "J13 Shopper B",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const mergeShopper = await person("merge", {
  fullName: "J13 Merge Shopper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const category =
  (await prisma.serviceCategory.findFirst({
    where: { slug: "parcel-delivery", isActive: true },
    select: { id: true }
  })) ??
  (await prisma.serviceCategory.findFirst({ where: { isActive: true }, select: { id: true } }));
if (!category) throw new Error("No service category available for J1.3 fixtures");

const courierShopper = await person("courier", {
  fullName: "J13 Courier Shopper",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "J13 courier shopper",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      travelDistanceMiles: 10,
      deliveryEligible: true,
      transportMode: "BICYCLE",
      courierApprovalStatus: "APPROVED",
      availabilityStatus: "AVAILABLE",
      currentLatitude: -17.829,
      currentLongitude: 31.052,
      serviceCategories: { connect: [{ id: category.id }] }
    }
  }
});

const merchant = await prisma.merchant.create({
  data: {
    name: "J13 Artisan Bakery",
    ownerUserId: shopOwner.id,
    contactName: "J13 Baker",
    phone: "263771300001",
    whatsappPhone: `+26377${String(stamp).slice(-7)}`,
    locationLabel: "Harare",
    latitude: -17.8292,
    longitude: 31.0522,
    category: "GROCERY",
    isActive: true,
    acceptsOrders: true,
    pilotArea: "Harare"
  }
});

const catalog = await prisma.catalogProduct.create({
  data: {
    name: "Artisan Sourdough",
    normalizedName: `artisan sourdough j13 ${stamp}`,
    category: "Bakery",
    status: "APPROVED"
  }
});

const milkCatalog = await prisma.catalogProduct.create({
  data: {
    name: "J13 Fresh Milk",
    normalizedName: `j13 fresh milk ${stamp}`,
    category: "Groceries",
    status: "APPROVED"
  }
});

const sourdough = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    catalogProductId: catalog.id,
    name: "Artisan Sourdough",
    normalizedName: `artisan sourdough j13 ${stamp}`,
    category: "Bakery",
    priceCents: 700,
    available: true
  }
});

const milk = await prisma.product.create({
  data: {
    merchantId: merchant.id,
    catalogProductId: milkCatalog.id,
    name: "J13 Fresh Milk",
    normalizedName: `j13 fresh milk ${stamp}`,
    category: "Groceries",
    priceCents: 250,
    available: true
  }
});

const mergeCart = await prisma.shoppingCart.create({
  data: { userId: mergeShopper.id, shopId: merchant.id, revision: 1 }
});
const milkKey = cartItemIdentityKey({
  catalogProductId: milkCatalog.id,
  productId: milk.id,
  merchantId: merchant.id,
  shopId: merchant.id
});
await prisma.shoppingCartItem.create({
  data: {
    cartId: mergeCart.id,
    catalogProductId: milkCatalog.id,
    productId: milk.id,
    merchantId: merchant.id,
    shopId: merchant.id,
    identityKey: milkKey,
    quantity: 1,
    name: "J13 Fresh Milk",
    unitPriceCents: 250
  }
});

const afterProtected = await prisma.workerProfile.findUnique({
  where: { userId: PROTECTED_NULL },
  select: { courierApprovalStatus: true, updatedAt: true }
});

const file = join(dir, "browser-fixtures.json");
const users = {
  shopOwner: { id: shopOwner.id, email: email("owner"), label: "owner" },
  emptyShopper: { id: emptyShopper.id, email: email("empty"), label: "empty" },
  shopperB: { id: shopperB.id, email: email("b"), label: "b" },
  mergeShopper: { id: mergeShopper.id, email: email("merge"), label: "merge" },
  courierShopper: { id: courierShopper.id, email: email("courier"), label: "courier" }
};

writeFileSync(
  file,
  JSON.stringify(
    {
      password,
      stamp,
      merchantId: merchant.id,
      catalogProductId: catalog.id,
      productId: sourdough.id,
      milkCatalogProductId: milkCatalog.id,
      milkProductId: milk.id,
      unitPriceCents: 700,
      users,
      protectedNull: {
        userId: PROTECTED_NULL,
        before: beforeProtected
          ? {
              courierApprovalStatus: beforeProtected.courierApprovalStatus,
              updatedAt: beforeProtected.updatedAt.toISOString()
            }
          : null,
        after: afterProtected
          ? {
              courierApprovalStatus: afterProtected.courierApprovalStatus,
              updatedAt: afterProtected.updatedAt.toISOString()
            }
          : null
      }
    },
    null,
    2
  ),
  { encoding: "utf8" }
);

writeFileSync(join(dir, "pilot-ids.txt"), [emptyShopper.id, shopperB.id, mergeShopper.id, courierShopper.id].join(","), {
  encoding: "utf8"
});

console.log(
  JSON.stringify({
    ok: true,
    fixtureFile: file,
    merchantId: merchant.id,
    productId: sourdough.id,
    catalogProductId: catalog.id,
    emptyShopperId: emptyShopper.id,
    shopperBId: shopperB.id,
    mergeShopperId: mergeShopper.id,
    courierShopperId: courierShopper.id,
    nullUnchanged:
      beforeProtected?.updatedAt.toISOString() === afterProtected?.updatedAt.toISOString() &&
      beforeProtected?.courierApprovalStatus === afterProtected?.courierApprovalStatus
  })
);
await prisma.$disconnect();
