/**
 * Temporary J4.1 browser fixtures. Compatible Walker vs motorized first.
 * Credentials go to the OS temp folder. Synthetic documents only.
 */
import "./local-regression-isolate.js";
import { createHash, randomBytes } from "node:crypto";

if (!process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY) {
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
}
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";
import { writeBigiePrivateObject } from "../src/modules/bigie/private-storage.js";

const password = "J41BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();
const here = dirname(fileURLToPath(import.meta.url));
process.env.BIGIE_PRIVATE_STORAGE_DIR = resolve(here, "../.local-private-storage");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function email(label: string) {
  return `j41b-${stamp}-${label}@example.test`;
}

function plateFingerprint(userId: string, plate: string) {
  return createHash("sha256").update(`bigie-plate:${userId}:${plate}`).digest("hex");
}

async function nullStamp() {
  const rows = await prisma.workerProfile.findMany({
    where: { courierApprovalStatus: null },
    select: { userId: true, updatedAt: true, deliveryEligible: true }
  });
  return rows
    .map((row) => `${row.userId}:${row.updatedAt.toISOString()}:${row.deliveryEligible}`)
    .sort();
}

const PROTECTED_NULL = "1124c55d-61d2-47dd-b416-cdde46221712";
const beforeProtected = await prisma.workerProfile.findUnique({
  where: { userId: PROTECTED_NULL },
  select: { courierApprovalStatus: true, updatedAt: true }
});
const beforeNull = await nullStamp();

async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
  return prisma.user.create({
    data: { ...data, email: email(label), passwordHash, emailVerified: true, profileCompleted: true },
    select: { id: true }
  });
}

