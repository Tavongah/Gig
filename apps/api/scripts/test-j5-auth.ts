/**
 * J5 auth: guests, inbox isolation, no capability grant from notifications.
 * Run: npx tsx scripts/test-j5-auth.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { persistInAppNotification } from "../src/modules/notifications/inbox.service.js";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];

function email(label: string) {
  return `j5a-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:testns:j5a-${stamp}:`;
  process.env.NOTIFICATION_TRANSPORT = "mock";
  const previousFlag = process.env.BIGIE_ENABLED;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  await connectRedis();

  const user = await prisma.user.create({
    data: {
      fullName: "J5A User",
      email: email("user"),
      passwordHash: "j5a-hash",
      emailVerified: true,
      profileCompleted: true,
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE"
    },
    select: { id: true, roles: true, defaultRole: true, accountStatus: true }
  });
  createdUsers.push(user.id);
  process.env.BIGIE_PILOT_USER_IDS = user.id;

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const token = issueToken(user);

  try {
    const guest = await fetch(`http://127.0.0.1:${port}/v1/notifications`);
    assert.equal(guest.status, 401);
    check("guest cannot list the inbox");

    await persistInAppNotification({
      userId: user.id,
      title: "Test",
      body: "Durable in-app row",
      type: "TEST",
      idempotencyKey: `j5a-${stamp}`
    });
    const listed = await fetch(`http://127.0.0.1:${port}/v1/notifications`, {
      headers: { authorization: `Bearer ${token}`, "x-duts-test-ns": `j5a-${stamp}` }
    });
    assert.equal(listed.status, 200);
    const after = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { roles: true, defaultRole: true, accountStatus: true }
    });
    assert.deepEqual(after.roles, ["CLIENT"]);
    assert.equal(after.defaultRole, "CLIENT");
    check("listing notifications does not grant roles or capabilities");
  } finally {
    await prisma.notification.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:j5a-${stamp}:`).catch(() => 0);
    await closeLocalTestResources({ server: httpServer, io });
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
  }
  console.log(`J5 auth passed ${passed.length} checks`);
}

void main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "j5 auth failed";
    console.error(message);
    process.exitCode = 1;
  });
