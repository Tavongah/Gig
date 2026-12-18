/**
 * App Store review checkout cannot create a live order or dispatch a Bigie.
 * Run: npx tsx scripts/test-reviewer-demonstration.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { AppError } = await import("../src/lib/errors.js");
  const {
    previewDemonstrationCheckout,
    setAppStoreReviewer,
    setDemonstrationMerchant,
    isAppStoreReviewer
  } = await import("../src/modules/safety/reviewer.service.js");
  const { createConfirmedCommerceOrder } = await import("../src/modules/commerce/order.service.js");
  const { findNearbyMerchants } = await import("../src/modules/commerce/merchant.service.js");
  const emails = ["reviewer-customer@example.com", "reviewer-admin@example.com"];

  try {
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    const reviewer = await prisma.user.create({
      data: {
        email: emails[0]!,
        fullName: "App Review",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        browsingCountry: "ZW"
      }
    });
    const admin = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Review Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    assert.equal(await isAppStoreReviewer(reviewer.id), false);
    await setAppStoreReviewer(reviewer.id, true, admin.id);
    const demo = await prisma.merchant.create({
      data: {
        name: "Review Demonstration Shop",
        contactName: "DUTS",
        phone: "+263770000222",
        whatsappPhone: `+26371${Date.now().toString().slice(-7)}`,
        locationLabel: "Harare",
        latitude: -17.83,
        longitude: 31.05
      }
    });
    const real = await prisma.merchant.create({
      data: {
        name: "Real Harare Shop",
        contactName: "Owner",
        phone: "+263770000333",
        whatsappPhone: `+26372${Date.now().toString().slice(-7)}`,
        locationLabel: "Harare",
        latitude: -17.84,
        longitude: 31.06
      }
    });
    await setDemonstrationMerchant(demo.id, true, admin.id);
    const demoProduct = await prisma.product.create({
      data: { merchantId: demo.id, name: "Review bread", normalizedName: "review bread", priceCents: 150 }
    });
    const realProduct = await prisma.product.create({
      data: { merchantId: real.id, name: "Real bread", normalizedName: "real bread", priceCents: 150 }
    });
    const before = await prisma.commerceOrder.count({ where: { customerId: reviewer.id } });
    const preview = await previewDemonstrationCheckout({
      userId: reviewer.id,
      lines: [{ productId: demoProduct.id, quantity: 1 }],
      confirmFeeCents: 400,
      deliveryLabel: "Avondale"
    });
    assert.equal(preview.demonstration, true);
    assert.equal(preview.payable, false);
    assert.equal(preview.dispatched, false);
    assert.equal(preview.financialObligation, false);
    assert.equal(preview.order, null);
    assert.equal(preview.proposedDeliveryCents, 400);
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: reviewer.id } }), before);
    console.log("PASS a demonstration checkout records the proposed price and creates no order");

    await assert.rejects(
      previewDemonstrationCheckout({
        userId: reviewer.id,
        lines: [{ productId: realProduct.id, quantity: 1 }],
        confirmFeeCents: 400,
        deliveryLabel: "Avondale"
      }),
      (error: unknown) => error instanceof AppError && error.code === "REAL_ORDER_BLOCKED"
    );
    console.log("PASS a real shop is refused for the reviewer");

    await assert.rejects(
      createConfirmedCommerceOrder({
        customerId: reviewer.id,
        merchantId: demo.id,
        lines: [
          {
            productId: demoProduct.id,
            productName: "Review bread",
            quantity: 1,
            unitPriceCents: 150,
            lineTotalCents: 150,
            merchantId: demo.id
          }
        ],
        deliveryLabel: "Avondale",
        deliveryLatitude: -17.8,
        deliveryLongitude: 31.05,
        orderSource: "APP"
      }),
      (error: unknown) => error instanceof AppError && error.code === "REVIEW_DEMONSTRATION"
    );
    console.log("PASS the order service cannot turn a reviewer into a live customer");

    const nearby = await findNearbyMerchants(-17.83, 31.05, 5);
    assert.equal(nearby.some((row) => row.merchant.id === demo.id), false);
    console.log("PASS ordinary shop browse hides the demonstration merchant");

    const task = await prisma.bigieTask.create({
      data: {
        customerId: reviewer.id,
        idempotencyKey: `review-${Date.now()}`,
        status: "OPEN_FOR_OFFERS",
        locationCountry: "ZW",
        customerOfferCents: 500
      }
    });
    await prisma.$executeRaw`UPDATE "BigieTask" SET "demonstration" = true WHERE "id" = ${task.id}`;
    const flagged = await prisma.$queryRaw<Array<{ demonstration: boolean }>>`
      SELECT "demonstration" FROM "BigieTask" WHERE "id" = ${task.id}
    `;
    assert.equal(flagged[0]?.demonstration, true);
    await prisma.bigieTask.delete({ where: { id: task.id } });
    console.log("PASS a reviewer task can be marked so it stays off the working board");
  } finally {
    const { prisma } = await import("../src/config/prisma.js");
    await prisma.product.deleteMany({ where: { name: { in: ["Review bread", "Real bread"] } } }).catch(() => undefined);
    await prisma.merchant.deleteMany({ where: { name: { in: ["Review Demonstration Shop", "Real Harare Shop"] } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { action: { in: ["reviewer.account.set", "reviewer.merchant.set"] } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
