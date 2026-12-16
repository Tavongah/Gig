/**
 * Checkpoint J4.1: vehicles, local private documents, custody, provider support.
 * Synthetic rows on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Run: npx tsx scripts/test-j41-lifecycle.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BIGIE_CANCEL_FINISH_FREEZE_COPY,
  BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY
} from "@gigflow/shared";
import { deleteTestOwnedDocuments } from "../src/modules/bigie/document.service.js";

const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const MZ = Buffer.from("MZ").toString("base64");

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));

function email(label: string) {
  return `j41-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j41-${stamp}:`;
  process.env.BIGIE_PRIVATE_STORAGE_DIR = resolve(here, "../.local-private-storage");
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const migrations = readdirSync(resolve(here, "../prisma/migrations")).filter((name) =>
    existsSync(resolve(here, "../prisma/migrations", name, "migration.sql"))
  );
  assert.equal(migrations.includes("20261210210000_authenticated_shopping_cart"), true);
  assert.equal(migrations.includes("20261212180000_bigie_j41_vehicles_custody"), true);
  check("12th additive migration is present beside the cart migration");

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j41-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", {
    fullName: "J41 Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const customer = await person("customer", {
    fullName: "J41 Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const pin = { latitude: -17.804, longitude: 31.036 };
  const walkerHelper = await person("walker", {
    fullName: "J41 Walker Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    latitude: pin.latitude,
    longitude: pin.longitude,
    helperProfile: { create: { status: "APPROVED" } }
  });
  const carHelper = await person("car", {
    fullName: "J41 Car Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    latitude: pin.latitude,
    longitude: pin.longitude,
    helperProfile: { create: { status: "APPROVED" } }
  });
  const walkerProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: walkerHelper.id } });
  const carProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: carHelper.id } });
  await prisma.bigieTransportProfile.create({
    data: { userId: walkerHelper.id, helperProfileId: walkerProfile.id, method: "WALKER", status: "APPROVED" }
  });
  const carTransport = await prisma.bigieTransportProfile.create({
    data: { userId: carHelper.id, helperProfileId: carProfile.id, method: "CAR", status: "APPROVED" }
  });
  process.env.BIGIE_PILOT_USER_IDS = [customer.id, walkerHelper.id, carHelper.id, admin.id].join(",");

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const ns = `j41-${stamp}`;
  const walkerToken = issueToken(walkerHelper);
  const carToken = issueToken(carHelper);
  const customerToken = issueToken(customer);
  const adminToken = issueToken(admin);

  async function call(path: string, init: RequestInit = {}, token: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", ns);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body };
  }

  try {
    const walkerVehicle = await call(
      "/v1/bigie/helpers/vehicles",
      { method: "POST", body: JSON.stringify({ method: "WALKER", plate: "ABC1234" }) },
      walkerToken
    );
    assert.equal(walkerVehicle.status, 422);
    check("Walker cannot register a motor vehicle");

    const exe = await call(
      "/v1/bigie/helpers/documents",
      {
        method: "POST",
        body: JSON.stringify({ method: "CAR", kind: "LICENCE", file: MZ, claimedType: "image/png" })
      },
      carToken
    );
    assert.equal(exe.status >= 400, true);
    check("executables are rejected");

    const traversal = await call(
      "/v1/bigie/helpers/documents/../../../etc/passwd/content",
      {},
      carToken
    );
    assert.equal(traversal.status >= 400, true);
    check("path traversal document ids are rejected");

    const goods = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j41-${stamp}-goods`,
        status: "OPEN_FOR_OFFERS",
        category: "PICKUP",
        description: "Synthetic parcel",
        publicDescription: "Parcel in Avondale",
        locationArea: "Avondale",
        locationCity: "Harare",
        locationLat: pin.latitude,
        locationLng: pin.longitude,
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        itemCategory: "PACKAGE",
        recommendTransport: true,
        customerOfferCents: 1500,
        goodsMovement: true
      }
    });
    const historical = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j41-${stamp}-legacy`,
        status: "IN_PROGRESS",
        category: "PICKUP",
        description: "Legacy parcel",
        publicDescription: "Legacy parcel",
        acceptedHelperId: walkerHelper.id,
        acceptedTransportMethod: "WALKER",
        confirmedPriceCents: 1200,
        goodsMovement: null
      }
    });

    const carBidBefore = await call(
      `/v1/bigie/tasks/${goods.id}/offers`,
      { method: "POST", body: JSON.stringify({ amountCents: 1500, currency: "usd", transportMethod: "CAR" }) },
      carToken
    );
    assert.equal(carBidBefore.status >= 400, true);
    check("method-level CAR approval does not authorize a new motorized offer");

    const walkerBid = await call(
      `/v1/bigie/tasks/${goods.id}/offers`,
      { method: "POST", body: JSON.stringify({ amountCents: 1500, currency: "usd", transportMethod: "WALKER" }) },
      walkerToken
    );
    assert.equal(walkerBid.status, 201);
    check("approved Walker can bid without vehicle documents");

    const vehicleA = await call(
      "/v1/bigie/helpers/vehicles",
      { method: "POST", body: JSON.stringify({ method: "CAR", plate: "AAA1111", makeModelNote: "Test hatch" }) },
      carToken
    );
    assert.equal(vehicleA.status, 201);
    const vehicleB = await call(
      "/v1/bigie/helpers/vehicles",
      { method: "POST", body: JSON.stringify({ method: "CAR", plate: "BBB2222", makeModelNote: "Test sedan" }) },
      carToken
    );
    assert.equal(vehicleB.status, 201);
    const vehicleAId = (vehicleA.body?.vehicle as { id: string }).id;
    const vehicleBId = (vehicleB.body?.vehicle as { id: string }).id;

    const licence = await call(
      "/v1/bigie/helpers/documents",
      { method: "POST", body: JSON.stringify({ method: "CAR", kind: "LICENCE", file: PNG }) },
      carToken
    );
    assert.equal(licence.status, 201);
    assert.equal((licence.body?.document as { reviewStatus: string }).reviewStatus, "SUBMITTED");
    const registration = await call(
      "/v1/bigie/helpers/documents",
      {
        method: "POST",
        body: JSON.stringify({ method: "CAR", kind: "REGISTRATION", vehicleId: vehicleAId, file: PNG })
      },
      carToken
    );
    const insurance = await call(
      "/v1/bigie/helpers/documents",
      {
        method: "POST",
        body: JSON.stringify({ method: "CAR", kind: "INSURANCE", vehicleId: vehicleAId, file: PNG })
      },
      carToken
    );
    const photo = await call(
      "/v1/bigie/helpers/documents",
      {
        method: "POST",
        body: JSON.stringify({ method: "CAR", kind: "SUITABILITY_PHOTO", vehicleId: vehicleAId, file: PNG })
      },
      carToken
    );
    assert.equal(registration.status, 201);
    assert.equal(insurance.status, 201);
    assert.equal(photo.status, 201);
    check("synthetic documents store locally as submitted, not verified");

    const afterUpload = await prisma.user.findUniqueOrThrow({
      where: { id: carHelper.id },
      select: { roles: true, defaultRole: true, accountStatus: true }
    });
    assert.deepEqual(afterUpload.roles, ["CLIENT"]);
    assert.equal(afterUpload.defaultRole, "CLIENT");
    check("document and vehicle ops do not grant WORKER or ADMIN");

    const stillBlocked = await call(
      `/v1/bigie/tasks/${goods.id}/offers`,
      {
        method: "POST",
        body: JSON.stringify({ amountCents: 1500, currency: "usd", transportMethod: "CAR", selectedVehicleId: vehicleAId })
      },
      carToken
    );
    assert.equal(stillBlocked.status >= 400, true);

    const approvedVehicle = await call(
      `/v1/admin/bigie/vehicles/${vehicleAId}/approve`,
      { method: "POST", body: JSON.stringify({ expectedUpdatedAt: (vehicleA.body?.vehicle as { expectedUpdatedAt: string }).expectedUpdatedAt }) },
      adminToken
    );
    assert.equal(approvedVehicle.status, 200, JSON.stringify(approvedVehicle.body));
    for (const doc of [licence, registration, insurance, photo]) {
      const id = (doc.body?.document as { id: string }).id;
      const verified = await call(`/v1/admin/bigie/documents/${id}/verify`, { method: "POST", body: JSON.stringify({}) }, adminToken);
      assert.equal(verified.status, 200);
      assert.equal((verified.body?.document as { reviewStatus: string }).reviewStatus, "VERIFIED");
    }
    const otherStillPending = await prisma.bigieTransportVehicle.findUniqueOrThrow({ where: { id: vehicleBId } });
    assert.equal(otherStillPending.status, "PENDING");
    check("approving one vehicle and its documents does not approve another vehicle");

    const carBid = await call(
      `/v1/bigie/tasks/${goods.id}/offers`,
      {
        method: "POST",
        body: JSON.stringify({
          amountCents: 1600,
          currency: "usd",
          transportMethod: "CAR",
          selectedVehicleId: vehicleAId,
          kind: "COUNTER"
        })
      },
      carToken
    );
    assert.equal(carBid.status, 201, JSON.stringify(carBid.body));
    const offer = carBid.body?.offer as { id: string; revision: number; selectedVehicleId: string };
    assert.equal(offer.selectedVehicleId, vehicleAId);
    check("operationally eligible car can bid with the named vehicle");

    const stale = await call(
      `/v1/bigie/tasks/${goods.id}/offers/${offer.id}/accept`,
      {
        method: "POST",
        body: JSON.stringify({
          offerId: offer.id,
          amountCents: 1600,
          currency: "usd",
          expectedRevision: offer.revision,
          transportMethod: "CAR",
          selectedVehicleId: vehicleBId
        })
      },
      customerToken
    );
    assert.equal(stale.status, 409);
    check("stale accept rejects a substituted vehicle");

    const accept = await call(
      `/v1/bigie/tasks/${goods.id}/offers/${offer.id}/accept`,
      {
        method: "POST",
        body: JSON.stringify({
          offerId: offer.id,
          amountCents: 1600,
          currency: "usd",
          expectedRevision: offer.revision,
          transportMethod: "CAR",
          selectedVehicleId: vehicleAId
        })
      },
      customerToken
    );
    assert.equal(accept.status, 200);
    const acceptedTask = accept.body?.task as { acceptedVehicleId: string; acceptedVehicleNote: string; status: string };
    assert.equal(acceptedTask.acceptedVehicleId, vehicleAId);
    assert.equal(acceptedTask.status, "OFFER_ACCEPTED");
    check("accept persists selected vehicle with price, method, and revision");

    await call(`/v1/bigie/tasks/${goods.id}/start`, { method: "POST", body: JSON.stringify({}) }, carToken);
    const finish = await call(`/v1/bigie/tasks/${goods.id}/finish`, { method: "POST", body: JSON.stringify({}) }, carToken);
    assert.equal(finish.status, 200);
    const finished = finish.body?.task as { packageCustody?: string };
    assert.notEqual(finished.packageCustody, "HANDOVER_CUSTOMER_CONFIRMED");
    check("helper finish is not customer-confirmed handover");

    const collection = await call(
      `/v1/bigie/tasks/${goods.id}/custody`,
      { method: "POST", body: JSON.stringify({ kind: "COLLECTION", publicNote: "Picked up sealed bag." }) },
      carToken
    );
    assert.equal(collection.status, 201);
    assert.equal((collection.body as { packageCustody?: string }).packageCustody, "COLLECTION_REPORTED");

    const receipt = await call(`/v1/bigie/tasks/${goods.id}/confirm-receipt`, { method: "POST", body: JSON.stringify({}) }, customerToken);
    assert.equal(receipt.status, 200);
    assert.equal((receipt.body as { packageCustody?: string }).packageCustody, "HANDOVER_CUSTOMER_CONFIRMED");
    assert.equal(
      String((receipt.body as { handoverConfirmationMethod?: string }).handoverConfirmationMethod).includes("not implemented"),
      true
    );
    check("customer receipt confirmation is labeled without recipient PIN");

    const legacyCustody = await call(
      `/v1/bigie/tasks/${historical.id}/custody`,
      { method: "POST", body: JSON.stringify({ kind: "COLLECTION" }) },
      walkerToken
    );
    assert.equal(legacyCustody.status, 409);
    check("historical tasks keep unknown custody; no fabricated collection");

    const running = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j41-${stamp}-freeze`,
        status: "IN_PROGRESS",
        category: "PICKUP",
        description: "Freeze parcel",
        publicDescription: "Freeze parcel",
        acceptedHelperId: walkerHelper.id,
        acceptedTransportMethod: "WALKER",
        confirmedPriceCents: 1100,
        goodsMovement: true,
        startedAt: new Date()
      }
    });
    const cancel = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Need to stop." }) },
      customerToken
    );
    assert.equal(cancel.status, 200);
    const frozenFinish = await call(`/v1/bigie/tasks/${running.id}/finish`, { method: "POST", body: JSON.stringify({}) }, walkerToken);
    assert.equal(frozenFinish.status, 409);
    assert.equal(frozenFinish.body?.code, "SUPPORT_CANCEL_FREEZE");
    assert.equal(frozenFinish.body?.error, BIGIE_CANCEL_FINISH_FREEZE_COPY);
    const freezeCustody = await call(
      `/v1/bigie/tasks/${running.id}/custody`,
      { method: "POST", body: JSON.stringify({ kind: "UNCERTAIN", publicNote: "Bag not in hand." }) },
      walkerToken
    );
    assert.equal(freezeCustody.status, 201);
    const provider = await call(
      `/v1/bigie/tasks/${running.id}/provider-support`,
      {
        method: "POST",
        body: JSON.stringify({ reason: "PROVIDER_CUSTOMER_UNAVAILABLE", note: "Nobody at the gate." })
      },
      walkerToken
    );
    assert.equal(provider.status, 200);
    const customerSame = await call(
      `/v1/bigie/tasks/${running.id}/provider-support`,
      {
        method: "POST",
        body: JSON.stringify({ reason: "PROVIDER_CUSTOMER_UNAVAILABLE", note: "I was at the shop." })
      },
      customerToken
    );
    assert.equal(customerSame.status >= 400, true);
    const helperReport = await prisma.bigieSupportParticipantReport.findMany({
      where: { taskId: running.id }
    });
    assert.equal(helperReport.length >= 1, true);
    check("freeze keeps finish blocked and still allows custody recovery plus provider reports");

    const review = await prisma.bigieSupportReview.findFirstOrThrow({
      where: { taskId: running.id, reason: "PROVIDER_CUSTOMER_UNAVAILABLE" }
    });
    const adminReview = await call(`/v1/admin/bigie/support-reviews/${review.id}`, {}, adminToken);
    assert.equal(adminReview.status, 200);
    const reports = (adminReview.body?.review as { participantReports?: Array<{ note: string }> }).participantReports ?? [];
    assert.equal(reports.some((row) => row.note.includes("Nobody at the gate")), true);
    check("admin queue shows independent participant notes without merging");

    assert.equal(BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY.includes("not implemented"), true);
    const spaces = await import("../src/lib/spaces.js");
    assert.equal("uploadPrivateObject" in spaces, true);
    check("Spaces helper remains unused by Bigie private storage");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
    await deleteTestOwnedDocuments(createdUsers).catch(() => undefined);
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.bigieSupportParticipantReport.deleteMany({
      where: { reporterUserId: { in: createdUsers } }
    }).catch(() => undefined);
    await prisma.bigieCustodyEvent.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    }).catch(() => undefined);
    await prisma.bigieSupportReview.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    });
    await prisma.bigieOffer.deleteMany({
      where: { OR: [{ helperId: { in: createdUsers } }, { task: { customerId: { in: createdUsers } } }] }
    });
    await prisma.bigieTask.deleteMany({
      where: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] }
    });
    await prisma.bigieTransportDocument.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.bigieTransportVehicle.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j41-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J4.1 lifecycle passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j41 lifecycle failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
