/**
 * Zimbabwe-linked international requests use the existing Bigie task and journey.
 * Run: npx tsx scripts/test-bigie-international.ts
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

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";
process.env.BIGIE_INTERNATIONAL_CHECKOUT = "enabled";
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");

  let server: Server | undefined;
  const stamp = Date.now();
  const emails = [`intl-bigie-${stamp}@example.com`, `intl-customer-${stamp}@example.com`, `intl-local-${stamp}@example.com`];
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
    async function person(email: string) {
      return prisma.user.create({ data: { email, fullName: "International Tester", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" } });
    }
    const bigie = await person(emails[0]!);
    const customer = await person(emails[1]!);
    const local = await person(emails[2]!);
    process.env.BIGIE_PILOT_USER_IDS = [bigie.id, customer.id, local.id].join(",");
    const helper = await prisma.helperProfile.create({ data: { userId: bigie.id, status: "APPROVED" } });
    await prisma.helperProfile.create({ data: { userId: local.id, status: "APPROVED" } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: helper.id, userId: bigie.id, method: "BUS", status: "APPROVED" } });
    const bigieHeader = auth(bigie.id);
    const customerHeader = auth(customer.id);
    const localHeader = auth(local.id);
    const departure = new Date(Date.now() + 5 * 24 * 60 * 60 * 1000);
    const arrival = new Date(Date.now() + 6 * 24 * 60 * 60 * 1000);

    const unsupported = await call("/v1/bigie/trips", {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({
        originCountryCode: "US",
        originCity: "New York",
        destinationCountryCode: "KE",
        destinationCity: "Nairobi",
        originTimezone: "UTC",
        destinationTimezone: "UTC",
        departureAt: departure.toISOString(),
        arrivalAt: arrival.toISOString(),
        transportMethod: "AIR",
        weightCapacityGrams: 5000,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 2000,
        currency: "USD",
        stops: [
          { countryCode: "US", city: "New York" },
          { countryCode: "KE", city: "Nairobi" }
        ]
      })
    });
    assert.equal(unsupported.status, 409);
    assert.equal(unsupported.body?.code, "INTERNATIONAL_BOOKING_UNAVAILABLE");
    check("an unapproved country pair stays closed until both countries are configured");

    const unapproved = await call("/v1/bigie/trips", {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "GB",
        destinationCity: "London",
        originTimezone: "Africa/Harare",
        destinationTimezone: "UTC",
        departureAt: departure.toISOString(),
        arrivalAt: arrival.toISOString(),
        transportMethod: "BUS",
        weightCapacityGrams: 5000,
        parcelCapacity: 1,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 2000,
        currency: "USD",
        stops: [
          { countryCode: "ZW", city: "Harare" },
          { countryCode: "GB", city: "London" }
        ]
      })
    });
    assert.equal(unapproved.status, 201, JSON.stringify(unapproved.body));
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "GB" } });
    await prisma.internationalRoute.create({
      data: { originCountry: "ZW", destinationCountry: "GB", activated: false, operational: false, currencies: ["USD"] }
    });
    const unapprovedPublish = await call(`/v1/bigie/trips/${String((unapproved.body?.trip as Json).id)}/publish`, {
      method: "POST",
      headers: bigieHeader,
      body: "{}"
    });
    assert.equal(unapprovedPublish.status, 200, JSON.stringify(unapprovedPublish.body));
    await prisma.internationalRoute.update({
      where: { originCountry_destinationCountry: { originCountry: "ZW", destinationCountry: "GB" } },
      data: { activated: true, operational: true, currencies: ["USD"] }
    });
    check("a Zimbabwe journey can be registered and published before paid booking is approved");

    const created = await call("/v1/bigie/trips", {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "GB",
        destinationCity: "London",
        originTimezone: "Africa/Harare",
        destinationTimezone: "UTC",
        departureAt: departure.toISOString(),
        arrivalAt: arrival.toISOString(),
        transportMethod: "BUS",
        weightCapacityGrams: 5000,
        parcelCapacity: 1,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 2000,
        currency: "USD",
        description: "Space for one sealed parcel",
        collectionConditions: "Airport or bus station handover",
        stops: [
          { countryCode: "ZW", city: "Harare", departAt: departure.toISOString() },
          { countryCode: "GB", city: "London", arriveAt: arrival.toISOString() }
        ]
      })
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const trip = created.body?.trip as Json;
    assert.equal(trip.scope, "INTERNATIONAL");
    const tripId = String(trip.id);
    const published = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: bigieHeader, body: "{}" });
    assert.equal(published.status, 200, JSON.stringify(published.body));
    const direct = await call(`/v1/bigie/trips/${tripId}/bookings`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        idempotencyKey: `intl-direct-${stamp}`,
        pickupStopId: ((trip.stops as Json[])[0] ?? {}).id,
        dropoffStopId: ((trip.stops as Json[])[1] ?? {}).id,
        parcelDescription: "Must not book the journey",
        parcelQuantity: 1,
        weightGrams: 500,
        parcelSize: "SMALL",
        category: "PACKAGE"
      })
    });
    assert.equal(direct.status, 404);
    check("the traveller can publish a Zimbabwe journey and a customer cannot book its id");

    async function request(destinationCountry: string, destinationCity: string, key: string) {
      const draft = await call("/v1/bigie/drafts", {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ idempotencyKey: key })
      });
      const taskId = String((draft.body?.task as Json).id);
      const patched = await call(`/v1/bigie/tasks/${taskId}`, {
        method: "PATCH",
        headers: customerHeader,
        body: JSON.stringify({
          category: "PICKUP",
          handoff: true,
          description: "Sealed clothing parcel for the family.",
          publicDescription: "Sealed clothing parcel.",
          preferredTime: "This weekend",
          location: { label: "Airport", line: "Meeting point", city: "Harare", country: "ZW" },
          destination: { label: "Station", line: "Meeting point", city: destinationCity, country: destinationCountry },
          itemCategory: "PACKAGE",
          parcelSize: "SMALL",
          sizeDeclared: true,
          weightBand: "LIGHT",
          recommendTransport: true,
          customerOfferCents: 2500,
          declaredValueCents: 4000,
          declaredCurrency: "USD",
          declaredItemQuantity: 1,
          approxWeightGrams: 1500,
          crossBorderAcknowledged: true,
          parcelQuantity: 1
        })
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
      return { taskId, confirmed };
    }

    const reverse = await request("ZW", "Bulawayo", `intl-local-${stamp}`);
    assert.equal(reverse.confirmed.status, 200, JSON.stringify(reverse.confirmed.body));
    assert.equal((reverse.confirmed.body?.task as Json).deliveryScope, "LOCAL");
    assert.equal((reverse.confirmed.body?.task as Json).deliveryReach, "CITY_TO_CITY");
    check("the same country stays a local or city delivery");

    const opened = await request("GB", "London", `intl-open-${stamp}`);
    assert.equal(opened.confirmed.status, 200, JSON.stringify(opened.confirmed.body));
    const task = opened.confirmed.body?.task as Json;
    assert.equal(task.deliveryScope, "INTERNATIONAL");
    assert.equal(task.deliveryReach, "INTERNATIONAL");
    assert.equal(task.pickupArrangement, "MEETING_POINT");
    assert.equal(task.deliveryArrangement, "MEETING_POINT");
    check("a Zimbabwe to Britain request confirms on the existing task");

    const wrongWay = await request("ZW", "Harare", `intl-wrong-${stamp}`);
    await prisma.bigieTask.update({
      where: { id: wrongWay.taskId },
      data: { locationCountry: "GB", locationCity: "London", destinationCountry: "ZW", destinationCity: "Harare", deliveryScope: "INTERNATIONAL", deliveryReach: "INTERNATIONAL" }
    });

    const anyDirection = await call("/v1/bigie/helpers/jobs", { headers: localHeader });
    const anyIds = ((anyDirection.body?.jobs as Json[] | undefined) ?? []).map((job) => job.id);
    assert.equal(anyIds.includes(opened.taskId), false);
    check("an international request stays off the local board");

    const along = await call(`/v1/bigie/helpers/jobs?tripId=${tripId}`, { headers: bigieHeader });
    const alongIds = ((along.body?.jobs as Json[] | undefined) ?? []).map((job) => job.id);
    assert.equal(along.status, 200, JSON.stringify(along.body));
    assert.equal(alongIds.includes(opened.taskId), true);
    assert.equal(alongIds.includes(wrongWay.taskId), false);
    check("along the journey matches the direction and hides the return request");

    const refused = await call(`/v1/bigie/tasks/${opened.taskId}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({
        amountCents: 2500,
        currency: "usd",
        transportMethod: "BUS",
        kind: "MATCH",
        tripId,
        coverageConfirmed: true,
        arrangementsAccepted: true
      })
    });
    assert.equal(refused.status, 409);
    assert.equal(refused.body?.code, "CARRIER_ACKNOWLEDGEMENT_REQUIRED");
    const offered = await call(`/v1/bigie/tasks/${opened.taskId}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({
        amountCents: 2500,
        currency: "usd",
        transportMethod: "BUS",
        kind: "MATCH",
        tripId,
        coverageConfirmed: true,
        arrangementsAccepted: true,
        carrierAcknowledged: true
      })
    });
    assert.equal(offered.status, 201, JSON.stringify(offered.body));
    const offerId = String((offered.body?.offer as Json).id);
    const accepted = await call(`/v1/bigie/tasks/${opened.taskId}/offers/${offerId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        offerId,
        amountCents: 2500,
        currency: "usd",
        expectedRevision: 1,
        transportMethod: "BUS",
        arrangementsAccepted: true
      })
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    const reserved = await prisma.bigieTripBooking.findFirst({ where: { tripId, taskId: opened.taskId } });
    assert.equal(reserved?.status, "ACCEPTED");
    assert.ok((reserved?.reservedWeightGrams ?? 0) > 0);
    const second = await request("GB", "London", `intl-full-${stamp}`);
    const crowded = await call(`/v1/bigie/helpers/jobs?tripId=${tripId}`, { headers: bigieHeader });
    const crowdedIds = ((crowded.body?.jobs as Json[] | undefined) ?? []).map((job) => job.id);
    assert.equal(crowdedIds.includes(second.taskId), false);
    check("acceptance reserves the journey capacity and a second parcel does not fit");

    const intakeAdmin = await prisma.user.create({
      data: { email: `intl-admin-${stamp}@example.com`, fullName: "Intl Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW" }
    });
    emails.push(intakeAdmin.email);
    const { openBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
    await openBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id);
    const purchase = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        taskId: second.taskId,
        productDescription: "A listed grocery pack",
        quantity: 1,
        estimatedProductAmountMinor: 1500,
        currency: "usd"
      })
    });
    assert.equal(purchase.status, 201, JSON.stringify(purchase.body));
    assert.equal((purchase.body?.purchase as Json).execution, "NOT_PERMITTED");
    assert.equal((purchase.body?.purchase as Json).purchasePermitted, false);
    check("international buy and deliver still waits for funding and a separate authorization");

    console.log(`\n${passed.length} checks passed`);
  } finally {
    const { prisma } = await import("../src/config/prisma.js");
    const intakeAdmin = await prisma.user.findUnique({ where: { email: `intl-admin-${stamp}@example.com` }, select: { id: true } });
    if (intakeAdmin) {
      const { closeBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
      await closeBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id).catch(() => undefined);
    }
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "GB" } }).catch(() => undefined);
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (ids.length > 0) {
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.bigiePublishedTrip.deleteMany({ where: { travellerId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
