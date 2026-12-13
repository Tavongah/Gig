/**
 * J4.1 auth: guests, flag, allowlist, no Spaces, no role grants.
 * Run: npx tsx scripts/test-j41-auth.ts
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
  return `j41a-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j41a-${stamp}:`;
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const storage = readFileSync(resolve(here, "../src/modules/bigie/private-storage.ts"), "utf8");
  assert.equal(storage.includes("uploadPrivateObject"), false);
  assert.equal(storage.includes("digitaloceanspaces"), false);
  assert.equal(storage.includes("BIGIE_SPACES_NOT_ACTIVATED"), true);
  const transportSource = readFileSync(resolve(here, "../src/modules/bigie/transport.service.ts"), "utf8");
  assert.equal(transportSource.includes("uploadPrivateObject"), false);
  assert.equal(transportSource.includes("WorkerProfile"), false);
  check("Bigie private storage is local and transport stays off Spaces and courier docs");

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  await connectRedis();

  const helper = await prisma.user.create({
    data: {
      fullName: "J41A Helper",
      email: email("helper"),
      passwordHash: "j41a-hash",
      emailVerified: true,
      profileCompleted: true,
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      helperProfile: { create: { status: "APPROVED" } }
    },
    select: { id: true, roles: true, defaultRole: true, accountStatus: true }
  });
  createdUsers.push(helper.id);
  process.env.BIGIE_PILOT_USER_IDS = helper.id;

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const token = issueToken(helper);

  try {
    const guest = await fetch(`http://127.0.0.1:${port}/v1/bigie/helpers/vehicles`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ method: "CAR", plate: "ABC1234" })
    });
    assert.equal(guest.status, 401);
    const offList = await prisma.user.create({
      data: {
        fullName: "J41A Off",
        email: email("off"),
        passwordHash: "j41a-hash",
        emailVerified: true,
        profileCompleted: true,
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE"
      },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true }
    });
    createdUsers.push(offList.id);
    const offToken = issueToken(offList);
    const denied = await fetch(`http://127.0.0.1:${port}/v1/bigie/helpers/vehicles`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${offToken}` },
      body: JSON.stringify({ method: "CAR", plate: "ABC1234" })
    });
    assert.equal(denied.status === 403 || denied.status === 404, true);
    const ok = await fetch(`http://127.0.0.1:${port}/v1/bigie/helpers/me`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(ok.status, 200);
    check("guests 401 and off-allowlist cannot register vehicles");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j41a-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J4.1 auth passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j41 auth failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
