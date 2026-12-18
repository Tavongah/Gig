/**
 * A missing or client-shaped order source cannot skip the Zimbabwe shopping gate.
 * Only an explicit server-side WhatsApp source is trusted.
 * Run: npx tsx scripts/test-order-source-security.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { OrderSource } from "@prisma/client";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const line = {
  productId: "00000000-0000-4000-8000-000000000002",
  productName: "Milk",
  quantity: 1,
  unitPriceCents: 100,
  lineTotalCents: 100,
  merchantId: "00000000-0000-4000-8000-000000000001"
};

function codeOf(error: unknown): string | undefined {
  return error && typeof error === "object" && "code" in error ? String((error as { code?: string }).code) : undefined;
}

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { AppError } = await import("../src/lib/errors.js");
  const { createConfirmedCommerceOrder } = await import("../src/modules/commerce/order.service.js");
  const { ensureAppCommerceCustomer } = await import("../src/modules/commerce/commerce-customer.service.js");
  const { setAppStoreReviewer } = await import("../src/modules/safety/reviewer.service.js");

  const routes = readFileSync(resolve(here, "../src/modules/commerce/customer-commerce.routes.ts"), "utf8");
  const checkoutSchema = routes.slice(
    routes.indexOf("const checkoutSchema"),
    routes.indexOf("customerCommerceRouter.get(\"/review/session\"")
  );
  assert.equal(checkoutSchema.includes("orderSource"), false);
  assert.equal(routes.includes("req.body.orderSource"), false);
  assert.match(routes, /orderSource: OrderSource\.WEB/);
  const checkoutService = readFileSync(resolve(here, "../src/modules/commerce/customer-commerce.service.ts"), "utf8");
  assert.equal((checkoutService.match(/orderSource: "APP" as OrderSource/g) ?? []).length >= 2, true);
  const handler = readFileSync(resolve(here, "../src/modules/whatsapp/customer-handler.ts"), "utf8");
  assert.equal((handler.match(/orderSource: OrderSource\.WHATSAPP/g) ?? []).length, 2);
  const orderService = readFileSync(resolve(here, "../src/modules/commerce/order.service.ts"), "utf8");
  assert.equal(orderService.includes("?? OrderSource.WHATSAPP"), false);
  console.log("PASS HTTP checkout cannot supply a WhatsApp source and the WhatsApp handlers set it themselves");

  const email = "order-source-security@example.com";
  const reviewerEmail = "order-source-reviewer@example.com";
  const adminEmail = "order-source-admin@example.com";
  try {
    await prisma.user.deleteMany({ where: { email: { in: [email, reviewerEmail, adminEmail] } } });
    const user = await prisma.user.create({
      data: {
        email,
        fullName: "Order Source",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "US",
        browsingCountry: null
      }
    });
    const base = {
      customerId: user.id,
      merchantId: line.merchantId,
      lines: [line],
      deliveryLabel: "Harare",
      deliveryLatitude: -17.8,
      deliveryLongitude: 31.05
    };
    const before = await prisma.commerceOrder.count();

    await assert.rejects(
      createConfirmedCommerceOrder(base),
      (error: unknown) => error instanceof AppError && error.code === "SHOPPING_COUNTRY_REQUIRED"
    );
    console.log("PASS an ordinary customer with no order source cannot bypass Zimbabwe");

    await assert.rejects(
      createConfirmedCommerceOrder({ ...base, orderSource: "WEB" }),
      (error: unknown) => error instanceof AppError && error.code === "SHOPPING_COUNTRY_REQUIRED"
    );
    console.log("PASS a website order source cannot spoof WhatsApp authorization");

    await assert.rejects(
      createConfirmedCommerceOrder({ ...base, orderSource: "NOT_A_SOURCE" as OrderSource }),
      (error: unknown) => error instanceof AppError && error.code === "SHOPPING_COUNTRY_REQUIRED"
    );
    console.log("PASS an invalid order source cannot bypass Zimbabwe");

    const linked = await ensureAppCommerceCustomer(user.id);
    await assert.rejects(
      createConfirmedCommerceOrder({
        commerceCustomerId: linked.id,
        merchantId: line.merchantId,
        lines: [line],
        deliveryLabel: "Harare",
        deliveryLatitude: -17.8,
        deliveryLongitude: 31.05
      }),
      (error: unknown) => error instanceof AppError && error.code === "SHOPPING_COUNTRY_REQUIRED"
    );
    console.log("PASS a linked customer with a missing source cannot bypass Zimbabwe");

    try {
      await createConfirmedCommerceOrder({ ...base, orderSource: "WHATSAPP" });
      assert.fail("explicit WhatsApp should continue past the country gate");
    } catch (error) {
      assert.notEqual(codeOf(error), "SHOPPING_COUNTRY_REQUIRED");
    }
    console.log("PASS an explicit WhatsApp source still passes the country gate");

    const admin = await prisma.user.create({
      data: {
        email: adminEmail,
        fullName: "Order Source Admin",
        roles: ["ADMIN"],
        defaultRole: "ADMIN",
        accountStatus: "ACTIVE"
      }
    });
    const reviewer = await prisma.user.create({
      data: {
        email: reviewerEmail,
        fullName: "Order Source Reviewer",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        browsingCountry: "ZW"
      }
    });
    await setAppStoreReviewer(reviewer.id, true, admin.id);
    await assert.rejects(
      createConfirmedCommerceOrder({
        ...base,
        customerId: reviewer.id,
        orderSource: "WHATSAPP"
      }),
      (error: unknown) => error instanceof AppError && error.code === "REVIEW_DEMONSTRATION"
    );
    console.log("PASS a reviewer cannot create a real order through a WhatsApp source");
    assert.equal(await prisma.commerceOrder.count(), before);
  } finally {
    const ids = (
      await prisma.user.findMany({
        where: { email: { in: [email, reviewerEmail, adminEmail] } },
        select: { id: true }
      })
    ).map((row) => row.id);
    if (ids.length) {
      await prisma.commerceCustomer.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
