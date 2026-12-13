/**
 * Stage J2 Bigie admin authorization: non-admins and invalid sessions are denied.
 * Synthetic users on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-j2-admin-auth.ts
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
const createdMerchants: string[] = [];

function email(label: string) {
  return `j2a-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j2a-${stamp}:`;
  const previousFlag = process.env.BIGIE_ENABLED;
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
      data: {
        ...data,
        email: email(label),
        passwordHash: data.passwordHash ?? "j2a-hash",
        emailVerified: true,
        profileCompleted: true
      },
      select: { id: true, roles: true, accountStatus: true, defaultRole: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", {
    fullName: "J2A Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const customer = await person("customer", {
    fullName: "J2A Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const courier = await person("courier", {
    fullName: "J2A Courier",
    roles: ["WORKER"],
    defaultRole: "WORKER",
    accountStatus: "APPROVED",
    workerProfile: {
      create: {
        bio: "j2a",
        city: "Harare",
        serviceArea: "Harare",
        deliveryEligible: true,
        transportMode: "WALKING",
        courierApprovalStatus: "APPROVED"
      }
    }
  });
  const helper = await person("helper", {
    fullName: "J2A Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const seller = await person("seller", {
    fullName: "J2A Seller",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const merchant = await prisma.merchant.create({
    data: {
      name: `j2a-shop-${stamp}`,
      ownerUserId: seller.id,
      contactName: "J2A",
      phone: "+263770000002",
      whatsappPhone: `+26377${String(stamp).slice(-7)}`,
      locationLabel: "Harare",
      latitude: -17.8,
      longitude: 31.0,
      category: "GROCERY"
    }
  });
  createdMerchants.push(merchant.id);

  const suspendedAdmin = await person("sus-admin", {
    fullName: "J2A Suspended Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "SUSPENDED"
  });
  const deleted = await person("deleted", {
    fullName: "Deleted User",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  await prisma.user.update({
    where: { id: deleted.id },
    data: { email: `deleted+${deleted.id}@deleted.local`, fullName: "Deleted User", passwordHash: null }
  });
  const stripped = await person("stripped", {
    fullName: "J2A Stripped",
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
  const ns = `j2a-${stamp}`;
  const paths = [
    "/v1/admin/bigie/helpers",
    "/v1/admin/bigie/transport",
    "/v1/admin/bigie/support-reviews",
    "/v1/admin/bigie/tasks",
    "/v1/admin/operations"
  ];

  async function call(path: string, token?: string) {
    const headers = new Headers();
    if (token) headers.set("authorization", `Bearer ${token}`);
    headers.set("x-duts-test-ns", ns);
    return fetch(`http://127.0.0.1:${port}${path}`, { headers });
  }

  try {
    for (const path of paths) {
      const guest = await call(path);
      assert.equal(guest.status, 401, `guest ${path} ${guest.status}`);
    }
    check("guest is denied on Bigie admin and operations");

    const cases: Array<[string, string, number]> = [
      ["customer", issueToken(customer), 403],
      ["courier", issueToken(courier), 403],
      ["helper", issueToken(helper), 403],
      ["seller-owner", issueToken(seller), 403],
      ["globally-suspended-admin", issueToken(suspendedAdmin), 403],
      ["deleted", issueToken(deleted), 401]
    ];
    for (const [label, token, expected] of cases) {
      for (const path of paths) {
        const res = await call(path, token);
        assert.equal(res.status, expected, `${label} ${path} ${res.status}`);
      }
    }
    check("customer, courier, helper, seller-owner, suspended admin, and deleted are denied");

    const liveAdmin = issueToken(admin);
    const logout = await fetch(`http://127.0.0.1:${port}/v1/auth/logout`, {
      method: "POST",
      headers: { authorization: `Bearer ${liveAdmin}`, "x-duts-test-ns": ns }
    });
    assert.equal(logout.status, 200);
    for (const path of paths) {
      const revoked = await call(path, liveAdmin);
      assert.equal(revoked.status, 401, `revoked ${path}`);
    }
    check("revoked admin token is 401");

    const strippedToken = issueToken(stripped);
    await prisma.user.update({
      where: { id: stripped.id },
      data: { roles: [UserRole.CLIENT], defaultRole: UserRole.CLIENT }
    });
    for (const path of paths) {
      const removed = await call(path, strippedToken);
      assert.equal(removed.status, 403, `removed ADMIN ${path}`);
    }
    check("removed ADMIN is 403 with a still-signed token");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    await prisma.merchant.deleteMany({ where: { id: { in: createdMerchants } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j2a-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J2 admin auth passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j2 auth failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