const admin = await person("admin", {
  fullName: "J41 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});
const customer = await person("customer", {
  fullName: "J41 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});
const walkerHelper = await person("walker-helper", {
  fullName: "J41 Walker Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});
const carHelper = await person("car-helper", {
  fullName: "J41 Car Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});

const walkerProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: walkerHelper.id } });
const carProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: carHelper.id } });

const walker = await prisma.bigieTransportProfile.create({
  data: {
    userId: walkerHelper.id,
    helperProfileId: walkerProfile.id,
    method: "WALKER",
    status: "PENDING"
  }
});
const car = await prisma.bigieTransportProfile.create({
  data: {
    userId: carHelper.id,
    helperProfileId: carProfile.id,
    method: "CAR",
    status: "PENDING",
    licenceStatus: "SUBMITTED",
    registrationStatus: "SUBMITTED",
    insuranceStatus: "SUBMITTED",
    suitabilityStatus: "SUBMITTED"
  }
});

const vehicle = await prisma.bigieTransportVehicle.create({
  data: {
    transportProfileId: car.id,
    userId: carHelper.id,
    method: "CAR",
    plateLast4: "1111",
    plateFingerprint: plateFingerprint(carHelper.id, "AAA1111"),
    makeModelNote: "Synthetic hatch",
    status: "PENDING"
  }
});

async function storeDoc(kind: "LICENCE" | "REGISTRATION" | "INSURANCE" | "SUITABILITY_PHOTO", vehicleId: string | null) {
  const stored = await writeBigiePrivateObject({ userId: carHelper.id, buffer: PNG });
  return prisma.bigieTransportDocument.create({
    data: {
      id: stored.id,
      transportProfileId: car.id,
      vehicleId,
      userId: carHelper.id,
      kind,
      objectKey: stored.objectKey,
      contentType: stored.contentType,
      byteSize: stored.byteSize,
      sha256: stored.sha256,
      uploadedById: carHelper.id,
      reviewStatus: "SUBMITTED"
    }
  });
}

await storeDoc("LICENCE", null);
await storeDoc("REGISTRATION", vehicle.id);
await storeDoc("INSURANCE", vehicle.id);
await storeDoc("SUITABILITY_PHOTO", vehicle.id);

const walkerTask = await prisma.bigieTask.create({
  data: {
    customerId: customer.id,
    idempotencyKey: `j41b-${stamp}-walker`,
    status: "IN_PROGRESS",
    category: "PICKUP",
    description: "J41 browser Walker parcel",
    publicDescription: "Collect a sealed walker parcel",
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    preferredMethod: "WALKER",
    recommendTransport: false,
    confirmedPriceCents: 2400,
    confirmedAt: new Date(),
    acceptedHelperId: walkerHelper.id,
    acceptedTransportMethod: "WALKER",
    startedAt: new Date(),
    destinationLabel: "Gate 2",
    locationCity: "Harare",
    goodsMovement: true
  }
});
const walkerOffer = await prisma.bigieOffer.create({
  data: {
    taskId: walkerTask.id,
    helperId: walkerHelper.id,
    amountCents: 2400,
    currency: "usd",
    status: "CONFIRMED",
    transportMethod: "WALKER",
    kind: "MATCH",
    revision: 1
  }
});
await prisma.bigieTask.update({ where: { id: walkerTask.id }, data: { acceptedOfferId: walkerOffer.id } });
const freezeReview = await prisma.bigieSupportReview.create({
  data: {
    taskId: walkerTask.id,
    reason: "CANCEL_AFTER_START",
    status: "OPEN",
    openedByUserId: customer.id,
    openedByRole: "CUSTOMER",
    participantNote: "Need to stop the walker task."
  }
});

const carTask = await prisma.bigieTask.create({
  data: {
    customerId: customer.id,
    idempotencyKey: `j41b-${stamp}-car`,
    status: "IN_PROGRESS",
    category: "PICKUP",
    description: "J41 browser car parcel",
    publicDescription: "Collect a sealed car parcel",
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    preferredMethod: "CAR",
    recommendTransport: false,
    confirmedPriceCents: 2800,
    confirmedAt: new Date(),
    acceptedHelperId: carHelper.id,
    acceptedTransportMethod: "CAR",
    acceptedVehicleId: vehicle.id,
    acceptedVehicleNote: "CAR · last4 1111",
    startedAt: new Date(),
    destinationLabel: "Gate 3",
    locationCity: "Harare",
    goodsMovement: true
  }
});
const carOffer = await prisma.bigieOffer.create({
  data: {
    taskId: carTask.id,
    helperId: carHelper.id,
    amountCents: 2800,
    currency: "usd",
    status: "CONFIRMED",
    transportMethod: "CAR",
    kind: "MATCH",
    revision: 1,
    selectedVehicleId: vehicle.id
  }
});
await prisma.bigieTask.update({ where: { id: carTask.id }, data: { acceptedOfferId: carOffer.id } });
await prisma.bigieCustodyEvent.create({
  data: {
    taskId: carTask.id,
    kind: "COLLECTION",
    status: "REPORTED",
    actorRole: "HELPER",
    actorUserId: carHelper.id,
    confirmationMethod: "PROVIDER_REPORT",
    publicNote: "Picked up sealed bag.",
    goodsApplicable: true
  }
});
const providerReview = await prisma.bigieSupportReview.create({
  data: {
    taskId: carTask.id,
    reason: "PROVIDER_CUSTOMER_UNAVAILABLE",
    status: "OPEN",
    openedByUserId: carHelper.id,
    openedByRole: "HELPER",
    participantNote: "Nobody at the gate."
  }
});
await prisma.bigieSupportParticipantReport.create({
  data: {
    reviewId: providerReview.id,
    taskId: carTask.id,
    reporterUserId: carHelper.id,
    reporterRole: "HELPER",
    note: "Nobody at the gate."
  }
});

if (walker.method !== "WALKER") throw new Error("Walker fixture is not WALKER");
if (car.method !== "CAR") throw new Error("Motorized fixture is not CAR");
const walkerVehicleCount = await prisma.bigieTransportVehicle.count({ where: { transportProfileId: walker.id } });
if (walkerVehicleCount !== 0) throw new Error("Walker fixture must not have motor vehicles");

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("J4.1 browser fixtures changed a real null courier profile");
}
const afterProtected = await prisma.workerProfile.findUnique({
  where: { userId: PROTECTED_NULL },
  select: { courierApprovalStatus: true, updatedAt: true }
});
if (
  beforeProtected &&
  afterProtected &&
  (beforeProtected.courierApprovalStatus !== afterProtected.courierApprovalStatus ||
    beforeProtected.updatedAt.toISOString() !== afterProtected.updatedAt.toISOString())
) {
  throw new Error("J4.1 browser fixtures changed the protected null courier profile");
}

process.env.RATE_LIMIT_KEY_PREFIX = `rl:j41b-${stamp}:`;
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_PILOT_USER_IDS = [customer.id, walkerHelper.id, carHelper.id, admin.id].join(",");

const { connectRedis } = await import("../src/config/redis.js");
const { issueToken } = await import("../src/modules/auth/auth.service.js");
const { createApp } = await import("../src/app.js");
const { Server: SocketServer } = await import("socket.io");
const { closeLocalTestResources } = await import("./local-regression-guard.js");

await connectRedis();
const httpServer = createServer();
const io = new SocketServer(httpServer, { cors: { origin: true } });
const app = createApp(io);
httpServer.removeAllListeners("request");
httpServer.on("request", app);
await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
const port = (httpServer.address() as AddressInfo).port;

try {
  const adminUser = await prisma.user.findUniqueOrThrow({
    where: { id: admin.id },
    select: { id: true, roles: true, defaultRole: true, accountStatus: true }
  });
  const walkerUser = await prisma.user.findUniqueOrThrow({
    where: { id: walkerHelper.id },
    select: { id: true, roles: true, defaultRole: true, accountStatus: true }
  });
  const adminToken = issueToken(adminUser);
  const walkerToken = issueToken(walkerUser);
  const ns = `j41b-${stamp}`;
  async function call(path: string, token: string) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { authorization: `Bearer ${token}`, "x-duts-test-ns": ns }
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> | null };
  }
  const walkerDetail = await call(`/v1/admin/bigie/transport/${walker.id}`, adminToken);
  if (walkerDetail.status !== 200) throw new Error("API-verify walker transport failed");
  if (((walkerDetail.body?.profile as { vehicles?: unknown[] })?.vehicles ?? []).length !== 0) {
    throw new Error("API-verify walker has vehicles");
  }
  const carDetail = await call(`/v1/admin/bigie/transport/${car.id}`, adminToken);
  if (((carDetail.body?.profile as { vehicles?: unknown[] })?.vehicles ?? []).length < 1) {
    throw new Error("API-verify car vehicles missing");
  }
  if (((carDetail.body?.profile as { documents?: unknown[] })?.documents ?? []).length < 4) {
    throw new Error("API-verify car documents missing");
  }
  const carAdminTask = await call(`/v1/admin/bigie/tasks/${carTask.id}`, adminToken);
  if ((carAdminTask.body?.task as { packageCustody?: string })?.packageCustody !== "COLLECTION_REPORTED") {
    throw new Error("API-verify car custody is not COLLECTION_REPORTED");
  }
  const provider = await call(`/v1/admin/bigie/support-reviews/${providerReview.id}`, adminToken);
  if (provider.status !== 200) throw new Error("API-verify provider review failed");
  const reports = (provider.body?.review as { participantReports?: Array<{ note: string }> })?.participantReports ?? [];
  if (!reports.some((row) => row.note.includes("Nobody at the gate"))) {
    throw new Error("API-verify independent provider note missing");
  }
  const finish = await fetch(`http://127.0.0.1:${port}/v1/bigie/tasks/${walkerTask.id}/finish`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${walkerToken}`,
      "content-type": "application/json",
      "x-duts-test-ns": ns
    },
    body: JSON.stringify({})
  });
  const finishBody = (await finish.json().catch(() => null)) as { code?: string } | null;
  if (finish.status !== 409 || finishBody?.code !== "SUPPORT_CANCEL_FREEZE") {
    throw new Error("API-verify cancel freeze failed");
  }
} finally {
  await closeLocalTestResources({ server: httpServer, io });
}

const dir = join(tmpdir(), "duts-j41");
mkdirSync(dir, { recursive: true });
mkdirSync(join(dir, "screenshots"), { recursive: true });
const file = join(dir, "browser-fixtures.json");
writeFileSync(
  file,
  JSON.stringify(
    {
      password,
      stamp,
      users: {
        admin: { id: admin.id, email: email("admin"), label: "admin" },
        customer: { id: customer.id, email: email("customer"), label: "customer" },
        walkerHelper: { id: walkerHelper.id, email: email("walker-helper"), helperProfileId: walkerProfile.id },
        carHelper: { id: carHelper.id, email: email("car-helper"), helperProfileId: carProfile.id }
      },
      transports: {
        walker: { id: walker.id, method: "WALKER", status: "PENDING" },
        car: { id: car.id, method: "CAR", status: "PENDING" }
      },
      vehicles: { car: { id: vehicle.id, method: "CAR", status: "PENDING" } },
      tasks: {
        walker: { id: walkerTask.id, method: "WALKER", status: "IN_PROGRESS" },
        car: { id: carTask.id, method: "CAR", status: "IN_PROGRESS" }
      },
      reviews: {
        freeze: { id: freezeReview.id, reason: "CANCEL_AFTER_START" },
        provider: { id: providerReview.id, reason: "PROVIDER_CUSTOMER_UNAVAILABLE" }
      },
      pilotUserIds: [customer.id, walkerHelper.id, carHelper.id, admin.id]
    },
    null,
    2
  )
);

console.log(
  JSON.stringify({
    ok: true,
    file,
    walkerMethod: "WALKER",
    carMethod: "CAR",
    walkerTaskId: walkerTask.id,
    carTaskId: carTask.id,
    walkerTransportId: walker.id,
    carTransportId: car.id,
    providerReviewId: providerReview.id,
    adminId: admin.id
  })
);
await prisma.$disconnect();
