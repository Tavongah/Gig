/**
 * Stage J4 identity: guests, flag, allowlist, transport isolation from courier docs.
 * Synthetic users on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 *
 * Run: npx tsx scripts/test-j4-auth.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));

function email(label: string) {
  return `j4a-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j4a-${stamp}:`;
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const transportSource = readFileSync(resolve(here, "../src/modules/bigie/transport.service.ts"), "utf8");
  assert.equal(transportSource.includes("WorkerProfile"), false);
  assert.equal(transportSource.includes("governmentIdFrontKey"), false);
  assert.equal(transportSource.includes("deliveryEligible"), false);
  assert.equal(transportSource.includes("prisma.user.update"), false);
  assert.equal(transportSource.includes("uploadPrivateObject"), false);
  assert.equal(transportSource.includes("VERIFIED"), false);
  const lifecycleSource = readFileSync(resolve(here, "../src/modules/bigie/task-lifecycle.service.ts"), "utf8");
  for (const banned of ["prisma.payment", "prisma.gig", "prisma.commerceOrder"]) {
    assert.equal(lifecycleSource.includes(banned), false, banned);
  }
  check("transport stays off courier docs, roles, and object storage");

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j4a-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const customer = await person("customer", {
    fullName: "J4A Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const helper = await person("helper", {
    fullName: "J4A Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  assert.equal(customer.roles.includes("ADMIN"), false);
  process.env.BIGIE_PILOT_USER_IDS = [helper.id].join(",");

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const ns = `j4a-${stamp}`;
  const helperToken = issueToken(helper);
  const customerToken = issueToken(customer);

  async function call(path: string, init: RequestInit = {}, auth?: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    if (auth) headers.set("authorization", `Bearer ${auth}`);
    headers.set("x-duts-test-ns", ns);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body };
  }

  try {
    const guest = await call("/v1/bigie/helpers/transport", {
      method: "POST",
      body: JSON.stringify({ method: "WALKER" })
    });
    assert.equal(guest.status, 401);
    const offAllowlist = await call(
      "/v1/bigie/helpers/transport",
      { method: "POST", body: JSON.stringify({ method: "WALKER" }) },
      customerToken
    );
    assert.equal(offAllowlist.status === 403 || offAllowlist.status === 404, true);
    const helperApply = await call(
      "/v1/bigie/helpers/transport",
      { method: "POST", body: JSON.stringify({ method: "WALKER" }) },
      helperToken
    );
    assert.equal(helperApply.status === 200 || helperApply.status === 201, true);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: helper.id },
      select: { roles: true, defaultRole: true, accountStatus: true }
    });
    assert.deepEqual(after.roles, ["CLIENT"]);
    assert.equal(after.defaultRole, "CLIENT");
    assert.equal(after.accountStatus, "ACTIVE");
    check("guests and off-allowlist cannot apply; helper apply does not grant ADMIN or CLIENT extras");

    process.env.BIGIE_ENABLED = "";
    delete process.env.BIGIE_ENABLED;
    const hidden = await call(
      "/v1/bigie/helpers/transport",
      { method: "POST", body: JSON.stringify({ method: "CAR" }) },
      helperToken
    );
    assert.equal(hidden.status, 404);
    process.env.BIGIE_ENABLED = "true";
    check("Bigie flag off hides transport apply");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j4a-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J4 auth passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j4 auth failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
