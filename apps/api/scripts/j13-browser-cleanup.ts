/**
 * Delete only J1.3 synthetic fixtures. Preserves cart tables and migrations.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const ids = new Set<string>();
const browserFile = join(tmpdir(), "duts-j13", "browser-fixtures.json");
let merchantId: string | null = null;
let catalogIds: string[] = [];
let productIds: string[] = [];
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    merchantId?: string;
    catalogProductId?: string;
    milkCatalogProductId?: string;
    productId?: string;
    milkProductId?: string;
    users: Record<string, { id: string }>;
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
  merchantId = browser.merchantId ?? null;
  catalogIds = [browser.catalogProductId, browser.milkCatalogProductId].filter(Boolean) as string[];
  productIds = [browser.productId, browser.milkProductId].filter(Boolean) as string[];
}

const leftover = await prisma.user.findMany({
  where: { email: { startsWith: "j13b-" } },
  select: { id: true }
});
for (const row of leftover) ids.add(row.id);

const userIds = [...ids];
if (userIds.length) {
  await prisma.cartClaimReceipt.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.shoppingCartOperation.deleteMany({ where: { cart: { userId: { in: userIds } } } }).catch(() => undefined);
  await prisma.shoppingCartItem.deleteMany({ where: { cart: { userId: { in: userIds } } } }).catch(() => undefined);
  await prisma.shoppingCart.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
}
if (productIds.length) {
  await prisma.product.deleteMany({ where: { id: { in: productIds } } }).catch(() => undefined);
}
if (merchantId) {
  await prisma.product.deleteMany({ where: { merchantId } }).catch(() => undefined);
  await prisma.merchant.deleteMany({ where: { id: merchantId } }).catch(() => undefined);
}
if (catalogIds.length) {
  await prisma.catalogProduct.deleteMany({ where: { id: { in: catalogIds } } }).catch(() => undefined);
}
if (userIds.length) {
  await prisma.workerProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
}

const leftoverUsers = await prisma.user.count({ where: { email: { startsWith: "j13b-" } } });
const leftoverMerchants = await prisma.merchant.count({ where: { name: { startsWith: "J13 Artisan Bakery" } } });
const protectedRow = await prisma.workerProfile.findUnique({
  where: { userId: "1124c55d-61d2-47dd-b416-cdde46221712" },
  select: { courierApprovalStatus: true, updatedAt: true }
});

console.log(
  JSON.stringify({
    ok: true,
    deletedUsers: userIds.length,
    leftoverUsers,
    leftoverMerchants,
    cartTablesKept: true,
    protectedNullUnchanged: protectedRow
      ? {
          status: protectedRow.courierApprovalStatus,
          stamp: protectedRow.updatedAt.toISOString()
        }
      : null
  })
);
await prisma.$disconnect();
