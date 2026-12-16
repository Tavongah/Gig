/**
 * Stage J3 identity: guests, flag, allowlist, suspend, revoked tokens, unaccepted helpers.
 * Synthetic users on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 *
 * Run: npx tsx scripts/test-j3-auth.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { UserRole } from "@prisma/client";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];

function email(label: string) {
  return `j3a-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j3a-${stamp}:`;
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j3a-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const customer = await person("customer", {
    fullName: "J3A Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const outsider = await person("outsider", {
    fullName: "J3A Outsider",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const helper = await person("helper", {
    fullName: "J3A Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const unaccepted = await person("unaccepted", {
    fullName: "J3A Unaccepted",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const suspendedHelper = await person("suspended-helper", {
    fullName: "J3A Suspended Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "SUSPENDED" } }
  });
  const globalSuspend = await person("global-suspend", {
    fullName: "J3A Global Suspend",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "SUSPENDED"
  });
  const notAllowed = await person("not-allowed", {
    fullName: "J3A Not Allowed",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const deleted = await person("deleted", {
    fullName: "J3A Deleted",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  await prisma.user.update({
    where: { id: deleted.id },
    data: { email: `deleted+${deleted.id}@deleted.local`, fullName: "Deleted User", passwordHash: null }
  });

  const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
  await prisma.bigieTransportProfile.create({
    data: { userId: helper.id, helperProfileId: helperProfile.id, method: "WALKER", status: "APPROVED" }
  });
  const suspendedProfile = await prisma.helperProfile.findUniqueOrThrow({
    where: { userId: suspendedHelper.id }
  });
  await prisma.bigieTransportProfile.create({
    data: {
      userId: suspendedHelper.id,
      helperProfileId: suspendedProfile.id,
      method: "WALKER",
      status: "APPROVED"
    }
  });

  process.env.BIGIE_PILOT_USER_IDS = [
    customer.id,
    outsider.id,
    helper.id,
    unaccepted.id,
    suspendedHelper.id,
    globalSuspend.id,
    deleted.id
  ].join(",");

  async function seed(key: string, helperId: string) {
    const task = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j3a-${stamp}-${key}`,
        status: "IN_PROGRESS",
        category: "ERRAND",
        publicDescription: "Collect a sealed parcel",
        confirmedPriceCents: 2100,
        confirmedAt: new Date(),
        acceptedHelperId: helperId,
        acceptedTransportMethod: "WALKER",
        startedAt: new Date()
      }
    });
    const offer = await prisma.bigieOffer.create({
      data: {
        taskId: task.id,
        helperId,
        amountCents: 2100,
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

  const running = await seed("running", helper.id);
  const suspendedTask = await seed("suspended", suspendedHelper.id);

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const ns = `j3a-${stamp}`;

  async function call(path: string, init: RequestInit = {}, token?: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", ns);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body };
  }

  try {
    process.env.BIGIE_ENABLED = "";
    delete process.env.BIGIE_ENABLED;
    const hidden = await call(`/v1/bigie/tasks/${running.id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: "Stop" })
    }, issueToken(customer));
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "FEATURE_DISABLED");
    process.env.BIGIE_ENABLED = "true";
    check("flag off hides participant cancel");

    const blocked = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Stop" }) },
      issueToken(notAllowed)
    );
    assert.equal(blocked.status, 404);
    assert.notEqual(blocked.body?.code, "PILOT_NOT_ALLOWED");
    check("a live account who is not on the task cannot cancel it");

    const guest = await call(`/v1/bigie/tasks/${running.id}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: "Stop" })
    });
    assert.equal(guest.status, 401);
    const gone = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Stop" }) },
      issueToken(deleted)
    );
    assert.equal(gone.status, 401);
    const frozen = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Stop" }) },
      issueToken(globalSuspend)
    );
    assert.equal(frozen.status, 403);
    assert.equal(frozen.body?.code, "ACCOUNT_SUSPENDED");
    check("guest, deleted, and globally suspended accounts are denied");

    const live = issueToken(customer);
    const logout = await fetch(`http://127.0.0.1:${port}/v1/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${live}`, "x-duts-test-ns": ns }
    });
    assert.equal(logout.status, 200);
    const revoked = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Stop" }) },
      live
    );
    assert.equal(revoked.status, 401);
    check("revoked customer token is 401");

    const outsiderCancel = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Stop" }) },
      issueToken(outsider)
    );
    assert.equal(outsiderCancel.status, 404);
    const unacceptedJob = await call(`/v1/bigie/helpers/jobs/${running.id}`, {}, issueToken(unaccepted));
    assert.equal(unacceptedJob.status, 200);
    assert.equal((unacceptedJob.body?.job as { availability?: string }).availability, "unavailable");
    const unacceptedStart = await call(
      `/v1/bigie/tasks/${running.id}/start`,
      { method: "POST", body: "{}" },
      issueToken(unaccepted)
    );
    assert.equal(unacceptedStart.status, 404);
    check("unrelated customer and unaccepted helper cannot act on the task");

    const suspendedJobs = await call("/v1/bigie/helpers/jobs", {}, issueToken(suspendedHelper));
    assert.equal(suspendedJobs.status, 403);
    assert.equal(suspendedJobs.body?.code, "HELPER_SUSPENDED");
    const suspendedHistory = await call("/v1/bigie/helpers/accepted", {}, issueToken(suspendedHelper));
    assert.equal(suspendedHistory.status, 200);
    const historyTasks = (suspendedHistory.body?.tasks as Array<{ id: string }>) ?? [];
    assert.ok(historyTasks.some((row) => row.id === suspendedTask.id));
    const suspendedStart = await call(
      `/v1/bigie/tasks/${suspendedTask.id}/start`,
      { method: "POST", body: "{}" },
      issueToken(suspendedHelper)
    );
    assert.equal(suspendedStart.status, 403);
    assert.equal(suspendedStart.body?.code, "HELPER_SUSPENDED");
    check("suspended helper can read accepted history but cannot bid or mutate work");

    const stripped = issueToken(customer);
    await prisma.user.update({
      where: { id: customer.id },
      data: { roles: [] as UserRole[], defaultRole: UserRole.CLIENT }
    });
    const lostRole = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Stop" }) },
      stripped
    );
    assert.equal(lostRole.status, 200);
    check("a live account can cancel their own task without a CLIENT role");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.bigieSupportReview.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    });
    await prisma.bigieOffer.deleteMany({
      where: { OR: [{ helperId: { in: createdUsers } }, { task: { customerId: { in: createdUsers } } }] }
    });
    await prisma.bigieTask.deleteMany({
      where: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] }
    });
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j3a-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J3 auth passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j3 auth failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
