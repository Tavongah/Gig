/**
 * Hybrid transport and nationwide Bigie coverage.
 * Bicycle and bus/kombi need no vehicle. Motorized methods stay off.
 * Walking stays at 3 km. A suitable Bigie at the pickup can cover Harare to Bulawayo.
 * Run: npx tsx scripts/test-bigie-hybrid-transport.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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
const harare = { lat: -17.8292, lng: 31.0522 };
const bulawayo = { lat: -20.15, lng: 28.58 };

function body(extra: Record<string, unknown> = {}) {
  return {
    category: "PICKUP",
    handoff: true,
    description: "Collect a sealed parcel from the counter for Tendai.",
    publicDescription: "Collect a sealed parcel.",
    preferredTime: "As soon as possible",
    location: { label: "Harare pickup", city: "Harare", country: "ZW", lat: harare.lat, lng: harare.lng },
    destination: { label: "Nearby drop", city: "Harare", country: "ZW", lat: harare.lat + 0.008, lng: harare.lng },
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    recommendTransport: true,
    customerOfferCents: 1200,
    ...extra
  };
}

async function main() {
  process.env.BIGIE_ENABLED = "true";
  process.env.BIGIE_MOTORIZED_ENABLED = "false";
  const cash = readFileSync(resolve(here, "../src/modules/bigie/cash-delivery.service.ts"), "utf8");
  assert.ok(cash.includes("CASH_TO_ASSIGNED_BIGIE"));
  assert.ok(cash.includes('dutsReceivedMinor" = 0') || cash.includes("dutsReceivedMinor"));
  assert.ok(cash.includes("dutsReceivedMinor: 0"));
  assert.ok(cash.includes("receivedByDuts: false"));
  check("cash confirmation stays with the Bigie and commission is not collected revenue");

  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");
  const { operationalMethods } = await import("../src/modules/bigie/eligibility.service.js");

  let server: Server | undefined;
  const emails = [
    "hybrid-transport-customer@example.com",
    "hybrid-transport-rider@example.com",
    "hybrid-transport-walker@example.com",
    "hybrid-transport-far@example.com"
  ];
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  async function removeFixtures() {
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (!ids.length) return;
    await prisma.bigieTask.deleteMany({
      where: { OR: [{ customerId: { in: ids } }, { acceptedHelperId: { in: ids } }] }
    });
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: ids } } });
    await prisma.workerProfile.deleteMany({ where: { userId: { in: ids } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: ids } } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
  }
  let key = 0;
  function nextKey() {
    key += 1;
    return `hybrid-transport-${Date.now()}-${key}`;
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

    await removeFixtures();
    const ordersBefore = await prisma.commerceOrder.count();

    async function helperUser(email: string, name: string, point: { lat: number; lng: number }) {
      return prisma.user.create({
        data: {
          email,
          fullName: name,
          roles: ["WORKER"],
          defaultRole: "WORKER",
          accountStatus: "ACTIVE",
          country: "ZW",
          helperProfile: {
            create: {
              status: "APPROVED",
              identityVerifiedAt: new Date(),
              dateOfBirth: new Date("1990-01-01T00:00:00.000Z")
            }
          },
          workerProfile: {
            create: {
              bio: "hybrid cover",
              availabilityStatus: "AVAILABLE",
              currentLatitude: point.lat,
              currentLongitude: point.lng,
              locationUpdatedAt: new Date()
            }
          }
        }
      });
    }

    const customer = await prisma.user.create({
      data: {
        email: emails[0]!,
        fullName: "Hybrid Customer",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "ZW"
      }
    });
    const rider = await helperUser(emails[1]!, "Hybrid Rider", harare);
    const walker = await helperUser(emails[2]!, "Hybrid Walker", harare);
    const far = await helperUser(emails[3]!, "Hybrid Far", bulawayo);
    const walkerProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: walker.id } });
    const historical = await prisma.bigieTransportProfile.create({
      data: { helperProfileId: walkerProfile.id, userId: walker.id, method: "WALKER", status: "APPROVED" }
    });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, rider.id, walker.id, far.id].join(",");
    const customerHeader = authHeader(customer.id);
    const riderHeader = authHeader(rider.id, ["WORKER"]);
    const walkerHeader = authHeader(walker.id, ["WORKER"]);
    const farHeader = authHeader(far.id, ["WORKER"]);

    async function apply(header: Record<string, string>, method: string) {
      return call("/v1/bigie/helpers/transport", {
        method: "POST",
        headers: header,
        body: JSON.stringify({ method })
      });
    }

    const bicycleApply = await apply(riderHeader, "BICYCLE");
    assert.equal(bicycleApply.status, 201, JSON.stringify(bicycleApply.body));
    assert.equal((bicycleApply.body?.profile as Json).status, "PENDING");
    const busApply = await apply(riderHeader, "BUS");
    assert.equal(busApply.status, 201, JSON.stringify(busApply.body));
    assert.equal((busApply.body?.profile as Json).status, "PENDING");
    const vanApply = await apply(riderHeader, "VAN");
    assert.equal(vanApply.status, 403);
    assert.equal(vanApply.body?.code, "MOTORIZED_DISABLED");
    const trainApply = await apply(riderHeader, "TRAIN");
    assert.equal(trainApply.status, 422);
    const airApply = await apply(riderHeader, "AIR");
    assert.equal(airApply.status, 422);
    assert.equal(await prisma.bigieTransportVehicle.count({ where: { userId: rider.id } }), 0);
    check("bicycle and bus can be requested without a vehicle, and unapproved methods stay off");

    async function openTask(extra: Record<string, unknown> = {}) {
      const created = await call("/v1/bigie/drafts", {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ idempotencyKey: nextKey() })
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const taskId = String((created.body?.task as Json).id);
      const patched = await call(`/v1/bigie/tasks/${taskId}`, {
        method: "PATCH",
        headers: customerHeader,
        body: JSON.stringify(body(extra))
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
      return { taskId, confirmed };
    }

    const walkable = await openTask();
    assert.equal(walkable.confirmed.status, 200, JSON.stringify(walkable.confirmed.body));
    const tooFarOnFoot = await openTask({
      destination: { label: "Further Harare drop", city: "Harare", country: "ZW", lat: harare.lat + 0.05, lng: harare.lng }
    });
    assert.equal(tooFarOnFoot.confirmed.status, 409);
    assert.equal(tooFarOnFoot.confirmed.body?.code, "NO_BIGIE_AVAILABLE");
    const beforeApproval = await openTask({
      destination: { label: "Bulawayo drop", city: "Bulawayo", country: "ZW", lat: bulawayo.lat, lng: bulawayo.lng }
    });
    assert.equal(beforeApproval.confirmed.status, 409);
    assert.equal(beforeApproval.confirmed.body?.code, "NO_BIGIE_AVAILABLE");
    check("walking stays inside 3 km and an unapproved bicycle cannot cover Harare to Bulawayo");

    await prisma.bigieTransportProfile.updateMany({
      where: { userId: rider.id, method: { in: ["BICYCLE", "BUS"] } },
      data: { status: "APPROVED" }
    });
    const farProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: far.id } });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: farProfile.id, userId: far.id, method: "BICYCLE", status: "APPROVED" }
    });
    const methods = await operationalMethods(rider.id);
    assert.ok(methods.includes("BICYCLE"));
    assert.ok(methods.includes("BUS"));
    assert.equal(methods.includes("VAN"), false);
    assert.equal(methods.includes("TRUCK"), false);
    const stillWalker = await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: historical.id } });
    assert.equal(stillWalker.method, "WALKER");
    assert.equal(stillWalker.status, "APPROVED");
    check("approved bicycle and bus are operational without a vehicle, and the walker record is unchanged");

    const intercity = await openTask({
      customerOfferCents: 1200,
      destination: { label: "Bulawayo drop", city: "Bulawayo", country: "ZW", lat: bulawayo.lat, lng: bulawayo.lng }
    });
    assert.equal(intercity.confirmed.status, 200, JSON.stringify(intercity.confirmed.body));
    const localJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: riderHeader });
    assert.equal(localJobs.status, 200, JSON.stringify(localJobs.body));
    assert.equal(((localJobs.body?.jobs as Json[]) ?? []).some((job) => job.id === walkable.taskId), true);
    const nearJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: riderHeader });
    assert.equal(nearJobs.status, 200, JSON.stringify(nearJobs.body));
    assert.equal(((nearJobs.body?.jobs as Json[]) ?? []).some((job) => job.id === intercity.taskId), true);
    const farJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: farHeader });
    assert.equal(farJobs.status, 200, JSON.stringify(farJobs.body));
    assert.equal(((farJobs.body?.jobs as Json[]) ?? []).some((job) => job.id === intercity.taskId), false);
    const walkerIntercity = await call(`/v1/bigie/tasks/${intercity.taskId}/offers`, {
      method: "POST",
      headers: walkerHeader,
      body: JSON.stringify({ amountCents: 1200, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(walkerIntercity.status, 409);
    assert.equal(walkerIntercity.body?.code, "WALKING_NOT_SUITABLE");
    const choose = await call(`/v1/bigie/tasks/${intercity.taskId}/offers`, {
      method: "POST",
      headers: riderHeader,
      body: JSON.stringify({ amountCents: 1200, currency: "usd", kind: "MATCH" })
    });
    assert.equal(choose.status, 409);
    assert.equal(choose.body?.code, "TRANSPORT_METHOD_REQUIRED");
    const busOffer = await call(`/v1/bigie/tasks/${intercity.taskId}/offers`, {
      method: "POST",
      headers: riderHeader,
      body: JSON.stringify({ amountCents: 1200, currency: "usd", transportMethod: "BUS", kind: "MATCH" })
    });
    assert.equal(busOffer.status, 201, JSON.stringify(busOffer.body));
    const accepted = await call(`/v1/bigie/tasks/${intercity.taskId}/offers/${String((busOffer.body?.offer as Json).id)}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        offerId: String((busOffer.body?.offer as Json).id),
        amountCents: 1200,
        currency: "usd",
        expectedRevision: 1,
        transportMethod: "BUS"
      })
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal((accepted.body?.task as Json).confirmedPriceCents, 1200);
    const priceEdit = await call(`/v1/bigie/tasks/${intercity.taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 100 })
    });
    assert.equal(priceEdit.status, 409);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: intercity.taskId } })).confirmedPriceCents, 1200);
    const cancelled = await call(`/v1/bigie/tasks/${intercity.taskId}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Coverage check finished" })
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    check("a bus at the Harare pickup can cover Bulawayo, and the accepted price stays fixed");

    const counterTask = await openTask({ customerOfferCents: 1200 });
    assert.equal(counterTask.confirmed.status, 200, JSON.stringify(counterTask.confirmed.body));
    const counter = await call(`/v1/bigie/tasks/${counterTask.taskId}/offers`, {
      method: "POST",
      headers: riderHeader,
      body: JSON.stringify({ amountCents: 1500, currency: "usd", transportMethod: "BICYCLE", kind: "COUNTER" })
    });
    assert.equal(counter.status, 201, JSON.stringify(counter.body));
    assert.equal((counter.body?.offer as Json).kind, "COUNTER");
    const counterAccept = await call(
      `/v1/bigie/tasks/${counterTask.taskId}/offers/${String((counter.body?.offer as Json).id)}/accept`,
      {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({
          offerId: String((counter.body?.offer as Json).id),
          amountCents: 1500,
          currency: "usd",
          expectedRevision: 1,
          transportMethod: "BICYCLE"
        })
      }
    );
    assert.equal(counterAccept.status, 200, JSON.stringify(counterAccept.body));
    assert.equal((counterAccept.body?.task as Json).confirmedPriceCents, 1500);
    const counterEdit = await call(`/v1/bigie/tasks/${counterTask.taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 100 })
    });
    assert.equal(counterEdit.status, 409);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: counterTask.taskId } })).confirmedPriceCents, 1500);
    await call(`/v1/bigie/tasks/${counterTask.taskId}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Price check finished" })
    });
    check("a customer price can be countered and the accepted amount does not change");

    const manual = await openTask({
      location: { label: "Mbare musika stall", line: "Mbare musika stall", city: "Harare", country: "ZW" },
      destination: { label: "Mabelreign shops", line: "Mabelreign shops", city: "Harare", country: "ZW" }
    });
    assert.equal(manual.confirmed.status, 200, JSON.stringify(manual.confirmed.body));
    const manualRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: manual.taskId } });
    assert.equal(manualRow.locationLat, null);
    assert.equal(manualRow.destinationLat, null);
    assert.equal(manualRow.serviceability, "MANUAL");
    const missingCover = await call(`/v1/bigie/tasks/${manual.taskId}/offers`, {
      method: "POST",
      headers: riderHeader,
      body: JSON.stringify({ amountCents: 1200, currency: "usd", transportMethod: "BICYCLE", kind: "MATCH" })
    });
    assert.equal(missingCover.status, 409);
    assert.equal(missingCover.body?.code, "COVERAGE_CONFIRMATION_REQUIRED");
    const covered = await call(`/v1/bigie/tasks/${manual.taskId}/offers`, {
      method: "POST",
      headers: riderHeader,
      body: JSON.stringify({
        amountCents: 1200,
        currency: "usd",
        transportMethod: "BICYCLE",
        kind: "MATCH",
        coverageConfirmed: true
      })
    });
    assert.equal(covered.status, 201, JSON.stringify(covered.body));
    const afterManual = await prisma.bigieTask.findUniqueOrThrow({ where: { id: manual.taskId } });
    assert.equal(afterManual.locationLat, null);
    check("a manual address stays without fabricated coordinates until the Bigie confirms coverage");

    const markets = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal(markets.status, 200);
    const availability = markets.body?.serviceAvailability as Json;
    assert.equal(availability.buyAndDeliverRequests, false);
    assert.equal(availability.publishedTripPayment, false);
    assert.equal(availability.electronicBigiePayment, true);
    assert.equal(availability.internationalSendAndDeliver, false);
    assert.equal(availability.internationalBuyAndDeliver, false);
    assert.equal(availability.internationalPublishedTrips, false);
    assert.equal(markets.body?.internationalBookingAvailable, false);
    const catalog = await call("/v1/commerce/public-config");
    assert.equal(catalog.status, 200);
    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    check("Coming Soon flags stay off and the marketplace is unchanged");

    console.log(`hybrid transport checks ${passed.length}`);
  } finally {
    process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    await removeFixtures();
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
