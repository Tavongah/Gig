/**
 * Temporary J4 browser fixtures. Credentials go to the OS temp folder.
 * Walker method is paired with Walker tasks. Does not print emails, phones, or tokens.
 */
import "./local-regression-isolate.js";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "J4BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `j4b-${stamp}-${label}@example.test`;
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
  fullName: "J4 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});
const customer = await person("customer", {
  fullName: "J4 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});
const helper = await person("walker-helper", {
  fullName: "J4 Walker Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});

const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
const walker = await prisma.bigieTransportProfile.create({
  data: {
    userId: helper.id,
    helperProfileId: helperProfile.id,
    method: "WALKER",
    status: "PENDING"
  }
});

const task = await prisma.bigieTask.create({
  data: {
    customerId: customer.id,
    idempotencyKey: `j4b-${stamp}-progress`,
    status: "IN_PROGRESS",
    category: "PICKUP",
    description: "J4 browser Walker parcel",
    publicDescription: "Collect a sealed parcel",
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    preferredMethod: "WALKER",
    recommendTransport: false,
    confirmedPriceCents: 2400,
    confirmedAt: new Date(),
    acceptedHelperId: helper.id,
    acceptedTransportMethod: "WALKER",
    startedAt: new Date(),
    destinationLabel: "Gate 2",
    locationCity: "Harare"
  }
});
const offer = await prisma.bigieOffer.create({
  data: {
    taskId: task.id,
    helperId: helper.id,
    amountCents: 2400,
    currency: "usd",
    status: "CONFIRMED",
    transportMethod: "WALKER",
    kind: "MATCH",
    revision: 1
  }
});
await prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
const review = await prisma.bigieSupportReview.create({
  data: {
    taskId: task.id,
    reason: "CANCEL_AFTER_START",
    status: "OPEN",
    openedByUserId: customer.id
  }
});

if (task.acceptedTransportMethod !== "WALKER") {
  throw new Error("J4 fixtures require MATCH Walker transport");
}

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("J4 browser fixtures changed a real null courier profile");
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
  throw new Error("J4 browser fixtures changed the protected null courier profile");
}

process.env.RATE_LIMIT_KEY_PREFIX = `rl:j4b-${stamp}:`;
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_PILOT_USER_IDS = [customer.id, helper.id, admin.id].join(",");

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
  const helperUser = await prisma.user.findUniqueOrThrow({
    where: { id: helper.id },
    select: { id: true, roles: true, defaultRole: true, accountStatus: true }
  });
  const adminToken = issueToken(adminUser);
  const helperToken = issueToken(helperUser);
  const ns = `j4b-${stamp}`;
  async function call(path: string, token: string) {
    const response = await fetch(`http://127.0.0.1:${port}${path}`, {
      headers: { authorization: `Bearer ${token}`, "x-duts-test-ns": ns }
    });
    return { status: response.status, body: (await response.json().catch(() => null)) as Record<string, unknown> | null };
  }
  const queue = await call("/v1/admin/bigie/support-reviews?status=OPEN", adminToken);
  if (queue.status !== 200) throw new Error("API-verify admin support queue failed");
  const transport = await call(`/v1/admin/bigie/transport/${walker.id}`, adminToken);
  if (transport.status !== 200) throw new Error("API-verify transport detail failed");
  if ((transport.body?.profile as { licenceStatus?: string })?.licenceStatus !== "NOT_SUBMITTED") {
    throw new Error("API-verify licenceStatus is not NOT_SUBMITTED");
  }
  const adminTask = await call(`/v1/admin/bigie/tasks/${task.id}`, adminToken);
  if ((adminTask.body?.task as { packageCustody?: string })?.packageCustody !== "UNKNOWN") {
    throw new Error("API-verify packageCustody is not UNKNOWN");
  }
  const finish = await fetch(`http://127.0.0.1:${port}/v1/bigie/tasks/${task.id}/finish`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${helperToken}`,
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

const dir = join(tmpdir(), "duts-j4");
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
        helper: { id: helper.id, email: email("walker-helper"), helperProfileId: helperProfile.id }
      },
      transports: { walker: { id: walker.id, method: "WALKER", status: "PENDING" } },
      tasks: { progress: { id: task.id, method: "WALKER", status: "IN_PROGRESS" } },
      reviews: { cancel: { id: review.id, reason: "CANCEL_AFTER_START" } },
      pilotUserIds: [customer.id, helper.id, admin.id]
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
    taskId: task.id,
    reviewId: review.id,
    helperId: helper.id,
    adminId: admin.id,
    transportId: walker.id
  })
);
await prisma.$disconnect();
