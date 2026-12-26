/**
 * Bigie Stage F transport profiles, suitability, and offer snapshots.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Synthetic users only. No paid orders, resets, or reseeds.
 *
 * Run: npx tsx scripts/test-bigie-stage-f.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import {
  applyBigieInput,
  bigieSuitableTransportMethods,
  bigieTransportFits,
  createBigieConversation,
  detectBigieRefusal
} from "@gigflow/shared";

if (!process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY) {
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
}

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const schema = readFileSync(resolve(here, "../prisma/schema.prisma"), "utf8");
const migration = readFileSync(resolve(here, "../prisma/migrations/20261208180000_bigie_transport/migration.sql"), "utf8");
const transportSource = readFileSync(resolve(here, "../src/modules/bigie/transport.service.ts"), "utf8");
const offerModel = schema.slice(schema.indexOf("model BigieOffer {"), schema.indexOf("enum HelperStatus"));
assert.equal(offerModel.includes("customerOfferCents"), false);
assert.equal(offerModel.includes("amountCents"), true);
assert.equal(/drop\s+index/i.test(migration), false);
assert.equal(transportSource.includes("WorkerProfile"), false);
assert.equal(transportSource.includes("deliveryEligible"), false);
assert.equal(transportSource.includes("accountStatus"), false);
assert.equal(transportSource.includes("prisma.user.update"), false);
assert.equal(transportSource.includes("VERIFIED"), false);
check("transport code does not price, drop indexes, verify documents, or write courier fields");

const fit = { parcelSize: "SMALL" as const, sizeDeclared: true, weightBand: "LIGHT" as const, itemCategory: "PACKAGE" };
assert.equal(bigieTransportFits({ ...fit, method: "WALKER" }), true);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "MEDIUM", method: "WALKER" }), false);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "LARGE", method: "WALKER" }), false);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "BULKY", method: "WALKER" }), false);
assert.equal(bigieTransportFits({ ...fit, weightBand: "UNKNOWN", method: "WALKER" }), false);
assert.equal(bigieTransportFits({ ...fit, parcelSize: null, sizeDeclared: true, method: "WALKER" }), false);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "MEDIUM", method: "MOTORBIKE" }), true);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "BULKY", method: "MOTORBIKE" }), false);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "LARGE", method: "CAR" }), true);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "BULKY", method: "CAR" }), false);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "LARGE", method: "TRICYCLE" }), true);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "BULKY", itemCategory: "FURNITURE", method: "TRICYCLE" }), false);
assert.equal(bigieTransportFits({ ...fit, parcelSize: "BULKY", method: "BAKKIE" }), true);
assert.deepEqual(bigieSuitableTransportMethods({ parcelSize: null, sizeDeclared: true, weightBand: "LIGHT", itemCategory: "PACKAGE" }), [
  "BAKKIE",
  "VAN",
  "TRUCK"
]);
assert.equal(detectBigieRefusal("Please drive me to town")?.code, "VEHICLE");
assert.equal(detectBigieRefusal("I need a ride to the airport")?.code, "VEHICLE");
assert.equal(detectBigieRefusal("Collect a sealed parcel from the counter.") ?? null, null);
let passenger = createBigieConversation();
passenger = applyBigieInput(passenger, { optionKey: "PICKUP" }).conversation;
const refusedRide = applyBigieInput(passenger, { text: "Drive me to the shops this afternoon please" });
assert.equal(refusedRide.accepted, false);
assert.equal(refusedRide.persist, null);
check("suitability fails closed and passenger text is refused before a task exists");

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { bigieAdminRouter } = await import("../src/modules/bigie/bigie-admin.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");

  let server: Server | undefined;
  const emails = [
    "bigie-stage-f-customer@example.com",
    "bigie-stage-f-helper@example.com",
    "bigie-stage-f-walker@example.com",
    "bigie-stage-f-admin@example.com",
    "bigie-stage-f-admin-b@example.com",
    "bigie-stage-f-self@example.com",
    "bigie-stage-f-worker@example.com",
    "bigie-stage-f-outsider@example.com"
  ];
  const previous = { BIGIE_ENABLED: process.env.BIGIE_ENABLED, BIGIE_PILOT_USER_IDS: process.env.BIGIE_PILOT_USER_IDS };

  try {
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    assert.ok(migrations.some((row) => row.migration_name === "20261208180000_bigie_transport"));
    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname::text AS indexname FROM pg_indexes
      WHERE indexname IN ('BigieOffer_one_confirmed_per_task', 'BigieSupportReview_one_open_per_task_reason')
    `;
    assert.equal(indexes.length, 2);
    check("transport migration is on duts_gig_dev and the existing partial indexes remain");

    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin/bigie", bigieAdminRouter);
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
      return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
    }

    function authHeader(userId: string, roles: string[], defaultRole = roles[0] ?? "CLIENT") {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    delete process.env.BIGIE_ENABLED;
    const hidden = await call("/v1/bigie/helpers/transport", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "WALKER" })
    });
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "FEATURE_DISABLED");
    const hiddenAdmin = await call("/v1/admin/bigie/transport");
    assert.equal(hiddenAdmin.status, 404);
    assert.equal(hiddenAdmin.body?.code, "FEATURE_DISABLED");
    check("master flag off hides transport routes");

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Stage F Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const pin = { latitude: -17.804, longitude: 31.036 };
    const helper = await prisma.user.create({
      data: {
        email: emails[1]!,
        fullName: "Stage F Helper",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        latitude: pin.latitude,
        longitude: pin.longitude
      }
    });
    const walker = await prisma.user.create({
      data: {
        email: emails[2]!,
        fullName: "Stage F Walker",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        latitude: pin.latitude,
        longitude: pin.longitude
      }
    });
    const admin = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Stage F Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const adminB = await prisma.user.create({
      data: { email: emails[4]!, fullName: "Stage F Admin B", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const selfAdmin = await prisma.user.create({
      data: { email: emails[5]!, fullName: "Stage F Self", roles: ["CLIENT", "ADMIN"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const worker = await prisma.user.create({
      data: { email: emails[6]!, fullName: "Stage F Worker", roles: ["WORKER"], defaultRole: "WORKER", accountStatus: "APPROVED" }
    });
    await prisma.workerProfile.create({
      data: { userId: worker.id, bio: "Stage F courier", deliveryEligible: true, transportMode: "MOTORBIKE" }
    });
    const outsider = await prisma.user.create({
      data: { email: emails[7]!, fullName: "Stage F Outsider", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });

    const helperProfile = await prisma.helperProfile.create({ data: { userId: helper.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } });
    const walkerProfile = await prisma.helperProfile.create({ data: { userId: walker.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } });
    const selfProfile = await prisma.helperProfile.create({ data: { userId: selfAdmin.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, helper.id, walker.id, selfAdmin.id].join(",");

    const customerHeader = authHeader(customer.id, ["CLIENT"]);
    const helperHeader = authHeader(helper.id, ["CLIENT"]);
    const walkerHeader = authHeader(walker.id, ["CLIENT"]);
    const adminHeader = authHeader(admin.id, ["ADMIN"], "ADMIN");
    const adminBHeader = authHeader(adminB.id, ["ADMIN"], "ADMIN");
    const selfHeader = authHeader(selfAdmin.id, ["CLIENT", "ADMIN"], "ADMIN");

    const workerCall = await call("/v1/bigie/helpers/transport", {
      method: "POST",
      headers: authHeader(worker.id, ["WORKER"], "WORKER"),
      body: JSON.stringify({ method: "CAR" })
    });
    assert.equal(workerCall.status, 403);
    const workerAfter = await prisma.user.findUniqueOrThrow({ where: { id: worker.id } });
    const courierAfter = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: worker.id } });
    assert.deepEqual(workerAfter.roles, ["WORKER"]);
    assert.equal(courierAfter.deliveryEligible, true);
    assert.equal(courierAfter.transportMode, "MOTORBIKE");
    check("a worker-only user is not granted client and courier fields stay untouched");

    const outsiderCall = await call("/v1/admin/bigie/transport", { headers: authHeader(outsider.id, ["CLIENT"]) });
    assert.equal(outsiderCall.status, 403);
    const adminList = await call("/v1/admin/bigie/transport", { headers: adminHeader });
    assert.equal(adminList.status, 200);
    check("admin transport review does not use the pilot allowlist");

    const applied = await call("/v1/bigie/helpers/transport", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "MOTORBIKE" })
    });
    assert.equal(applied.status, 201);
    const motorbike = applied.body?.profile as Json;
    assert.equal(motorbike.status, "PENDING");
    assert.equal(motorbike.licenceStatus, "NOT_SUBMITTED");
    const helperStill = await prisma.helperProfile.findUniqueOrThrow({ where: { id: helperProfile.id } });
    const helperUser = await prisma.user.findUniqueOrThrow({ where: { id: helper.id } });
    assert.equal(helperStill.status, "APPROVED");
    assert.equal(helperUser.accountStatus, "ACTIVE");
    assert.deepEqual(helperUser.roles, ["CLIENT"]);
    check("applying for a method does not approve it or change the helper account");

    const again = await call("/v1/bigie/helpers/transport", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "MOTORBIKE" })
    });
    assert.equal(again.status, 200);
    assert.equal((again.body?.profile as Json).id, motorbike.id);
    const [raceA, raceB] = await Promise.all([
      call("/v1/bigie/helpers/transport", { method: "POST", headers: walkerHeader, body: JSON.stringify({ method: "WALKER" }) }),
      call("/v1/bigie/helpers/transport", { method: "POST", headers: walkerHeader, body: JSON.stringify({ method: "WALKER" }) })
    ]);
    assert.equal(await prisma.bigieTransportProfile.count({ where: { userId: walker.id, method: "WALKER" } }), 1);
    assert.ok([raceA.status, raceB.status].every((status) => status === 200 || status === 201));
    check("a duplicate method returns the existing row, including a P2002 race");

    const walkerRow = await prisma.bigieTransportProfile.findFirstOrThrow({ where: { userId: walker.id, method: "WALKER" } });
    const approvedWalker = await call(`/v1/admin/bigie/transport/${walkerRow.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(approvedWalker.status, 200);
    const approvedBody = approvedWalker.body?.profile as Json;
    assert.equal(approvedBody.status, "APPROVED");
    assert.equal(approvedBody.licenceStatus, "NOT_SUBMITTED");
    assert.equal(approvedBody.registrationStatus, "NOT_SUBMITTED");
    assert.equal(approvedBody.insuranceStatus, "NOT_SUBMITTED");
    assert.equal(approvedBody.suitabilityStatus, "NOT_SUBMITTED");
    const detail = await call(`/v1/admin/bigie/transport/${walkerRow.id}`, { headers: adminHeader });
    assert.equal(detail.status, 200);
    assert.equal(JSON.stringify(detail.body).toLowerCase().includes("phone"), false);
    assert.equal(JSON.stringify(detail.body).includes("@"), false);
    check("approve allows bidding and does not mark documents verified");

    const approvedBike = await call(`/v1/admin/bigie/transport/${String(motorbike.id)}/approve`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(approvedBike.status, 200);
    const car = await call("/v1/bigie/helpers/transport", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "CAR" })
    });
    const carId = String((car.body?.profile as Json).id);
    const rejected = await call(`/v1/admin/bigie/transport/${carId}/reject`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Car papers were not reviewed." })
    });
    assert.equal(rejected.status, 200);
    assert.equal((rejected.body?.profile as Json).status, "REJECTED");
    const me = await call("/v1/bigie/helpers/me", { headers: helperHeader });
    const mine = ((me.body?.profile as Json).transports as Json[]) ?? [];
    assert.ok(mine.some((row) => row.method === "MOTORBIKE" && row.status === "APPROVED"));
    assert.ok(mine.some((row) => row.method === "CAR" && row.status === "REJECTED" && String(row.statusReason).includes("papers")));
    const helperWalker = await call("/v1/bigie/helpers/transport", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "WALKER" })
    });
    const helperWalkerId = String((helperWalker.body?.profile as Json).id);
    const helperWalkerApproved = await call(`/v1/admin/bigie/transport/${helperWalkerId}/approve`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(helperWalkerApproved.status, 200);
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const bikeVehicle = await call("/v1/bigie/helpers/vehicles", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "MOTORBIKE", plate: "FSTG1111" })
    });
    assert.equal(bikeVehicle.status, 201, JSON.stringify(bikeVehicle.body));
    const bikeVehicleId = String((bikeVehicle.body?.vehicle as Json).id);
    const licence = await call("/v1/bigie/helpers/documents", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "MOTORBIKE", kind: "LICENCE", file: png })
    });
    const registration = await call("/v1/bigie/helpers/documents", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "MOTORBIKE", kind: "REGISTRATION", vehicleId: bikeVehicleId, file: png })
    });
    const insurance = await call("/v1/bigie/helpers/documents", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "MOTORBIKE", kind: "INSURANCE", vehicleId: bikeVehicleId, file: png })
    });
    const photo = await call("/v1/bigie/helpers/documents", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ method: "MOTORBIKE", kind: "SUITABILITY_PHOTO", vehicleId: bikeVehicleId, file: png })
    });
    assert.equal(licence.status, 201);
    assert.equal(registration.status, 201);
    assert.equal(insurance.status, 201);
    assert.equal(photo.status, 201);
    const approvedVehicle = await call(`/v1/admin/bigie/vehicles/${bikeVehicleId}/approve`, {
      method: "POST",
      headers: adminHeader,
      body: "{}"
    });
    assert.equal(approvedVehicle.status, 200);
    for (const doc of [licence, registration, insurance, photo]) {
      const verified = await call(`/v1/admin/bigie/documents/${String((doc.body?.document as Json).id)}/verify`, {
        method: "POST",
        headers: adminHeader,
        body: "{}"
      });
      assert.equal(verified.status, 200);
    }
    check("the helper can see pending, approved, and rejected methods with the reason");

    const selfRow = await prisma.bigieTransportProfile.create({
      data: { helperProfileId: selfProfile.id, userId: selfAdmin.id, method: "BAKKIE", status: "PENDING" }
    });
    const selfApprove = await call(`/v1/admin/bigie/transport/${selfRow.id}/approve`, { method: "POST", headers: selfHeader, body: "{}" });
    assert.equal(selfApprove.status, 403);
    assert.equal(selfApprove.body?.code, "SELF_APPROVAL");
    assert.equal((await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: selfRow.id } })).status, "PENDING");
    check("an admin cannot approve their own transport row");

    const conflict = await prisma.bigieTransportProfile.create({
      data: { helperProfileId: walkerProfile.id, userId: walker.id, method: "CAR", status: "PENDING" }
    });
    process.env.BIGIE_REVIEW_TEST_DELAY_MS = "300";
    const [win, lose] = await Promise.all([
      call(`/v1/admin/bigie/transport/${conflict.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" }),
      call(`/v1/admin/bigie/transport/${conflict.id}/reject`, {
        method: "POST",
        headers: adminBHeader,
        body: JSON.stringify({ reason: "Too late." })
      })
    ]);
    delete process.env.BIGIE_REVIEW_TEST_DELAY_MS;
    const statuses = [win.status, lose.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.ok([win.body?.code, lose.body?.code].includes("TRANSPORT_REVIEW_CONFLICT"));
    const conflictStored = await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: conflict.id } });
    assert.ok(conflictStored.status === "APPROVED" || conflictStored.status === "REJECTED");
    const conflictAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entity: "BigieTransportProfile", entityId: conflict.id, action: { in: ["bigie.transport.approve", "bigie.transport.reject"] } }
    });
    const meta = conflictAudit.metadata as Json;
    assert.equal(meta.method, "CAR");
    assert.equal(typeof meta.transportProfileId, "string");
    assert.equal(JSON.stringify(meta).toLowerCase().includes("phone"), false);
    assert.equal(JSON.stringify(meta).toLowerCase().includes("street"), false);
    assert.equal(JSON.stringify(meta).toLowerCase().includes("gate"), false);
    check("concurrent approve and reject have one winner and the audit stores ids, method, and status");

    async function openTask(key: string, data: Record<string, unknown>) {
      return prisma.bigieTask.create({
        data: {
          customerId: customer.id,
          idempotencyKey: key,
          status: "OPEN_FOR_OFFERS",
          category: "ERRAND",
          description: "Collect a sealed parcel from the counter.",
          publicDescription: "Collect a sealed parcel from Avondale.",
          preferredTime: "As soon as possible",
          locationLabel: "Avondale Post Office",
          locationArea: "Avondale",
          locationCity: "Harare",
          locationCountry: "ZW",
          locationLat: pin.latitude,
          locationLng: pin.longitude,
          itemCategory: "PACKAGE",
          parcelSize: "SMALL",
          sizeDeclared: true,
          weightBand: "LIGHT",
          handlingNotes: "Keep upright",
          customerOfferCents: 5000,
          ...data
        }
      });
    }

    const legacy = await openTask("bigie-stage-f-legacy", {
      recommendTransport: null,
      preferredMethod: null,
      status: "COMPLETED",
      customerOfferCents: null
    });
    assert.equal(legacy.preferredMethod, null);
    assert.equal(legacy.recommendTransport, null);
    const unlabeled = await openTask("bigie-stage-f-unlabeled", {});
    const preferred = await openTask("bigie-stage-f-preferred", { recommendTransport: false, preferredMethod: "MOTORBIKE" });
    const choose = await openTask("bigie-stage-f-choose", { recommendTransport: true, preferredMethod: null });
    const bulky = await openTask("bigie-stage-f-bulky", {
      recommendTransport: true,
      parcelSize: "BULKY",
      itemCategory: "FURNITURE"
    });

    const walkerJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: walkerHeader });
    const walkerIds = ((walkerJobs.body?.jobs as Json[]) ?? []).map((job) => job.id);
    assert.equal(walkerIds.includes(unlabeled.id), false);
    assert.equal(walkerIds.includes(legacy.id), false);
    assert.equal(walkerIds.includes(preferred.id), false);
    assert.equal(walkerIds.includes(choose.id), true);
    assert.equal(walkerIds.includes(bulky.id), false);
    const bikeJobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: helperHeader });
    const bikeIds = ((bikeJobs.body?.jobs as Json[]) ?? []).map((job) => job.id);
    assert.equal(bikeIds.includes(preferred.id), true);
    assert.equal(bikeIds.includes(choose.id), true);
    const preferredJob = ((bikeJobs.body?.jobs as Json[]) ?? []).find((job) => job.id === preferred.id);
    assert.equal(JSON.stringify(preferredJob).includes("street"), false);
    check("the board shows only a suitable approved method, and unlabeled tasks stay unbiddable");

    const missingMethod = await call(`/v1/bigie/tasks/${choose.id}/offers`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ amountCents: 2200, currency: "usd" })
    });
    assert.equal(missingMethod.status, 409);
    assert.equal(missingMethod.body?.code, "TRANSPORT_METHOD_REQUIRED");
    const bikeOffer = await call(`/v1/bigie/tasks/${choose.id}/offers`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({
        amountCents: 2200,
        currency: "usd",
        transportMethod: "MOTORBIKE",
        selectedVehicleId: bikeVehicleId
      })
    });
    assert.equal(bikeOffer.status, 201);
    assert.equal((bikeOffer.body?.offer as Json).transportMethod, "MOTORBIKE");
    const walkerOffer = await call(`/v1/bigie/tasks/${choose.id}/offers`, {
      method: "POST",
      headers: walkerHeader,
      body: JSON.stringify({ amountCents: 1800, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(walkerOffer.status, 201);
    assert.equal((walkerOffer.body?.offer as Json).transportMethod, "WALKER");
    const wrong = await call(`/v1/bigie/tasks/${preferred.id}/offers`, {
      method: "POST",
      headers: walkerHeader,
      body: JSON.stringify({ amountCents: 1800, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.body?.code, "TRANSPORT_NOT_APPROVED");
    check("choose-for-me accepts any suitable method, and a preferred method excludes the others");

    const suspendedBike = await call(`/v1/admin/bigie/transport/${String(motorbike.id)}/suspend`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Bike check failed." })
    });
    assert.equal(suspendedBike.status, 200);
    const afterSuspend = await prisma.user.findUniqueOrThrow({ where: { id: helper.id } });
    const helperAfter = await prisma.helperProfile.findUniqueOrThrow({ where: { id: helperProfile.id } });
    const walkerStill = await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: walkerRow.id } });
    assert.equal(afterSuspend.accountStatus, "ACTIVE");
    assert.equal(helperAfter.status, "APPROVED");
    assert.equal(walkerStill.status, "APPROVED");
    assert.equal((await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: helperWalkerId } })).status, "APPROVED");
    const shopping = await call("/v1/commerce/orders", { headers: helperHeader });
    assert.equal(shopping.status, 200);
    const blockedAccept = await call(`/v1/bigie/tasks/${choose.id}/offers/${String((bikeOffer.body?.offer as Json).id)}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: String((bikeOffer.body?.offer as Json).id), amountCents: 2200, currency: "usd", expectedRevision: 1, transportMethod: "MOTORBIKE" })
    });
    assert.equal(blockedAccept.status, 409);
    assert.equal(blockedAccept.body?.code, "TRANSPORT_NOT_APPROVED");
    const stillOpen = await prisma.bigieTask.findUniqueOrThrow({ where: { id: choose.id } });
    assert.equal(stillOpen.status, "OPEN_FOR_OFFERS");
    assert.equal(stillOpen.confirmedPriceCents, null);
    assert.equal(stillOpen.acceptedTransportMethod, null);
    check("suspending motorbike leaves walker, shopping, and the account usable, and does not confirm the offer");

    const accepted = await call(`/v1/bigie/tasks/${choose.id}/offers/${String((walkerOffer.body?.offer as Json).id)}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: String((walkerOffer.body?.offer as Json).id), amountCents: 1800, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(accepted.status, 200);
    const snap = await prisma.bigieTask.findUniqueOrThrow({ where: { id: choose.id } });
    assert.equal(snap.acceptedTransportMethod, "WALKER");
    assert.equal(snap.confirmedPriceCents, 1800);
    await call(`/v1/admin/bigie/transport/${walkerRow.id}/suspend`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Walker paused." })
    });
    const afterWalker = await prisma.bigieTask.findUniqueOrThrow({ where: { id: choose.id } });
    assert.equal(afterWalker.status, "OFFER_ACCEPTED");
    assert.equal(afterWalker.acceptedTransportMethod, "WALKER");
    assert.equal(afterWalker.confirmedPriceCents, 1800);
    const review = await prisma.bigieSupportReview.findFirst({
      where: { taskId: choose.id, reason: "TRANSPORT_SUSPENDED", status: "OPEN" }
    });
    assert.ok(review);
    const helperStillApproved = await prisma.helperProfile.findUniqueOrThrow({ where: { id: walkerProfile.id } });
    assert.equal(helperStillApproved.status, "APPROVED");
    check("the accepted method is snapshotted, and a later suspension opens support without changing the price");

    const unsuitable = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: "bigie-stage-f-unsuitable",
        status: "DRAFT",
        category: "PICKUP",
        handoff: false,
        description: "Collect a sealed parcel from the counter.",
        publicDescription: "Collect a sealed parcel from Avondale.",
        preferredTime: "As soon as possible",
        locationLabel: "Avondale Post Office",
        locationCountry: "ZW",
        itemCategory: "PACKAGE",
        parcelSize: "BULKY",
        sizeDeclared: true,
        weightBand: "HEAVY",
        handlingNotes: "",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 500
      }
    });
    const publish = await call(`/v1/bigie/tasks/${unsuitable.id}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(publish.status, 400);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: unsuitable.id } })).status, "DRAFT");
    check("an unsuitable preferred method is not published");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    process.env.BIGIE_ENABLED = previous.BIGIE_ENABLED;
    process.env.BIGIE_PILOT_USER_IDS = previous.BIGIE_PILOT_USER_IDS;
    delete process.env.BIGIE_REVIEW_TEST_DELAY_MS;
    const { prisma } = await import("../src/config/prisma.js");
    const leftover = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const leftoverIds = leftover.map((row) => row.id);
    if (leftoverIds.length) {
      await prisma.bigieTransportDocument.deleteMany({ where: { userId: { in: leftoverIds } } }).catch(() => undefined);
      await prisma.bigieTransportVehicle.deleteMany({ where: { userId: { in: leftoverIds } } }).catch(() => undefined);
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
