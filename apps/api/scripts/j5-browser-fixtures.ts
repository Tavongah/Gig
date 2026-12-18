/**
 * Temporary J5 / J4.1 Expo helper walk fixtures. CAR-only (no Walker mismatch).
 * Credentials are written to the OS temp folder, not printed.
 */
import "./local-regression-isolate.js";
import { createHash, randomBytes } from "node:crypto";

if (!process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY) {
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
}
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";
import { writeBigiePrivateObject } from "../src/modules/bigie/private-storage.js";

const password = "J5BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();
const here = dirname(fileURLToPath(import.meta.url));
process.env.BIGIE_PRIVATE_STORAGE_DIR = resolve(here, "../.local-private-storage");

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function email(label: string) {
  return `j5b-${stamp}-${label}@example.test`;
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
  fullName: "J5 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});
const customer = await person("customer", {
  fullName: "J5 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});
const carHelper = await person("car-helper", {
  fullName: "J5 Car Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});

const carProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: carHelper.id } });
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
    plateLast4: "5555",
    plateFingerprint: plateFingerprint(carHelper.id, "J5C5555"),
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

const carTask = await prisma.bigieTask.create({
  data: {
    customerId: customer.id,
    idempotencyKey: `j5b-${stamp}-car`,
    status: "OPEN_FOR_OFFERS",
    category: "PICKUP",
    description: "J5 browser car parcel",
    publicDescription: "Collect a sealed car parcel",
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    preferredMethod: "CAR",
    recommendTransport: false,
    customerOfferCents: 2800,
    destinationLabel: "Gate 5",
    locationCity: "Harare",
    goodsMovement: true
  }
});

if (car.method !== "CAR") throw new Error("Motorized fixture is not CAR");
const walkerVehicleCount = await prisma.bigieTransportVehicle.count({
  where: { userId: carHelper.id, method: "WALKER" }
});
if (walkerVehicleCount !== 0) throw new Error("Car helper fixture must not have Walker vehicles");

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("J5 browser fixtures changed a real null courier profile");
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
  throw new Error("J5 browser fixtures changed the protected null courier profile");
}

const dir = join(tmpdir(), "duts-j5");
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
        carHelper: { id: carHelper.id, email: email("car-helper"), helperProfileId: carProfile.id }
      },
      transports: { car: { id: car.id, method: "CAR", status: "PENDING" } },
      vehicles: { car: { id: vehicle.id, method: "CAR", status: "PENDING" } },
      tasks: { car: { id: carTask.id, method: "CAR", status: "OPEN_FOR_OFFERS" } },
      pilotUserIds: [customer.id, carHelper.id, admin.id]
    },
    null,
    2
  )
);

console.log(
  JSON.stringify({
    ok: true,
    file,
    carMethod: "CAR",
    carTaskId: carTask.id,
    carTransportId: car.id,
    vehicleId: vehicle.id,
    adminId: admin.id
  })
);
await prisma.$disconnect();
