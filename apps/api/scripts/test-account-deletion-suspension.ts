/**
 * Account deletion and suspension stay separate.
 * Local regression database only. Does not print emails, phones, tokens, or secrets.
 *
 * Run: npx tsx scripts/test-account-deletion-suspension.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Server as SocketServer } from "socket.io";
import { AccountStatus } from "@prisma/client";
import { prisma } from "../src/config/prisma.js";
import { connectRedis } from "../src/config/redis.js";
import { createApp } from "../src/app.js";
import { setSocketServer } from "../src/lib/socket.js";
import { configureRealtime } from "../src/modules/realtime/realtime.service.js";
import { hashPassword } from "../src/lib/password.js";
import { issueToken } from "../src/modules/auth/auth.service.js";
import { closeLocalTestResources } from "./local-regression-guard.js";
import { ensureWhatsAppCommerceCustomer } from "../src/modules/commerce/commerce-customer.service.js";
import { AppError } from "../src/lib/errors.js";

const stamp = Date.now();
const password = "DeleteTest1";
const emails = {
  voluntary: `del-vol-${stamp}@example.test`,
  suspended: `del-sus-${stamp}@example.test`,
  liveSuspend: `del-live-${stamp}@example.test`,
  admin: `del-admin-${stamp}@example.test`
};
const phones = {
  voluntary: `+26377111${String(stamp).slice(-4)}`,
  suspended: `+26377222${String(stamp).slice(-4)}`
};

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

let API = "http://127.0.0.1:9/v1";

async function request(path: string, init: RequestInit = {}, token?: string) {
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body) headers.set("Content-Type", "application/json");
  if (token) headers.set("authorization", `Bearer ${token}`);
  const res = await fetch(`${API}${path}`, { ...init, headers, signal: AbortSignal.timeout(15000) });
  const body = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, body };
}

async function main() {
  process.env.NOTIFICATION_TRANSPORT = "mock";
  await connectRedis();
  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  await configureRealtime(io);
  setSocketServer(io);
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const port = (httpServer.address() as AddressInfo).port;
  API = `http://127.0.0.1:${port}/v1`;

  const passwordHash = await hashPassword(password);
  const voluntary = await prisma.user.create({
    data: {
      email: emails.voluntary,
      fullName: "Voluntary Delete",
      phoneNumber: phones.voluntary,
      passwordHash,
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    }
  });
  const suspendedOwner = await prisma.user.create({
    data: {
      email: emails.suspended,
      fullName: "Suspended Then Delete",
      phoneNumber: phones.suspended,
      passwordHash,
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    }
  });
  const liveSuspend = await prisma.user.create({
    data: {
      email: emails.liveSuspend,
      fullName: "Live Suspended",
      passwordHash,
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    }
  });
  const admin = await prisma.user.create({
    data: {
      email: emails.admin,
      fullName: "Deletion Admin",
      passwordHash,
      roles: ["ADMIN"],
      defaultRole: "ADMIN",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    }
  });

  try {
    const voluntaryToken = issueToken(voluntary);
    const deleted = await request("/auth/me", { method: "DELETE" }, voluntaryToken);
    assert.equal(deleted.status, 200);
    const voluntaryRow = await prisma.user.findUniqueOrThrow({ where: { id: voluntary.id } });
    assert.equal(voluntaryRow.accountStatus, AccountStatus.DELETED);
    assert.notEqual(voluntaryRow.accountStatus, AccountStatus.SUSPENDED);
    assert.equal(voluntaryRow.phoneNumber, null);
    assert.equal(voluntaryRow.fullName, "Deleted User");
    const deleteAudit = await prisma.auditLog.findFirst({
      where: { entityId: voluntary.id, action: "account.delete" }
    });
    assert.ok(deleteAudit);
    check("voluntary deletion marks the account deleted and does not suspend it");

    const oldSession = await request("/auth/me", {}, voluntaryToken);
    assert.equal(oldSession.status, 401);
    assert.equal(oldSession.body.error, "ACCOUNT_DELETED");
    check("a deleted account token cannot keep using the old session");

    const reregister = await request("/auth/register/customer", {
      method: "POST",
      body: JSON.stringify({
        fullName: "Returned Customer",
        email: emails.voluntary,
        phoneNumber: phones.voluntary,
        password,
        confirmPassword: password,
        acceptTerms: true
      })
    });
    assert.equal(reregister.status, 201);
    check("a voluntarily deleted customer can register again with the same email and phone");

    const adminToken = issueToken(admin);
    const missingReason = await request(
      `/admin/accounts/${liveSuspend.id}/suspend`,
      { method: "POST", body: JSON.stringify({}) },
      adminToken
    );
    assert.equal(missingReason.status, 422);
    const suspended = await request(
      `/admin/accounts/${liveSuspend.id}/suspend`,
      { method: "POST", body: JSON.stringify({ reason: "Serious policy violation" }) },
      adminToken
    );
    assert.equal(suspended.status, 200);
    const liveRow = await prisma.user.findUniqueOrThrow({ where: { id: liveSuspend.id } });
    assert.equal(liveRow.accountStatus, AccountStatus.SUSPENDED);
    const suspendAudit = await prisma.auditLog.findFirst({
      where: { entityId: liveSuspend.id, action: "account.global_suspend" }
    });
    assert.equal((suspendAudit?.metadata as { reason?: string } | null)?.reason, "Serious policy violation");
    const listed = await request("/admin/users?status=SUSPENDED", {}, adminToken);
    assert.equal(listed.status, 200);
    const listedUsers = listed.body.users as Array<{ id: string; displayStatus: string }>;
    assert.ok(listedUsers.some((row) => row.id === liveSuspend.id && row.displayStatus === "SUSPENDED"));
    check("admin suspension requires a reason, writes an audit record, and lists as suspended");

    const suspendLogin = await request("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email: emails.liveSuspend, password })
    });
    assert.equal(suspendLogin.status, 403);
    assert.equal(suspendLogin.body.error, "ACCOUNT_SUSPENDED");
    check("a suspended account cannot sign in");

    await prisma.user.update({
      where: { id: suspendedOwner.id },
      data: { accountStatus: "SUSPENDED" }
    });
    await prisma.auditLog.create({
      data: {
        actorId: admin.id,
        action: "account.global_suspend",
        entity: "User",
        entityId: suspendedOwner.id,
        metadata: { reason: "Fraud investigation hold" }
      }
    });
    const suspendedToken = issueToken({
      ...suspendedOwner,
      accountStatus: "SUSPENDED"
    });
    const suspendedDelete = await request("/auth/me", { method: "DELETE" }, suspendedToken);
    assert.equal(suspendedDelete.status, 200);
    const suspendedDeletedRow = await prisma.user.findUniqueOrThrow({ where: { id: suspendedOwner.id } });
    assert.equal(suspendedDeletedRow.accountStatus, AccountStatus.DELETED);
    const blocked = await request("/auth/register/customer", {
      method: "POST",
      body: JSON.stringify({
        fullName: "Restricted Return",
        email: emails.suspended,
        phoneNumber: phones.suspended,
        password,
        confirmPassword: password,
        acceptTerms: true
      })
    });
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.error, "ACCOUNT_RESTRICTED");
    await assert.rejects(
      () => ensureWhatsAppCommerceCustomer(phones.suspended),
      (error: unknown) => error instanceof AppError && error.code === "ACCOUNT_RESTRICTED"
    );
    check("deleting a suspended account keeps the restriction and still marks the row deleted");

    const deletedList = await request("/admin/users?status=DELETED", {}, adminToken);
    const deletedUsers = deletedList.body.users as Array<{ id: string; displayStatus: string }>;
    assert.ok(deletedUsers.some((row) => row.id === voluntary.id && row.displayStatus === "DELETED"));
    assert.ok(deletedUsers.some((row) => row.id === suspendedOwner.id && row.displayStatus === "DELETED"));
    check("admin user list distinguishes deleted accounts from suspended accounts");

    const unsuspend = await request(
      `/admin/accounts/${liveSuspend.id}/unsuspend`,
      { method: "POST", body: JSON.stringify({ reason: "Review completed restore" }) },
      adminToken
    );
    assert.equal(unsuspend.status, 200);
    const restored = await prisma.user.findUniqueOrThrow({ where: { id: liveSuspend.id } });
    assert.equal(restored.accountStatus, AccountStatus.ACTIVE);
    check("admin can lift a live suspension with a recorded reason");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    await prisma.accountRestriction.deleteMany({
      where: { sourceUserId: { in: [voluntary.id, suspendedOwner.id, liveSuspend.id] } }
    });
    await prisma.auditLog.deleteMany({
      where: { entityId: { in: [voluntary.id, suspendedOwner.id, liveSuspend.id, admin.id] } }
    });
    await prisma.user.deleteMany({
      where: {
        OR: [
          { id: { in: [voluntary.id, suspendedOwner.id, liveSuspend.id, admin.id] } },
          { email: emails.voluntary }
        ]
      }
    });
    await new Promise<void>((resolve, reject) => httpServer.close((error) => (error ? reject(error) : resolve())));
    io.close();
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
