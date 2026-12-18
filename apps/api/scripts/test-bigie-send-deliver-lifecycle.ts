/**
 * Phase 3: Send & Deliver lifecycle on the existing delivery-only request.
 * Refuses every database except the isolated regression database.
 *
 * Run: npx tsx scripts/test-bigie-send-deliver-lifecycle.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";

if (!process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY) {
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
}
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;
const PIN_TEXT_FIELDS = [
  "pickupPin",
  "deliveryPin",
  "contactNumber",
  "instructions",
  "privateInstructions",
  "description",
  "publicDescription",
  "locationLine",
  "destinationLine",
  "locationLabel",
  "destinationLabel",
  "handlingNotes",
  "label",
  "line",
  "area",
  "city"
] as const;

function recordLeaksPin(value: unknown, pin: string): boolean {
  if (!value || typeof value !== "object") return false;
  const record = value as Json;
  for (const field of PIN_TEXT_FIELDS) {
    const text = record[field];
    if (typeof text === "string" && text.includes(pin)) return true;
  }
  return recordLeaksPin(record.location, pin) || recordLeaksPin(record.destination, pin);
}
const pickup = { label: "Avondale Post Office", city: "Harare", country: "ZW", lat: -17.804, lng: 31.036 };
const dropoff = { label: "Belvedere shops", city: "Harare", country: "ZW", lat: -17.812, lng: 31.044 };
const near = { lat: -17.804, lng: 31.036 };
const far = { lat: -20.15, lng: 28.58 };

function body(extra: Record<string, unknown> = {}) {
  return {
    category: "PICKUP",
    handoff: true,
    description: "Collect a sealed parcel from the counter for Tendai.",
    publicDescription: "Collect a sealed parcel in Avondale.",
    instructions: "",
    preferredTime: "As soon as possible",
    location: pickup,
    destination: dropoff,
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    handlingNotes: "",
    recommendTransport: true,
    customerOfferCents: 500,
    ...extra
  };
}

async function main() {
  process.env.BIGIE_ENABLED = "true";
  process.env.DELIVERY_PIN_MAX_ATTEMPTS = "3";
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");
  const { writeBigiePrivateObject } = await import("../src/modules/bigie/private-storage.js");

  let server: Server | undefined;
  const emails = [
    "phase3-lifecycle-customer@example.com",
    "phase3-lifecycle-walker@example.com",
    "phase3-lifecycle-walker2@example.com",
    "phase3-lifecycle-car@example.com",
    "phase3-lifecycle-far@example.com",
    "phase3-lifecycle-foreign@example.com"
  ];
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  let key = 0;
  function nextKey() {
    key += 1;
    return `phase3-lifecycle-${Date.now()}-${key}`;
  }

  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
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

    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const ordersBefore = await prisma.commerceOrder.count();
    const paymentsBefore = await prisma.payment.count();
    const gigsBefore = await prisma.gig.count();

    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Phase3 Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW" }
    });
    async function helperUser(email: string, name: string, point: { lat: number; lng: number } | null, browsingCountry?: string) {
      return prisma.user.create({
        data: {
          email,
          fullName: name,
          roles: ["WORKER"],
          defaultRole: "WORKER",
          accountStatus: "ACTIVE",
          country: "ZW",
          browsingCountry: browsingCountry ?? null,
          helperProfile: { create: { status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } },
          ...(point
            ? {
                workerProfile: {
                  create: {
                    bio: "phase 3 cover",
                    availabilityStatus: "AVAILABLE",
                    currentLatitude: point.lat,
                    currentLongitude: point.lng,
                    locationUpdatedAt: new Date()
                  }
                }
              }
            : {})
        }
      });
    }
    const walker = await helperUser(emails[1]!, "Phase3 Walker", near);
    const walker2 = await helperUser(emails[2]!, "Phase3 Walker Two", near);
    const car = await helperUser(emails[3]!, "Phase3 Car", near);
    const farHelper = await helperUser(emails[4]!, "Phase3 Far", far);
    const foreign = await helperUser(emails[5]!, "Phase3 Foreign", near, "NG");
    for (const user of [walker, walker2, farHelper, foreign]) {
      const profile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: user.id } });
      await prisma.bigieTransportProfile.create({
        data: { helperProfileId: profile.id, userId: user.id, method: "WALKER", status: "APPROVED" }
      });
    }
    const carProfileRow = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: car.id } });
    const carTransport = await prisma.bigieTransportProfile.create({
      data: { helperProfileId: carProfileRow.id, userId: car.id, method: "CAR", status: "APPROVED" }
    });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    const carVehicle = await prisma.bigieTransportVehicle.create({
      data: {
        transportProfileId: carTransport.id,
        userId: car.id,
        method: "CAR",
        plateLast4: "P303",
        plateFingerprint: createHash("sha256").update(`bigie-plate:${car.id}:PHASE303`).digest("hex"),
        status: "APPROVED"
      }
    });
    for (const kind of ["LICENCE", "REGISTRATION", "INSURANCE", "SUITABILITY_PHOTO"] as const) {
      const stored = await writeBigiePrivateObject({ userId: car.id, buffer: png });
      await prisma.bigieTransportDocument.create({
        data: {
          id: stored.id,
          transportProfileId: carTransport.id,
          vehicleId: kind === "LICENCE" ? null : carVehicle.id,
          userId: car.id,
          kind,
          objectKey: stored.objectKey,
          contentType: stored.contentType,
          byteSize: stored.byteSize,
          sha256: stored.sha256,
          uploadedById: car.id,
          reviewStatus: "VERIFIED"
        }
      });
    }
    const rolesBefore = await prisma.user.findUniqueOrThrow({ where: { id: walker.id }, select: { roles: true } });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, walker.id, walker2.id, car.id, farHelper.id, foreign.id].join(",");
    const customerHeader = authHeader(customer.id);
    const walkerHeader = authHeader(walker.id, ["WORKER"]);
    const walker2Header = authHeader(walker2.id, ["WORKER"]);
    const carHeader = authHeader(car.id, ["WORKER"]);
    const farHeader = authHeader(farHelper.id, ["WORKER"]);
    const foreignHeader = authHeader(foreign.id, ["WORKER"]);

    async function openTask(header: Record<string, string>, extra: Record<string, unknown> = {}) {
      const created = await call("/v1/bigie/drafts", {
        method: "POST",
        headers: header,
        body: JSON.stringify({ idempotencyKey: nextKey() })
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const taskId = String((created.body?.task as Json).id);
      const patched = await call(`/v1/bigie/tasks/${taskId}`, {
        method: "PATCH",
        headers: header,
        body: JSON.stringify(body(extra))
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: header, body: "{}" });
      return { taskId, confirmed };
    }

    function offer(header: Record<string, string>, taskId: string, amountCents: number, transportMethod: string, extra: Record<string, unknown> = {}) {
      return call(`/v1/bigie/tasks/${taskId}/offers`, {
        method: "POST",
        headers: header,
        body: JSON.stringify({ amountCents, currency: "usd", transportMethod, kind: amountCents === 500 ? "MATCH" : "COUNTER", ...extra })
      });
    }

    function accept(header: Record<string, string>, taskId: string, offerId: string, amountCents: number, transportMethod: string, revision = 1) {
      return call(`/v1/bigie/tasks/${taskId}/offers/${offerId}/accept`, {
        method: "POST",
        headers: header,
        body: JSON.stringify({ offerId, amountCents, currency: "usd", expectedRevision: revision, transportMethod })
      });
    }

    const catalog = await call("/v1/commerce/public-config");
    assert.equal(catalog.status, 200);
    assert.equal(typeof catalog.body?.bigieEnabled, "boolean");
    check("marketplace public config still responds");

    const markets = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal(markets.status, 200);
    assert.equal(markets.body?.internationalBookingAvailable, false);
    assert.equal(markets.body?.boardCountry, "ZW");
    const route = await call("/v1/bigie/routes?origin=US&destination=ZW", { headers: customerHeader });
    assert.equal(route.status, 200);
    assert.equal(route.body?.bookingAvailable, false);
    assert.equal(Array.isArray(route.body?.trips) ? (route.body?.trips as unknown[]).length : 0, 0);
    check("international booking stays off");

    const prohibited = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: nextKey() })
    });
    const prohibitedId = String((prohibited.body?.task as Json).id);
    const banned = await call(`/v1/bigie/tasks/${prohibitedId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify(body({ description: "Bring me a gun tonight please" }))
    });
    assert.equal(banned.status, 400);
    assert.equal(banned.body?.code, "BIGIE_NOT_ALLOWED");
    check("prohibited parcel text is still rejected");

    const coordinate = await openTask(customerHeader);
    assert.equal(coordinate.confirmed.status, 200, JSON.stringify(coordinate.confirmed.body));
    const secrets = coordinate.confirmed.body?.secrets as Json;
    assert.equal(typeof secrets.pickupPin, "string");
    assert.equal(typeof secrets.deliveryPin, "string");
    assert.equal(recordLeaksPin(coordinate.confirmed.body?.task, String(secrets.pickupPin)), false);
    assert.equal(recordLeaksPin(coordinate.confirmed.body?.task, String(secrets.deliveryPin)), false);
    const customerRead = await call(`/v1/bigie/tasks/${coordinate.taskId}`, { headers: customerHeader });
    assert.equal(customerRead.body?.secrets, undefined);
    assert.equal(recordLeaksPin(customerRead.body?.task, String(secrets.pickupPin)), false);
    assert.equal(recordLeaksPin(customerRead.body?.task, String(secrets.deliveryPin)), false);
    const coordinateRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: coordinate.taskId } });
    assert.equal(coordinateRow.locationCountry, "ZW");
    assert.equal(coordinateRow.serviceability, "COORDINATE");
    assert.equal(coordinateRow.parcelQuantity, null);
    check("an ordinary Zimbabwe Send & Deliver request confirms without extra parcel fields");

    const walkerJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: walkerHeader });
    assert.equal(((walkerJobs.body?.jobs as Json[]) ?? []).some((job) => job.id === coordinate.taskId), true);
    const farJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: farHeader });
    assert.equal(((farJobs.body?.jobs as Json[]) ?? []).some((job) => job.id === coordinate.taskId), false);
    const farDetail = await call(`/v1/bigie/helpers/jobs/${coordinate.taskId}`, { headers: farHeader });
    assert.equal(farDetail.status, 404);
    const foreignJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: foreignHeader });
    assert.equal(((foreignJobs.body?.jobs as Json[]) ?? []).length, 0);
    const foreignOffer = await offer(foreignHeader, coordinate.taskId, 500, "WALKER");
    assert.equal(foreignOffer.status, 404);
    check("coordinate matching and country isolation stay in place");

    const race = await openTask(customerHeader);
    const raceOfferA = await offer(walkerHeader, race.taskId, 500, "WALKER");
    const raceOfferB = await offer(walker2Header, race.taskId, 500, "WALKER");
    assert.equal(raceOfferA.status, 201, JSON.stringify(raceOfferA.body));
    assert.equal(raceOfferB.status, 201, JSON.stringify(raceOfferB.body));
    const raceIdA = String((raceOfferA.body?.offer as Json).id);
    const raceIdB = String((raceOfferB.body?.offer as Json).id);
    const [raceA, raceB] = await Promise.all([
      accept(customerHeader, race.taskId, raceIdA, 500, "WALKER"),
      accept(customerHeader, race.taskId, raceIdB, 500, "WALKER")
    ]);
    const raceStatuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(raceStatuses, [200, 409]);
    const raceRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: race.taskId } });
    assert.ok(raceRow.acceptedHelperId === walker.id || raceRow.acceptedHelperId === walker2.id);
    assert.equal(raceRow.confirmedPriceCents, 500);
    const winnerHeader = raceRow.acceptedHelperId === walker.id ? walkerHeader : walker2Header;
    const freeHeader = raceRow.acceptedHelperId === walker.id ? walker2Header : walkerHeader;
    const stale = await accept(customerHeader, race.taskId, raceIdA, 700, "WALKER");
    assert.equal(stale.status, 409);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: race.taskId } })).confirmedPriceCents, 500);
    check("concurrent offer acceptance assigns one Bigie and keeps the accepted price");

    async function finishWithPins(taskId: string, header: Record<string, string>, secrets: Json) {
      const picked = await call(`/v1/bigie/tasks/${taskId}/pickup-pin`, {
        method: "POST",
        headers: header,
        body: JSON.stringify({ pin: secrets.pickupPin })
      });
      assert.equal(picked.status, 200, JSON.stringify(picked.body));
      const delivered = await call(`/v1/bigie/tasks/${taskId}/delivery-pin`, {
        method: "POST",
        headers: header,
        body: JSON.stringify({ pin: secrets.deliveryPin })
      });
      assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
      const done = await call(`/v1/bigie/tasks/${taskId}/confirm-completion`, {
        method: "POST",
        headers: customerHeader,
        body: "{}"
      });
      assert.equal(done.status, 200, JSON.stringify(done.body));
    }

    const manual = await openTask(customerHeader, {
      location: { label: "Mbare musika stall", line: "Mbare musika stall", city: "Harare", country: "ZW" },
      destination: { label: "Mabelreign shops", line: "Mabelreign shops", city: "Harare", country: "ZW" }
    });
    assert.equal(manual.confirmed.status, 200, JSON.stringify(manual.confirmed.body));
    const manualRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: manual.taskId } });
    assert.equal(manualRow.locationLat, null);
    assert.equal(manualRow.destinationLat, null);
    assert.equal(manualRow.serviceability, "MANUAL");
    const manualOnBoard = await call("/v1/bigie/helpers/jobs?limit=50", { headers: freeHeader });
    assert.equal(((manualOnBoard.body?.jobs as Json[]) ?? []).some((job) => job.id === manual.taskId), false);
    const manualList = await call("/v1/bigie/helpers/jobs?limit=50&coverage=manual", { headers: freeHeader });
    assert.equal(((manualList.body?.jobs as Json[]) ?? []).some((job) => job.id === manual.taskId), true);
    const missingCover = await offer(freeHeader, manual.taskId, 500, "WALKER");
    assert.equal(missingCover.status, 409);
    assert.equal(missingCover.body?.code, "COVERAGE_CONFIRMATION_REQUIRED");
    const covered = await offer(freeHeader, manual.taskId, 500, "WALKER", { coverageConfirmed: true });
    assert.equal(covered.status, 201, JSON.stringify(covered.body));
    const manualAccepted = await accept(customerHeader, manual.taskId, String((covered.body?.offer as Json).id), 500, "WALKER");
    assert.equal(manualAccepted.status, 200, JSON.stringify(manualAccepted.body));
    const manualAfter = await prisma.bigieTask.findUniqueOrThrow({ where: { id: manual.taskId } });
    assert.equal(manualAfter.locationLat, null);
    assert.equal(manualAfter.confirmedPriceCents, 500);
    const manualCancel = await call(`/v1/bigie/tasks/${manual.taskId}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Coverage check finished" })
    });
    assert.equal(manualCancel.status, 200, JSON.stringify(manualCancel.body));
    check("a manual address is serviceable only after the Bigie confirms coverage");

    const intercity = await openTask(customerHeader, {
      location: { label: "Harare pickup", city: "Harare", country: "ZW", lat: -17.8292, lng: 31.0522 },
      destination: { label: "Norton drop", city: "Norton", country: "ZW", lat: -17.8292, lng: 31.07 }
    });
    assert.equal(intercity.confirmed.status, 200, JSON.stringify(intercity.confirmed.body));
    const walkerIntercity = await offer(freeHeader, intercity.taskId, 800, "WALKER", { kind: "COUNTER" });
    assert.equal(walkerIntercity.status, 409);
    assert.equal(walkerIntercity.body?.code, "WALKING_NOT_SUITABLE");
    const carIntercity = await offer(carHeader, intercity.taskId, 800, "CAR", { kind: "COUNTER", selectedVehicleId: carVehicle.id });
    assert.equal(carIntercity.status, 201, JSON.stringify(carIntercity.body));
    const carAccepted = await accept(
      customerHeader,
      intercity.taskId,
      String((carIntercity.body?.offer as Json).id),
      800,
      "CAR"
    );
    assert.equal(carAccepted.status, 200, JSON.stringify(carAccepted.body));
    assert.equal((carAccepted.body?.task as Json).confirmedPriceCents, 800);
    check("a direct intercity request can be fulfilled by an eligible vehicle, not by walking");

    const heavy = await openTask(customerHeader, { weightBand: "HEAVY", parcelSize: "MEDIUM" });
    const heavyWalker = await offer(winnerHeader, heavy.taskId, 500, "WALKER");
    assert.notEqual(heavyWalker.status, 201);
    check("walking is not eligible for a heavy parcel");

    const tomorrow = new Date(Date.now() + 26 * 60 * 60 * 1000);
    const tomorrowEnd = new Date(tomorrow.getTime() + 2 * 60 * 60 * 1000);
    const scheduled = await openTask(customerHeader, {
      timingMode: "SCHEDULED",
      scheduledStart: tomorrow.toISOString(),
      scheduledEnd: tomorrowEnd.toISOString(),
      preferredTime: "Scheduled pickup"
    });
    assert.equal(scheduled.confirmed.status, 200, JSON.stringify(scheduled.confirmed.body));
    assert.equal((scheduled.confirmed.body?.task as Json).timingMode, "SCHEDULED");
    const expired = await openTask(customerHeader, {
      timingMode: "SCHEDULED",
      scheduledStart: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      scheduledEnd: new Date(Date.now() - 30 * 60 * 1000).toISOString(),
      preferredTime: "Already passed"
    });
    assert.equal(expired.confirmed.status, 400);
    assert.equal(expired.confirmed.body?.code, "SCHEDULE_INVALID");
    const backwards = await openTask(customerHeader, {
      timingMode: "SCHEDULED",
      scheduledStart: tomorrowEnd.toISOString(),
      scheduledEnd: tomorrow.toISOString(),
      preferredTime: "Backwards"
    });
    assert.equal(backwards.confirmed.status, 400);
    const scheduledOffer = await offer(winnerHeader, scheduled.taskId, 500, "WALKER");
    assert.equal(scheduledOffer.status, 201, JSON.stringify(scheduledOffer.body));
    const scheduledAccept = await accept(customerHeader, scheduled.taskId, String((scheduledOffer.body?.offer as Json).id), 500, "WALKER");
    assert.equal(scheduledAccept.status, 200, JSON.stringify(scheduledAccept.body));
    const overlap = await openTask(customerHeader, {
      timingMode: "SCHEDULED",
      scheduledStart: new Date(tomorrow.getTime() + 30 * 60 * 1000).toISOString(),
      scheduledEnd: new Date(tomorrowEnd.getTime() + 30 * 60 * 1000).toISOString(),
      preferredTime: "Overlapping window"
    });
    const overlapOffer = await offer(winnerHeader, overlap.taskId, 500, "WALKER");
    assert.equal(overlapOffer.status, 201);
    const overlapAccept = await accept(customerHeader, overlap.taskId, String((overlapOffer.body?.offer as Json).id), 500, "WALKER");
    assert.equal(overlapAccept.status, 409);
    assert.equal(overlapAccept.body?.code, "SCHEDULE_CONFLICT");
    const immediateWhileScheduled = await openTask(customerHeader);
    const immediateOffer = await offer(winnerHeader, immediateWhileScheduled.taskId, 500, "WALKER");
    const immediateAccept = await accept(
      customerHeader,
      immediateWhileScheduled.taskId,
      String((immediateOffer.body?.offer as Json).id),
      500,
      "WALKER"
    );
    assert.equal(immediateAccept.status, 409);
    assert.equal(immediateAccept.body?.code, "NO_BIGIE_AVAILABLE");
    check("a future scheduled delivery does not take immediate availability, and overlapping windows conflict");

    const counterTask = await openTask(customerHeader);
    const counter = await offer(freeHeader, counterTask.taskId, 900, "WALKER", { kind: "COUNTER" });
    assert.equal(counter.status, 201);
    assert.equal((counter.body?.offer as Json).kind, "COUNTER");
    const counterAccept = await accept(customerHeader, counterTask.taskId, String((counter.body?.offer as Json).id), 900, "WALKER");
    assert.equal(counterAccept.status, 200);
    assert.equal((counterAccept.body?.task as Json).confirmedPriceCents, 900);
    const priceEdit = await call(`/v1/bigie/tasks/${counterTask.taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 100 })
    });
    assert.equal(priceEdit.status, 409);
    await finishWithPins(counterTask.taskId, freeHeader, counterTask.confirmed.body?.secrets as Json);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: counterTask.taskId } })).confirmedPriceCents, 900);
    check("a Bigie counteroffer can be accepted and the agreed price stays fixed");

    const pinOffer = await offer(freeHeader, coordinate.taskId, 500, "WALKER");
    assert.equal(pinOffer.status, 201, JSON.stringify(pinOffer.body));
    const pinAccept = await accept(customerHeader, coordinate.taskId, String((pinOffer.body?.offer as Json).id), 500, "WALKER");
    assert.equal(pinAccept.status, 200, JSON.stringify(pinAccept.body));
    const helperRead = await call(`/v1/bigie/helpers/jobs/${coordinate.taskId}`, { headers: freeHeader });
    assert.equal(helperRead.body?.secrets, undefined);
    assert.equal(recordLeaksPin(helperRead.body?.job ?? helperRead.body?.task, String(secrets.pickupPin)), false);
    assert.equal(recordLeaksPin(helperRead.body?.job ?? helperRead.body?.task, String(secrets.deliveryPin)), false);
    const customerPin = await call(`/v1/bigie/tasks/${coordinate.taskId}/pickup-pin`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ pin: secrets.pickupPin })
    });
    assert.equal(customerPin.status, 404);
    const otherPin = await call(`/v1/bigie/tasks/${coordinate.taskId}/pickup-pin`, {
      method: "POST",
      headers: winnerHeader,
      body: JSON.stringify({ pin: secrets.pickupPin })
    });
    assert.equal(otherPin.status, 404);
    const startWithout = await call(`/v1/bigie/tasks/${coordinate.taskId}/start`, { method: "POST", headers: freeHeader, body: "{}" });
    assert.equal(startWithout.status, 409);
    assert.equal(startWithout.body?.code, "PICKUP_PIN_REQUIRED");
    const badPin = await call(`/v1/bigie/tasks/${coordinate.taskId}/pickup-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: "0000" })
    });
    assert.equal(badPin.status, 400);
    assert.equal(badPin.body?.code, "PICKUP_PIN_INVALID");
    const pickupOk = await call(`/v1/bigie/tasks/${coordinate.taskId}/pickup-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: secrets.pickupPin })
    });
    assert.equal(pickupOk.status, 200, JSON.stringify(pickupOk.body));
    assert.equal((pickupOk.body?.task as Json).status, "IN_PROGRESS");
    const pickupAgain = await call(`/v1/bigie/tasks/${coordinate.taskId}/pickup-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: secrets.pickupPin })
    });
    assert.equal(pickupAgain.status, 200);
    assert.equal((pickupAgain.body?.task as Json).status, "IN_PROGRESS");
    const earlyComplete = await call(`/v1/bigie/tasks/${coordinate.taskId}/confirm-completion`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(earlyComplete.status, 409);
    const deliveryTooSoon = await call(`/v1/bigie/tasks/${coordinate.taskId}/delivery-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: secrets.pickupPin })
    });
    assert.notEqual(deliveryTooSoon.status, 200);
    const deliveryOk = await call(`/v1/bigie/tasks/${coordinate.taskId}/delivery-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: secrets.deliveryPin })
    });
    assert.equal(deliveryOk.status, 200, JSON.stringify(deliveryOk.body));
    assert.equal((deliveryOk.body?.task as Json).status, "AWAITING_CUSTOMER_CONFIRMATION");
    const deliveryAgain = await call(`/v1/bigie/tasks/${coordinate.taskId}/delivery-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: secrets.deliveryPin })
    });
    assert.equal(deliveryAgain.status, 200);
    const completed = await call(`/v1/bigie/tasks/${coordinate.taskId}/confirm-completion`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    assert.equal((completed.body?.task as Json).status, "COMPLETED");
    assert.equal((completed.body?.task as Json).confirmedPriceCents, 500);
    check("pickup and delivery codes are separate, private, and required before completion");

    const lockTask = await openTask(customerHeader);
    const lockOffer = await offer(freeHeader, lockTask.taskId, 500, "WALKER");
    if (lockOffer.status === 201) {
      const lockAccept = await accept(customerHeader, lockTask.taskId, String((lockOffer.body?.offer as Json).id), 500, "WALKER");
      assert.equal(lockAccept.status, 200, JSON.stringify(lockAccept.body));
      const lockSecrets = lockTask.confirmed.body?.secrets as Json;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const failed = await call(`/v1/bigie/tasks/${lockTask.taskId}/pickup-pin`, {
          method: "POST",
          headers: freeHeader,
          body: JSON.stringify({ pin: "9999" })
        });
        assert.equal(failed.status, 400);
      }
      const locked = await call(`/v1/bigie/tasks/${lockTask.taskId}/pickup-pin`, {
        method: "POST",
        headers: freeHeader,
        body: JSON.stringify({ pin: "9999" })
      });
      assert.equal(locked.status, 429);
      assert.equal(locked.body?.code, "PICKUP_PIN_LOCKED");
      const lockedCorrect = await call(`/v1/bigie/tasks/${lockTask.taskId}/pickup-pin`, {
        method: "POST",
        headers: freeHeader,
        body: JSON.stringify({ pin: lockSecrets.pickupPin })
      });
      assert.equal(lockedCorrect.status, 429);
      const lockCancel = await call(`/v1/bigie/tasks/${lockTask.taskId}/cancel`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ reason: "Lock check finished" })
      });
      assert.equal(lockCancel.status, 200, JSON.stringify(lockCancel.body));
      check("invalid pickup codes are rate limited");
    } else {
      assert.fail(JSON.stringify(lockOffer.body));
    }

    const cancelTask = await openTask(customerHeader);
    const cancelled = await call(`/v1/bigie/tasks/${cancelTask.taskId}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "No longer needed" })
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal((cancelled.body?.task as Json).status, "CANCELLED");
    const disputeTask = await openTask(customerHeader);
    const disputeOffer = await offer(freeHeader, disputeTask.taskId, 500, "WALKER");
    assert.equal(disputeOffer.status, 201, JSON.stringify(disputeOffer.body));
    const disputeAccept = await accept(customerHeader, disputeTask.taskId, String((disputeOffer.body?.offer as Json).id), 500, "WALKER");
    assert.equal(disputeAccept.status, 200, JSON.stringify(disputeAccept.body));
    const disputeSecrets = disputeTask.confirmed.body?.secrets as Json;
    const disputePickup = await call(`/v1/bigie/tasks/${disputeTask.taskId}/pickup-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: disputeSecrets.pickupPin })
    });
    assert.equal(disputePickup.status, 200, JSON.stringify(disputePickup.body));
    const disputeDelivery = await call(`/v1/bigie/tasks/${disputeTask.taskId}/delivery-pin`, {
      method: "POST",
      headers: freeHeader,
      body: JSON.stringify({ pin: disputeSecrets.deliveryPin })
    });
    assert.equal(disputeDelivery.status, 200, JSON.stringify(disputeDelivery.body));
    const disagreed = await call(`/v1/bigie/tasks/${disputeTask.taskId}/completion-disagreement`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: "The parcel was not the one I sent." })
    });
    assert.equal(disagreed.status, 200, JSON.stringify(disagreed.body));
    assert.equal((disagreed.body?.task as Json).status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal((disagreed.body?.supportReview as Json).reason, "COMPLETION_DISAGREEMENT");
    check("cancellation and a completion disagreement stay on the existing review path");

    const legacy = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: nextKey(),
        status: "OFFER_ACCEPTED",
        category: "ERRAND",
        description: "Historical errand that must stay an errand.",
        preferredTime: "As soon as possible",
        locationLabel: "Historical lane",
        locationCity: "Harare",
        locationCountry: "ZW",
        locationLat: pickup.lat,
        locationLng: pickup.lng,
        customerOfferCents: 1800,
        confirmedPriceCents: 1800,
        acceptedHelperId: walker.id,
        confirmedAt: new Date()
      }
    });
    const legacyOffer = await prisma.bigieOffer.create({
      data: { taskId: legacy.id, helperId: walker.id, amountCents: 1800, currency: "usd", status: "CONFIRMED" }
    });
    await prisma.bigieTask.update({ where: { id: legacy.id }, data: { acceptedOfferId: legacyOffer.id } });
    const legacyStart = await call(`/v1/bigie/tasks/${legacy.id}/start`, { method: "POST", headers: walkerHeader, body: "{}" });
    const legacyFinish = await call(`/v1/bigie/tasks/${legacy.id}/finish`, { method: "POST", headers: walkerHeader, body: "{}" });
    const legacyComplete = await call(`/v1/bigie/tasks/${legacy.id}/confirm-completion`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(legacyStart.status, 200, JSON.stringify(legacyStart.body));
    assert.equal(legacyFinish.status, 200, JSON.stringify(legacyFinish.body));
    assert.equal(legacyComplete.status, 200, JSON.stringify(legacyComplete.body));
    const legacyRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.equal(legacyRow.status, "COMPLETED");
    assert.equal(legacyRow.category, "ERRAND");
    assert.equal(legacyRow.pickupPin, null);
    check("a historical accepted errand still completes without a new code");

    const rolesAfter = await prisma.user.findUniqueOrThrow({ where: { id: walker.id }, select: { roles: true } });
    assert.deepEqual(rolesAfter.roles, rolesBefore.roles);
    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.gig.count(), gigsBefore);
    check("the lifecycle does not switch roles or create commerce, payment, or gig rows");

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
    delete process.env.DELIVERY_PIN_MAX_ATTEMPTS;
    const { prisma } = await import("../src/config/prisma.js");
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (ids.length) {
      await prisma.bigieOffer.deleteMany({ where: { OR: [{ helperId: { in: ids } }, { task: { customerId: { in: ids } } }] } }).catch(() => undefined);
      await prisma.bigieSupportReview.deleteMany({ where: { task: { customerId: { in: ids } } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { acceptedHelperId: { in: ids } }] } }).catch(() => undefined);
      await prisma.bigieTransportDocument.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTransportVehicle.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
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
