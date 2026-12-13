/**
 * Checkpoint I5 reviewed CLIENT access.
 * Synthetic fixtures on 127.0.0.1:55432/duts_gig_dev. Dry-run does not write.
 * Grants and courier-status copies name synthetic ids only.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-legacy-client-access-i5.ts
 */
import "./local-regression-isolate.js";
import "./local-regression-guard-autorun.js";
import { blankOutboundCredentials, installLocalTestNetworkGuard } from "./local-regression-guard.js";

blankOutboundCredentials();
installLocalTestNetworkGuard();

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Prisma } from "@prisma/client";
import type { AddressInfo } from "node:net";
import jwt from "jsonwebtoken";

const here = dirname(fileURLToPath(import.meta.url));
const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { getAccountCapabilities } = await import("../src/modules/account/capabilities.service.js");
  const access = await import("../src/modules/account/legacy-client-access.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");

  const stamp = Date.now();
  const createdUsers: string[] = [];
  const sellerIds: string[] = [];
  let server: Server | undefined;
  let ioServer: { close: () => void } | undefined;
  const previousBigie = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  const previousHold = process.env.LEGACY_GRANT_LOCK_HOLD_MS;

  function email(label: string) {
    return `i5-${stamp}-${label}@example.com`;
  }

  async function snapshot(exceptIds: string[]) {
    const filter =
      exceptIds.length === 0 ? Prisma.sql`TRUE` : Prisma.sql`u."id" <> ALL(${exceptIds}::text[])`;
    const rows = await prisma.$queryRaw<
      Array<{
        users: number;
        with_client: number;
        null_courier: number;
        dual_null: number;
        approved_courier: number;
        suspended: number;
      }>
    >`
      SELECT
        count(*)::int AS users,
        count(*) FILTER (WHERE 'CLIENT' = ANY(u."roles"))::int AS with_client,
        count(*) FILTER (WHERE wp."id" IS NOT NULL AND wp."courierApprovalStatus" IS NULL)::int AS null_courier,
        count(*) FILTER (
          WHERE cardinality(u."roles") > 1
            AND 'WORKER' = ANY(u."roles")
            AND wp."id" IS NOT NULL
            AND wp."courierApprovalStatus" IS NULL
        )::int AS dual_null,
        count(*) FILTER (WHERE wp."courierApprovalStatus" = 'APPROVED')::int AS approved_courier,
        count(*) FILTER (WHERE u."accountStatus" = 'SUSPENDED')::int AS suspended
      FROM "User" AS u
      LEFT JOIN "WorkerProfile" AS wp ON wp."userId" = u."id"
      WHERE ${filter}
    `;
    return rows[0];
  }

  async function user(input: {
    label: string;
    roles: Array<"CLIENT" | "WORKER" | "ADMIN">;
    accountStatus: "ACTIVE" | "APPROVED" | "PENDING_APPROVAL" | "SUSPENDED" | "REJECTED";
    courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
    profile?: boolean;
    deliveryEligible?: boolean;
    helper?: "APPROVED";
  }) {
    const row = await prisma.user.create({
      data: {
        email: email(input.label),
        fullName: `I5 ${input.label}`,
        passwordHash: "i5-fixture-hash",
        roles: input.roles,
        defaultRole: input.roles.includes("WORKER") ? "WORKER" : input.roles[0]!,
        accountStatus: input.accountStatus,
        emailVerified: true,
        profileCompleted: true,
        ...(input.profile === false
          ? {}
          : {
              workerProfile: {
                create: {
                  bio: "i5 fixture",
                  city: "Harare",
                  deliveryEligible: input.deliveryEligible ?? false,
                  transportMode: "BICYCLE",
                  ...(input.courier ? { courierApprovalStatus: input.courier } : {})
                }
              }
            }),
        ...(input.helper ? { helperProfile: { create: { status: input.helper } } } : {})
      },
      include: { workerProfile: true, helperProfile: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  try {
    const serverSource = readFileSync(resolve(here, "../src/server.ts"), "utf8");
    const appSource = readFileSync(resolve(here, "../src/app.ts"), "utf8");
    const authSource = readFileSync(resolve(here, "../src/modules/auth/auth.service.ts"), "utf8");
    const grantSource = readFileSync(resolve(here, "../src/modules/account/legacy-client-access.ts"), "utf8");
    const navigator = readFileSync(resolve(here, "../../mobile/src/navigation/ClientTabs.tsx"), "utf8");
    const accountScreen = readFileSync(resolve(here, "../../mobile/src/screens/shared/CustomerAccountScreen.tsx"), "utf8");
    assert.equal(serverSource.includes("legacy-client-access"), false);
    assert.equal(appSource.includes("applyLegacyClientGrants"), false);
    assert.equal(authSource.includes('expiresIn: "7d"'), true);
    const roleUpdate = grantSource.slice(grantSource.indexOf('UPDATE "User"'));
    const setClause = roleUpdate.slice(roleUpdate.indexOf("SET"), roleUpdate.indexOf("WHERE"));
    assert.equal(setClause.includes("reviewedAt"), false);
    assert.equal(setClause.includes("defaultRole"), false);
    assert.equal(setClause.includes("deliveryEligible"), false);
    assert.equal(setClause.includes("transportMode"), false);
    assert.equal(setClause.includes("accountStatus"), false);
    assert.ok(setClause.includes("CLIENT"));
    assert.ok(grantSource.includes("must not invent reviewedAt"));
    for (const title of ["Home", "Search", "Orders", "Cart", "Account"]) {
      assert.ok(navigator.includes(`title: "${title}"`), title);
    }
    assert.ok(accountScreen.includes("Shopping"));
    assert.ok(accountScreen.includes("Courier"));
    assert.ok(accountScreen.includes("NEEDS_REVIEW"));
    check("startup does not grant CLIENT, JWT stays 7 days, and shopping tabs stay");

    const dryRun = await access.runLegacyClientGrantCli([]);
    const reconcileDry = await access.runLegacyCourierNullReconcileCli([]);
    assert.equal(dryRun.mode, "dry-run");
    assert.equal(dryRun.granted, 0);
    assert.equal(dryRun.report.writes, 0);
    assert.equal(reconcileDry.mode, "dry-run");
    assert.equal(reconcileDry.updated, 0);
    const realBefore = await snapshot([]);
    const auditsBefore = await prisma.auditLog.count({
      where: { action: { in: [access.LEGACY_CLIENT_GRANT_ACTION, access.LEGACY_COURIER_NULL_RECONCILE_ACTION] } }
    });
    const dryAgain = await access.runLegacyClientGrantCli([]);
    assert.deepEqual(dryAgain.report, dryRun.report);
    assert.equal(await prisma.auditLog.count({
      where: { action: { in: [access.LEGACY_CLIENT_GRANT_ACTION, access.LEGACY_COURIER_NULL_RECONCILE_ACTION] } }
    }), auditsBefore);
    assert.deepEqual(await snapshot([]), realBefore);
    check("dry-run prints a plan and writes nothing");

    process.env.RATE_LIMIT_KEY_PREFIX = `rl:i5-${stamp}:`;
    const { connectRedis } = await import("../src/config/redis.js");
    await connectRedis().catch(() => undefined);
    const httpServer = createServer();
    const io = new SocketServer(httpServer, { cors: { origin: true } });
    ioServer = io;
    const app = createApp(io);
    httpServer.removeAllListeners("request");
    httpServer.on("request", app);
    server = httpServer;
    await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (httpServer.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    async function call(path: string, token?: string, init: RequestInit = {}) {
      const headers = new Headers(init.headers);
      if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
      if (token) headers.set("authorization", `Bearer ${token}`);
      if (!headers.has("x-duts-test-ns")) headers.set("x-duts-test-ns", `i5-${stamp}`);
      const response = await fetch(`${base}${path}`, { ...init, headers });
      const text = await response.text();
      let body: Json | null = null;
      if (text) {
        try {
          body = JSON.parse(text) as Json;
        } catch {
          body = { raw: true };
        }
      }
      return { status: response.status, body };
    }

    const guest = await call("/v1/commerce/shopping-areas");
    assert.equal(guest.status, 200);
    check("guest shopping areas stay open without CLIENT");

    const eligible = await user({
      label: "eligible",
      roles: ["WORKER"],
      accountStatus: "APPROVED",
      courier: "APPROVED",
      deliveryEligible: false
    });
    const seller = await prisma.seller.create({
      data: {
        ownerUserId: eligible.id,
        displayName: `I5 seller ${stamp}`,
        phone: `+26375${String(stamp).slice(-7)}`,
        pickupLocationLabel: "Harare",
        pickupLatitude: -17.82,
        pickupLongitude: 31.05,
        pickupContactName: "Counter",
        status: "ACTIVE"
      }
    });
    sellerIds.push(seller.id);
    await prisma.helperProfile.create({ data: { userId: eligible.id, status: "APPROVED" } });
    const profileBefore = eligible.workerProfile!;
    const token = issueToken({
      id: eligible.id,
      roles: ["WORKER"],
      accountStatus: "APPROVED",
      defaultRole: "WORKER"
    });
    const claims = jwt.decode(token) as { exp: number; iat: number; roles: string[] };
    assert.ok(claims.exp - claims.iat >= 6 * 24 * 60 * 60);
    assert.deepEqual(claims.roles, ["WORKER"]);

    const ordersBefore = await call("/v1/commerce/orders", token);
    assert.equal(ordersBefore.status, 200);
    const gigBefore = await call("/v1/gigs", token, { method: "POST", body: "{}" });
    assert.ok(gigBefore.status === 400 || gigBefore.status === 422);
    assert.equal(await prisma.gig.count({ where: { clientId: eligible.id } }), 0);
    delete process.env.BIGIE_ENABLED;
    const bigieOff = await call("/v1/bigie/tasks", token);
    assert.equal(bigieOff.status, 404);
    const beforeCaps = await getAccountCapabilities(eligible.id);
    assert.equal(beforeCaps.shopping.state, "APPROVED");
    assert.equal(beforeCaps.courier.state, "APPROVED");
    assert.equal(beforeCaps.courier.deliveryEligible, false);
    assert.equal(beforeCaps.bigie.customer.state, "UNAVAILABLE");
    assert.equal(beforeCaps.affiliate.state, "UNAVAILABLE");
    check("approved worker-only account can shop without a CLIENT grant and is still refused gig posting");

    const reasons = await access.reasonsForLegacyClientAccess(prisma, [eligible.id]);
    assert.equal(reasons.get(eligible.id), "eligible");
    const applied = await access.runLegacyClientGrantCli(["--apply", "--user-id", eligible.id]);
    assert.equal(applied.mode, "apply");
    assert.equal(applied.granted, 1);
    const again = await access.applyLegacyClientGrants(prisma, [eligible.id]);
    assert.equal(again.granted.length, 0);
    assert.equal(again.skipped[0]?.reasonCode, "already_client");
    const reloaded = await prisma.user.findUniqueOrThrow({
      where: { id: eligible.id },
      include: { workerProfile: true, helperProfile: true, ownedSellers: true }
    });
    assert.equal(reloaded.id, eligible.id);
    assert.equal(reloaded.workerProfile?.id, profileBefore.id);
    assert.deepEqual([...reloaded.roles].sort(), ["CLIENT", "WORKER"]);
    assert.equal(reloaded.roles.filter((role) => role === "CLIENT").length, 1);
    assert.equal(reloaded.defaultRole, "WORKER");
    assert.equal(reloaded.accountStatus, "APPROVED");
    assert.equal(reloaded.workerProfile?.courierApprovalStatus, "APPROVED");
    assert.equal(reloaded.workerProfile?.deliveryEligible, false);
    assert.equal(reloaded.workerProfile?.transportMode, "BICYCLE");
    assert.equal(reloaded.helperProfile?.status, "APPROVED");
    assert.equal(reloaded.ownedSellers[0]?.status, "ACTIVE");
    assert.equal(reloaded.ownedSellers[0]?.id, seller.id);
    const audits = await prisma.auditLog.findMany({
      where: { entityId: eligible.id, action: access.LEGACY_CLIENT_GRANT_ACTION }
    });
    assert.equal(audits.length, 1);
    assert.deepEqual(audits[0]?.metadata, { reasonCode: "eligible_approved_courier" });
    assert.equal(JSON.stringify(audits[0]).includes("@"), false);
    assert.equal(audits[0]?.actorId, null);
    const me = await call("/v1/auth/me", token);
    assert.equal(me.status, 200);
    const meUser = me.body?.user as Json;
    const meRoles = meUser.roles as string[];
    assert.ok(meRoles.includes("CLIENT"));
    assert.ok(meRoles.includes("WORKER"));
    assert.equal(meUser.defaultRole, "WORKER");
    const stale = jwt.decode(token) as { roles: string[] };
    assert.deepEqual(stale.roles, ["WORKER"]);
    const ordersAfter = await call("/v1/commerce/orders", token);
    assert.equal(ordersAfter.status, 200);
    const gigAfter = await call("/v1/gigs", token, { method: "POST", body: "{}" });
    assert.ok(gigAfter.status === 400 || gigAfter.status === 422);
    assert.equal(await prisma.gig.count({ where: { clientId: eligible.id } }), 0);
    process.env.BIGIE_ENABLED = "true";
    process.env.BIGIE_ACCESS = "pilot";
    process.env.BIGIE_PUBLIC_CUSTOMERS = "false";
    process.env.BIGIE_PILOT_USER_IDS = "";
    const bigieOpen = await call("/v1/bigie/tasks", token);
    assert.equal(bigieOpen.status, 200);
    assert.ok(Array.isArray((bigieOpen.body as Json | null)?.tasks));
    assert.equal(await prisma.bigieTask.count({ where: { customerId: eligible.id } }), 0);
    delete process.env.BIGIE_ENABLED;
    const afterCaps = await getAccountCapabilities(eligible.id);
    assert.equal(afterCaps.shopping.state, "APPROVED");
    assert.equal(afterCaps.courier.state, "APPROVED");
    assert.equal(afterCaps.courier.deliveryEligible, false);
    assert.equal(afterCaps.bigie.available, false);
    assert.equal(afterCaps.bigie.customer.state, "UNAVAILABLE");
    assert.equal(afterCaps.bigie.provider.state, "UNAVAILABLE");
    process.env.BIGIE_ENABLED = "true";
    process.env.BIGIE_PILOT_USER_IDS = eligible.id;
    const pilotCaps = await getAccountCapabilities(eligible.id);
    assert.equal(pilotCaps.bigie.customer.state, "APPROVED");
    assert.equal(pilotCaps.bigie.provider.state, "APPROVED");
    assert.equal(pilotCaps.shopping.state, "APPROVED");
    delete process.env.BIGIE_ENABLED;
    process.env.BIGIE_PILOT_USER_IDS = "";
    assert.equal(afterCaps.affiliate.state, "UNAVAILABLE");
    assert.equal(afterCaps.admin, false);
    const adminCall = await call(`/v1/admin/workers/${eligible.id}/approve`, token, { method: "POST", body: "{}" });
    assert.equal(adminCall.status, 403);
    check("explicit grant adds one CLIENT role and the old token reads the database");

    const product = await prisma.product.findFirst({
      where: { available: true, archived: false, merchant: { isActive: true, acceptsOrders: true } },
      select: { id: true }
    });
    const orderCount = await prisma.commerceOrder.count({ where: { customerId: eligible.id } });
    const checkoutCount = await prisma.commerceCheckout.count({ where: { customerId: eligible.id } });
    if (product) {
      const quote = await call("/v1/commerce/cart/quote", token, {
        method: "POST",
        body: JSON.stringify({ deferDelivery: true, lines: [{ productId: product.id, quantity: 1 }] })
      });
      assert.equal(quote.status, 200);
      const lines = quote.body?.lines as unknown[];
      assert.ok(Array.isArray(lines) && lines.length === 1);
      assert.equal(quote.body?.deliveryQuoteStatus, "deferred");
    }
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: eligible.id } }), orderCount);
    assert.equal(await prisma.commerceCheckout.count({ where: { customerId: eligible.id } }), checkoutCount);
    check(product ? "deferred cart quote is stored in the response and no order is placed" : "no local product was available, and no order was placed");

    await prisma.workerProfile.update({
      where: { userId: eligible.id },
      data: { courierApprovalStatus: "SUSPENDED" }
    });
    const courierSuspendedOrders = await call("/v1/commerce/orders", token);
    assert.equal(courierSuspendedOrders.status, 200);
    const matching = await call("/v1/gigs/worker/matching", token);
    assert.equal(matching.status, 403);
    assert.equal(matching.body?.error, "COURIER_SUSPENDED");
    const suspendedCaps = await getAccountCapabilities(eligible.id);
    assert.equal(suspendedCaps.shopping.state, "APPROVED");
    assert.equal(suspendedCaps.courier.state, "SUSPENDED");
    assert.equal(suspendedCaps.globallyRestricted, false);
    const stillClient = await prisma.user.findUniqueOrThrow({ where: { id: eligible.id }, select: { roles: true, accountStatus: true } });
    assert.ok(stillClient.roles.includes("CLIENT"));
    assert.equal(stillClient.accountStatus, "APPROVED");
    check("courier suspension keeps CLIENT and shopping");

    await prisma.workerProfile.update({
      where: { userId: eligible.id },
      data: { courierApprovalStatus: "APPROVED" }
    });
    await prisma.user.update({ where: { id: eligible.id }, data: { accountStatus: "SUSPENDED" } });
    const globalOrders = await call("/v1/commerce/orders", token);
    assert.equal(globalOrders.status, 403);
    assert.equal(globalOrders.body?.error, "ACCOUNT_SUSPENDED");
    const globalMatching = await call("/v1/gigs/worker/matching", token);
    assert.equal(globalMatching.status, 403);
    const globalRow = await prisma.user.findUniqueOrThrow({ where: { id: eligible.id }, select: { roles: true, accountStatus: true } });
    assert.ok(globalRow.roles.includes("CLIENT"));
    assert.equal(globalRow.accountStatus, "SUSPENDED");
    check("global suspension blocks shopping and courier work and leaves CLIENT in place");

    const matrix: Array<{ label: string; roles: Array<"CLIENT" | "WORKER" | "ADMIN">; accountStatus: "ACTIVE" | "APPROVED" | "PENDING_APPROVAL" | "SUSPENDED" | "REJECTED"; courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null; profile?: boolean; reason: string }> = [
      { label: "pending", roles: ["WORKER"], accountStatus: "APPROVED", courier: "PENDING", reason: "courier_pending" },
      { label: "rejected", roles: ["WORKER"], accountStatus: "APPROVED", courier: "REJECTED", reason: "courier_rejected" },
      { label: "courier-suspended", roles: ["WORKER"], accountStatus: "APPROVED", courier: "SUSPENDED", reason: "courier_suspended" },
      { label: "null-courier", roles: ["WORKER"], accountStatus: "APPROVED", courier: null, reason: "null_courier" },
      { label: "conflict", roles: ["WORKER"], accountStatus: "PENDING_APPROVAL", courier: "APPROVED", reason: "conflicting_status" },
      { label: "worker-active", roles: ["WORKER"], accountStatus: "ACTIVE", courier: "APPROVED", reason: "worker_active" },
      { label: "missing-profile", roles: ["WORKER"], accountStatus: "APPROVED", profile: false, reason: "missing_profile" },
      { label: "dual", roles: ["CLIENT", "WORKER"], accountStatus: "APPROVED", courier: "APPROVED", reason: "already_client" },
      { label: "admin", roles: ["ADMIN"], accountStatus: "ACTIVE", profile: false, reason: "out_of_scope" },
      { label: "global", roles: ["WORKER"], accountStatus: "SUSPENDED", courier: "APPROVED", reason: "global_suspended" }
    ];
    const matrixRows = [];
    for (const spec of matrix) matrixRows.push(await user(spec));
    const tomb = await user({ label: "tomb", roles: ["WORKER"], accountStatus: "APPROVED", courier: "APPROVED" });
    await prisma.user.update({
      where: { id: tomb.id },
      data: { email: `deleted+${tomb.id}@deleted.local`, passwordHash: null, fullName: "Deleted User" }
    });
    const partial = await user({ label: "partial", roles: ["WORKER"], accountStatus: "APPROVED", courier: "APPROVED" });
    await prisma.user.update({ where: { id: partial.id }, data: { fullName: "Deleted User" } });
    const ids = [...matrixRows.map((row) => row.id), tomb.id, partial.id];
    const classified = await access.reasonsForLegacyClientAccess(prisma, ids);
    assert.equal(classified.get(tomb.id), "tombstone");
    assert.equal(classified.get(partial.id), "partial_tombstone");
    for (const spec of matrix) {
      const row = matrixRows.find((item) => item.email === email(spec.label));
      assert.ok(row);
      assert.equal(classified.get(row.id), spec.reason, spec.label);
    }
    const denied = await access.applyLegacyClientGrants(prisma, ids);
    assert.equal(denied.granted.length, 0);
    for (const id of ids) {
      const row = await prisma.user.findUniqueOrThrow({ where: { id }, select: { roles: true, accountStatus: true } });
      assert.equal(row.roles.includes("CLIENT"), id === matrixRows.find((item) => item.email === email("dual"))?.id);
      if (id !== matrixRows.find((item) => item.email === email("admin"))?.id) {
        assert.equal(row.roles.includes("ADMIN"), false);
      }
    }
    const nullRow = matrixRows.find((item) => item.email === email("null-courier"))!;
    const nullCaps = await getAccountCapabilities(nullRow.id);
    assert.equal(nullCaps.courier.state, "NEEDS_REVIEW");
    assert.notEqual(nullCaps.courier.state, "APPROVED");
    assert.equal(nullCaps.shopping.state, "APPROVED");
    const noProfile = await getAccountCapabilities(matrixRows.find((item) => item.email === email("admin"))!.id);
    assert.equal(noProfile.courier.state, "NOT_APPLIED");
    check("pending, rejected, suspended, null, conflict, active, tombstone, and admin get no grant");

    const raceA = await user({ label: "race-a", roles: ["WORKER"], accountStatus: "APPROVED", courier: "APPROVED" });
    const [first, second] = await Promise.all([
      access.applyLegacyClientGrants(prisma, [raceA.id]),
      access.applyLegacyClientGrants(prisma, [raceA.id])
    ]);
    assert.equal(first.granted.length + second.granted.length, 1);
    const raceRoles = (await prisma.user.findUniqueOrThrow({ where: { id: raceA.id }, select: { roles: true } })).roles;
    assert.equal(raceRoles.filter((role) => role === "CLIENT").length, 1);
    assert.ok(raceRoles.includes("WORKER"));
    check("concurrent grants add CLIENT once");

    const raceB = await user({ label: "race-b", roles: ["WORKER"], accountStatus: "APPROVED", courier: "APPROVED" });
    const suspender = prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${raceB.id} FOR UPDATE`;
      await new Promise((resolveWait) => setTimeout(resolveWait, 400));
      await tx.user.update({ where: { id: raceB.id }, data: { accountStatus: "SUSPENDED" } });
    }, { timeout: 15_000 });
    await new Promise((resolveWait) => setTimeout(resolveWait, 50));
    const blockedGrant = access.applyLegacyClientGrants(prisma, [raceB.id]);
    await Promise.all([suspender, blockedGrant]);
    const blockedRow = await prisma.user.findUniqueOrThrow({
      where: { id: raceB.id },
      select: { roles: true, accountStatus: true }
    });
    assert.equal(blockedRow.accountStatus, "SUSPENDED");
    assert.deepEqual(blockedRow.roles, ["WORKER"]);
    check("a global suspend that locks first prevents the grant");

    const raceC = await user({ label: "race-c", roles: ["WORKER"], accountStatus: "APPROVED", courier: "APPROVED" });
    process.env.LEGACY_GRANT_LOCK_HOLD_MS = "500";
    const grantHold = access.applyLegacyClientGrants(prisma, [raceC.id]);
    await new Promise((resolveWait) => setTimeout(resolveWait, 80));
    const laterSuspend = prisma.user.update({ where: { id: raceC.id }, data: { accountStatus: "SUSPENDED" } });
    await Promise.all([grantHold, laterSuspend]);
    delete process.env.LEGACY_GRANT_LOCK_HOLD_MS;
    const held = await prisma.user.findUniqueOrThrow({
      where: { id: raceC.id },
      select: { roles: true, accountStatus: true }
    });
    assert.ok(held.roles.includes("CLIENT"));
    assert.ok(held.roles.includes("WORKER"));
    assert.equal(held.accountStatus, "SUSPENDED");
    const heldToken = issueToken({ id: raceC.id, roles: held.roles, accountStatus: "APPROVED", defaultRole: "WORKER" });
    const heldOrders = await call("/v1/commerce/orders", heldToken);
    assert.equal(heldOrders.status, 403);
    check("a grant that commits before suspend keeps CLIENT and the suspension still blocks shopping");

    const reviewed = await user({
      label: "reviewed-null",
      roles: ["CLIENT", "WORKER"],
      accountStatus: "APPROVED",
      courier: null
    });
    const reviewedBefore = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: reviewed.id } });
    assert.equal(reviewedBefore.courierApprovalStatus, null);
    assert.equal(reviewedBefore.reviewedAt, null);
    assert.equal(reviewedBefore.reviewedById, null);
    const reconcilePlan = await access.runLegacyCourierNullReconcileCli(["--user-id", reviewed.id]);
    assert.equal(reconcilePlan.updated, 0);
    assert.equal((await prisma.workerProfile.findUniqueOrThrow({ where: { userId: reviewed.id } })).courierApprovalStatus, null);
    await assert.rejects(
      () => access.applyLegacyCourierNullReconcile(prisma, { userIds: [reviewed.id], reasonCode: "" }),
      /reason code/
    );
    await assert.rejects(
      () => access.applyLegacyCourierNullReconcile(prisma, { userIds: [], reasonCode: "reviewed_legacy_status" }),
      /Name the account/
    );
    const reconciled = await access.runLegacyCourierNullReconcileCli([
      "--apply",
      "--user-id",
      reviewed.id,
      "--reason",
      "reviewed_legacy_status"
    ]);
    assert.equal(reconciled.updated, 1);
    const reviewedAfter = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: reviewed.id } });
    assert.equal(reviewedAfter.courierApprovalStatus, "APPROVED");
    assert.equal(reviewedAfter.reviewedAt, null);
    assert.equal(reviewedAfter.reviewedById, null);
    const reviewedUser = await prisma.user.findUniqueOrThrow({ where: { id: reviewed.id } });
    assert.equal(reviewedUser.accountStatus, "APPROVED");
    assert.ok(reviewedUser.roles.includes("WORKER"));
    assert.ok(reviewedUser.roles.includes("CLIENT"));
    const reconcileAudit = await prisma.auditLog.findFirstOrThrow({
      where: { entityId: reviewed.id, action: access.LEGACY_COURIER_NULL_RECONCILE_ACTION }
    });
    assert.deepEqual(reconcileAudit.metadata, { reasonCode: "reviewed_legacy_status" });
    const secondReconcile = await access.applyLegacyCourierNullReconcile(prisma, {
      userIds: [reviewed.id],
      reasonCode: "reviewed_legacy_status"
    });
    assert.equal(secondReconcile.updated.length, 0);
    assert.equal(secondReconcile.skipped[0]?.reasonCode, "already_set");

    const keepRejected = await user({
      label: "keep-rejected",
      roles: ["WORKER"],
      accountStatus: "APPROVED",
      courier: "REJECTED"
    });
    const rejectedReconcile = await access.applyLegacyCourierNullReconcile(prisma, {
      userIds: [keepRejected.id],
      reasonCode: "reviewed_legacy_status"
    });
    assert.equal(rejectedReconcile.updated.length, 0);
    assert.equal(
      (await prisma.workerProfile.findUniqueOrThrow({ where: { userId: keepRejected.id } })).courierApprovalStatus,
      "REJECTED"
    );
    const suspendedNull = await user({
      label: "suspended-null",
      roles: ["WORKER"],
      accountStatus: "SUSPENDED",
      courier: null
    });
    const suspendedReconcile = await access.applyLegacyCourierNullReconcile(prisma, {
      userIds: [suspendedNull.id],
      reasonCode: "reviewed_legacy_status"
    });
    assert.equal(suspendedReconcile.skipped[0]?.reasonCode, "global_suspended");
    assert.equal(
      (await prisma.workerProfile.findUniqueOrThrow({ where: { userId: suspendedNull.id } })).courierApprovalStatus,
      null
    );
    const activeNull = await user({ label: "active-null", roles: ["WORKER"], accountStatus: "ACTIVE", courier: null });
    const activeReconcile = await access.applyLegacyCourierNullReconcile(prisma, {
      userIds: [activeNull.id],
      reasonCode: "reviewed_legacy_status"
    });
    assert.equal(activeReconcile.skipped[0]?.reasonCode, "unmapped_status");
    check("null courier reconcile is explicit, named, and does not invent a review");

    assert.deepEqual(await snapshot(createdUsers), realBefore);
    check("real local accounts were not granted or reconciled");

    console.log(
      JSON.stringify({
        ok: true,
        passed: passed.length,
        dryRun: {
          eligible: dryRun.report.eligible,
          alreadyClient: dryRun.report.alreadyClient,
          needsReview: dryRun.report.needsReview,
          excluded: dryRun.report.excluded,
          nullCourier: dryRun.report.nullCourier,
          conflicts: dryRun.report.conflicts,
          proposedRoleChanges: dryRun.report.proposedRoleChanges,
          dualRoleNullCourier: dryRun.report.dualRoleNullCourier,
          dualRoleNullLegacyApproved: dryRun.report.dualRoleNullLegacyApproved,
          reconcileCandidates: dryRun.report.reconcileCandidates,
          reconcileByTarget: dryRun.report.reconcileByTarget,
          writes: 0
        },
        cartQuoted: Boolean(product)
      })
    );
  } finally {
    if (previousBigie === undefined) delete process.env.BIGIE_ENABLED;
    else process.env.BIGIE_ENABLED = previousBigie;
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    if (previousHold === undefined) delete process.env.LEGACY_GRANT_LOCK_HOLD_MS;
    else process.env.LEGACY_GRANT_LOCK_HOLD_MS = previousHold;
    if (sellerIds.length) await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } }).catch(() => undefined);
    if (createdUsers.length) {
      await prisma.auditLog.deleteMany({
        where: { OR: [{ entityId: { in: createdUsers } }, { actorId: { in: createdUsers } }] }
      }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    }
    const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
    await deleteTestOwnedRedisKeys(`rl:i5-${stamp}:`).catch(() => undefined);
    await deleteTestOwnedRedisKeys(`rl:testns:i5-${stamp}`).catch(() => undefined);
    await closeLocalTestResources({ server, io: ioServer });
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
