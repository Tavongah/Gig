/**
 * Customer delivery price guidance, city reach, and offer validation.
 * Run: npx tsx scripts/test-bigie-price-guidance.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import { calculateDeliveryPrice, classifyDeliveryReach, deliveryPriceGuidance, distanceKmBetween, guidanceChoices } from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;

const localPlace = { label: "Shop counter", city: "Harare", country: "ZW" };
const cityPlace = { label: "Collection point", city: "Bulawayo", country: "ZW" };
const nearPickup = { label: "Avondale counter", city: "Harare", country: "ZW", lat: -17.8, lng: 31.05 };
const nearDropoff = { label: "Belvedere counter", city: "Harare", country: "ZW", lat: -17.809, lng: 31.05 };

async function main() {
  assert.equal(classifyDeliveryReach("Harare", "harare"), "LOCAL");
  assert.equal(classifyDeliveryReach("Harare", "Bulawayo"), "CITY_TO_CITY");
  assert.equal(classifyDeliveryReach("Harare", ""), null);
  const empty = deliveryPriceGuidance({ reach: "LOCAL", localGuidanceCents: null, cityGuidanceCents: null });
  assert.equal(empty.suggestionCents, null);
  assert.equal(empty.source, "unavailable");
  const configured = deliveryPriceGuidance({ reach: "CITY_TO_CITY", cityGuidanceCents: 1800 });
  assert.equal(configured.suggestionCents, 1800);
  assert.equal(configured.distanceKm, null);
  assert.equal(configured.quantityApplied, false);
  const measured = deliveryPriceGuidance({
    reach: "LOCAL",
    pickup: nearPickup,
    destination: nearDropoff,
    distance: { baseFeeCents: 200, pricePerKmCents: 50, minimumFeeCents: 200, maxDistanceKm: 10 }
  });
  const km = distanceKmBetween(
    { latitude: nearPickup.lat, longitude: nearPickup.lng },
    { latitude: nearDropoff.lat, longitude: nearDropoff.lng }
  );
  const priced = calculateDeliveryPrice(km, { baseFeeCents: 200, pricePerKmCents: 50, minimumFeeCents: 200, maxDistanceKm: 10, commissionRate: 0 });
  assert.equal(measured.suggestionCents, priced.totalCents);
  assert.equal(measured.distanceKm, priced.distanceKm);
  assert.ok((measured.suggestionCents ?? 0) > 0);
  assert.equal(guidanceChoices(measured).some((choice) => choice.cents === measured.suggestionCents), true);
  check("classification and guidance stay inside configured values");

  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");

  let server: Server | undefined;
  let savedGuidance: { bigieLocalGuidanceCents: number | null; bigieCityGuidanceCents: number | null } | null = null;
  const stamp = Date.now();
  const emails = [`price-customer-${stamp}@example.com`, `price-bigie-${stamp}@example.com`, `price-other-${stamp}@example.com`];
  const saved = await prisma.platformSetting.findUnique({ where: { id: "default" } });
  assert.ok(saved, "platform settings are required");
  savedGuidance = {
    bigieLocalGuidanceCents: saved.bigieLocalGuidanceCents,
    bigieCityGuidanceCents: saved.bigieCityGuidanceCents
  };

  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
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
      return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
    }
    function auth(userId: string) {
      const token = jwt.sign({ sub: userId, roles: ["CLIENT"], accountStatus: "ACTIVE", defaultRole: "CLIENT" }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Price Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const bigie = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Price Bigie", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const other = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Price Other", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, bigie.id, other.id].join(",");
    const helper = await prisma.helperProfile.create({ data: { userId: bigie.id, status: "APPROVED" } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: helper.id, userId: bigie.id, method: "WALKER", status: "APPROVED" } });
    const customerHeader = auth(customer.id);
    const bigieHeader = auth(bigie.id);
    const otherHeader = auth(other.id);

    async function draft(key: string) {
      const created = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: key }) });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      return String((created.body?.task as Json).id);
    }
    function parcel(extra: Json) {
      return {
        category: "PICKUP",
        handoff: true,
        description: "Collect a sealed parcel from the counter.",
        publicDescription: "Sealed parcel",
        preferredTime: "Tomorrow",
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 1000,
        declaredValueCents: 2500,
        ...extra
      };
    }

    await prisma.platformSetting.update({
      where: { id: "default" },
      data: { bigieLocalGuidanceCents: null, bigieCityGuidanceCents: null }
    });

    const manualId = await draft(`price-manual-${stamp}`);
    const manualPatch = await call(`/v1/bigie/tasks/${manualId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(parcel({ location: localPlace, destination: localPlace }))
    });
    assert.equal(manualPatch.status, 200, JSON.stringify(manualPatch.body));
    const manualGuide = await call(`/v1/bigie/tasks/${manualId}/price-guidance`, { headers: customerHeader });
    assert.equal(manualGuide.status, 200, JSON.stringify(manualGuide.body));
    const manualBody = manualGuide.body?.guidance as Json;
    assert.equal(manualBody.reach, "LOCAL");
    assert.equal(manualBody.source, "unavailable");
    assert.equal(manualBody.suggestionCents, null);
    assert.equal(manualBody.distanceKm, null);
    assert.equal(JSON.stringify(manualBody).includes("commission"), false);
    const hidden = await call(`/v1/bigie/tasks/${manualId}/price-guidance`, { headers: otherHeader });
    assert.equal(hidden.status, 404);
    check("manual address guidance does not invent a price");

    await prisma.platformSetting.update({ where: { id: "default" }, data: { bigieLocalGuidanceCents: 750 } });
    const localGuide = await call(`/v1/bigie/tasks/${manualId}/price-guidance`, { headers: customerHeader });
    const localBody = localGuide.body?.guidance as Json;
    assert.equal(localBody.suggestionCents, 750);
    assert.equal(localBody.source, "configured");
    assert.equal(localBody.rangeLowCents, null);
    check("configured local guidance is optional");

    const cityId = await draft(`price-city-${stamp}`);
    const cityPatch = await call(`/v1/bigie/tasks/${cityId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(parcel({ location: localPlace, destination: cityPlace, preferredMethod: null, recommendTransport: true }))
    });
    assert.equal(cityPatch.status, 200, JSON.stringify(cityPatch.body));
    const cityGuide = await call(`/v1/bigie/tasks/${cityId}/price-guidance`, { headers: customerHeader });
    const cityBody = cityGuide.body?.guidance as Json;
    assert.equal(cityBody.reach, "CITY_TO_CITY");
    assert.equal(cityBody.suggestionCents, null);
    await prisma.platformSetting.update({ where: { id: "default" }, data: { bigieCityGuidanceCents: 1800 } });
    const cityConfigured = await call(`/v1/bigie/tasks/${cityId}/price-guidance`, { headers: customerHeader });
    assert.equal((cityConfigured.body?.guidance as Json).suggestionCents, 1800);
    assert.equal((cityConfigured.body?.guidance as Json).distanceKm, null);
    check("city-to-city uses configured guidance only");

    const zero = await call(`/v1/bigie/tasks/${manualId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 0 })
    });
    assert.equal(zero.status, 422);
    assert.equal(zero.body?.error, "VALIDATION_ERROR");
    const negative = await call(`/v1/bigie/tasks/${manualId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: -100 })
    });
    assert.equal(negative.status, 422);
    const huge = await call(`/v1/bigie/tasks/${manualId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 10_000_001 })
    });
    assert.equal(huge.status, 422);
    const fraction = await call(`/v1/bigie/tasks/${manualId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 10.5 })
    });
    assert.equal(fraction.status, 422);
    check("invalid amounts are rejected");

    const distanceId = await draft(`price-distance-${stamp}`);
    const distancePatch = await call(`/v1/bigie/tasks/${distanceId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(parcel({ location: nearPickup, destination: nearDropoff }))
    });
    assert.equal(distancePatch.status, 200, JSON.stringify(distancePatch.body));
    const distanceGuide = await call(`/v1/bigie/tasks/${distanceId}/price-guidance`, { headers: customerHeader });
    const distanceBody = distanceGuide.body?.guidance as Json;
    const settings = await prisma.platformSetting.findUniqueOrThrow({ where: { id: "default" } });
    const expectedKm = distanceKmBetween(
      { latitude: nearPickup.lat, longitude: nearPickup.lng },
      { latitude: nearDropoff.lat, longitude: nearDropoff.lng }
    );
    const expected = calculateDeliveryPrice(expectedKm, {
      baseFeeCents: settings.deliveryBaseFeeCents,
      pricePerKmCents: settings.deliveryPricePerKmCents,
      minimumFeeCents: settings.deliveryMinimumFeeCents,
      maxDistanceKm: Number(settings.deliveryMaxDistanceKm),
      commissionRate: 0
    });
    assert.equal(distanceBody.source, "distance");
    assert.equal(distanceBody.suggestionCents, expected.totalCents);
    assert.equal(distanceBody.distanceKm, expected.distanceKm);
    assert.equal(distanceBody.quantityApplied, false);
    check("coordinate guidance uses the existing distance settings");

    const confirmedCity = await call(`/v1/bigie/tasks/${cityId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(confirmedCity.status, 200, JSON.stringify(confirmedCity.body));
    assert.equal((confirmedCity.body?.task as Json).deliveryReach, "CITY_TO_CITY");
    assert.equal((confirmedCity.body?.task as Json).declaredValueCents, 2500);
    assert.equal((confirmedCity.body?.task as Json).customerOfferCents, 1000);
    const locked = await call(`/v1/bigie/tasks/${cityId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 2000 })
    });
    assert.equal(locked.status, 409);
    const walkerCity = await call(`/v1/bigie/tasks/${cityId}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({ amountCents: 1000, currency: "usd", transportMethod: "WALKER", kind: "MATCH", coverageConfirmed: true })
    });
    assert.notEqual(walkerCity.status, 201);
    check("city-to-city classification and walking restriction");

    const confirmed = await call(`/v1/bigie/tasks/${manualId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal((confirmed.body?.task as Json).deliveryReach, "LOCAL");
    const foreignCurrency = await call(`/v1/bigie/tasks/${manualId}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({ amountCents: 1000, currency: "eur", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(foreignCurrency.status, 400);
    assert.equal(foreignCurrency.body?.code, "UNSUPPORTED_CURRENCY");
    const matched = await call(`/v1/bigie/tasks/${manualId}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({ amountCents: 1000, currency: "usd", transportMethod: "WALKER", kind: "MATCH", coverageConfirmed: true })
    });
    assert.equal(matched.status, 201, JSON.stringify(matched.body));
    const counterTask = await draft(`price-counter-${stamp}`);
    const counterPatch = await call(`/v1/bigie/tasks/${counterTask}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(parcel({ location: localPlace, destination: localPlace, customerOfferCents: 1000 }))
    });
    assert.equal(counterPatch.status, 200, JSON.stringify(counterPatch.body));
    const counterConfirmed = await call(`/v1/bigie/tasks/${counterTask}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(counterConfirmed.status, 200, JSON.stringify(counterConfirmed.body));
    const countered = await call(`/v1/bigie/tasks/${counterTask}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({ amountCents: 1500, currency: "usd", transportMethod: "WALKER", kind: "COUNTER", coverageConfirmed: true })
    });
    assert.equal(countered.status, 201, JSON.stringify(countered.body));
    const offer = countered.body?.offer as Json;
    const accepted = await call(`/v1/bigie/tasks/${counterTask}/offers/${String(offer.id)}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        offerId: offer.id,
        amountCents: 1500,
        currency: "usd",
        expectedRevision: offer.revision ?? 1,
        transportMethod: "WALKER"
      })
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal((accepted.body?.task as Json).confirmedPriceCents, 1500);
    const snapshot = await prisma.bigieFinancialSnapshot.findFirstOrThrow({ where: { taskId: counterTask } });
    assert.equal(snapshot.agreedServiceMinor, 1500);
    assert.equal(snapshot.customerDeliveryMinor, 1500);
    assert.equal(snapshot.productAmountMinor, 0);
    assert.ok(snapshot.commissionMinor == null || snapshot.commissionMinor <= snapshot.agreedServiceMinor);
    const taskRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: counterTask } });
    assert.equal(taskRow.declaredValueCents, 2500);
    assert.equal(taskRow.customerOfferCents, 1000);
    assert.equal(taskRow.confirmedPriceCents, 1500);
    const changed = await call(`/v1/bigie/tasks/${counterTask}/cash-declaration`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ agreedServiceMinor: 50 })
    });
    assert.equal(changed.status, 409);
    assert.equal(changed.body?.code, "PRICE_IMMUTABLE");
    check("offers, snapshot separation, and agreed price immutability");

    await call(`/v1/bigie/tasks/${cityId}/cancel`, { method: "POST", headers: customerHeader, body: JSON.stringify({ reason: "Guidance check finished" }) });
    await call(`/v1/bigie/tasks/${manualId}/cancel`, { method: "POST", headers: customerHeader, body: JSON.stringify({ reason: "Guidance check finished" }) });
    await call(`/v1/bigie/tasks/${counterTask}/cancel`, { method: "POST", headers: customerHeader, body: JSON.stringify({ reason: "Guidance check finished" }) });
  } finally {
    if (savedGuidance) {
      await prisma.platformSetting.update({
        where: { id: "default" },
        data: savedGuidance
      }).catch(() => undefined);
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    server?.close();
    await closeLocalTestResources();
  }

  console.log(`\n${passed.length} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
