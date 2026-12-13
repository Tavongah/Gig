/**
 * Delivery eligibility is separate from shop discovery.
 * Isolated database only: 127.0.0.1:55432/duts_gig_dev.
 * Does not take payment or create a paid order.
 *
 * Run: npx tsx scripts/test-nationwide-delivery-eligibility.ts
 */
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { AppError } from "../src/lib/errors.js";
import { prisma } from "../src/config/prisma.js";
import { createCatalogProduct, linkCatalogProductToMerchant as linkOffer } from "../src/modules/commerce/catalog.service.js";
import { browseNearbyShops, prepareCheckout, quoteCart } from "../src/modules/commerce/customer-commerce.service.js";
import { listCustomerCommerceOrders } from "../src/modules/commerce/customer-commerce.service.js";
import { fulfillmentBlock, LOCATION_CONFIRM_COPY } from "../src/modules/bigie/coverage.service.js";
import { acceptFlexibleAddress, NO_BIGIE_AVAILABLE_COPY } from "../../../packages/shared/src/nationwide-access.ts";
import { SHOPPING_AREA_MATCH_KM, shoppingAreaForMerchant } from "../src/modules/commerce/shopping-areas.ts";
import { createDelivery } from "../src/modules/gigs/delivery.service.ts";
import { expressWorkerInterest, selectWorkerForGig } from "../src/modules/gigs/gig-workflow.service.ts";
import { createSeller, createSellerOffer } from "../src/modules/commerce/seller.service.ts";
import { createSellerFulfillment } from "../src/modules/commerce/seller-fulfillment.service.ts";

const CUSTOMER = { lat: -18.4, lng: 29.9 };
const NEAR_SHOP = { lat: -18.41, lng: 29.9 };
const FAR_CUSTOMER = { lat: -18.65, lng: 29.9 };

function linkCatalogProductToMerchant(
  merchantId: string,
  input: { catalogProductId: string; priceCents: number; currency: string; available: boolean }
) {
  return linkOffer(merchantId, {
    ...input,
    deliveryEstimateMin: 1,
    deliveryEstimateMax: 3,
    deliveryEstimateUnit: "HOURS"
  });
}

async function sweepPreviousEligibilityRuns() {
  const users = await prisma.user.findMany({
    where: { email: { startsWith: "elig-", endsWith: "@duts.test" } },
    select: { id: true }
  });
  const catalogs = await prisma.catalogProduct.findMany({
    where: { name: { startsWith: "Elig " } },
    select: { id: true }
  });
  const sellers = await prisma.seller.findMany({
    where: { displayName: { startsWith: "Elig seller " } },
    select: { id: true }
  });
  if (sellers.length) {
    await prisma.sellerFulfillment.deleteMany({ where: { sellerId: { in: sellers.map((row) => row.id) } } });
    await prisma.sellerOffer.deleteMany({ where: { sellerId: { in: sellers.map((row) => row.id) } } });
    await prisma.seller.deleteMany({ where: { id: { in: sellers.map((row) => row.id) } } });
  }
  const merchants = await prisma.merchant.findMany({
    where: { locationLabel: "Ward", name: { contains: " " } },
    select: { id: true, name: true, latitude: true }
  });
  const merchantIds = merchants
    .filter((row) => /^(Near|Mid|Transit|Offset) \d+$/.test(row.name) && Number(row.latitude) < -18 && Number(row.latitude) > -19)
    .map((row) => row.id);
  await cleanupEligibilityFixtures({
    userIds: users.map((row) => row.id),
    merchantIds,
    catalogIds: catalogs.map((row) => row.id),
    gigIds: []
  });
}

