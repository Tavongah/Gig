/**
 * Remove leftover J1.2 cart synthetics only. Does not drop cart tables or migrations.
 * Does not print emails, phones, or connection strings.
 */
import "./local-regression-isolate.js";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const leftoverUsers = await prisma.user.findMany({
  where: {
    OR: [{ email: { startsWith: "j12c-" } }, { email: { startsWith: "j1c-" } }, { email: { startsWith: "j1c-o-" } }]
  },
  select: { id: true }
});
const userIds = leftoverUsers.map((row) => row.id);
if (userIds.length) {
  await prisma.cartClaimReceipt.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.shoppingCart.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
}

const shops = await prisma.merchant.findMany({
  where: { name: { startsWith: "[TEST] Isolation Shop " } },
  select: { id: true, ownerUserId: true }
});
const merchantIds = shops.map((row) => row.id);
if (merchantIds.length) {
  await prisma.guestCommerceHandoff.deleteMany({ where: { merchantId: { in: merchantIds } } }).catch(() => undefined);
  await prisma.commerceCheckoutPickupStop.deleteMany({ where: { merchantId: { in: merchantIds } } }).catch(() => undefined);
  const orders = await prisma.commerceOrder.findMany({
    where: { merchantId: { in: merchantIds } },
    select: { id: true }
  });
  const orderIds = orders.map((row) => row.id);
  if (orderIds.length) {
    await prisma.commercePaymentAttempt.deleteMany({ where: { commerceOrderId: { in: orderIds } } }).catch(() => undefined);
    await prisma.commerceOrderItem.deleteMany({ where: { orderId: { in: orderIds } } }).catch(() => undefined);
    await prisma.commerceOrder.deleteMany({ where: { id: { in: orderIds } } }).catch(() => undefined);
  }
  await prisma.product.deleteMany({ where: { merchantId: { in: merchantIds } } }).catch(() => undefined);
  await prisma.merchant.deleteMany({ where: { id: { in: merchantIds } } }).catch(() => undefined);
}
const isolationShops = await prisma.merchant.count({
  where: { name: { startsWith: "[TEST] Isolation Shop " } }
});

const stamp = await prisma.workerProfile.findUnique({
  where: { userId: "1124c55d-61d2-47dd-b416-cdde46221712" },
  select: { courierApprovalStatus: true, updatedAt: true }
});

console.log(
  JSON.stringify({
    removedSyntheticUsers: userIds.length,
    leftoverIsolationShops: isolationShops,
    cartTablesKept: true,
    nullProfileStamp: stamp
      ? { courierApprovalStatus: stamp.courierApprovalStatus, updatedAt: stamp.updatedAt.toISOString() }
      : null
  })
);

await closeLocalTestResources();
