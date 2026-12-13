/**
 * Temporary J3 browser fixtures. Credentials go to the OS temp folder.
 * Walker tasks are paired with Walker methods. Does not print emails, phones, or tokens.
 */
import "./local-regression-isolate.js";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "J3BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `j3b-${stamp}-${label}@example.com`;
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
  fullName: "J3 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});
const customer = await person("customer", {
  fullName: "J3 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});
const helper = await person("walker-helper", {
  fullName: "J3 Walker Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});
const suspendedHelper = await person("suspended-helper", {
  fullName: "J3 Suspended Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "SUSPENDED" } }
});

const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
const suspendedProfile = await prisma.helperProfile.findUniqueOrThrow({
  where: { userId: suspendedHelper.id }
});
const walker = await prisma.bigieTransportProfile.create({
  data: {
    userId: helper.id,
    helperProfileId: helperProfile.id,
    method: "WALKER",
    status: "APPROVED"
  }
});
await prisma.bigieTransportProfile.create({
  data: {
    userId: suspendedHelper.id,
    helperProfileId: suspendedProfile.id,
    method: "WALKER",
    status: "APPROVED"
  }
});

async function seedTask(
  key: string,
  status: "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION",
  helperId: string,
  amount: number
) {
  const task = await prisma.bigieTask.create({
    data: {
      customerId: customer.id,
      idempotencyKey: `j3b-${stamp}-${key}`,
      status,
      category: "ERRAND",
      description: "J3 browser Walker task",
      publicDescription: "Collect a sealed parcel",
      confirmedPriceCents: amount,
      confirmedAt: new Date(),
      acceptedHelperId: helperId,
      acceptedTransportMethod: "WALKER",
      startedAt: new Date(),
      helperFinishedAt: status === "AWAITING_CUSTOMER_CONFIRMATION" ? new Date() : null
    }
  });
  const offer = await prisma.bigieOffer.create({
    data: {
      taskId: task.id,
      helperId,
      amountCents: amount,
      currency: "usd",
      status: "CONFIRMED",
      transportMethod: "WALKER",
      kind: "MATCH",
      revision: 1
    }
  });
  await prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
  return task;
}

const cancelTask = await seedTask("cancel", "IN_PROGRESS", helper.id, 2400);
const disagreeTask = await seedTask("disagree", "AWAITING_CUSTOMER_CONFIRMATION", helper.id, 2600);
const existingTask = await seedTask("existing", "IN_PROGRESS", helper.id, 2300);
const forceTask = await seedTask("force", "IN_PROGRESS", helper.id, 2200);
const suspendedTask = await seedTask("suspended", "IN_PROGRESS", suspendedHelper.id, 1800);

const existingReview = await prisma.bigieSupportReview.create({
  data: {
    taskId: existingTask.id,
    reason: "CANCEL_AFTER_START",
    status: "OPEN",
    openedByUserId: customer.id
  }
});

for (const task of [cancelTask, disagreeTask, existingTask, forceTask, suspendedTask]) {
  if (task.acceptedTransportMethod !== "WALKER") {
    throw new Error("J3 fixtures require MATCH Walker transport");
  }
}

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("J3 browser fixtures changed a real null courier profile");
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
  throw new Error("J3 browser fixtures changed the protected null courier profile");
}

process.env.RATE_LIMIT_KEY_PREFIX = `rl:j3b-${stamp}:`;
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_PILOT_USER_IDS = [customer.id, helper.id, suspendedHelper.id].join(",");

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
const adminUser = await prisma.user.findUniqueOrThrow({
  where: { id: admin.id },
  select: { id: true, roles: true, defaultRole: true, accountStatus: true }
});
const customerUser = await prisma.user.findUniqueOrThrow({
  where: { id: customer.id },
  select: { id: true, roles: true, defaultRole: true, accountStatus: true }
});
const helperUser = await prisma.user.findUniqueOrThrow({
  where: { id: helper.id },
  select: { id: true, roles: true, defaultRole: true, accountStatus: true }
});

async function call(path: string, token: string) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    headers: { authorization: `Bearer ${token}`, "x-duts-test-ns": `j3b-${stamp}` }
  });
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: response.status, body };
}

try {
  const adminToken = issueToken(adminUser);
  const customerToken = issueToken(customerUser);
  const helperToken = issueToken(helperUser);
  const adminQueue = await call("/v1/admin/bigie/support-reviews?status=OPEN", adminToken);
  if (adminQueue.status !== 200) throw new Error("API-verify admin support queue failed");
  const customerTask = await call(`/v1/bigie/tasks/${cancelTask.id}`, customerToken);
  if (customerTask.status !== 200) throw new Error("API-verify customer task failed");
  if ((customerTask.body?.task as { acceptedTransportMethod?: string }).acceptedTransportMethod !== "WALKER") {
    throw new Error("API-verify customer task is not Walker");
  }
  if ((customerTask.body?.task as { status?: string }).status !== "IN_PROGRESS") {
    throw new Error("API-verify cancel task is not IN_PROGRESS");
  }
  const helperJob = await call(`/v1/bigie/helpers/jobs/${cancelTask.id}`, helperToken);
  if (helperJob.status !== 200) throw new Error("API-verify helper job failed");
  if ((helperJob.body?.job as { acceptedTransportMethod?: string }).acceptedTransportMethod !== "WALKER") {
    throw new Error("API-verify helper job is not Walker");
  }
  const awaiting = await call(`/v1/bigie/tasks/${disagreeTask.id}`, customerToken);
  if ((awaiting.body?.task as { status?: string }).status !== "AWAITING_CUSTOMER_CONFIRMATION") {
    throw new Error("API-verify awaiting task mismatch");
  }
  const existing = ((adminQueue.body?.reviews as Array<{ id: string }>) ?? []).some(
    (row) => row.id === existingReview.id
  );
  if (!existing) throw new Error("API-verify existing support review missing from queue");
} finally {
  await closeLocalTestResources({ server: httpServer, io });
}

const dir = join(tmpdir(), "duts-j3");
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
        helper: { id: helper.id, email: email("walker-helper"), helperProfileId: helperProfile.id },
        suspendedHelper: { id: suspendedHelper.id, helperProfileId: suspendedProfile.id }
      },
      transports: { walker: { id: walker.id, method: "WALKER" } },
      tasks: {
        cancel: { id: cancelTask.id, method: "WALKER", status: "IN_PROGRESS" },
        disagree: { id: disagreeTask.id, method: "WALKER", status: "AWAITING_CUSTOMER_CONFIRMATION" },
        existing: { id: existingTask.id, method: "WALKER" },
        force: { id: forceTask.id, method: "WALKER" },
        suspended: { id: suspendedTask.id, method: "WALKER" }
      },
      reviews: { existing: { id: existingReview.id, reason: "CANCEL_AFTER_START" } },
      pilotUserIds: [customer.id, helper.id, suspendedHelper.id]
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
    cancelTaskId: cancelTask.id,
    disagreeTaskId: disagreeTask.id,
    forceTaskId: forceTask.id,
    existingReviewId: existingReview.id,
    helperId: helper.id,
    adminId: admin.id
  })
);
await prisma.$disconnect();
