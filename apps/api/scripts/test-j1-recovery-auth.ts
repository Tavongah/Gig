/**
 * Stage J1 recovery authorization: non-admins and invalid sessions are denied.
 * Synthetic users on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-j1-recovery-auth.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { UserRole } from "@prisma/client";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const createdMerchants: string[] = [];

function email(label: string) {
  return `j1a-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j1a-${stamp}:`;
  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: {
        ...data,
        email: email(label),
        passwordHash: data.passwordHash ?? "j1a-hash",
        emailVerified: true,
        profileCompleted: true
      },
      select: { id: true, roles: true, accountStatus: true, defaultRole: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", {
    fullName: "J1A Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const customer = await person("customer", {
    fullName: "J1A Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const courier = await person("courier", {
    fullName: "J1A Courier",
    roles: ["WORKER"],
    defaultRole: "WORKER",
    accountStatus: "APPROVED",
    workerProfile: {
      create: {
        bio: "j1a",
        city: "Harare",
        serviceArea: "Harare",
        deliveryEligible: true,
        transportMode: "WALKING",
        courierApprovalStatus: "APPROVED"
      }
    }
  });
  const helper = await person("helper", {
    fullName: "J1A Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const seller = await person("seller", {
    fullName: "J1A Seller",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const merchant = await prisma.merchant.create({
    data: {
      name: `j1a-shop-${stamp}`,
      ownerUserId: seller.id,
      contactName: "J1A",
      phone: "+263770000001",
      whatsappPhone: `+26377${String(stamp).slice(-7)}`,
      locationLabel: "Harare",
      latitude: -17.8,
      longitude: 31.0,
      category: "GROCERY"
    }
  });
  createdMerchants.push(merchant.id);

  const suspendedAdmin = await person("sus-admin", {
    fullName: "J1A Suspended Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "SUSPENDED"
  });
  const deleted = await person("deleted", {
    fullName: "Deleted User",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE",
    passwordHash: null
  });
  await prisma.user.update({
    where: { id: deleted.id },
    data: { email: `deleted+${deleted.id}@deleted.local`, fullName: "Deleted User", passwordHash: null }
  });
  const stripped = await person("stripped", {
    fullName: "J1A Stripped",
    roles: ["ADMIN", "CLIENT"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const ns = `j1a-${stamp}`;

  async function call(path: string, token?: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", ns);
    return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
  }

  try {
    const guest = await call("/v1/admin/delivery-recoveries");
    assert.equal(guest.status, 401);
    check("guest is denied");

    const cases: Array<[string, string, number]> = [
      ["customer", issueToken(customer), 403],
      ["courier", issueToken(courier), 403],
      ["helper", issueToken(helper), 403],
      ["seller-owner", issueToken(seller), 403],
      ["globally-suspended-admin", issueToken(suspendedAdmin), 403],
      ["deleted", issueToken(deleted), 401]
    ];
    for (const [label, token, expected] of cases) {
      const res = await call("/v1/admin/delivery-recoveries", token);
      assert.equal(res.status, expected, `${label} ${res.status}`);
    }
    check("customer, courier, helper, seller-owner, suspended admin, and deleted are denied");

    const liveAdmin = issueToken(admin);
    const logout = await call("/v1/auth/logout", liveAdmin, { method: "POST" });
    assert.equal(logout.status, 200);
    const revoked = await call("/v1/admin/delivery-recoveries", liveAdmin);
    assert.equal(revoked.status, 401);
    check("revoked admin token is 401");

    const strippedToken = issueToken(stripped);
    await prisma.user.update({
      where: { id: stripped.id },
      data: { roles: [UserRole.CLIENT], defaultRole: UserRole.CLIENT }
    });
    const removed = await call("/v1/admin/delivery-recoveries", strippedToken);
    assert.equal(removed.status, 403);
    check("removed ADMIN is 403 with a still-signed token");
  } finally {
    await prisma.merchant.deleteMany({ where: { id: { in: createdMerchants } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j1a-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J1 recovery auth passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j1 auth failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
