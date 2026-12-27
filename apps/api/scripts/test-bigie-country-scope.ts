/**
 * Phase 2: country configuration and local/international separation.
 * Future-country rows are created only in this process and removed before exit.
 * Refuses every database except the isolated regression database.
 *
 * Run: npx tsx scripts/test-bigie-country-scope.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import { classifyBigieCountries, INTERNATIONAL_BOOKING_AVAILABLE, isIsoCountryCode, normalizeCurrencyCode } from "@gigflow/shared";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

assert.equal(INTERNATIONAL_BOOKING_AVAILABLE, false);
assert.equal(isIsoCountryCode("ZW") && isIsoCountryCode("ZA") && isIsoCountryCode("KE") && isIsoCountryCode("NG") && isIsoCountryCode("US"), true);
assert.equal(isIsoCountryCode("ZZ") || isIsoCountryCode("USA"), false);
assert.equal(normalizeCurrencyCode("usd"), "USD");
assert.equal(normalizeCurrencyCode("US"), null);
assert.equal(normalizeCurrencyCode("ZZZ"), null);
const same = classifyBigieCountries({ pickupCountry: "zw", destinationCountry: "ZW", hasDestination: true });
const cross = classifyBigieCountries({ pickupCountry: "ZW", destinationCountry: "KE", hasDestination: true });
const unsupported = classifyBigieCountries({ pickupCountry: "US", destinationCountry: "KE", hasDestination: true });
const missing = classifyBigieCountries({ pickupCountry: "ZW", destinationCountry: null, hasDestination: true });
assert.equal(same.ok, true);
assert.equal(same.ok && same.scope, "LOCAL");
assert.equal(cross.ok, true);
assert.equal(cross.ok && cross.scope, "INTERNATIONAL");
assert.equal(unsupported.ok, true);
assert.equal(unsupported.ok && unsupported.scope, "INTERNATIONAL");
assert.equal(missing.ok === false && missing.code, "COUNTRY_REQUIRED");
check("classification uses countries and does not follow a client mode");

const repoRoot = resolve(here, "../../..");
const schema = readFileSync(resolve(here, "../prisma/schema.prisma"), "utf8");
assert.match(schema, /country\s+String\?\s+@default\("US"\)/);
assert.match(schema, /country\s+String\s+@default\("US"\)/);
const geo = readFileSync(resolve(repoRoot, "packages/shared/src/index.ts"), "utf8");
assert.match(geo, /country: z\.string\(\)\.length\(2\)\.default\("US"\)/);
const importsSource = readFileSync(resolve(here, "../src/modules/cross-border/routes.ts"), "utf8");
assert.equal(importsSource.includes("CountryMarket"), false);
assert.equal(importsSource.includes("classifyBigieCountries"), false);
const paymentsSource = readFileSync(resolve(here, "../src/modules/commerce/payments/payments.routes.ts"), "utf8");
assert.equal(paymentsSource.includes("CountryMarket"), false);
assert.equal(paymentsSource.includes("assertMarketplaceAvailable"), false);
const orderSource = readFileSync(resolve(here, "../src/modules/commerce/order.service.ts"), "utf8");
assert.match(orderSource, /assertMarketplaceAvailable\("ZW"/);
const chatSource = readFileSync(resolve(repoRoot, "apps/mobile/src/screens/bigie/BigieChatScreen.tsx"), "utf8");
assert.equal(chatSource.includes("expo-location"), false);
assert.equal(chatSource.includes("requestForegroundPermissions"), false);
assert.match(chatSource, /Local/);
assert.match(chatSource, /International/);
const authSource = readFileSync(resolve(here, "../src/modules/auth/auth.routes.ts"), "utf8");
assert.equal(authSource.includes("CountryMarket"), false);
check("imports, payments, profile defaults, and GPS permission stay untouched");

type Json = Record<string, unknown>;
const pickup = { label: "Avondale Post Office", city: "Harare", country: "ZW", lat: -17.804, lng: 31.036 };
const dropoff = { label: "Belvedere shops", city: "Harare", country: "ZW", lat: -17.808, lng: 31.04 };

function deliveryBody(location = pickup, destination = dropoff) {
  return {
    category: "PICKUP",
    handoff: true,
    description: "Collect a sealed parcel from the counter for Tendai.",
    publicDescription: "Collect a sealed parcel in Avondale.",
    instructions: "",
    preferredTime: "As soon as possible",
    location,
    destination,
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    handlingNotes: "",
    preferredMethod: "WALKER",
    recommendTransport: false,
    customerOfferCents: 500
  };
}

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { AppError, mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { countryAdminRouter } = await import("../src/modules/country/country-admin.routes.js");
  const { createConfirmedCommerceOrder } = await import("../src/modules/commerce/order.service.js");
  const { assertMarketplaceAvailable } = await import("../src/modules/country/country.service.js");

  let server: Server | undefined;
  const emails = [
    "bigie-country-customer@example.com",
    "bigie-country-helper@example.com",
    "bigie-country-admin@example.com",
    "bigie-country-foreign@example.com"
  ];
  const previous = {
    BIGIE_ENABLED: process.env.BIGIE_ENABLED,
    BIGIE_PILOT_USER_IDS: process.env.BIGIE_PILOT_USER_IDS
  };
  const fixturePairs = [
    { originCountry: "US", destinationCountry: "ZW" },
    { originCountry: "ZW", destinationCountry: "US" },
    { originCountry: "QA", destinationCountry: "ZW" }
  ];

  try {
    process.env.BIGIE_ENABLED = "true";
    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin", countryAdminRouter);
    app.use((error: unknown, _req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
      const text = await response.text();
      let body: Json | null = null;
      if (text) {
        try {
          body = JSON.parse(text) as Json;
        } catch {
          body = null;
        }
      }
      return { status: response.status, body };
    }

    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    const zwBefore = await prisma.countryMarket.findUnique({ where: { code: "ZW" } });
    assert.ok(zwBefore, "Zimbabwe market row is missing. Apply the country migration to the isolated database first.");
    assert.equal(zwBefore.marketplaceEnabled, true);
    assert.equal(zwBefore.localBigieEnabled, true);
    assert.equal(zwBefore.operational, true);
    assert.equal(await prisma.countryMarket.count({ where: { code: { in: ["ZA", "KE", "NG", "US"] } } }), 0);

    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    const customer = await prisma.user.create({
      data: {
        email: emails[0]!,
        fullName: "Country Customer",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "KE"
      }
    });
    const helper = await prisma.user.create({
      data: {
        email: emails[1]!,
        fullName: "Country Bigie",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "ACTIVE",
        helperProfile: { create: { status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } },
        workerProfile: {
          create: {
            bio: "country scope cover",
            availabilityStatus: "AVAILABLE",
            currentLatitude: pickup.lat,
            currentLongitude: pickup.lng,
            locationUpdatedAt: new Date()
          }
        }
      }
    });
    const admin = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Country Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const foreign = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Foreign Account", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "NG" }
    });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: helperProfile.id, userId: helper.id, method: "WALKER", status: "APPROVED" }
    });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, helper.id, admin.id, foreign.id].join(",");
    const customerHeader = authHeader(customer.id);
    const helperHeader = authHeader(helper.id, ["WORKER"]);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);
    const foreignHeader = authHeader(foreign.id);

    const markets = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal(markets.status, 200, JSON.stringify(markets.body));
    assert.equal(markets.body?.gpsRequired, false);
    assert.equal(markets.body?.internationalBookingAvailable, false);
    assert.equal(markets.body?.boardCountry, "ZW");
    assert.equal(markets.body?.profileCountry, "KE");
    assert.equal((markets.body?.local as Json | undefined)?.available, true);
    assert.deepEqual(markets.body?.roles, ["CLIENT"]);
    check("browsing does not require GPS or a role change");

    const foreignMarkets = await call("/v1/bigie/markets", { headers: foreignHeader });
    assert.equal(foreignMarkets.status, 200);
    assert.equal(foreignMarkets.body?.boardCountry, "ZW");
    check("an account in a country without a delivery market can open Bigie");

    const switched = await call("/v1/bigie/browsing-country", {
      method: "PUT",
      headers: helperHeader,
      body: JSON.stringify({ country: "KE" })
    });
    assert.equal(switched.status, 200, JSON.stringify(switched.body));
    assert.equal(switched.body?.boardCountry, "KE");
    assert.deepEqual(switched.body?.roles, ["WORKER"]);
    const helperRow = await prisma.user.findUniqueOrThrow({ where: { id: helper.id } });
    assert.deepEqual(helperRow.roles, ["WORKER"]);
    assert.equal(helperRow.defaultRole, "WORKER");
    check("country selection does not switch roles");

    const roleInjection = await call("/v1/bigie/browsing-country", {
      method: "PUT",
      headers: customerHeader,
      body: JSON.stringify({ country: "ZW", defaultRole: "ADMIN" })
    });
    assert.equal(roleInjection.status, 422);
    const customerRow = await prisma.user.findUniqueOrThrow({ where: { id: customer.id } });
    assert.deepEqual(customerRow.roles, ["CLIENT"]);
    check("a browsing update cannot grant a role");

    await prisma.user.update({ where: { id: helper.id }, data: { browsingCountry: null } });

    const draft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: `phase2-zw-${Date.now()}` })
    });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const taskId = (draft.body?.task as Json).id as string;
    const manual = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        location: { label: "Typed Avondale counter", city: "Harare" }
      })
    });
    assert.equal(manual.status, 200, JSON.stringify(manual.body));
    const manualLocation = (manual.body?.task as Json).location as Json;
    assert.equal(manualLocation.country, "ZW");
    assert.equal(manualLocation.lat ?? null, null);
    assert.equal(manualLocation.lng ?? null, null);
    check("manual address entry does not require coordinates");

    const rejectedScope = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ deliveryScope: "LOCAL" })
    });
    assert.equal(rejectedScope.status, 422);
    assert.equal(rejectedScope.body?.error, "VALIDATION_ERROR");
    const rejectedCountry = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ location: { label: "Nowhere", country: "ZZ" } })
    });
    assert.equal(rejectedCountry.status, 422);
    check("older or invalid country fields receive a validation error");

    const patched = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(deliveryBody())
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ mode: "INTERNATIONAL" })
    });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal((confirmed.body?.task as Json).deliveryScope, "LOCAL");
    assert.equal((confirmed.body?.task as Json).status, "OPEN_FOR_OFFERS");
    const jobs = await call("/v1/bigie/helpers/jobs", { headers: helperHeader });
    assert.equal(jobs.status, 200, JSON.stringify(jobs.body));
    const jobIds = ((jobs.body?.jobs as Json[]) ?? []).map((job) => job.id);
    assert.ok(jobIds.includes(taskId));
    const offer = await call(`/v1/bigie/tasks/${taskId}/offers`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(offer.status, 201, JSON.stringify(offer.body));
    check("Zimbabwe local delivery can still be created and matched");

    const historical = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `phase2-historical-${Date.now()}`,
        status: "OPEN_FOR_OFFERS",
        category: "OTHER",
        otherKind: "QUEUE",
        description: "Historical queue that must stay readable.",
        locationLabel: "Historical place",
        locationCountry: null,
        destinationLabel: "Historical drop",
        destinationCountry: null,
        customerOfferCents: 500,
        confirmedAt: new Date()
      }
    });
    const historicalRead = await call(`/v1/bigie/tasks/${historical.id}`, { headers: customerHeader });
    assert.equal(historicalRead.status, 200);
    assert.equal((historicalRead.body?.task as Json).category, "OTHER");
    assert.equal((historicalRead.body?.task as Json).deliveryScope, null);
    assert.equal(((historicalRead.body?.task as Json).location as Json).country, null);
    assert.equal(jobIds.includes(historical.id), false);
    check("historical rows stay readable and a missing country is not rewritten to Zimbabwe");

    const foreignLocal = await prisma.bigieTask.create({
      data: {
        customerId: foreign.id,
        idempotencyKey: `phase2-ke-${Date.now()}`,
        status: "OPEN_FOR_OFFERS",
        category: "PICKUP",
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel.",
        preferredTime: "As soon as possible",
        locationLabel: "Same coordinates, other country",
        locationCountry: "KE",
        locationLat: pickup.lat,
        locationLng: pickup.lng,
        destinationLabel: "Nearby drop",
        destinationCountry: "KE",
        destinationLat: dropoff.lat,
        destinationLng: dropoff.lng,
        deliveryScope: "LOCAL",
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 500,
        confirmedAt: new Date()
      }
    });
    const zwBoard = await call("/v1/bigie/helpers/jobs", { headers: helperHeader });
    const zwIds = ((zwBoard.body?.jobs as Json[]) ?? []).map((job) => job.id);
    assert.equal(zwIds.includes(foreignLocal.id), false);
    assert.equal(zwIds.includes(taskId), true);
    const foreignRead = await call(`/v1/bigie/helpers/jobs/${foreignLocal.id}`, { headers: helperHeader });
    assert.equal(foreignRead.status, 404);
    const foreignOffer = await call(`/v1/bigie/tasks/${foreignLocal.id}/offers`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(foreignOffer.status, 404);
    check("a foreign local request cannot enter Zimbabwe discovery or offers");

    await prisma.user.update({ where: { id: helper.id }, data: { browsingCountry: "KE" } });
    const keBoard = await call("/v1/bigie/helpers/jobs", { headers: helperHeader });
    const keIds = ((keBoard.body?.jobs as Json[]) ?? []).map((job) => job.id);
    assert.equal(keIds.includes(taskId), false);
    assert.equal(keIds.includes(foreignLocal.id), true);
    await prisma.user.update({ where: { id: helper.id }, data: { browsingCountry: null } });
    check("a Zimbabwe local request does not appear on another country's board");

    const masquerade = await prisma.bigieTask.create({
      data: {
        customerId: foreign.id,
        idempotencyKey: `phase2-mask-${Date.now()}`,
        status: "OPEN_FOR_OFFERS",
        category: "PICKUP",
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel.",
        locationLabel: "Harare",
        locationCountry: "ZW",
        locationLat: pickup.lat,
        locationLng: pickup.lng,
        destinationLabel: "Nairobi",
        destinationCountry: "KE",
        destinationLat: -1.29,
        destinationLng: 36.82,
        deliveryScope: "LOCAL",
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 500,
        confirmedAt: new Date()
      }
    });
    const internationalRow = await prisma.bigieTask.create({
      data: {
        customerId: foreign.id,
        idempotencyKey: `phase2-intl-row-${Date.now()}`,
        status: "OPEN_FOR_OFFERS",
        category: "PICKUP",
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel.",
        locationLabel: "Harare",
        locationCountry: "ZW",
        locationLat: pickup.lat,
        locationLng: pickup.lng,
        destinationLabel: "Bulawayo",
        destinationCountry: "ZW",
        deliveryScope: "INTERNATIONAL",
        customerOfferCents: 500,
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        confirmedAt: new Date()
      }
    });
    const afterMask = await call("/v1/bigie/helpers/jobs", { headers: helperHeader });
    const maskIds = ((afterMask.body?.jobs as Json[]) ?? []).map((job) => job.id);
    assert.equal(maskIds.includes(masquerade.id), false);
    assert.equal(maskIds.includes(internationalRow.id), false);
    assert.equal(maskIds.includes(taskId), true);
    check("cross-border and international rows cannot appear as local");

    const accepted = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `phase2-accepted-${Date.now()}`,
        status: "OFFER_ACCEPTED",
        category: "PICKUP",
        description: "Accepted commitment that must stay visible.",
        locationLabel: "Nairobi pickup",
        locationCountry: "KE",
        locationCity: "Nairobi",
        destinationLabel: "Nairobi drop",
        destinationCountry: "KE",
        deliveryScope: "LOCAL",
        customerOfferCents: 500,
        confirmedPriceCents: 500,
        acceptedHelperId: helper.id,
        confirmedAt: new Date()
      }
    });
    await prisma.user.update({ where: { id: helper.id }, data: { browsingCountry: "US" } });
    const acceptedList = await call("/v1/bigie/helpers/accepted", { headers: helperHeader });
    assert.equal(acceptedList.status, 200, JSON.stringify(acceptedList.body));
    const acceptedIds = ((acceptedList.body?.tasks as Json[]) ?? []).map((task) => task.id);
    assert.ok(acceptedIds.includes(accepted.id));
    const acceptedJob = await call(`/v1/bigie/helpers/jobs/${accepted.id}`, { headers: helperHeader });
    assert.equal(acceptedJob.status, 200, JSON.stringify(acceptedJob.body));
    assert.equal((acceptedJob.body?.job as Json).id, accepted.id);
    await prisma.user.update({ where: { id: helper.id }, data: { browsingCountry: null } });
    check("an accepted commitment stays available after the browsing country changes");

    const crossDraft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: `phase2-cross-${Date.now()}` })
    });
    const crossId = (crossDraft.body?.task as Json).id as string;
    await call(`/v1/bigie/tasks/${crossId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(deliveryBody(pickup, { ...dropoff, country: "KE", label: "Nairobi drop" }))
    });
    const crossConfirm = await call(`/v1/bigie/tasks/${crossId}/confirm`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ mode: "LOCAL" })
    });
    assert.equal(crossConfirm.status, 400);
    assert.equal(crossConfirm.body?.code, "CROSS_BORDER_ACKNOWLEDGEMENT_REQUIRED");
    check("a client local mode cannot book a cross-border request without the customs acknowledgement");

    const unavailable = await call("/v1/bigie/browsing-country", {
      method: "PUT",
      headers: customerHeader,
      body: JSON.stringify({ country: "KE" })
    });
    assert.equal((unavailable.body?.local as Json).available, false);
    const keDraft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: `phase2-ke-draft-${Date.now()}` })
    });
    const keDraftId = (keDraft.body?.task as Json).id as string;
    const keStored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: keDraftId } });
    assert.equal(keStored.locationCountry, "KE");
    await call(`/v1/bigie/tasks/${keDraftId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(
        deliveryBody(
          { ...pickup, country: "KE", label: "Nairobi counter" },
          { ...dropoff, country: "KE", label: "Nairobi shops" }
        )
      )
    });
    const keConfirm = await call(`/v1/bigie/tasks/${keDraftId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(keConfirm.status, 409);
    assert.equal(keConfirm.body?.code, "LOCAL_DELIVERY_UNAVAILABLE");
    const own = await call("/v1/bigie/tasks", { headers: customerHeader });
    const ownIds = ((own.body?.tasks as Json[]) ?? []).map((task) => task.id);
    assert.ok(ownIds.includes(taskId));
    await prisma.user.update({ where: { id: customer.id }, data: { browsingCountry: null } });
    check("an unsupported market cannot create a local delivery, and existing requests remain listed");

    await assertMarketplaceAvailable("ZW");
    const line = {
      productId: "00000000-0000-4000-8000-000000000001",
      productName: "Bread",
      quantity: 1,
      unitPriceCents: 100,
      lineTotalCents: 100,
      merchantId: "00000000-0000-4000-8000-000000000002"
    };
    let openGate: unknown = null;
    try {
      await createConfirmedCommerceOrder({
        orderSource: "WHATSAPP",
        customerId: customer.id,
        merchantId: line.merchantId,
        lines: [line],
        deliveryLabel: "Harare",
        deliveryLatitude: pickup.lat,
        deliveryLongitude: pickup.lng
      });
    } catch (error) {
      openGate = error;
    }
    assert.ok(openGate);
    assert.notEqual((openGate as { code?: string }).code, "MARKETPLACE_UNAVAILABLE");
    await prisma.countryMarket.update({ where: { code: "ZW" }, data: { marketplaceEnabled: false } });
    let closedGate: unknown = null;
    try {
      await createConfirmedCommerceOrder({
        orderSource: "WHATSAPP",
        customerId: customer.id,
        merchantId: line.merchantId,
        lines: [line],
        deliveryLabel: "Harare",
        deliveryLatitude: pickup.lat,
        deliveryLongitude: pickup.lng
      });
    } catch (error) {
      closedGate = error;
    }
    assert.ok(closedGate instanceof AppError);
    assert.equal((closedGate as AppError).code, "MARKETPLACE_UNAVAILABLE");
    await prisma.countryMarket.update({ where: { code: "ZW" }, data: { marketplaceEnabled: true } });
    check("Zimbabwe marketplace orders stay open, and a disabled market is rejected before payment");

    const missingRoute = await call("/v1/bigie/bookings", { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(missingRoute.status, 404);
    const lookedUp = await call("/v1/bigie/routes?origin=US&destination=ZW", { headers: customerHeader });
    assert.equal(lookedUp.status, 200, JSON.stringify(lookedUp.body));
    assert.equal(lookedUp.body?.bookingAvailable, false);
    assert.deepEqual(lookedUp.body?.trips, []);
    assert.match(String(lookedUp.body?.message), /will not be charged until a delivery arrangement and final price are confirmed/i);
    check("disabled international routes cannot create a booking");

    const stranger = await call("/v1/admin/countries/QA", {
      method: "PUT",
      headers: customerHeader,
      body: JSON.stringify({ name: "Qatar", currencies: ["USD"], defaultCurrency: "USD", operational: true, localBigieEnabled: true })
    });
    assert.equal(stranger.status, 403);
    assert.equal(stranger.body?.error, "FORBIDDEN");
    const anonymous = await call("/v1/admin/countries", { headers: { "content-type": "application/json" } });
    assert.equal(anonymous.status, 401);
    check("unauthorized users cannot modify country or route settings");

    const invalidCountry = await call("/v1/admin/countries/ZZ", {
      method: "PUT",
      headers: adminHeader,
      body: JSON.stringify({ name: "Unknown", currencies: ["USD"], defaultCurrency: "USD" })
    });
    assert.equal(invalidCountry.status, 422);
    const invalidCurrency = await call("/v1/admin/countries/QA", {
      method: "PUT",
      headers: adminHeader,
      body: JSON.stringify({ name: "Qatar", currencies: ["ZZZ"], defaultCurrency: "ZZZ" })
    });
    assert.equal(invalidCurrency.status, 422);
    const bookingFlag = await call("/v1/admin/countries/QA", {
      method: "PUT",
      headers: adminHeader,
      body: JSON.stringify({
        name: "Qatar",
        currencies: ["USD"],
        defaultCurrency: "USD",
        bookingEnabled: true
      })
    });
    assert.equal(bookingFlag.status, 422);
    check("country and currency configuration rejects invalid values and a booking flag");

    const enabled = await call("/v1/admin/countries/QA", {
      method: "PUT",
      headers: adminHeader,
      body: JSON.stringify({
        name: "Qatar",
        marketplaceEnabled: false,
        localBigieEnabled: true,
        internationalParticipation: true,
        currencies: ["USD"],
        defaultCurrency: "USD",
        operational: true
      })
    });
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));
    assert.equal((enabled.body?.country as Json).bookingAvailable, false);
    assert.equal(await prisma.internationalRoute.count({ where: { OR: [{ originCountry: "QA" }, { destinationCountry: "QA" }] } }), 0);
    const audit = await prisma.auditLog.findFirst({
      where: { actorId: admin.id, entity: "CountryMarket", entityId: "QA" },
      orderBy: { createdAt: "desc" }
    });
    assert.ok(audit);
    const route = await call("/v1/admin/international-routes", {
      method: "PUT",
      headers: adminHeader,
      body: JSON.stringify({
        originCountry: "US",
        destinationCountry: "ZW",
        activated: true,
        operational: true,
        currencies: ["USD"]
      })
    });
    assert.equal(route.status, 200, JSON.stringify(route.body));
    assert.equal((route.body?.route as Json).bookingAvailable, false);
    const reverse = await call("/v1/bigie/routes?origin=ZW&destination=US", { headers: customerHeader });
    assert.equal(reverse.body?.requestIntakeAvailable, true);
    assert.equal(reverse.body?.reverseActivated, true);
    assert.equal(reverse.body?.bookingAvailable, false);
    assert.equal(reverse.body?.liveBookingEnabled, false);
    const sameWay = await call("/v1/admin/international-routes", {
      method: "PUT",
      headers: adminHeader,
      body: JSON.stringify({
        originCountry: "US",
        destinationCountry: "US",
        activated: true,
        operational: true,
        currencies: ["USD"]
      })
    });
    assert.equal(sameWay.status, 422);
    const premature = await call("/v1/admin/international-routes", {
      method: "PUT",
      headers: adminHeader,
      body: JSON.stringify({
        originCountry: "QA",
        destinationCountry: "ZW",
        activated: false,
        operational: true,
        currencies: ["USD"]
      })
    });
    assert.equal(premature.status, 422);
    check("routes are directional and cannot be marked operational before activation");

    const qaDraft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: `phase2-qa-${Date.now()}` })
    });
    const qaId = (qaDraft.body?.task as Json).id as string;
    await prisma.bigieTask.update({
      where: { id: qaId },
      data: {
        category: "PICKUP",
        handoff: true,
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel.",
        preferredTime: "As soon as possible",
        locationLabel: "Doha counter",
        locationCountry: "QA",
        destinationLabel: "Harare drop",
        destinationCountry: "ZW",
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 500
      }
    });
    const qaConfirm = await call(`/v1/bigie/tasks/${qaId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(qaConfirm.status, 400);
    assert.equal(qaConfirm.body?.code, "CROSS_BORDER_ACKNOWLEDGEMENT_REQUIRED");
    const listed = await call("/v1/admin/countries", { headers: adminHeader });
    assert.equal(listed.body?.internationalBookingAvailable, false);
    const listedCountries = (listed.body?.countries as Json[]) ?? [];
    assert.equal(listedCountries.some((row) => row.code === "ZA" || row.code === "KE" || row.code === "NG" || row.code === "US"), false);
    check("an operational route flag does not skip the customs acknowledgement, and card booking stays off");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    if (previous.BIGIE_ENABLED === undefined) delete process.env.BIGIE_ENABLED;
    else process.env.BIGIE_ENABLED = previous.BIGIE_ENABLED;
    if (previous.BIGIE_PILOT_USER_IDS === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previous.BIGIE_PILOT_USER_IDS;
    const { prisma } = await import("../src/config/prisma.js");
    await prisma.countryMarket.update({
      where: { code: "ZW" },
      data: { marketplaceEnabled: true, localBigieEnabled: true, internationalParticipation: false, operational: true }
    }).catch(() => undefined);
    await prisma.countryMarket.deleteMany({ where: { code: "QA" } }).catch(() => undefined);
    await prisma.internationalRoute.deleteMany({ where: { OR: fixturePairs } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
