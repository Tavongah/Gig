/**
 * Shopping stays closed until the customer confirms Zimbabwe.
 * Profile country and GPS do not grant the marketplace.
 * Run: npx tsx scripts/test-shopping-country-access.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { AppError } = await import("../src/lib/errors.js");
  const { shoppingAccessFor } = await import("../src/modules/country/country.service.js");
  const { createConfirmedCommerceOrder } = await import("../src/modules/commerce/order.service.js");
  const { listCustomerCommerceOrders } = await import("../src/modules/commerce/customer-commerce.service.js");
  const email = "shopping-country@example.com";
  const ordersSource = readFileSync(resolve(here, "../src/modules/commerce/customer-commerce.service.ts"), "utf8");
  const listStart = ordersSource.indexOf("export async function listCustomerCommerceOrders");
  const listBody = ordersSource.slice(listStart, listStart + 800);
  assert.equal(listBody.includes("assertAppShoppingAllowed"), false);
  console.log("PASS historical order reads do not use the shopping gate");

  try {
    await prisma.user.deleteMany({ where: { email } });
    const user = await prisma.user.create({
      data: {
        email,
        fullName: "Shopping Country",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "KE",
        browsingCountry: null
      }
    });
    const unset = await shoppingAccessFor(user.id);
    assert.equal(unset.available, false);
    assert.equal(unset.reason, "SHOPPING_COUNTRY_REQUIRED");
    assert.equal(unset.identifiedOutside, false);
    assert.equal(unset.browsingCountry, null);
    console.log("PASS an unset browsing country does not open shopping");

    await prisma.user.update({
      where: { id: user.id },
      data: { latitude: 41.6, longitude: -72.7 }
    });
    const outside = await shoppingAccessFor(user.id);
    assert.equal(outside.available, false);
    assert.equal(outside.identifiedOutside, true);
    assert.equal(outside.bigiePrimary, true);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    assert.equal(stored.browsingCountry, null);
    assert.equal(stored.country, "KE");
    console.log("PASS a saved location outside Zimbabwe does not overwrite the country or open shopping");

    await assert.rejects(
      createConfirmedCommerceOrder({
        customerId: user.id,
        merchantId: "00000000-0000-4000-8000-000000000001",
        lines: [
          {
            productId: "00000000-0000-4000-8000-000000000002",
            productName: "Milk",
            quantity: 1,
            unitPriceCents: 100,
            lineTotalCents: 100,
            merchantId: "00000000-0000-4000-8000-000000000001"
          }
        ],
        deliveryLabel: "Harare",
        deliveryLatitude: -17.8,
        deliveryLongitude: 31.05,
        orderSource: "APP"
      }),
      (error: unknown) => error instanceof AppError && error.code === "SHOPPING_COUNTRY_REQUIRED"
    );
    console.log("PASS an app order is refused until Zimbabwe is confirmed");

    await prisma.user.update({ where: { id: user.id }, data: { browsingCountry: "US" } });
    const foreign = await shoppingAccessFor(user.id);
    assert.equal(foreign.available, false);
    assert.equal(foreign.bigiePrimary, true);
    assert.equal(foreign.identifiedOutside, true);
    console.log("PASS a confirmed country outside Zimbabwe keeps shopping closed and Bigie primary");

    await prisma.user.update({ where: { id: user.id }, data: { browsingCountry: "ZW" } });
    const home = await shoppingAccessFor(user.id);
    assert.equal(home.available, true);
    const history = await listCustomerCommerceOrders(user.id);
    assert.ok(Array.isArray(history.orders ?? history));
    console.log("PASS confirming Zimbabwe opens shopping and historical order lookup still runs");
  } finally {
    await prisma.user.deleteMany({ where: { email } }).catch(() => undefined);
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
