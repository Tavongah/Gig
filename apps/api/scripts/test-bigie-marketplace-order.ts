/**
 * One Bigie task for a new marketplace order. Historical gigs stay on their own path.
 * Run: npx tsx scripts/test-bigie-marketplace-order.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { calculateCommission } from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_MARKETPLACE_ORDERS = "true";
process.env.BIGIE_MOTORIZED_ENABLED = "true";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  const low = calculateCommission({ serviceAmountMinor: 100, basis: "PERCENTAGE_WITH_MINIMUM", percentageBps: 2000, fixedMinor: 0, minimumMinor: 50 });
  const typical = calculateCommission({ serviceAmountMinor: 1000, basis: "PERCENTAGE_WITH_MINIMUM", percentageBps: 2000, fixedMinor: 0, minimumMinor: 50 });
  const tooSmall = calculateCommission({ serviceAmountMinor: 40, basis: "PERCENTAGE_WITH_MINIMUM", percentageBps: 2000, fixedMinor: 0, minimumMinor: 50 });
  assert.equal(low.ok && low.commissionMinor, 50);
  assert.equal(typical.ok && typical.commissionMinor, 200);
  assert.equal(typical.ok && typical.earningsMinor, 800);
  assert.equal(tooSmall.ok, false);
  check("20 percent with a 50 cent minimum is representable and cannot exceed the fee");

  const { whatsAppDeliveryFeePrompt, whatsAppDeliveryFeeReply } = await import("../src/modules/commerce/marketplace-delivery.service.js");
  assert.equal(whatsAppDeliveryFeeReply("1", 300), 300);
  assert.equal(whatsAppDeliveryFeeReply("8.00", 300), 800);
  assert.equal(whatsAppDeliveryFeeReply("0.50", 300), null);
  assert.equal(whatsAppDeliveryFeeReply("yes", 300), null);
  const handler = readFileSync(resolve(here, "../src/modules/whatsapp/customer-handler.ts"), "utf8");
  const checkout = readFileSync(resolve(here, "../../mobile/src/screens/commerce/CommerceCheckoutScreen.tsx"), "utf8");
  assert.ok(handler.includes("awaitingDeliveryFee"));
  assert.equal(handler.split("proposedDeliveryFeeCents: ctx.proposedDeliveryFeeCents").length, 3);
  assert.ok(checkout.includes("DeliveryPriceOffer"));
  assert.ok(whatsAppDeliveryFeePrompt(300).includes("Reply 1"));
  check("mobile, web, and WhatsApp confirm a delivery fee before a Bigie task is created");

  const importsDir = resolve(here, "../src/modules/cross-border");
  for (const name of readdirSync(importsDir)) {
    if (!name.endsWith(".ts")) continue;
    assert.equal(readFileSync(resolve(importsDir, name), "utf8").includes("marketplace-delivery"), false, name);
  }
  const checkoutRoute = readFileSync(resolve(here, "../src/modules/commerce/customer-commerce.routes.ts"), "utf8");
  assert.ok(checkoutRoute.includes("isAppStoreReviewer"));
  assert.ok(checkoutRoute.indexOf("isAppStoreReviewer") < checkoutRoute.indexOf("checkoutCart({"));
  check("imports and reviewer checkout stay outside marketplace dispatch");

  const { prisma } = await import("../src/config/prisma.js");
  const { createConfirmedCommerceOrder } = await import("../src/modules/commerce/order.service.js");
  const { merchantAcceptOrder, merchantRejectOrder, merchantMarkReadyForPickup } = await import("../src/modules/commerce/order.service.js");
  const { submitBigieOffer, acceptBigieOffer, listHelperJobs } = await import("../src/modules/bigie/offer.service.js");
  const { routeMismatch } = await import("../src/modules/bigie/route-match.js");
  const { marketplaceReach } = await import("../src/modules/commerce/marketplace-delivery.service.js");
  const { coverWithBicycle } = await import("./cover-fixture.js");

  const saved = await prisma.platformSetting.findUnique({ where: { id: "default" } });
  assert.ok(saved);
  const stamp = Date.now();
  const emails = [`mkt-customer-${stamp}@example.com`, `mkt-van-${stamp}@example.com`, `mkt-van2-${stamp}@example.com`, `mkt-review-${stamp}@example.com`];
  let shopId: string | null = null;
  const lat = -17.8252;
  const lng = 31.0335;

  try {
    await prisma.platformSetting.update({
      where: { id: "default" },
      data: { bigieLocalGuidanceCents: 300, bigieCityGuidanceCents: 800 }
    });
    const local = marketplaceReach({
      merchant: { name: "Shop", locationLabel: "Avondale, Harare", latitude: lat, longitude: lng },
      deliveryLabel: "Belvedere, Harare",
      deliveryLat: lat,
      deliveryLng: lng
    });
    const city = marketplaceReach({
      merchant: { name: "Shop", locationLabel: "Harare", latitude: lat, longitude: lng },
      deliveryLabel: "Bulawayo",
      deliveryLat: -20.15,
      deliveryLng: 28.58
    });
    assert.equal(local.reach, "LOCAL");
    assert.equal(city.reach, "CITY_TO_CITY");
    check("local and city-to-city use confirmed cities");

    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Market Customer", phoneNumber: `+26377${String(stamp).slice(-7)}`, roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const reviewer = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Reviewer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW", appStoreReviewer: true }
    });
    async function van(email: string, plate: string) {
      const user = await prisma.user.create({
        data: { email, fullName: "Market Van", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW", latitude: lat, longitude: lng }
      });
      const helper = await prisma.helperProfile.create({ data: { userId: user.id, status: "APPROVED" } });
      const profile = await prisma.bigieTransportProfile.create({ data: { helperProfileId: helper.id, userId: user.id, method: "VAN", status: "APPROVED" } });
      const vehicle = await prisma.bigieTransportVehicle.create({
        data: {
          transportProfileId: profile.id,
          userId: user.id,
          method: "VAN",
          plateLast4: plate,
          plateFingerprint: createHash("sha256").update(`${email}:${plate}`).digest("hex"),
          status: "APPROVED"
        }
      });
      const later = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
      await prisma.bigieTransportDocument.createMany({
        data: [
          { transportProfileId: profile.id, userId: user.id, kind: "LICENCE", objectKey: `test/${user.id}/licence`, contentType: "image/png", byteSize: 8, uploadedById: user.id, reviewStatus: "VERIFIED", expiresAt: later },
          { transportProfileId: profile.id, vehicleId: vehicle.id, userId: user.id, kind: "REGISTRATION", objectKey: `test/${user.id}/registration`, contentType: "image/png", byteSize: 8, uploadedById: user.id, reviewStatus: "VERIFIED", expiresAt: later },
          { transportProfileId: profile.id, vehicleId: vehicle.id, userId: user.id, kind: "INSURANCE", objectKey: `test/${user.id}/insurance`, contentType: "image/png", byteSize: 8, uploadedById: user.id, reviewStatus: "VERIFIED", expiresAt: later },
          { transportProfileId: profile.id, vehicleId: vehicle.id, userId: user.id, kind: "SUITABILITY_PHOTO", objectKey: `test/${user.id}/photo`, contentType: "image/png", byteSize: 8, uploadedById: user.id, reviewStatus: "VERIFIED" }
        ]
      });
      return { user, vehicle };
    }
    const firstVan = await van(emails[1]!, "V801");
    const secondVan = await van(emails[2]!, "V802");
    const phone = `+26379${String(stamp).slice(-7)}`;
    const merchant = await prisma.merchant.create({
      data: {
        name: `Market shop ${stamp}`,
        contactName: "Market",
        phone: "0770000099",
        whatsappPhone: phone,
        locationLabel: "Avondale, Harare",
        latitude: lat,
        longitude: lng,
        isActive: true,
        acceptsOrders: true
      }
    });
    shopId = merchant.id;
    await coverWithBicycle(prisma, lat, lng, `mkt-${stamp}`);
    const product = await prisma.product.create({
      data: { merchantId: merchant.id, name: `Rice ${stamp}`, normalizedName: `rice ${stamp}`, priceCents: 400, available: true, category: "Groceries" }
    });
    const lines = [{ productId: product.id, quantity: 2, productName: product.name, unitPriceCents: 400, lineTotalCents: 800, merchantId: merchant.id }];

    const order = await createConfirmedCommerceOrder({
      customerId: customer.id,
      merchantId: merchant.id,
      lines,
      deliveryLabel: "Belvedere, Harare",
      deliveryLatitude: lat,
      deliveryLongitude: lng,
      paymentMethod: "CASH",
      orderSource: "APP",
      proposedDeliveryFeeCents: 300,
      marketplaceIdempotencyKey: `mkt-${stamp}`
    });
    const again = await createConfirmedCommerceOrder({
      customerId: customer.id,
      merchantId: merchant.id,
      lines,
      deliveryLabel: "Belvedere, Harare",
      deliveryLatitude: lat,
      deliveryLongitude: lng,
      paymentMethod: "CASH",
      orderSource: "APP",
      proposedDeliveryFeeCents: 300,
      marketplaceIdempotencyKey: `mkt-${stamp}`
    });
    assert.equal(order.id, again.id);
    const tasks = await prisma.bigieTask.findMany({ where: { customerId: customer.id } });
    assert.equal(tasks.length, 1);
    assert.equal(tasks.filter((task) => task.commerceOrderId === order.id).length, 1);
    assert.equal(order.proposedDeliveryFeeCents, 300);
    assert.equal(order.subtotalCents, 800);
    assert.equal(order.deliveryFeeCents, 300);
    assert.equal(order.totalCents, order.subtotalCents + order.deliveryFeeCents + order.serviceFeeCents);
    assert.equal(order.linkedDeliveryGigId, null);
    assert.equal(tasks[0]?.weightBand, null);
    assert.equal(tasks[0]?.parcelSize, null);
    check("each order gets one task and the product total stays separate");

    const replay = await (await import("../src/modules/commerce/marketplace-delivery.service.js")).findMarketplaceReplay(customer.id, `mkt-${stamp}`);
    assert.ok(replay?.commerceOrderId);
    check("the same checkout key finds the existing delivery");

    await assert.rejects(
      prisma.$transaction(async (tx) => {
        await createConfirmedCommerceOrder({
          customerId: customer.id,
          merchantId: merchant.id,
          lines,
          deliveryLabel: "Belvedere, Harare",
          deliveryLatitude: lat,
          deliveryLongitude: lng,
          paymentMethod: "CASH",
          orderSource: "APP",
          proposedDeliveryFeeCents: 300,
          db: tx
        });
        throw new Error("rollback");
      })
    );
    assert.equal(await prisma.bigieTask.count({ where: { customerId: customer.id } }), 1);
    check("a failed task creation rolls the order back");

    const legacy = await createConfirmedCommerceOrder({
      customerId: customer.id,
      merchantId: merchant.id,
      lines,
      deliveryLabel: "Belvedere, Harare",
      deliveryLatitude: lat,
      deliveryLongitude: lng,
      paymentMethod: "CASH",
      orderSource: "WHATSAPP"
    });
    assert.equal(legacy.proposedDeliveryFeeCents, null);
    assert.equal(await prisma.bigieTask.count({ where: { commerceOrderId: legacy.id } }), 0);
    await merchantAcceptOrder(merchant.id, legacy.id);
    const legacyReady = await merchantMarkReadyForPickup(merchant.id, legacy.id, { to() { return this; }, emit() { return this; } } as never);
    assert.ok(legacyReady.order.linkedDeliveryGigId);
    assert.equal(await prisma.bigieTask.count({ where: { commerceOrderId: legacy.id } }), 0);
    check("an omitted delivery fee still keeps a courier gig for an older checkout");

    const whatsapp = await createConfirmedCommerceOrder({
      customerId: customer.id,
      merchantId: merchant.id,
      lines,
      deliveryLabel: "Belvedere, Harare",
      deliveryLatitude: lat,
      deliveryLongitude: lng,
      paymentMethod: "CASH",
      orderSource: "WHATSAPP",
      proposedDeliveryFeeCents: 800
    });
    assert.equal(whatsapp.proposedDeliveryFeeCents, 800);
    assert.equal(whatsapp.linkedDeliveryGigId, null);
    assert.equal(await prisma.bigieTask.count({ where: { commerceOrderId: whatsapp.id } }), 1);
    check("a confirmed WhatsApp delivery fee creates one Bigie task");

    await assert.rejects(
      createConfirmedCommerceOrder({
        customerId: reviewer.id,
        merchantId: merchant.id,
        lines,
        deliveryLabel: "Belvedere, Harare",
        deliveryLatitude: lat,
        deliveryLongitude: lng,
        paymentMethod: "CASH",
        orderSource: "APP",
        proposedDeliveryFeeCents: 300
      })
    );
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: reviewer.id } }), 0);
    check("a reviewer account does not create an order or a delivery");

    const accepted = await merchantAcceptOrder(merchant.id, order.id);
    assert.equal(accepted.status, "MERCHANT_ACCEPTED");
    const ready = await merchantMarkReadyForPickup(merchant.id, order.id, {} as never);
    assert.equal(ready.order.status, "READY_FOR_PICKUP");
    assert.equal(ready.order.linkedDeliveryGigId, null);
    check("a marketplace order does not create a courier gig");

    const openTask = tasks.find((task) => task.commerceOrderId === order.id)!;
    const mismatch = routeMismatch(
      {
        status: "PUBLISHED",
        scope: "LOCAL",
        originCountryCode: "ZW",
        destinationCountryCode: "ZW",
        transportMethod: "VAN",
        departureAt: new Date(Date.now() + 60 * 60 * 1000),
        arrivalAt: new Date(Date.now() + 3 * 60 * 60 * 1000),
        maxParcelSize: "LARGE",
        acceptedCategories: ["OTHER"],
        weightCapacityGrams: 30000,
        parcelCapacity: 4,
        stops: [
          { countryCode: "ZW", city: "Harare", sequence: 0 },
          { countryCode: "ZW", city: "Harare", sequence: 1 }
        ]
      },
      { ...openTask, parcelSize: "LARGE" },
      ["VAN"]
    );
    assert.equal(mismatch, "PARCEL_NOT_ELIGIBLE");
    const jobs = await listHelperJobs(firstVan.user.id, {});
    assert.equal(jobs.jobs.some((job) => job.id === openTask.id && job.marketplace === true), true);
    const shown = jobs.jobs.find((job) => job.id === openTask.id);
    assert.equal(shown?.merchantName, merchant.name);
    assert.equal(shown?.items?.[0]?.quantity, 2);
    assert.equal(JSON.stringify(shown).includes(order.deliveryLabel), false);
    check("any direction shows the shop and items, and an unknown weight does not join a route");

    const matched = await submitBigieOffer(firstVan.user.id, openTask.id, {
      amountCents: 300,
      currency: "usd",
      transportMethod: "VAN",
      kind: "MATCH",
      selectedVehicleId: firstVan.vehicle.id
    });
    const countered = await submitBigieOffer(secondVan.user.id, openTask.id, {
      amountCents: 500,
      currency: "usd",
      transportMethod: "VAN",
      kind: "COUNTER",
      selectedVehicleId: secondVan.vehicle.id
    });
    const chosen = await acceptBigieOffer(customer.id, openTask.id, countered.offer.id, {
      offerId: countered.offer.id,
      amountCents: 500,
      currency: "usd",
      expectedRevision: countered.offer.revision,
      transportMethod: "VAN",
      selectedVehicleId: secondVan.vehicle.id
    });
    assert.equal(chosen.task.confirmedPriceCents, 500);
    await assert.rejects(
      acceptBigieOffer(customer.id, openTask.id, matched.offer.id, {
        offerId: matched.offer.id,
        amountCents: 300,
        currency: "usd",
        expectedRevision: matched.offer.revision,
        transportMethod: "VAN",
        selectedVehicleId: firstVan.vehicle.id
      })
    );
    const priced = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: order.id } });
    assert.equal(priced.status, "COURIER_ASSIGNED");
    assert.equal(priced.subtotalCents, 800);
    assert.equal(priced.deliveryFeeCents, 500);
    assert.equal(priced.totalCents, priced.subtotalCents + 500 + priced.serviceFeeCents);
    assert.equal(priced.proposedDeliveryFeeCents, 300);
    const snapshot = await prisma.bigieFinancialSnapshot.findFirstOrThrow({ where: { taskId: openTask.id } });
    assert.equal(snapshot.agreedServiceMinor, 500);
    assert.equal(snapshot.productAmountMinor, 800);
    assert.equal(snapshot.estimate, true);
    assert.ok(snapshot.commissionMinor == null || snapshot.commissionMinor <= snapshot.agreedServiceMinor);
    const { declareCustomerCash } = await import("../src/modules/bigie/cash-delivery.service.js");
    await assert.rejects(declareCustomerCash(customer.id, openTask.id, 800));
    const cash = await declareCustomerCash(customer.id, openTask.id, 500);
    assert.equal(cash.cash.agreedServiceMinor, 500);
    assert.notEqual(cash.cash.agreedServiceMinor, priced.subtotalCents);
    check("the accepted delivery fee is locked and commission uses that fee");

    const { regenerateBigiePins, confirmBigiePickupPin, confirmBigieDeliveryPin, startBigieTask } = await import("../src/modules/bigie/task-lifecycle.service.js");
    const { confirmBigieCompletion } = await import("../src/modules/bigie/task-lifecycle.service.js");
    const early = await createConfirmedCommerceOrder({
      customerId: customer.id,
      merchantId: merchant.id,
      lines,
      deliveryLabel: "Belvedere, Harare",
      deliveryLatitude: lat,
      deliveryLongitude: lng,
      paymentMethod: "CASH",
      orderSource: "APP",
      proposedDeliveryFeeCents: 300,
      marketplaceIdempotencyKey: `early-${stamp}`
    });
    await merchantAcceptOrder(merchant.id, early.id);
    const earlyTask = await prisma.bigieTask.findFirstOrThrow({ where: { commerceOrderId: early.id } });
    const earlyOffer = await submitBigieOffer(firstVan.user.id, earlyTask.id, {
      amountCents: 300,
      currency: "usd",
      transportMethod: "VAN",
      kind: "MATCH",
      selectedVehicleId: firstVan.vehicle.id
    });
    await acceptBigieOffer(customer.id, earlyTask.id, earlyOffer.offer.id, {
      offerId: earlyOffer.offer.id,
      amountCents: 300,
      currency: "usd",
      expectedRevision: earlyOffer.offer.revision,
      transportMethod: "VAN",
      selectedVehicleId: firstVan.vehicle.id
    });
    const earlyPins = await regenerateBigiePins(customer.id, earlyTask.id);
    await assert.rejects(confirmBigiePickupPin(firstVan.user.id, earlyTask.id, earlyPins.secrets.pickupPin));
    assert.equal((await prisma.commerceOrder.findUniqueOrThrow({ where: { id: early.id } })).status, "MERCHANT_ACCEPTED");
    check("collection waits until the shop releases the order");

    const pins = await regenerateBigiePins(customer.id, openTask.id);
    await confirmBigiePickupPin(secondVan.user.id, openTask.id, pins.secrets.pickupPin);
    assert.equal((await prisma.commerceOrder.findUniqueOrThrow({ where: { id: order.id } })).status, "PICKED_UP");
    await confirmBigieDeliveryPin(secondVan.user.id, openTask.id, pins.secrets.deliveryPin);
    assert.equal((await prisma.commerceOrder.findUniqueOrThrow({ where: { id: order.id } })).status, "OUT_FOR_DELIVERY");
    await confirmBigieCompletion(customer.id, openTask.id);
    assert.equal((await prisma.commerceOrder.findUniqueOrThrow({ where: { id: order.id } })).status, "DELIVERED");
    await assert.rejects(startBigieTask(secondVan.user.id, openTask.id));
    check("pickup, handover, and completion stay separate from cash");

    const rejected = await createConfirmedCommerceOrder({
      customerId: customer.id,
      merchantId: merchant.id,
      lines,
      deliveryLabel: "Belvedere, Harare",
      deliveryLatitude: lat,
      deliveryLongitude: lng,
      paymentMethod: "CASH",
      orderSource: "APP",
      proposedDeliveryFeeCents: 300
    });
    await merchantRejectOrder(merchant.id, rejected.id);
    const rejectedTask = await prisma.bigieTask.findFirstOrThrow({ where: { commerceOrderId: rejected.id } });
    assert.equal(rejectedTask.status, "CANCELLED");
    check("merchant rejection cancels the delivery request");
  } finally {
    if (saved) {
      await prisma.platformSetting.update({
        where: { id: "default" },
        data: { bigieLocalGuidanceCents: saved.bigieLocalGuidanceCents, bigieCityGuidanceCents: saved.bigieCityGuidanceCents }
      }).catch(() => undefined);
    }
    const people = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = people.map((person) => person.id);
    if (ids.length) {
      const owned = await prisma.bigieTask.findMany({ where: { customerId: { in: ids } }, select: { id: true } });
      const taskIds = owned.map((task) => task.id);
      if (taskIds.length) {
        await prisma.bigieCashReceipt.deleteMany({ where: { taskId: { in: taskIds } } }).catch(() => undefined);
        const snapshots = await prisma.bigieFinancialSnapshot.findMany({ where: { taskId: { in: taskIds } }, select: { id: true } });
        if (snapshots.length) {
          await prisma.bigieEarning.deleteMany({ where: { snapshotId: { in: snapshots.map((row) => row.id) } } }).catch(() => undefined);
        }
        await prisma.bigieFinancialSnapshot.deleteMany({ where: { taskId: { in: taskIds } } }).catch(() => undefined);
      }
      await prisma.commerceOrder.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.gig.deleteMany({ where: { clientId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    if (shopId) {
      await prisma.product.deleteMany({ where: { merchantId: shopId } }).catch(() => undefined);
      await prisma.merchant.deleteMany({ where: { id: shopId } }).catch(() => undefined);
    }
    await closeLocalTestResources();
  }
  console.log(`\n${passed.length} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
