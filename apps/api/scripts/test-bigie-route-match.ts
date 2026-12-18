/**
 * Along my way matches open requests to the Bigie's own trip.
 * Run: npx tsx scripts/test-bigie-route-match.ts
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
  const emails = [`route-bigie-${stamp}@example.com`, `route-customer-${stamp}@example.com`, `route-other-${stamp}@example.com`];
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
    async function person(email: string, name: string) {
      return prisma.user.create({ data: { email, fullName: name, roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" } });
    }
    const bigie = await person(emails[0]!, "Route Bigie");
    const customer = await person(emails[1]!, "Route Customer");
    const other = await person(emails[2]!, "Route Other");
    process.env.BIGIE_PILOT_USER_IDS = [bigie.id, customer.id, other.id].join(",");
    const helper = await prisma.helperProfile.create({ data: { userId: bigie.id, status: "APPROVED" } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: helper.id, userId: bigie.id, method: "BUS", status: "APPROVED" } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: helper.id, userId: bigie.id, method: "WALKER", status: "APPROVED" } });
    const bigieHeader = auth(bigie.id);
    const customerHeader = auth(customer.id);
    const otherHeader = auth(other.id);
    const departure = new Date(Date.now() + 26 * 60 * 60 * 1000);
    const middle = new Date(Date.now() + 30 * 60 * 60 * 1000);
    const arrival = new Date(Date.now() + 36 * 60 * 60 * 1000);

    const created = await call("/v1/bigie/trips", {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZW",
        destinationCity: "Bulawayo",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Harare",
        departureAt: departure.toISOString(),
        arrivalAt: arrival.toISOString(),
        transportMethod: "BUS",
        weightCapacityGrams: 5000,
        parcelCapacity: 2,
        maxParcelSize: "LARGE",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 900,
        currency: "USD",
        description: "Private shop counter note",
        collectionConditions: "Private collection limit",
        stops: [
          { countryCode: "ZW", city: "Harare", departAt: departure.toISOString() },
          { countryCode: "ZW", city: "Gweru", arriveAt: middle.toISOString(), departAt: middle.toISOString() },
          { countryCode: "ZW", city: "Bulawayo", arriveAt: arrival.toISOString() }
        ]
      })
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const tripId = String((created.body?.trip as Json).id);
    const published = await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: bigieHeader, body: "{}" });
    assert.equal(published.status, 200, JSON.stringify(published.body));

    const hidden = await call(`/v1/bigie/trips/${tripId}/bookings`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        idempotencyKey: `route-direct-${stamp}`,
        pickupStopId: ((created.body?.trip as Json).stops as Json[])[0]?.id,
        dropoffStopId: ((created.body?.trip as Json).stops as Json[])[2]?.id,
        parcelDescription: "Must not book",
        parcelQuantity: 1,
        weightGrams: 500,
        parcelSize: "SMALL",
        category: "PACKAGE"
      })
    });
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "NOT_FOUND");
    assert.equal(JSON.stringify(hidden.body).includes(tripId), false);
    assert.equal(JSON.stringify(hidden.body).includes("Private shop"), false);
    check("unauthorized trip reads and direct booking rejection");

    let sequence = 0;
    async function request(input: {
      key: string;
      from: string;
      to: string;
      fromCountry?: string;
      toCountry?: string;
      weight?: "LIGHT" | "MEDIUM" | "HEAVY" | "UNKNOWN";
      size?: "SMALL" | "MEDIUM" | "LARGE" | "BULKY";
      item?: string;
      timing?: "ASAP" | "SCHEDULED";
      when?: string;
      manual?: boolean;
      cents?: number;
      customerId?: string;
    }) {
      sequence += 1;
      const start = new Date(departure.getTime() + 60 * 60 * 1000);
      const end = new Date(departure.getTime() + 2 * 60 * 60 * 1000);
      return prisma.bigieTask.create({
        data: {
          customerId: input.customerId ?? customer.id,
          idempotencyKey: input.key,
          status: "OPEN_FOR_OFFERS",
          category: "DROPOFF",
          publicDescription: `Sealed parcel ${sequence}`,
          locationLabel: "Shop counter",
          locationArea: input.from,
          locationCity: input.from,
          locationCountry: input.fromCountry ?? "ZW",
          destinationLabel: "Collection point",
          destinationArea: input.to,
          destinationCity: input.to,
          destinationCountry: input.toCountry ?? "ZW",
          serviceability: input.manual === false ? "COORDINATE" : "MANUAL",
          locationLat: input.manual === false ? -17.8 : null,
          locationLng: input.manual === false ? 31.0 : null,
          destinationLat: input.manual === false ? -20.1 : null,
          destinationLng: input.manual === false ? 28.5 : null,
          deliveryScope: "LOCAL",
          timingMode: input.timing ?? "ASAP",
          preferredTime: input.when ?? "Tomorrow",
          scheduledStart: input.timing === "SCHEDULED" ? start : null,
          scheduledEnd: input.timing === "SCHEDULED" ? end : null,
          customerOfferCents: input.cents ?? 1200,
          parcelSize: input.size ?? "SMALL",
          sizeDeclared: true,
          weightBand: input.weight ?? "LIGHT",
          itemCategory: input.item ?? "PACKAGE",
          parcelQuantity: 1,
          recommendTransport: true,
          goodsMovement: true,
          confirmedAt: new Date()
        }
      });
    }

    const forward = await request({ key: `route-forward-${stamp}`, from: "Harare", to: "Bulawayo" });
    const urgent = await request({
      key: `route-asap-${stamp}`,
      from: "Harare",
      to: "Bulawayo",
      when: "As soon as possible"
    });
    const via = await request({ key: `route-via-${stamp}`, from: "Harare", to: "Gweru" });
    const onward = await request({ key: `route-onward-${stamp}`, from: "Gweru", to: "Bulawayo", timing: "SCHEDULED" });
    const reverse = await request({ key: `route-reverse-${stamp}`, from: "Bulawayo", to: "Harare" });
    const unrelated = await request({ key: `route-other-city-${stamp}`, from: "Mutare", to: "Bulawayo" });
    const foreign = await request({ key: `route-foreign-${stamp}`, from: "Harare", to: "Bulawayo", toCountry: "ZA" });
    const heavy = await request({ key: `route-heavy-${stamp}`, from: "Harare", to: "Bulawayo", weight: "HEAVY" });
    const bulky = await request({ key: `route-bulky-${stamp}`, from: "Harare", to: "Bulawayo", size: "BULKY" });
    const unknownWeight = await request({ key: `route-unknown-${stamp}`, from: "Harare", to: "Bulawayo", weight: "UNKNOWN" });
    const manual = forward;

    async function along() {
      return call(`/v1/bigie/helpers/jobs?tripId=${tripId}`, { headers: bigieHeader });
    }
    function ids(body: Json | null) {
      return ((body?.jobs as Json[]) ?? []).map((job) => String(job.id));
    }
    const matched = await along();
    assert.equal(matched.status, 200, JSON.stringify(matched.body));
    const matchedIds = ids(matched.body);
    assert.equal(matchedIds.includes(forward.id), true);
    assert.equal(matchedIds.includes(urgent.id), false);
    assert.equal(matchedIds.includes(via.id), true);
    assert.equal(matchedIds.includes(onward.id), true);
    assert.equal(matchedIds.includes(reverse.id), false);
    assert.equal(matchedIds.includes(unrelated.id), false);
    assert.equal(matchedIds.includes(foreign.id), false);
    assert.equal(matchedIds.includes(heavy.id), false);
    assert.equal(matchedIds.includes(bulky.id), false);
    assert.equal(matchedIds.includes(unknownWeight.id), false);
    assert.equal(JSON.stringify(matched.body).includes("Private shop"), false);
    assert.equal(JSON.stringify(matched.body).includes(tripId), false);
    const described = (matched.body?.jobs as Json[]).find((job) => job.id === forward.id);
    assert.equal(described?.publicDescription, "Sealed parcel 1");
    check("matching origin, intermediate stops, and rejections");

    const anyDirection = await call("/v1/bigie/helpers/jobs", { headers: bigieHeader });
    assert.equal(anyDirection.status, 200);
    assert.equal(ids(anyDirection.body).includes(manual.id), false);
    check("existing any direction matching does not list a manual city request");

    const strangerJobs = await call(`/v1/bigie/helpers/jobs?tripId=${tripId}`, { headers: otherHeader });
    assert.equal(strangerJobs.status, 403);
    check("another account cannot read this journey's matches");

    const walker = await prisma.bigiePublishedTrip.create({
      data: {
        travellerId: bigie.id,
        status: "PUBLISHED",
        scope: "LOCAL",
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZW",
        destinationCity: "Bulawayo",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Harare",
        departureAt: departure,
        arrivalAt: arrival,
        transportMethod: "WALKER",
        weightCapacityGrams: 5000,
        parcelCapacity: 1,
        maxParcelSize: "SMALL",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 400,
        currency: "USD",
        publishedAt: new Date(),
        stops: { create: [{ sequence: 0, countryCode: "ZW", city: "Harare" }, { sequence: 1, countryCode: "ZW", city: "Bulawayo" }] }
      }
    });
    const walked = await call(`/v1/bigie/helpers/jobs?tripId=${walker.id}`, { headers: bigieHeader });
    assert.equal(ids(walked.body).includes(forward.id), false);
    const localWalk = await prisma.bigiePublishedTrip.create({
      data: {
        travellerId: bigie.id,
        status: "PUBLISHED",
        scope: "LOCAL",
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZW",
        destinationCity: "Harare",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Harare",
        departureAt: departure,
        arrivalAt: arrival,
        transportMethod: "WALKER",
        weightCapacityGrams: 5000,
        parcelCapacity: 1,
        maxParcelSize: "SMALL",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 400,
        currency: "USD",
        publishedAt: new Date(),
        stops: { create: [{ sequence: 0, countryCode: "ZW", city: "Harare" }, { sequence: 1, countryCode: "ZW", city: "Harare" }] }
      }
    });
    const sameCity = await request({ key: `route-walk-${stamp}`, from: "Harare", to: "Harare" });
    const walkedLocal = await call(`/v1/bigie/helpers/jobs?tripId=${localWalk.id}`, { headers: bigieHeader });
    assert.equal(ids(walkedLocal.body).includes(sameCity.id), true);
    assert.equal(ids(walkedLocal.body).includes(forward.id), false);
    check("walking restrictions");

    const carTrip = await prisma.bigiePublishedTrip.create({
      data: {
        travellerId: bigie.id,
        status: "PUBLISHED",
        scope: "LOCAL",
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZW",
        destinationCity: "Bulawayo",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Harare",
        departureAt: departure,
        arrivalAt: arrival,
        transportMethod: "CAR",
        weightCapacityGrams: 20000,
        maxParcelSize: "LARGE",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 900,
        currency: "USD",
        publishedAt: new Date(),
        stops: { create: [{ sequence: 0, countryCode: "ZW", city: "Harare" }, { sequence: 1, countryCode: "ZW", city: "Bulawayo" }] }
      }
    });
    const carJobs = await call(`/v1/bigie/helpers/jobs?tripId=${carTrip.id}`, { headers: bigieHeader });
    assert.equal(ids(carJobs.body).includes(forward.id), false);
    check("invalid transport rejection");

    async function offer(taskId: string, amount: number, kind: "MATCH" | "COUNTER") {
      return call(`/v1/bigie/tasks/${taskId}/offers`, {
        method: "POST",
        headers: bigieHeader,
        body: JSON.stringify({ amountCents: amount, currency: "usd", transportMethod: "BUS", kind, tripId, coverageConfirmed: true })
      });
    }
    const matchedOffer = await offer(forward.id, 1200, "MATCH");
    assert.equal(matchedOffer.status, 201, JSON.stringify(matchedOffer.body));
    const counterOffer = await offer(via.id, 900, "COUNTER");
    assert.equal(counterOffer.status, 201, JSON.stringify(counterOffer.body));
    const customerView = await call(`/v1/bigie/tasks/${forward.id}`, { headers: customerHeader });
    assert.equal(customerView.status, 200, JSON.stringify(customerView.body));
    const customerJson = JSON.stringify(customerView.body);
    assert.equal(customerJson.includes(tripId), false);
    assert.equal(customerJson.includes("Private shop"), false);
    assert.equal(customerJson.includes("Private collection"), false);
    check("existing match and counter negotiation stays private");

    const offerId = String((matchedOffer.body?.offer as Json).id);
    const accepted = await call(`/v1/bigie/tasks/${forward.id}/offers/${offerId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId, amountCents: 1200, currency: "usd", expectedRevision: 1, transportMethod: "BUS" })
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal((accepted.body?.task as Json).confirmedPriceCents, 1200);
    assert.equal(JSON.stringify(accepted.body).includes(tripId), false);
    const reserved = await prisma.bigieTripBooking.findFirstOrThrow({ where: { taskId: forward.id } });
    assert.equal(reserved.status, "ACCEPTED");
    assert.equal(reserved.settlementStatus, "ROUTE_RESERVED");
    assert.equal(reserved.reservedWeightGrams, 5000);
    assert.equal(reserved.agreedPriceCents, 1200);
    const snapshots = await prisma.bigieFinancialSnapshot.findMany({ where: { taskId: forward.id } });
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0]?.service, "SEND_AND_DELIVER");
    assert.equal(snapshots[0]?.agreedServiceMinor, 1200);
    const customerBookings = await call("/v1/bigie/trips/bookings/mine", { headers: customerHeader });
    assert.equal(JSON.stringify(customerBookings.body).includes(tripId), false);
    const started = await call(`/v1/bigie/tasks/${forward.id}/start`, { method: "POST", headers: bigieHeader, body: "{}" });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    check("acceptance reserves capacity without a second price snapshot");

    const second = await request({ key: `route-second-${stamp}`, from: "Harare", to: "Bulawayo", customerId: other.id });
    const rival = await offer(second.id, 1200, "MATCH");
    assert.equal(rival.status, 409);
    assert.equal(rival.body?.code, "CAPACITY_EXCEEDED");
    check("insufficient capacity rejection");

    const reviewed = await call(`/v1/bigie/tasks/${forward.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Customer changed plans" })
    });
    assert.equal(reviewed.status, 200, JSON.stringify(reviewed.body));
    assert.equal((reviewed.body?.supportReview as Json).reason, "CANCEL_AFTER_START");
    const stillHeld = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: reserved.id } });
    assert.equal(stillHeld.reservedWeightGrams, 5000);
    await prisma.bigieTask.update({ where: { id: forward.id }, data: { status: "OFFER_ACCEPTED", startedAt: null } });
    await prisma.bigieTripBooking.update({ where: { id: reserved.id }, data: { status: "ACCEPTED" } });
    const released = await call(`/v1/bigie/tasks/${forward.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Customer changed plans" })
    });
    assert.equal(released.status, 200, JSON.stringify(released.body));
    const freed = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: reserved.id } });
    assert.equal(freed.status, "CANCELLED");
    assert.equal(freed.reservedWeightGrams, 0);
    check("capacity release after eligible cancellation");

    const again = await request({ key: `route-again-${stamp}`, from: "Harare", to: "Bulawayo", customerId: other.id });
    const spare = await request({ key: `route-spare-${stamp}`, from: "Gweru", to: "Bulawayo" });
    const firstOffer = await offer(again.id, 1200, "MATCH");
    const secondOffer = await offer(spare.id, 1200, "MATCH");
    assert.equal(firstOffer.status, 201, JSON.stringify(firstOffer.body));
    assert.equal(secondOffer.status, 201, JSON.stringify(secondOffer.body));
    const firstOfferId = String((firstOffer.body?.offer as Json).id);
    const secondOfferId = String((secondOffer.body?.offer as Json).id);
    const [raceA, raceB] = await Promise.all([
      call(`/v1/bigie/tasks/${again.id}/offers/${firstOfferId}/accept`, {
        method: "POST",
        headers: otherHeader,
        body: JSON.stringify({ offerId: firstOfferId, amountCents: 1200, currency: "usd", expectedRevision: 1, transportMethod: "BUS" })
      }),
      call(`/v1/bigie/tasks/${spare.id}/offers/${secondOfferId}/accept`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ offerId: secondOfferId, amountCents: 1200, currency: "usd", expectedRevision: 1, transportMethod: "BUS" })
      })
    ]);
    const statuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    const held = await prisma.bigieTripBooking.aggregate({
      where: { tripId, status: { in: ["ACCEPTED", "COLLECTED", "COMPLETED"] } },
      _sum: { reservedWeightGrams: true }
    });
    assert.equal(held._sum.reservedWeightGrams, 5000);
    check("concurrent acceptance and capacity protection");

    await prisma.bigiePublishedTrip.update({ where: { id: tripId }, data: { status: "CANCELLED", cancelledAt: new Date() } });
    const afterCancel = await along();
    assert.equal(ids(afterCancel.body).length, 0);
    await prisma.bigiePublishedTrip.update({ where: { id: tripId }, data: { status: "PUBLISHED", departureAt: new Date(Date.now() - 60 * 60 * 1000) } });
    const departed = await along();
    assert.equal(ids(departed.body).length, 0);
    const late = await offer(onward.id, 1200, "MATCH");
    assert.equal(late.status, 409);
    check("expired and cancelled trip rejection");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
