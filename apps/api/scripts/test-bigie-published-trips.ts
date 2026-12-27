/**
 * Phase 4: published trips on the existing delivery lifecycle.
 * Refuses every database except the isolated regression database.
 *
 * Run: npx tsx scripts/test-bigie-published-trips.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import { BIGIE_TRANSPORT_METHODS, INTERNATIONAL_BOOKING_AVAILABLE, TRIP_TRANSPORT_METHODS } from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_PROVIDER_WEBHOOK_SECRET = "phase5-test-webhook-secret";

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
  process.env.NODE_ENV = "test";
  process.env.BIGIE_ENABLED = "true";
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");
  const { issueBigiePins } = await import("../src/modules/bigie/bigie-pins.js");

  let server: Server | undefined;
  const emails = [
    "phase4-trip-traveller@example.com",
    "phase4-trip-customer-a@example.com",
    "phase4-trip-customer-b@example.com",
    "phase4-trip-stranger@example.com",
    "phase4-trip-admin@example.com",
    "phase4-trip-legacy-helper@example.com",
    "phase4-trip-unapproved@example.com"
  ];
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  let key = 0;
  function nextKey() {
    key += 1;
    return `phase4-trip-${Date.now()}-${key}`;
  }

  try {
    assert.equal(INTERNATIONAL_BOOKING_AVAILABLE, false);
    for (const method of BIGIE_TRANSPORT_METHODS) assert.ok(TRIP_TRANSPORT_METHODS.includes(method));
    check("trip transport stays compatible with on-demand methods");

    const app = express();
    app.use(
      express.json({
        verify: (req, _res, buf) => {
          (req as { rawBody?: Buffer }).rawBody = Buffer.from(buf);
        }
      })
    );
    const { handleProviderWebhook } = await import("../src/modules/bigie/provider-authorization.service.js");
    app.post("/v1/payments/bigie-provider-webhook", async (req, res, next) => {
      try {
        const raw = (req as { rawBody?: Buffer }).rawBody ?? Buffer.from("");
        res.json(await handleProviderWebhook(raw, req.header("x-duts-provider-signature")));
      } catch (error) {
        next(error);
      }
    });
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin", adminRouter);
    app.use("/v1/commerce", customerCommerceRouter);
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
      let parsed: Json | null = null;
      if (text) {
        try {
          parsed = JSON.parse(text) as Json;
        } catch {
          parsed = null;
        }
      }
      return { status: response.status, body: parsed };
    }

    function exactValue(value: unknown, needle: string): boolean {
      if (typeof value === "string") return value === needle;
      if (Array.isArray(value)) return value.some((item) => exactValue(item, needle));
      if (value && typeof value === "object") return Object.values(value).some((item) => exactValue(item, needle));
      return false;
    }

    function keyHasPin(value: unknown): boolean {
      if (!value || typeof value !== "object") return false;
      if (Array.isArray(value)) return value.some((item) => keyHasPin(item));
      return Object.entries(value).some(([key, child]) => /pin/i.test(key) || keyHasPin(child));
    }

    async function authorizeBooking(bookingId: string, header: Record<string, string>) {
      const created = await call("/v1/bigie/authorizations", {
        method: "POST",
        headers: header,
        body: JSON.stringify({ bookingId, component: "DELIVERY", idempotencyKey: nextKey() })
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const authorization = created.body?.authorization as Json;
      const payload = JSON.stringify({
        id: `evt-${String(authorization.id)}`,
        type: "authorization.succeeded",
        created: Math.floor(Date.now() / 1000),
        livemode: false,
        data: {
          authorizationId: authorization.id,
          amountMinor: authorization.amountMinor,
          currency: authorization.currency
        }
      });
      const timestamp = Math.floor(Date.now() / 1000);
      const signature = `t=${timestamp},v1=${createHmac("sha256", process.env.BIGIE_PROVIDER_WEBHOOK_SECRET ?? "").update(`${timestamp}.${payload}`).digest("hex")}`;
      const webhook = await call("/v1/payments/bigie-provider-webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "x-duts-provider-signature": signature },
        body: payload
      });
      assert.equal(webhook.status, 200, JSON.stringify(webhook.body));
      assert.equal(webhook.body?.applied, true);
    }

    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const market = await prisma.countryMarket.findUniqueOrThrow({ where: { code: "ZW" } });
    assert.equal(market.operational, true);
    assert.equal(market.localBigieEnabled, true);
    const currency = market.defaultCurrency.toUpperCase();
    const ordersBefore = await prisma.commerceOrder.count();
    const paymentsBefore = await prisma.payment.count();
    const attemptsBefore = await prisma.commercePaymentAttempt.count();
    const gigsBefore = await prisma.gig.count();
    const importsBefore = await prisma.crossBorderRequest.count();
    const importPaymentsBefore = await prisma.crossBorderPayment.count();

    async function person(email: string, name: string, roles: Array<"CLIENT" | "ADMIN" | "WORKER"> = ["CLIENT"]) {
      return prisma.user.create({
        data: { email, fullName: name, roles, defaultRole: roles[0], accountStatus: "ACTIVE", country: "ZW" }
      });
    }
    const traveller = await person(emails[0]!, "Phase4 Traveller");
    await prisma.helperProfile.create({ data: { userId: traveller.id, status: "APPROVED" } });
    const unapproved = await person(emails[6]!, "Phase4 Unapproved");
    const customerA = await person(emails[1]!, "Phase4 Customer A");
    const customerB = await person(emails[2]!, "Phase4 Customer B");
    const stranger = await person(emails[3]!, "Phase4 Stranger");
    const admin = await person(emails[4]!, "Phase4 Admin", ["ADMIN"]);
    const legacyHelper = await person(emails[5]!, "Phase4 Legacy Helper", ["WORKER"]);
    await prisma.helperProfile.create({ data: { userId: legacyHelper.id, status: "APPROVED" } });
    const rolesBefore = await prisma.user.findUniqueOrThrow({ where: { id: traveller.id }, select: { roles: true } });

    const travellerHeader = authHeader(traveller.id);
    const customerHeader = authHeader(customerA.id);
    const otherHeader = authHeader(customerB.id);
    const strangerHeader = authHeader(stranger.id);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);
    const helperHeader = authHeader(legacyHelper.id, ["WORKER"]);

    function at(hours: number) {
      return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
    }

    function tripBody(extra: Record<string, unknown> = {}) {
      const departureAt = at(26);
      const middle = at(30);
      const arrivalAt = at(36);
      return {
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZW",
        destinationCity: "Bulawayo",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Harare",
        departureAt,
        arrivalAt,
        transportMethod: "CAR",
        weightCapacityGrams: 20000,
        parcelCapacity: 4,
        maxParcelSize: "LARGE",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_KG",
        askingPriceCents: 250,
        currency,
        handoverNotes: "Meet at the station",
        description: "Can collect sealed parcels from a shop counter.",
        collectionConditions: "No furniture. Collection only while the shop is open.",
        stops: [
          { countryCode: "ZW", city: "Harare", departAt: departureAt },
          { countryCode: "ZW", city: "Gweru", arriveAt: middle, departAt: middle },
          { countryCode: "ZW", city: "Bulawayo", arriveAt: arrivalAt }
        ],
        ...extra
      };
    }

    async function publish(extra: Record<string, unknown> = {}) {
      const created = await call("/v1/bigie/trips", { method: "POST", headers: travellerHeader, body: JSON.stringify(tripBody(extra)) });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const id = String((created.body?.trip as Json).id);
      const published = await call(`/v1/bigie/trips/${id}/publish`, { method: "POST", headers: travellerHeader, body: "{}" });
      assert.equal(published.status, 200, JSON.stringify(published.body));
      return published.body?.trip as Json;
    }

    function stopId(trip: Json, city: string) {
      const stops = trip.stops as Json[];
      const stop = stops.find((item) => String(item.city).toLowerCase() === city.toLowerCase());
      assert.ok(stop, city);
      return String(stop!.id);
    }

    function bookingBody(trip: Json, from: string, to: string, extra: Record<string, unknown> = {}) {
      return {
        idempotencyKey: nextKey(),
        pickupStopId: stopId(trip, from),
        dropoffStopId: stopId(trip, to),
        parcelDescription: "Sealed parcel",
        parcelQuantity: 1,
        weightGrams: 1000,
        parcelSize: "SMALL",
        category: "PACKAGE",
        ...extra
      };
    }

    async function historicalBook(customerId: string, tripId: string, body: Record<string, unknown>) {
      const { bookTrip } = await import("../src/modules/bigie/trip.service.js");
      const { AppError } = await import("../src/lib/errors.js");
      try {
        const result = await bookTrip(customerId, tripId, body as never);
        return { status: result.created ? 201 : 200, body: result as unknown as Json };
      } catch (error) {
        if (error instanceof AppError) return { status: error.statusCode, body: { error: error.message, code: error.code } as Json };
        throw error;
      }
    }

    const untrusted = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ ...tripBody(), scope: "LOCAL" })
    });
    assert.equal(untrusted.status, 422);
    const foreign = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify(tripBody({ destinationCountryCode: "US", destinationCity: "New York", stops: [
        { countryCode: "ZW", city: "Harare" },
        { countryCode: "US", city: "New York" }
      ] }))
    });
    assert.equal(foreign.status, 201, JSON.stringify(foreign.body));
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "US" } });
    await prisma.internationalRoute.create({
      data: { originCountry: "ZW", destinationCountry: "US", activated: false, operational: false, currencies: ["USD"] }
    });
    const foreignPublish = await call(`/v1/bigie/trips/${String((foreign.body?.trip as { id: string }).id)}/publish`, {
      method: "POST",
      headers: travellerHeader,
      body: "{}"
    });
    assert.equal(foreignPublish.status, 200, JSON.stringify(foreignPublish.body));
    const quietMarket = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify(tripBody({ originCountryCode: "NG", destinationCountryCode: "NG", stops: [
        { countryCode: "NG", city: "Lagos" },
        { countryCode: "NG", city: "Abuja" }
      ], originCity: "Lagos", destinationCity: "Abuja" }))
    });
    assert.equal(quietMarket.status, 409);
    assert.equal(quietMarket.body?.code, "LOCAL_DELIVERY_UNAVAILABLE");
    check("country eligibility blocks unpublished markets and international trips");

    const backwards = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify(tripBody({ departureAt: at(36), arrivalAt: at(26) }))
    });
    assert.equal(backwards.status, 422);
    assert.equal(backwards.body?.code, "INVALID_TIME");
    const expired = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify(tripBody({ departureAt: at(-5), arrivalAt: at(-1), stops: [
        { countryCode: "ZW", city: "Harare" },
        { countryCode: "ZW", city: "Gweru" },
        { countryCode: "ZW", city: "Bulawayo" }
      ] }))
    });
    assert.equal(expired.status, 422);
    assert.equal(expired.body?.code, "TRIP_DEPARTED");
    check("departure and arrival have to be in order and in the future");

    const draft = await call("/v1/bigie/trips", { method: "POST", headers: travellerHeader, body: JSON.stringify(tripBody({ originCity: "Mutare", stops: [
      { countryCode: "ZW", city: "Mutare" },
      { countryCode: "ZW", city: "Bulawayo" }
    ] })) });
    assert.equal(draft.status, 201);
    assert.equal((draft.body?.trip as Json).status, "DRAFT");
    const draftId = String((draft.body?.trip as Json).id);
    const edited = await call(`/v1/bigie/trips/${draftId}`, {
      method: "PATCH",
      headers: travellerHeader,
      body: JSON.stringify({ handoverNotes: "Station bench" })
    });
    assert.equal(edited.status, 200);
    assert.equal((edited.body?.trip as Json).handoverNotes, "Station bench");
    const strangerEdit = await call(`/v1/bigie/trips/${draftId}`, {
      method: "PATCH",
      headers: strangerHeader,
      body: JSON.stringify({ handoverNotes: "No" })
    });
    assert.equal(strangerEdit.status, 404);
    check("a draft can be edited by its traveller and not by someone else");

    const routeTrip = await publish({ transportMethod: "BUS" });
    assert.equal(routeTrip.scope, "LOCAL");
    assert.equal(routeTrip.status, "PUBLISHED");
    assert.equal("lat" in routeTrip || "lng" in routeTrip, false);
    assert.equal((routeTrip.stops as Json[]).some((stop) => "lat" in stop || "lng" in stop), false);
    assert.equal((routeTrip.stops as Json[]).map((stop) => stop.city).join(","), "Harare,Gweru,Bulawayo");
    check("a domestic trip publishes without coordinates or a parcel request");

    const rolesMid = await prisma.user.findUniqueOrThrow({ where: { id: traveller.id }, select: { roles: true } });
    assert.deepEqual(rolesMid.roles, ["CLIENT"]);
    check("publishing a trip does not switch the account role");

    const closedTrip = await (async () => {
      const header = authHeader(unapproved.id);
      const created = await call("/v1/bigie/trips", { method: "POST", headers: header, body: JSON.stringify(tripBody()) });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const draft = created.body?.trip as Json;
      const id = String(draft.id);
      const published = await call(`/v1/bigie/trips/${id}/publish`, { method: "POST", headers: header, body: "{}" });
      assert.equal(published.status, 403, JSON.stringify(published.body));
      assert.equal(published.body?.code, "HELPER_NOT_APPROVED");
      const booked = await call(`/v1/bigie/trips/${id}/bookings`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify(bookingBody(draft, "Harare", "Bulawayo"))
      });
      assert.equal(booked.status, 404);
      assert.equal(booked.body?.code, "NOT_FOUND");
      assert.equal(JSON.stringify(booked.body).includes("shop counter"), false);
      const seeded = await historicalBook(customerA.id, id, bookingBody(draft, "Harare", "Bulawayo"));
      assert.equal(seeded.status, 409);
      assert.equal(seeded.body?.code, "TRIP_NOT_BOOKABLE");
      const roles = await prisma.user.findUniqueOrThrow({ where: { id: unapproved.id }, select: { roles: true } });
      assert.deepEqual(roles.roles, ["CLIENT"]);
      return id;
    })();
    assert.ok(closedTrip);
    check("an unapproved traveller cannot publish or accept a parcel");

    const fixture = await prisma.bigiePublishedTrip.create({
      data: {
        travellerId: traveller.id,
        status: "PUBLISHED",
        scope: "INTERNATIONAL",
        originCountryCode: "US",
        originCity: "New York",
        destinationCountryCode: "ZW",
        destinationCity: "Harare",
        originTimezone: "America/New_York",
        destinationTimezone: "Africa/Harare",
        departureAt: new Date(Date.now() + 48 * 60 * 60 * 1000),
        arrivalAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
        transportMethod: "AIR",
        weightCapacityGrams: 10000,
        maxParcelSize: "SMALL",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 1000,
        currency: "USD",
        publishedAt: new Date(),
        stops: {
          create: [
            { sequence: 0, countryCode: "US", city: "New York" },
            { sequence: 1, countryCode: "ZW", city: "Harare" }
          ]
        }
      },
      include: { stops: true }
    });

    async function search(originCountry: string, originCity: string, destinationCountry: string, destinationCity: string, extra = "") {
      const params = new URLSearchParams({ originCountry, originCity, destinationCountry, destinationCity });
      return call(`/v1/bigie/trips/search?${params.toString()}${extra ? `&${extra}` : ""}`, { headers: customerHeader });
    }
    const internationalSearch = await search("US", "New York", "ZW", "Harare");
    assert.equal(internationalSearch.status, 200, JSON.stringify(internationalSearch.body));
    assert.equal(internationalSearch.body?.bookingAvailable, false);
    assert.equal(((internationalSearch.body?.trips as Json[]) ?? []).some((trip) => trip.id === fixture.id), true);
    const hidden = await call(`/v1/bigie/trips/${fixture.id}`, { headers: customerHeader });
    assert.equal(hidden.status, 404);
    const fixtureBook = await call(`/v1/bigie/trips/${fixture.id}/bookings`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        idempotencyKey: nextKey(),
        pickupStopId: fixture.stops[0]!.id,
        dropoffStopId: fixture.stops[1]!.id,
        parcelDescription: "Must not book",
        parcelQuantity: 1,
        weightGrams: 500,
        parcelSize: "SMALL",
        category: "PACKAGE"
      })
    });
    assert.equal(fixtureBook.status, 404);
    assert.equal(fixtureBook.body?.code, "NOT_FOUND");
    assert.equal(fixtureBook.body?.trips, undefined);
    assert.equal(JSON.stringify(fixtureBook.body).includes("New York"), false);
    check("international trips can be discovered while booking payment stays closed");

    const ownerTrip = await call(`/v1/bigie/trips/${routeTrip.id}`, { headers: travellerHeader });
    assert.equal(ownerTrip.status, 200, JSON.stringify(ownerTrip.body));
    assert.equal((ownerTrip.body?.trip as Json).description, "Can collect sealed parcels from a shop counter.");
    assert.equal((ownerTrip.body?.trip as Json).collectionConditions, "No furniture. Collection only while the shop is open.");
    const customerTrip = await call(`/v1/bigie/trips/${routeTrip.id}`, { headers: customerHeader });
    assert.equal(customerTrip.status, 404);
    assert.equal(JSON.stringify(customerTrip.body).includes("shop counter"), false);
    assert.equal(JSON.stringify(customerTrip.body).includes(String(routeTrip.id)), false);
    const localSearch = await search("ZW", "Harare", "ZW", "Bulawayo");
    const stopSearch = await search("ZW", "Harare", "ZW", "Gweru");
    for (const result of [localSearch, stopSearch]) {
      assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal(((result.body?.trips as Json[]) ?? []).some((trip) => trip.id === routeTrip.id), true);
    }
    const ownList = await call("/v1/bigie/trips/mine", { headers: travellerHeader });
    assert.equal(ownList.status, 200);
    assert.equal((ownList.body?.trips as Json[]).some((trip) => trip.id === routeTrip.id), true);
    const customerList = await call("/v1/bigie/trips/mine", { headers: customerHeader });
    assert.equal((customerList.body?.trips as Json[]).some((trip) => trip.id === routeTrip.id), false);
    check("customers cannot search or open another Bigie's trip");

    const priced = await historicalBook(customerA.id, String(routeTrip.id), bookingBody(routeTrip, "Harare", "Bulawayo", { weightGrams: 2000, parcelDescription: "Per kilogram parcel" }));
    assert.equal(priced.status, 201, JSON.stringify(priced.body));
    assert.equal((priced.body?.booking as Json).agreedPriceCents, 500);
    assert.equal((priced.body?.booking as Json).currency, currency);
    assert.equal((priced.body?.booking as Json).financiallySettled, false);
    const pricedTask = await prisma.bigieTask.findUniqueOrThrow({ where: { id: String((priced.body?.booking as Json).task && ((priced.body?.booking as Json).task as Json).id) } });
    assert.equal(pricedTask.serviceability, "MANUAL");
    assert.equal(pricedTask.locationLat, null);
    assert.equal(pricedTask.deliveryScope, "LOCAL");
    assert.equal(pricedTask.timingMode, "SCHEDULED");
    check("per-kilogram price uses integer cents and a manual scheduled parcel");

    const parcelTrip = await publish({ pricingModel: "PER_PARCEL", askingPriceCents: 1000, transportMethod: "CAR" });
    const proposed = await historicalBook(customerA.id, String(parcelTrip.id), bookingBody(parcelTrip, "Harare", "Gweru", { proposedPriceCents: 800, parcelDescription: "Negotiated parcel" }));
    assert.equal(proposed.status, 201, JSON.stringify(proposed.body));
    assert.equal((proposed.body?.booking as Json).status, "PROPOSED");
    assert.equal((proposed.body?.booking as Json).agreedPriceCents, null);
    const proposalId = String((proposed.body?.booking as Json).id);
    const countered = await call(`/v1/bigie/trips/bookings/${proposalId}/counter`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ counterPriceCents: 900 })
    });
    assert.equal(countered.status, 200, JSON.stringify(countered.body));
    const accepted = await call(`/v1/bigie/trips/bookings/${proposalId}/accept`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal((accepted.body?.booking as Json).agreedPriceCents, 900);
    assert.equal((accepted.body?.booking as Json).status, "ACCEPTED");
    const again = await call(`/v1/bigie/trips/bookings/${proposalId}/accept`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(again.status, 200);
    assert.equal((again.body?.booking as Json).agreedPriceCents, 900);
    const recounter = await call(`/v1/bigie/trips/bookings/${proposalId}/counter`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ counterPriceCents: 950 })
    });
    assert.equal(recounter.status, 409);
    const locked = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: proposalId } });
    assert.equal(locked.agreedPriceCents, 900);
    check("a negotiated price stays fixed after acceptance");

    const material = await call(`/v1/bigie/trips/${parcelTrip.id}`, {
      method: "PATCH",
      headers: travellerHeader,
      body: JSON.stringify({ askingPriceCents: 50 })
    });
    assert.equal(material.status, 409);
    assert.equal(material.body?.code, "TRIP_HAS_COMMITMENTS");
    check("a committed trip cannot be rewritten underneath the booking");

    const capacityTrip = await publish({
      pricingModel: "PER_PARCEL",
      askingPriceCents: 1000,
      weightCapacityGrams: 1000,
      parcelCapacity: 2
    });
    const firstProposal = await historicalBook(customerA.id, String(capacityTrip.id), bookingBody(capacityTrip, "Harare", "Bulawayo", { proposedPriceCents: 700, weightGrams: 1000, parcelDescription: "Capacity A" }));
    const secondProposal = await historicalBook(customerB.id, String(capacityTrip.id), bookingBody(capacityTrip, "Gweru", "Bulawayo", { proposedPriceCents: 700, weightGrams: 1000, parcelDescription: "Capacity B" }));
    assert.equal(firstProposal.status, 201);
    assert.equal(secondProposal.status, 201);
    const firstId = String((firstProposal.body?.booking as Json).id);
    const secondId = String((secondProposal.body?.booking as Json).id);
    const [raceA, raceB] = await Promise.all([
      call(`/v1/bigie/trips/bookings/${firstId}/accept`, { method: "POST", headers: travellerHeader, body: "{}" }),
      call(`/v1/bigie/trips/bookings/${secondId}/accept`, { method: "POST", headers: travellerHeader, body: "{}" })
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(raceStatuses, [200, 409]);
    const failed = raceA.status === 409 ? raceA : raceB;
    assert.equal(failed.body?.code, "CAPACITY_EXCEEDED");
    const reserved = await prisma.bigieTripBooking.aggregate({
      where: { tripId: String(capacityTrip.id), status: { in: ["ACCEPTED", "COLLECTED", "COMPLETED"] } },
      _sum: { reservedWeightGrams: true }
    });
    assert.equal(reserved._sum.reservedWeightGrams, 1000);
    check("concurrent acceptance cannot oversell trip capacity");

    const winner = raceA.status === 200 ? firstId : secondId;
    const released = await call(`/v1/bigie/trips/bookings/${winner}/cancel`, { method: "POST", headers: customerHeader, body: "{}" });
    if (released.status === 404) {
      const byTraveller = await call(`/v1/bigie/trips/bookings/${winner}/cancel`, { method: "POST", headers: travellerHeader, body: "{}" });
      assert.equal(byTraveller.status, 200, JSON.stringify(byTraveller.body));
    } else {
      assert.equal(released.status, 200, JSON.stringify(released.body));
    }
    const afterRelease = await prisma.bigieTripBooking.aggregate({
      where: { tripId: String(capacityTrip.id), status: { in: ["ACCEPTED", "COLLECTED", "COMPLETED"] } },
      _sum: { reservedWeightGrams: true }
    });
    assert.equal(afterRelease._sum.reservedWeightGrams ?? 0, 0);
    const replayKey = nextKey();
    const replayBody = bookingBody(capacityTrip, "Harare", "Bulawayo", { weightGrams: 1000, parcelDescription: "Replay parcel", idempotencyKey: replayKey });
    const seededReplay = await historicalBook(customerA.id, String(capacityTrip.id), replayBody);
    assert.equal(seededReplay.status, 201, JSON.stringify(seededReplay.body));
    const replayFirst = await call(`/v1/bigie/trips/${capacityTrip.id}/bookings`, { method: "POST", headers: customerHeader, body: JSON.stringify(replayBody) });
    const replaySecond = await call(`/v1/bigie/trips/${capacityTrip.id}/bookings`, { method: "POST", headers: customerHeader, body: JSON.stringify(replayBody) });
    const strangerReplay = await call(`/v1/bigie/trips/${capacityTrip.id}/bookings`, { method: "POST", headers: strangerHeader, body: JSON.stringify(replayBody) });
    assert.equal(replayFirst.status, 200, JSON.stringify(replayFirst.body));
    assert.equal(replaySecond.status, 200, JSON.stringify(replaySecond.body));
    assert.equal(strangerReplay.status, 404);
    assert.equal(JSON.stringify(strangerReplay.body).includes("Replay parcel"), false);
    assert.equal((replayFirst.body?.booking as Json).id, (replaySecond.body?.booking as Json).id);
    assert.equal(replaySecond.body?.created, false);
    const replayTasks = await prisma.bigieTask.count({ where: { id: String(((replayFirst.body?.booking as Json).task as Json).id) } });
    assert.equal(replayTasks, 1);
    check("cancellation before collection releases capacity and a replay does not book twice");

    const collectedId = String((replayFirst.body?.booking as Json).id);
    const collectedSecrets = seededReplay.body?.secrets as Json;
    const unpaid = await call(`/v1/bigie/trips/bookings/${collectedId}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: collectedSecrets.pickupPin })
    });
    assert.equal(unpaid.status, 409);
    assert.equal(unpaid.body?.code, "SETTLEMENT_NOT_READY");
    const fixturePay = await call(`/v1/bigie/trips/bookings/${collectedId}/settlement-fixture`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(fixturePay.status, 200, JSON.stringify(fixturePay.body));
    assert.equal(fixturePay.body?.recorded, false);
    assert.equal((fixturePay.body?.booking as Json).settlementStatus, "UNPAID");
    assert.equal((fixturePay.body?.booking as Json).financiallySettled, false);
    const fixturePickup = await call(`/v1/bigie/trips/bookings/${collectedId}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: collectedSecrets.pickupPin })
    });
    assert.equal(fixturePickup.status, 409);
    assert.equal(fixturePickup.body?.code, "SETTLEMENT_NOT_READY");
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptsBefore);
    await authorizeBooking(collectedId, customerHeader);
    const picked = await call(`/v1/bigie/trips/bookings/${collectedId}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: collectedSecrets.pickupPin })
    });
    assert.equal(picked.status, 200, JSON.stringify(picked.body));
    const keep = await call(`/v1/bigie/trips/bookings/${collectedId}/cancel`, { method: "POST", headers: travellerHeader, body: "{}" });
    assert.equal(keep.status, 409);
    assert.equal(keep.body?.code, "PARCEL_ALREADY_COLLECTED");
    const collectedRow = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: collectedId } });
    assert.equal(collectedRow.status, "COLLECTED");
    assert.equal(collectedRow.reservedWeightGrams, 1000);
    check("an unpaid parcel cannot dispatch, and a collected parcel keeps its capacity");

    const pinTrip = await publish({ weightCapacityGrams: 10000, parcelCapacity: 4, pricingModel: "PER_PARCEL", askingPriceCents: 400 });
    const pinA = await historicalBook(customerA.id, String(pinTrip.id), bookingBody(pinTrip, "Harare", "Gweru", { parcelDescription: "Customer A private parcel" }));
    const pinB = await historicalBook(customerB.id, String(pinTrip.id), bookingBody(pinTrip, "Gweru", "Bulawayo", { parcelDescription: "Customer B private parcel" }));
    assert.equal(pinA.status, 201, JSON.stringify(pinA.body));
    assert.equal(pinB.status, 201, JSON.stringify(pinB.body));
    const secretsA = pinA.body?.secrets as Json;
    const secretsB = pinB.body?.secrets as Json;
    assert.match(String(secretsA.pickupPin), /^\d{4}$/);
    assert.match(String(secretsA.deliveryPin), /^\d{4}$/);
    assert.notEqual(secretsA.pickupPin, secretsA.deliveryPin);
    assert.notEqual(secretsA.pickupPin, secretsB.pickupPin);
    assert.notEqual(secretsA.deliveryPin, secretsB.deliveryPin);
    const taskAId = String(((pinA.body?.booking as Json).task as Json).id);
    const taskBId = String(((pinB.body?.booking as Json).task as Json).id);
    const taskView = await call(`/v1/bigie/tasks/${taskAId}`, { headers: customerHeader });
    assert.equal(taskView.status, 200);
    assert.equal(keyHasPin(taskView.body), false);
    assert.equal(exactValue(taskView.body, String(secretsA.pickupPin)), false);
    assert.equal(exactValue(taskView.body, String(secretsA.deliveryPin)), false);
    const otherTask = await call(`/v1/bigie/tasks/${taskAId}`, { headers: otherHeader });
    assert.equal(otherTask.status, 404);
    const publicTrip = await call(`/v1/bigie/trips/${pinTrip.id}`, { headers: otherHeader });
    assert.equal(JSON.stringify(publicTrip.body).includes("Customer A private parcel"), false);
    assert.equal(JSON.stringify(publicTrip.body).includes(customerA.email), false);
    process.env.BIGIE_PILOT_USER_IDS = traveller.id;
    await prisma.helperProfile.update({ where: { userId: traveller.id }, data: { status: "PENDING" } });
    const ordinaryPin = await call(`/v1/bigie/tasks/${taskAId}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: secretsA.pickupPin })
    });
    await prisma.helperProfile.update({ where: { userId: traveller.id }, data: { status: "APPROVED" } });
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    assert.equal(ordinaryPin.status, 403);
    assert.equal(ordinaryPin.body?.code, "HELPER_NOT_APPROVED");
    const strangerPin = await call(`/v1/bigie/trips/bookings/${String((pinA.body?.booking as Json).id)}/pickup-pin`, {
      method: "POST",
      headers: strangerHeader,
      body: JSON.stringify({ pin: secretsA.pickupPin })
    });
    assert.equal(strangerPin.status, 404);
    check("each parcel has its own codes, and other people cannot read them");

    await authorizeBooking(String((pinA.body?.booking as Json).id), customerHeader);
    await authorizeBooking(String((pinB.body?.booking as Json).id), otherHeader);
    const pickupA = await call(`/v1/bigie/trips/bookings/${String((pinA.body?.booking as Json).id)}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: secretsA.pickupPin })
    });
    const deliveryA = await call(`/v1/bigie/trips/bookings/${String((pinA.body?.booking as Json).id)}/delivery-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: secretsA.deliveryPin })
    });
    assert.equal(pickupA.status, 200, JSON.stringify(pickupA.body));
    assert.equal(deliveryA.status, 200, JSON.stringify(deliveryA.body));
    const doneA = await call(`/v1/bigie/tasks/${taskAId}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(doneA.status, 200, JSON.stringify(doneA.body));
    const bookingA = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { taskId: taskAId } });
    const bookingB = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { taskId: taskBId } });
    const tripAfter = await prisma.bigiePublishedTrip.findUniqueOrThrow({ where: { id: String(pinTrip.id) } });
    assert.equal(bookingA.status, "COMPLETED");
    assert.equal(bookingB.status, "ACCEPTED");
    assert.equal(tripAfter.status, "PUBLISHED");
    check("completing one parcel leaves the other booking and the trip open");

    const cancelJourney = await publish({ weightCapacityGrams: 10000, pricingModel: "PER_PARCEL", askingPriceCents: 300 });
    const stay = await historicalBook(customerA.id, String(cancelJourney.id), bookingBody(cancelJourney, "Harare", "Gweru", { parcelDescription: "Already collected" }));
    const drop = await historicalBook(customerB.id, String(cancelJourney.id), bookingBody(cancelJourney, "Gweru", "Bulawayo", { parcelDescription: "Not collected" }));
    const stayId = String((stay.body?.booking as Json).id);
    const staySecrets = stay.body?.secrets as Json;
    await authorizeBooking(stayId, customerHeader);
    const stayPickup = await call(`/v1/bigie/trips/bookings/${stayId}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: staySecrets.pickupPin })
    });
    assert.equal(stayPickup.status, 200, JSON.stringify(stayPickup.body));
    const cancelled = await call(`/v1/bigie/trips/${cancelJourney.id}/cancel`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ note: "Plans changed" })
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body?.refundHandling, "NOT_EXECUTED");
    assert.deepEqual(cancelled.body?.collectedBookingIds, [stayId]);
    const stayRow = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: stayId } });
    const dropRow = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: String((drop.body?.booking as Json).id) } });
    assert.equal(stayRow.status, "COLLECTED");
    assert.equal(dropRow.status, "CANCELLED");
    assert.equal(dropRow.reservedWeightGrams, 0);
    const notice = await prisma.outboxEvent.findFirst({ where: { recipientUserId: customerB.id, type: "bigie.trip.cancelled" } });
    assert.ok(notice);
    const blocked = await historicalBook(customerA.id, String(cancelJourney.id), bookingBody(cancelJourney, "Harare", "Bulawayo"));
    assert.equal(blocked.status, 409);
    const hiddenBook = await call(`/v1/bigie/trips/${cancelJourney.id}/bookings`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify(bookingBody(cancelJourney, "Harare", "Bulawayo"))
    });
    assert.equal(hiddenBook.status, 404);
    assert.equal(hiddenBook.body?.code, "NOT_FOUND");
    check("cancelling a trip keeps collected parcels and notifies the other customer");

    const adminList = await call("/v1/admin/trips", { headers: adminHeader });
    assert.equal(adminList.status, 200, JSON.stringify(adminList.body));
    assert.equal(adminList.body?.internationalBookingAvailable, false);
    const adminTrips = adminList.body?.trips as Json[];
    assert.equal(adminTrips.some((trip) => trip.id === routeTrip.id && trip.description === "Can collect sealed parcels from a shop counter."), true);
    assert.equal(adminTrips.some((trip) => trip.id === fixture.id), true);
    assert.equal(exactValue(adminList.body, String(secretsA.pickupPin)), false);
    assert.equal(keyHasPin(adminList.body), false);
    const strangerAdmin = await call("/v1/admin/trips", { headers: strangerHeader });
    assert.equal(strangerAdmin.status, 403);
    check("an administrator can inspect trips without booking internationally");

    const catalog = await call("/v1/commerce/public-config");
    assert.equal(catalog.status, 200);
    const markets = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal(markets.body?.internationalBookingAvailable, false);
    const manual = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: nextKey() }) });
    const manualId = String((manual.body?.task as Json).id);
    const manualPatch = await call(`/v1/bigie/tasks/${manualId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        category: "PICKUP",
        handoff: true,
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        instructions: "",
        preferredTime: "As soon as possible",
        location: { label: "Mbare musika stall", line: "Mbare musika stall", city: "Harare", country: "ZW" },
        destination: { label: "Mabelreign shops", line: "Mabelreign shops", city: "Harare", country: "ZW" },
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        handlingNotes: "",
        recommendTransport: true,
        customerOfferCents: 500
      })
    });
    assert.equal(manualPatch.status, 200, JSON.stringify(manualPatch.body));
    const manualConfirm = await call(`/v1/bigie/tasks/${manualId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(manualConfirm.status, 200, JSON.stringify(manualConfirm.body));
    const manualRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: manualId } });
    assert.equal(manualRow.serviceability, "MANUAL");
    assert.equal(manualRow.locationLat, null);
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: legacyHelper.id } });
    await prisma.workerProfile.create({
      data: {
        userId: legacyHelper.id,
        bio: "phase 4 cover",
        availabilityStatus: "AVAILABLE",
        currentLatitude: -17.804,
        currentLongitude: 31.036,
        locationUpdatedAt: new Date()
      }
    });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: helperProfile.id, userId: legacyHelper.id, method: "WALKER", status: "APPROVED" }
    });
    const tomorrow = new Date(Date.now() + 26 * 60 * 60 * 1000);
    const tomorrowEnd = new Date(tomorrow.getTime() + 2 * 60 * 60 * 1000);
    const scheduledDraft = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: nextKey() }) });
    const scheduledId = String((scheduledDraft.body?.task as Json).id);
    await call(`/v1/bigie/tasks/${scheduledId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        category: "PICKUP",
        handoff: true,
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        instructions: "",
        preferredTime: "Scheduled pickup",
        location: { label: "Avondale Post Office", line: "Avondale Post Office", city: "Harare", country: "ZW", lat: -17.804, lng: 31.036 },
        destination: { label: "Belvedere shops", line: "Belvedere shops", city: "Harare", country: "ZW", lat: -17.812, lng: 31.044 },
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        handlingNotes: "",
        recommendTransport: true,
        customerOfferCents: 500,
        timingMode: "SCHEDULED",
        scheduledStart: tomorrow.toISOString(),
        scheduledEnd: tomorrowEnd.toISOString()
      })
    });
    const scheduledConfirm = await call(`/v1/bigie/tasks/${scheduledId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(scheduledConfirm.status, 200, JSON.stringify(scheduledConfirm.body));
    assert.equal((scheduledConfirm.body?.task as Json).timingMode, "SCHEDULED");
    check("ordinary manual and scheduled deliveries still confirm");

    process.env.BIGIE_PILOT_USER_IDS = legacyHelper.id;
    const legacyId = nextKey();
    const legacy = await prisma.bigieTask.create({
      data: {
        id: legacyId,
        customerId: customerA.id,
        idempotencyKey: nextKey(),
        status: "OFFER_ACCEPTED",
        category: "ERRAND",
        description: "Historical errand that must stay an errand.",
        preferredTime: "As soon as possible",
        locationLabel: "Historical lane",
        locationCity: "Harare",
        locationCountry: "ZW",
        customerOfferCents: 1800,
        confirmedPriceCents: 1800,
        acceptedHelperId: legacyHelper.id,
        confirmedAt: new Date()
      }
    });
    const legacyOffer = await prisma.bigieOffer.create({
      data: { taskId: legacy.id, helperId: legacyHelper.id, amountCents: 1800, currency: "usd", status: "CONFIRMED" }
    });
    await prisma.bigieTask.update({ where: { id: legacy.id }, data: { acceptedOfferId: legacyOffer.id } });
    const legacyStart = await call(`/v1/bigie/tasks/${legacy.id}/start`, { method: "POST", headers: helperHeader, body: "{}" });
    const legacyFinish = await call(`/v1/bigie/tasks/${legacy.id}/finish`, { method: "POST", headers: helperHeader, body: "{}" });
    const legacyComplete = await call(`/v1/bigie/tasks/${legacy.id}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(legacyStart.status, 200, JSON.stringify(legacyStart.body));
    assert.equal(legacyFinish.status, 200, JSON.stringify(legacyFinish.body));
    assert.equal(legacyComplete.status, 200, JSON.stringify(legacyComplete.body));
    const legacyRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.equal(legacyRow.pickupPin, null);
    assert.equal(legacyRow.status, "COMPLETED");
    check("a historical errand still completes without codes");

    const issued = issueBigiePins("phase4-unused");
    assert.notEqual(issued.pickupPin, issued.deliveryPin);
    const rolesAfter = await prisma.user.findUniqueOrThrow({ where: { id: traveller.id }, select: { roles: true } });
    assert.deepEqual(rolesAfter.roles, rolesBefore.roles);
    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptsBefore);
    assert.equal(await prisma.gig.count(), gigsBefore);
    assert.equal(await prisma.crossBorderRequest.count(), importsBefore);
    assert.equal(await prisma.crossBorderPayment.count(), importPaymentsBefore);
    check("trips do not switch roles or create commerce, import, or gig charges");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    if (server) {
      server.closeAllConnections();
      await Promise.race([
        new Promise<void>((resolveClose) => server!.close(() => resolveClose())),
        new Promise<void>((resolveClose) => setTimeout(resolveClose, 1000))
      ]);
    }
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    const { prisma } = await import("../src/config/prisma.js");
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (ids.length) {
      await prisma.bigieTripBooking.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { trip: { travellerId: { in: ids } } }] } }).catch(() => undefined);
      await prisma.bigiePublishedTrip.deleteMany({ where: { travellerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieOffer.deleteMany({ where: { OR: [{ helperId: { in: ids } }, { task: { customerId: { in: ids } } }] } }).catch(() => undefined);
      await prisma.bigieSupportReview.deleteMany({ where: { task: { customerId: { in: ids } } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { acceptedHelperId: { in: ids } }] } }).catch(() => undefined);
      await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.workerProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