async function main() {
  await sweepPreviousEligibilityRuns();
  assert.equal(SHOPPING_AREA_MATCH_KM, 40);
  const discovered = shoppingAreaForMerchant({
    id: "edge",
    locationLabel: "Ward",
    pilotArea: null,
    latitude: -20.1569 + 0.27,
    longitude: 28.5809
  });
  assert.equal(discovered.id, "bulawayo");

  const saved = acceptFlexibleAddress({ text: "the baobab, Chivi village" });
  assert.equal(saved.ok, true);
  if (saved.ok) {
    assert.equal(saved.address.latitude, null);
    assert.equal(saved.address.coordinatesConfirmed, false);
  }
  assert.equal(await fulfillmentBlock({ deliveryLabel: "the baobab, Chivi village" }), LOCATION_CONFIRM_COPY);

  const stamp = Date.now();
  const userIds: string[] = [];
  const merchantIds: string[] = [];
  const catalogIds: string[] = [];
  const gigIds: string[] = [];
  const sellerIds: string[] = [];

  async function person(
    label: string,
    lat: number,
    lng: number,
    transport: "WALKING" | "BICYCLE" | "PUBLIC_TRANSPORT",
    roles: Array<"CLIENT" | "WORKER"> = ["WORKER"]
  ) {
    const row = await prisma.user.create({
      data: {
        email: `elig-${label}-${stamp}@duts.test`,
        fullName: label,
        phoneNumber: `+26374${String(stamp + userIds.length).slice(-7)}`,
        accountStatus: "ACTIVE",
        roles,
        passwordHash: "test",
        emailVerified: true,
        profileCompleted: true,
        avatarUrl: "https://example.com/a.png",
        workerProfile: {
          create: {
            bio: label,
            deliveryEligible: true,
            transportMode: transport,
            courierApprovalStatus: "APPROVED",
            availabilityStatus: "AVAILABLE",
            currentLatitude: lat,
            currentLongitude: lng,
            locationUpdatedAt: new Date()
          }
        }
      }
    });
    userIds.push(row.id);
    return row;
  }

  async function shop(name: string, lat: number, lng: number) {
    const row = await prisma.merchant.create({
      data: {
        name: `${name} ${stamp}`,
        contactName: "Tester",
        phone: `+26375${String(stamp + merchantIds.length).slice(-7)}`,
        whatsappPhone: `+26376${String(stamp + merchantIds.length).slice(-7)}`,
        locationLabel: "Ward",
        latitude: lat,
        longitude: lng,
        category: "TUCK_SHOP"
      }
    });
    merchantIds.push(row.id);
    return row;
  }

  const customer = await prisma.user.create({
    data: {
      email: `elig-customer-${stamp}@duts.test`,
      fullName: "Eligibility Customer",
      phoneNumber: `+26377${String(stamp).slice(-7)}`,
      accountStatus: "ACTIVE",
      roles: ["CLIENT"],
      passwordHash: "test",
      emailVerified: true,
      avatarUrl: "https://example.com/c.png"
    }
  });
  userIds.push(customer.id);
  const courierShopper = await prisma.user.create({
    data: {
      email: `elig-courier-shopper-${stamp}@duts.test`,
      fullName: "Courier Shopper",
      phoneNumber: `+26378${String(stamp).slice(-7)}`,
      accountStatus: "ACTIVE",
      roles: ["WORKER"],
      passwordHash: "test"
    }
  });
  userIds.push(courierShopper.id);
  const merchantShopper = await prisma.user.create({
    data: {
      email: `elig-merchant-shopper-${stamp}@duts.test`,
      fullName: "Merchant Shopper",
      phoneNumber: `+26379${String(stamp).slice(-7)}`,
      accountStatus: "ACTIVE",
      roles: ["WORKER"],
      passwordHash: "test"
    }
  });
  userIds.push(merchantShopper.id);

  try {
    const catalog = await createCatalogProduct({ name: `Elig Bread ${stamp}`, category: "Groceries", sizeLabel: "1" });
    catalogIds.push(catalog.id);
    const near = await shop("Near", NEAR_SHOP.lat, NEAR_SHOP.lng);
    const nearOffer = await linkCatalogProductToMerchant(near.id, {
      catalogProductId: catalog.id,
      priceCents: 200,
      currency: "usd",
      available: true
    });
    await prisma.merchant.update({ where: { id: near.id }, data: { ownerUserId: merchantShopper.id } });

    const browsed = await browseNearbyShops({ lat: NEAR_SHOP.lat, lng: NEAR_SHOP.lng });
    assert.ok(browsed.shops.some((row) => row.id === near.id));
    const history = await listCustomerCommerceOrders(courierShopper.id);
    assert.ok(Array.isArray(history.orders));
    const merchantHistory = await listCustomerCommerceOrders(merchantShopper.id);
    assert.ok(Array.isArray(merchantHistory.orders));

    const quoted = await quoteCart({
      lat: CUSTOMER.lat,
      lng: CUSTOMER.lng,
      lines: [{ productId: nearOffer.id, quantity: 1 }]
    });
    assert.equal(typeof quoted.totalCents, "number");
    assert.equal(quoted.merchant.id, near.id);
    assert.equal(quoted.lines.length, 1);
    assert.equal(quoted.lines[0]?.productId, nearOffer.id);
    assert.equal("code" in quoted, false);

    await assert.rejects(
      () =>
        prepareCheckout({
          userId: customer.id,
          lat: CUSTOMER.lat,
          lng: CUSTOMER.lng,
          deliveryLabel: "Ward",
          lines: [{ productId: nearOffer.id, quantity: 1 }]
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "NO_BIGIE_AVAILABLE" && error.message === NO_BIGIE_AVAILABLE_COPY
    );
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: customer.id } }), 0);

    const walker = await person("walker", CUSTOMER.lat, CUSTOMER.lng, "WALKING");
    let covered: Awaited<ReturnType<typeof prepareCheckout>>;
    try {
      covered = await prepareCheckout({
        userId: customer.id,
        lat: CUSTOMER.lat,
        lng: CUSTOMER.lng,
        deliveryLabel: "Ward",
        lines: [{ productId: nearOffer.id, quantity: 1 }],
        rememberShown: false
      });
    } catch (error) {
      const code = error instanceof AppError ? error.code : "unknown";
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`walker prepare failed ${code}: ${message}`);
    }
    if (!("merchant" in covered)) {
      throw new Error(`walker prepare returned ${"status" in covered ? String(covered.status) : "non-quote"}`);
    }
    assert.equal(covered.merchant.id, near.id);

    await prisma.user.delete({ where: { id: walker.id } });
    userIds.splice(userIds.indexOf(walker.id), 1);
    const offset = await shop("Offset", CUSTOMER.lat + 0.016, CUSTOMER.lng);
    const offsetOffer = await linkCatalogProductToMerchant(offset.id, {
      catalogProductId: catalog.id,
      priceCents: 210,
      currency: "usd",
      available: true
    });
    const southLat = CUSTOMER.lat - 0.025;
    const southWalker = await person("south-walker", southLat, CUSTOMER.lng, "WALKING");
    await assert.rejects(
      () =>
        prepareCheckout({
          userId: customer.id,
          lat: CUSTOMER.lat,
          lng: CUSTOMER.lng,
          deliveryLabel: "Ward",
          lines: [{ productId: offsetOffer.id, quantity: 1 }],
          rememberShown: false
        }),
      (error: unknown) =>
        error instanceof AppError && error.code === "NO_BIGIE_AVAILABLE" && error.message === NO_BIGIE_AVAILABLE_COPY
    );
    await prisma.user.delete({ where: { id: southWalker.id } });
    userIds.splice(userIds.indexOf(southWalker.id), 1);
    await person("south-bicycle", southLat, CUSTOMER.lng, "BICYCLE");
    const byBicycle = await prepareCheckout({
      userId: customer.id,
      lat: CUSTOMER.lat,
      lng: CUSTOMER.lng,
      deliveryLabel: "Ward",
      lines: [{ productId: offsetOffer.id, quantity: 1 }],
      rememberShown: false
    });
    assert.equal("merchant" in byBicycle ? byBicycle.merchant.id : "", offset.id);

    const room = { emit: () => undefined, to: (): unknown => room };
    const fakeIo = { to: () => room } as never;
    const settings = await prisma.platformSetting.findUnique({
      where: { id: "default" },
      select: { deliveryMaxDistanceKm: true }
    });
    const deliveryMaxKm = Number(settings?.deliveryMaxDistanceKm ?? 10);
    const hopKm = Math.min(8, deliveryMaxKm - 0.25);
    assert.ok(hopKm > 3.5);
    const hop = hopKm / 111.195;
    const island = { lat: -18.9, lng: 30.8 };
    const parcel = (pickupLat: number, dropLat: number) => ({
      pickup: {
        latitude: pickupLat,
        longitude: island.lng,
        formattedAddress: "Island shop",
        addressLine1: "Island shop",
        city: "Ward",
        region: "Midlands",
        postalCode: "0000",
        country: "ZW",
        contactName: "Shop",
        contactPhone: "+263771110001"
      },
      dropoff: {
        latitude: dropLat,
        longitude: island.lng,
        formattedAddress: "Island customer",
        addressLine1: "Island customer",
        city: "Ward",
        region: "Midlands",
        postalCode: "0000",
        country: "ZW",
        contactName: "Customer",
        contactPhone: "+263771110002"
      },
      package: { category: "GROCERIES" as const, description: "Eligibility parcel", size: "SMALL" as const },
      prohibitedItemsAck: true as const
    });
    const noBigie = (error: unknown) =>
      error instanceof AppError && error.code === "NO_BIGIE_AVAILABLE" && error.message === NO_BIGIE_AVAILABLE_COPY;

    const islandWalker = await person("island-walker", island.lat, island.lng, "WALKING");
    await assert.rejects(() => createDelivery(customer.id, parcel(island.lat + hop, island.lat), fakeIo), noBigie);
    await prisma.user.delete({ where: { id: islandWalker.id } });
    userIds.splice(userIds.indexOf(islandWalker.id), 1);

    const islandBike = await person("island-bicycle", island.lat, island.lng, "BICYCLE");
    const byBike = await createDelivery(customer.id, parcel(island.lat + hop, island.lat), fakeIo);
    gigIds.push(String((byBike.delivery as { id: string }).id));
    await prisma.user.delete({ where: { id: islandBike.id } });
    userIds.splice(userIds.indexOf(islandBike.id), 1);

    const kombi = await person("kombi", island.lat, island.lng, "PUBLIC_TRANSPORT");
    const byKombi = await createDelivery(customer.id, parcel(island.lat + hop, island.lat), fakeIo);
    gigIds.push(String((byKombi.delivery as { id: string }).id));
    await prisma.user.delete({ where: { id: kombi.id } });
    userIds.splice(userIds.indexOf(kombi.id), 1);

    const shopWalker = await person("shop-walker", island.lat + hop, island.lng, "WALKING");
    await assert.rejects(() => createDelivery(customer.id, parcel(island.lat + hop, island.lat), fakeIo), noBigie);
    await prisma.user.delete({ where: { id: shopWalker.id } });
    userIds.splice(userIds.indexOf(shopWalker.id), 1);

    assert.equal(
      await fulfillmentBlock({
        pickup: true,
        deliveryLabel: "Shop counter",
        stops: [
          { latitude: NEAR_SHOP.lat, longitude: NEAR_SHOP.lng },
          { latitude: CUSTOMER.lat, longitude: CUSTOMER.lng }
        ]
      }),
      null
    );
    const previousSellerFlag = process.env.SELLER_MARKETPLACE_ENABLED;
    process.env.SELLER_MARKETPLACE_ENABLED = "true";
    try {
      const seller = await createSeller({
        displayName: `Elig seller ${stamp}`,
        phone: `+26371${String(stamp).slice(-7)}`,
        pickupLocationLabel: "Elig counter",
        pickupLatitude: NEAR_SHOP.lat,
        pickupLongitude: NEAR_SHOP.lng,
        pickupContactName: "Counter",
        status: "ACTIVE"
      });
      sellerIds.push(seller.id);
      const offer = await createSellerOffer(seller.id, {
        catalogProductId: catalog.id,
        priceCents: 300,
        quantity: 4,
        status: "ACTIVE"
      });
      const collected = await createSellerFulfillment(seller.id, offer.id, {
        quantity: 1,
        paymentMethod: "CASH",
        dropoffLabel: "Customer collects",
        dropoffLatitude: CUSTOMER.lat,
        dropoffLongitude: CUSTOMER.lng,
        dropoffContactName: "Customer",
        dropoffContactPhone: "+263771110099"
      });
      assert.equal(collected.status, "READY_FOR_PICKUP");
      assert.equal(collected.linkedDeliveryGigId, null);
    } finally {
      if (previousSellerFlag == null) delete process.env.SELLER_MARKETPLACE_ENABLED;
      else process.env.SELLER_MARKETPLACE_ENABLED = previousSellerFlag;
    }

    const shopperOrder = await listCustomerCommerceOrders(courierShopper.id);
    assert.ok(Array.isArray(shopperOrder.orders));
    await assert.rejects(
      () =>
        prepareCheckout({
          userId: courierShopper.id,
          lat: -16.2,
          lng: 30.2,
          deliveryLabel: "Empty ward",
          lines: [{ productId: nearOffer.id, quantity: 1 }],
          rememberShown: false
        }),
      (error: unknown) => error instanceof AppError && error.code !== "FORBIDDEN"
    );

    const bikeA = await person("race-a", CUSTOMER.lat, CUSTOMER.lng, "BICYCLE");
    const bikeB = await person("race-b", CUSTOMER.lat, CUSTOMER.lng, "BICYCLE");
    const created = await createDelivery(
      customer.id,
      {
        pickup: {
          latitude: NEAR_SHOP.lat,
          longitude: NEAR_SHOP.lng,
          formattedAddress: "Near shop",
          addressLine1: "Near shop",
          city: "Ward",
          region: "Midlands",
          postalCode: "0000",
          country: "ZW",
          contactName: "Shop",
          contactPhone: "+263771110001"
        },
        dropoff: {
          latitude: CUSTOMER.lat,
          longitude: CUSTOMER.lng,
          formattedAddress: "Customer",
          addressLine1: "Customer",
          city: "Ward",
          region: "Midlands",
          postalCode: "0000",
          country: "ZW",
          contactName: "Customer",
          contactPhone: "+263771110002"
        },
        package: { category: "GROCERIES", description: "Eligibility parcel", size: "SMALL" },
        prohibitedItemsAck: true
      },
      fakeIo
    );
    const gigId = String((created.delivery as { id: string }).id);
    gigIds.push(gigId);
    const walkerAway = await person("walker-away", FAR_CUSTOMER.lat, FAR_CUSTOMER.lng, "WALKING");
    await assert.rejects(
      () => expressWorkerInterest(gigId, walkerAway.id, undefined, fakeIo),
      (error: unknown) => error instanceof AppError && error.code === "GIG_NOT_AVAILABLE"
    );
    await expressWorkerInterest(gigId, bikeA.id, undefined, fakeIo);
    await expressWorkerInterest(gigId, bikeB.id, undefined, fakeIo);
    const [first, second] = await Promise.allSettled([
      selectWorkerForGig(gigId, customer.id, bikeA.id, fakeIo),
      selectWorkerForGig(gigId, customer.id, bikeB.id, fakeIo)
    ]);
    const won = [first, second].filter((item) => item.status === "fulfilled");
    assert.equal(won.length, 1);
    const assigned = await prisma.gig.findUniqueOrThrow({ where: { id: gigId } });
    assert.ok(assigned.assignedWorkerId === bikeA.id || assigned.assignedWorkerId === bikeB.id);

    console.log("PASS nationwide delivery eligibility");
  } finally {
    await cleanupEligibilityFixtures({ userIds, merchantIds, catalogIds, gigIds, sellerIds });
  }
}

