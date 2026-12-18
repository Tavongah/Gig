import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

export async function isAppStoreReviewer(userId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ appStoreReviewer: boolean }>>`
    SELECT "appStoreReviewer" FROM "User" WHERE "id" = ${userId}
  `;
  return Boolean(rows[0]?.appStoreReviewer);
}

export async function demonstrationMerchantIds(): Promise<Set<string>> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Merchant" WHERE "demonstration" = true
  `;
  return new Set(rows.map((row) => row.id));
}

export async function demonstrationTaskIds(taskIds: string[]): Promise<Set<string>> {
  if (!taskIds.length) return new Set();
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "BigieTask" WHERE "demonstration" = true AND "id" IN (${Prisma.join(taskIds)})
  `;
  return new Set(rows.map((row) => row.id));
}

export async function markReviewerTask(taskId: string, customerId: string): Promise<void> {
  if (!(await isAppStoreReviewer(customerId))) return;
  await prisma.$executeRaw`UPDATE "BigieTask" SET "demonstration" = true WHERE "id" = ${taskId}`;
}

export async function taskIsDemonstration(taskId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ demonstration: boolean }>>`
    SELECT "demonstration" FROM "BigieTask" WHERE "id" = ${taskId}
  `;
  return Boolean(rows[0]?.demonstration);
}

export async function setAppStoreReviewer(userId: string, enabled: boolean, adminId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!user) throw new AppError("That account is not available.", 404, "USER_NOT_FOUND");
  await prisma.$executeRaw`UPDATE "User" SET "appStoreReviewer" = ${enabled} WHERE "id" = ${userId}`;
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "reviewer.account.set",
      entity: "User",
      entityId: userId,
      metadata: { enabled }
    }
  });
  return { userId, appStoreReviewer: enabled };
}

export async function setDemonstrationMerchant(merchantId: string, enabled: boolean, adminId: string) {
  const merchant = await prisma.merchant.findUnique({ where: { id: merchantId }, select: { id: true } });
  if (!merchant) throw new AppError("That shop is not available.", 404, "MERCHANT_NOT_FOUND");
  await prisma.$executeRaw`UPDATE "Merchant" SET "demonstration" = ${enabled} WHERE "id" = ${merchantId}`;
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "reviewer.merchant.set",
      entity: "Merchant",
      entityId: merchantId,
      metadata: { enabled }
    }
  });
  return { merchantId, demonstration: enabled };
}

export async function reviewerSession(userId: string) {
  return { reviewer: await isAppStoreReviewer(userId) };
}

export async function listDemonstrationCatalog(userId: string) {
  if (!(await isAppStoreReviewer(userId))) {
    throw new AppError("This demonstration is only for the App Store review account.", 403, "REVIEWER_ONLY");
  }
  const products = await prisma.$queryRaw<
    Array<{ id: string; name: string; priceCents: number; merchantId: string; merchantName: string }>
  >`
    SELECT p."id", p."name", p."priceCents", p."merchantId", m."name" AS "merchantName"
    FROM "Product" p
    JOIN "Merchant" m ON m."id" = p."merchantId"
    WHERE m."demonstration" = true AND p."archived" = false AND p."moderationHidden" = false AND p."available" = true
    ORDER BY p."name" ASC
    LIMIT 40
  `;
  return {
    demonstration: true,
    products: products.map((row) => ({
      productId: row.id,
      name: row.name,
      priceCents: row.priceCents,
      merchantId: row.merchantId,
      merchantName: row.merchantName
    }))
  };
}

export async function previewDemonstrationCheckout(input: {
  userId: string;
  lines: Array<{ productId: string; quantity: number }>;
  confirmFeeCents?: number;
  deliveryLabel: string;
}) {
  if (!(await isAppStoreReviewer(input.userId))) {
    throw new AppError("This demonstration is only for the App Store review account.", 403, "REVIEWER_ONLY");
  }
  const ids = input.lines.map((line) => line.productId);
  const products = await prisma.product.findMany({
    where: { id: { in: ids } },
    select: { id: true, name: true, priceCents: true, merchantId: true, merchant: { select: { name: true } } }
  });
  if (products.length !== ids.length) {
    throw new AppError("A demonstration product is no longer available.", 404, "PRODUCT_NOT_FOUND");
  }
  const flags = await prisma.$queryRaw<Array<{ id: string; demonstration: boolean }>>`
    SELECT "id", "demonstration" FROM "Merchant" WHERE "id" IN (${Prisma.join(products.map((row) => row.merchantId))})
  `;
  const demo = new Map(flags.map((row) => [row.id, row.demonstration]));
  if (products.some((row) => !demo.get(row.merchantId))) {
    throw new AppError("This shop is outside the App Store review demonstration.", 409, "REAL_ORDER_BLOCKED");
  }
  const ordersBefore = await prisma.commerceOrder.count({ where: { customerId: input.userId } });
  const subtotalCents = input.lines.reduce((sum, line) => {
    const product = products.find((row) => row.id === line.productId);
    return sum + (product?.priceCents ?? 0) * line.quantity;
  }, 0);
  const proposedDeliveryCents = Number.isInteger(input.confirmFeeCents) ? input.confirmFeeCents! : null;
  const ordersAfter = await prisma.commerceOrder.count({ where: { customerId: input.userId } });
  if (ordersAfter !== ordersBefore) {
    throw new AppError("The review demonstration must not create an order.", 500, "REVIEW_DEMONSTRATION");
  }
  return {
    demonstration: true as const,
    payable: false as const,
    dispatched: false as const,
    financialObligation: false as const,
    order: null,
    proposedDeliveryCents,
    deliveryLabel: input.deliveryLabel,
    subtotalCents,
    lines: products.map((row) => ({
      productId: row.id,
      name: row.name,
      merchantName: row.merchant.name,
      priceCents: row.priceCents
    })),
    message: "This is an App Store review demonstration. No shop order, courier, or payment was created."
  };
}