async function cleanupEligibilityFixtures(ids: {
  userIds: string[];
  merchantIds: string[];
  catalogIds: string[];
  gigIds: string[];
  sellerIds?: string[];
}) {
  if (ids.sellerIds?.length) {
    await prisma.sellerFulfillment.deleteMany({ where: { sellerId: { in: ids.sellerIds } } });
    await prisma.sellerOffer.deleteMany({ where: { sellerId: { in: ids.sellerIds } } });
    await prisma.seller.deleteMany({ where: { id: { in: ids.sellerIds } } });
  }
  const checkouts = ids.userIds.length
    ? await prisma.commerceCheckout.findMany({
        where: { customerId: { in: ids.userIds } },
        select: { id: true }
      })
    : [];
  const checkoutIds = checkouts.map((row) => row.id);
  if (checkoutIds.length) {
    await prisma.commerceCheckoutLine.deleteMany({ where: { checkoutId: { in: checkoutIds } } });
    await prisma.commerceCheckout.deleteMany({ where: { id: { in: checkoutIds } } });
  }
  const ownedGigs = ids.userIds.length
    ? await prisma.gig.findMany({ where: { clientId: { in: ids.userIds } }, select: { id: true } })
    : [];
  const gigIds = [...new Set([...ids.gigIds, ...ownedGigs.map((row) => row.id)])];
  if (gigIds.length) {
    await prisma.gigInterest.deleteMany({ where: { gigId: { in: gigIds } } });
    await prisma.gig.deleteMany({ where: { id: { in: gigIds } } });
  }
  if (ids.userIds.length) {
    await prisma.commerceCustomer.deleteMany({ where: { userId: { in: ids.userIds } } });
  }
  if (ids.merchantIds.length) {
    await prisma.product.deleteMany({ where: { merchantId: { in: ids.merchantIds } } });
    await prisma.merchant.deleteMany({ where: { id: { in: ids.merchantIds } } });
  }
  if (ids.catalogIds.length) await prisma.catalogProduct.deleteMany({ where: { id: { in: ids.catalogIds } } });
  if (ids.userIds.length) await prisma.user.deleteMany({ where: { id: { in: ids.userIds } } });
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
