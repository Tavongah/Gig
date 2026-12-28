/**
 * Checkpoint I7 Courier Center foundation.
 * Synthetic fixtures on 127.0.0.1:55432/duts_gig_dev.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-courier-center-i7.ts
 */
import "./local-regression-isolate.js";

import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { getAccountCapabilities } = await import("../src/modules/account/capabilities.service.js");
  const { applyForCourier } = await import("../src/modules/account/courier-apply.service.js");
  const approval = await import("../src/modules/admin/worker-approval.service.js");
  const { canPublishCourierPresence, recheckCourierAuthority } = await import("../src/modules/gigs/courier-authority.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");

  const stamp = Date.now();
  const createdUsers: string[] = [];
  let server: Server | undefined;
  let ioServer: { close: () => void } | undefined;

  function email(label: string) {
    return `i7-${stamp}-${label}@example.com`;
  }

  async function user(input: {
    label: string;
    roles: Array<"CLIENT" | "WORKER" | "ADMIN">;
    accountStatus?: "ACTIVE" | "APPROVED" | "PENDING_APPROVAL" | "SUSPENDED" | "REJECTED";
    defaultRole?: "CLIENT" | "WORKER" | "ADMIN";
    courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
    profile?: boolean;
    deliveryEligible?: boolean;
    transportMode?: "WALKING" | "BICYCLE" | "PUBLIC_TRANSPORT";
  }) {
    const row = await prisma.user.create({
      data: {
        email: email(input.label),
        fullName: `I7 ${input.label}`,
        passwordHash: "i7-fixture-hash",
        roles: input.roles,
        defaultRole: input.defaultRole ?? (input.roles.includes("CLIENT") ? "CLIENT" : input.roles[0]!),
        accountStatus: input.accountStatus ?? "ACTIVE",
        emailVerified: true,
        profileCompleted: true,
        ...(input.profile === false
          ? {}
          : {
              workerProfile: {
                create: {
                  bio: "i7 existing profile",
                  city: "Harare",
                  serviceArea: "Harare",
                  workExperience: "Existing profile",
                  deliveryEligible: input.deliveryEligible ?? false,
                  ...(input.transportMode ? { transportMode: input.transportMode } : {}),
                  ...(input.courier ? { courierApprovalStatus: input.courier } : {})
                }
              }
            })
      },
      include: { workerProfile: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  async function nullStamp() {
    const rows = await prisma.workerProfile.findMany({
      where: {
        courierApprovalStatus: null,
        ...(createdUsers.length ? { userId: { notIn: createdUsers } } : {})
      },
      select: { userId: true, updatedAt: true, deliveryEligible: true }
    });
    return rows
      .map((row) => `${row.userId}:${row.updatedAt.toISOString()}:${row.deliveryEligible}`)
      .sort();
  }

  let createdCategoryId: string | null = null;
  let category = await prisma.serviceCategory.findFirst({ where: { isActive: true }, select: { id: true } });
  if (!category) {
    category = await prisma.serviceCategory.create({
      data: {
        slug: `i7-${stamp}`,
        name: `I7 ${stamp}`,
        description: "Synthetic category",
        iconName: "bicycle",
        baseRateCents: 1000,
        hourlyRateCents: 1000
      },
      select: { id: true }
    });
    createdCategoryId = category.id;
  }

  function application(transport: string | false = "WALKING") {
    return {
      bio: "I can deliver DUTS orders around my neighborhood.",
      serviceCategoryIds: [category.id],
      city: "Harare",
      serviceArea: "Harare central",
      travelDistanceMiles: 5,
      workExperience: "Local deliveries and errands.",
      minJobAmountCents: 5000,
      hasVehicle: false,
      governmentIdAcknowledged: true,
      proofOfAddressAcknowledged: true,
      platformRulesAgreed: true,
      backgroundCheckConsent: true,
      ...(transport ? { transportMode: transport } : {})
    };
  }

  try {
    const applySource = readFileSync(resolve(here, "../src/modules/account/courier-apply.service.ts"), "utf8");
    const authUi = readFileSync(resolve(here, "../../mobile/src/lib/auth.ts"), "utf8");
    const accountUi = readFileSync(resolve(here, "../../mobile/src/screens/shared/CustomerAccountScreen.tsx"), "utf8");
    const applyUi = readFileSync(resolve(here, "../../mobile/src/screens/shared/CourierApplyScreen.tsx"), "utf8");
    const tabs = readFileSync(resolve(here, "../../mobile/src/navigation/ClientTabs.tsx"), "utf8");
    const schema = readFileSync(resolve(here, "../../../packages/shared/src/auth.ts"), "utf8");
    assert.equal(applySource.includes("registerWorker"), false);
    assert.ok(schema.includes('z.enum(["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"]'));
    assert.equal(schema.includes("transportMode: z.enum([\"WALKING\", \"BICYCLE\", \"PUBLIC_TRANSPORT\"]).optional()"), false);
    assert.ok(applyUi.includes("transportMode: selectedMode"));
    assert.ok(authUi.includes("isCustomerUser(user)"));
    assert.ok(authUi.includes("Does not write User.defaultRole"));
    assert.ok(authUi.includes("always enter the customer shopping shell"));
    assert.ok(accountUi.includes('navigate("CourierCenter")'));
    assert.equal(accountUi.includes('setActiveRole("WORKER")'), false);
    assert.ok(tabs.includes("AccountStack"));
    assert.ok(tabs.includes("useAuthorizedDeliveryBridge"));
    check("I7 source: required transport, shopping shell, nested Courier Center");

    const beforeNull = await nullStamp();
    const admin = await user({ label: "admin", roles: ["ADMIN"], profile: false });
    const httpServer = createServer();
    const io = new SocketServer(httpServer, { cors: { origin: true } });
    ioServer = io;
    const app = createApp(io);
    httpServer.removeAllListeners("request");
    httpServer.on("request", app);
    server = httpServer;
    await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;
    async function call(path: string, token: string | undefined, init: RequestInit = {}) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.headers ?? {})
        }
      });
      const body = (await response.json().catch(() => null)) as Json | null;
      return { status: response.status, body };
    }

    for (const mode of ["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"] as const) {
      const row = await user({ label: `mode-${mode.toLowerCase()}`, roles: ["CLIENT"], profile: false });
      const token = issueToken(row);
      const created = await call("/v1/account/courier/apply", token, {
        method: "POST",
        body: JSON.stringify(application(mode))
      });
      assert.equal(created.status, 201);
      const profile = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: row.id } });
      assert.equal(profile.transportMode, mode);
      assert.equal(profile.courierApprovalStatus, "PENDING");
      assert.equal(profile.deliveryEligible, false);
      assert.equal(profile.governmentIdFrontKey, null);
      const caps = await getAccountCapabilities(row.id);
      assert.equal(caps.courier.state, "PENDING");
      assert.equal(caps.courier.deliveryEligible, false);
      const matching = await call("/v1/gigs/worker/matching", token);
      assert.equal(matching.status, 403);
      const nearby = await call("/v1/gigs/nearby", token);
      assert.equal(nearby.status, 403);
      const earnings = await call("/v1/workers/earnings", token);
      assert.equal(earnings.status, 403);
    }
    check("three phase-1 modes persist from apply; pending stays closed");

    const missing = await user({ label: "missing-mode", roles: ["CLIENT"], profile: false });
    const missingHttp = await call("/v1/account/courier/apply", issueToken(missing), {
      method: "POST",
      body: JSON.stringify(application(false))
    });
    assert.equal(missingHttp.status, 422);
    assert.equal(await prisma.workerProfile.count({ where: { userId: missing.id } }), 0);
    check("apply without a transport mode is rejected and stores nothing");

    const ineligible = await user({
      label: "approved-ineligible",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: false,
      transportMode: "WALKING",
      defaultRole: "WORKER"
    });
    assert.equal(ineligible.defaultRole, "WORKER");
    assert.ok(ineligible.roles.includes("CLIENT"));
    const ineligibleCaps = await getAccountCapabilities(ineligible.id);
    assert.equal(ineligibleCaps.courier.state, "APPROVED");
    assert.equal(ineligibleCaps.courier.deliveryEligible, false);
    assert.equal(ineligibleCaps.shopping.state, "APPROVED");
    await assert.rejects(() => recheckCourierAuthority(prisma, ineligible.id, { delivery: true }));
    assert.equal(
      canPublishCourierPresence({
        roles: ineligible.roles,
        accountStatus: ineligible.accountStatus,
        courierApprovalStatus: "APPROVED"
      }),
      true
    );
    const stillDefault = await prisma.user.findUniqueOrThrow({
      where: { id: ineligible.id },
      select: { defaultRole: true, roles: true }
    });
    assert.equal(stillDefault.defaultRole, "WORKER");
    check("approved dual-role keeps stored defaultRole WORKER and shopping capability");

    const eligible = await user({
      label: "approved-eligible",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "BICYCLE"
    });
    await recheckCourierAuthority(prisma, eligible.id, { delivery: true });
    const eligibleCaps = await getAccountCapabilities(eligible.id);
    assert.equal(eligibleCaps.courier.deliveryEligible, true);
    check("approved plus deliveryEligible can pass delivery authority");

    const workerOnly = await user({
      label: "worker-only",
      roles: ["WORKER"],
      defaultRole: "WORKER",
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "WALKING"
    });
    const workerOnlyAfter = await prisma.user.findUniqueOrThrow({ where: { id: workerOnly.id } });
    assert.deepEqual([...workerOnlyAfter.roles], ["WORKER"]);
    assert.equal(workerOnlyAfter.roles.includes("CLIENT"), false);
    check("worker-only is not granted CLIENT");

    const pending = await user({
      label: "pending-direct",
      roles: ["CLIENT"],
      courier: "PENDING",
      deliveryEligible: false
    });
    const pendingToken = issueToken(pending);
    assert.equal((await call("/v1/gigs/nearby", pendingToken)).status, 403);
    assert.equal((await call("/v1/workers/earnings", pendingToken)).status, 403);
    assert.equal((await call("/v1/gigs/worker/matching", pendingToken)).status, 403);
    const rejected = await user({
      label: "rejected-direct",
      roles: ["CLIENT"],
      courier: "REJECTED"
    });
    assert.equal((await call("/v1/gigs/nearby", issueToken(rejected))).status, 403);
    const suspended = await user({
      label: "courier-suspended",
      roles: ["CLIENT", "WORKER"],
      courier: "SUSPENDED"
    });
    assert.equal((await call("/v1/gigs/nearby", issueToken(suspended))).status, 403);
    const needsReview = await user({
      label: "needs-review",
      roles: ["CLIENT", "WORKER"],
      courier: null
    });
    assert.equal((await call("/v1/gigs/nearby", issueToken(needsReview))).status, 403);
    check("pending, rejected, suspended, and null cannot use restricted courier routes");

    const helper = await user({ label: "helper-only", roles: ["CLIENT"], profile: false });
    await prisma.helperProfile.create({
      data: { userId: helper.id, status: "SUSPENDED" }
    });
    const helperCaps = await getAccountCapabilities(helper.id);
    assert.equal(helperCaps.courier.state, "NOT_APPLIED");
    assert.equal(helperCaps.shopping.state, "APPROVED");
    check("helper-only suspend does not invent a courier capability");

    assert.equal(ineligibleCaps.seller.state, "NOT_APPLIED");
    assert.equal(eligibleCaps.seller.state, "NOT_APPLIED");
    check("courier approval does not grant seller or affiliate");

    const hold = await user({
      label: "suspend-hold",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "WALKING"
    });
    const shopper = await user({ label: "gig-client", roles: ["CLIENT"], profile: false });
    const assignedGig = await prisma.gig.create({
      data: {
        clientId: shopper.id,
        serviceCategoryId: category.id,
        title: "I7 recovery hold",
        description: "Synthetic assigned delivery",
        status: "WORKER_ASSIGNED",
        fulfillmentType: "DELIVERY",
        pricingType: "FIXED",
        urgency: "STANDARD",
        size: "SMALL",
        estimatedHours: 1,
        distanceMiles: 2,
        demandMultiplier: 1,
        startsAt: new Date(),
        addressLine1: "1 Test St",
        city: "Harare",
        region: "Harare",
        postalCode: "0000",
        country: "ZW",
        latitude: -17.829,
        longitude: 31.052,
        taxCents: 0,
        totalCents: 1500,
        platformFeeCents: 300,
        workerPayoutCents: 1200,
        authorizationBufferCents: 0,
        maximumAuthorizedAmountCents: 1500,
        priceBreakdown: { note: "i7" },
        paymentStatus: "PAYMENT_AUTHORIZED",
        assignedWorkerId: hold.id,
        assignments: { create: { workerId: hold.id } }
      }
    });
    await approval.suspendWorker(hold.id, admin.id);
    const afterCourierSuspend = await prisma.user.findUniqueOrThrow({
      where: { id: hold.id },
      include: { workerProfile: true }
    });
    assert.equal(afterCourierSuspend.accountStatus, "ACTIVE");
    assert.equal(afterCourierSuspend.workerProfile?.courierApprovalStatus, "SUSPENDED");
    const holdCaps = await getAccountCapabilities(hold.id);
    assert.equal(holdCaps.shopping.state, "APPROVED");
    assert.equal(holdCaps.courier.state, "SUSPENDED");
    assert.equal((await call("/v1/gigs/nearby", issueToken(hold))).status, 403);
    const recovery = await prisma.deliveryRecovery.findFirst({
      where: { courierUserId: hold.id, gigId: assignedGig.id, status: "OPEN" }
    });
    assert.ok(recovery);
    const stillOpen = await prisma.deliveryRecovery.count({
      where: { id: recovery!.id, status: "OPEN" }
    });
    assert.equal(stillOpen, 1);
    check("courier-only suspend keeps shopping, opens recovery, and does not close it");

    await approval.suspendAccountGlobally(hold.id, admin.id, "i7 global suspension");
    const globalCaps = await getAccountCapabilities(hold.id);
    assert.equal(globalCaps.globallyRestricted, true);
    assert.equal(globalCaps.shopping.state, "SUSPENDED");
    assert.equal((await call("/v1/gigs/nearby", issueToken(hold))).status, 403);
    assert.equal(
      await prisma.deliveryRecovery.count({ where: { id: recovery!.id, status: "OPEN" } }),
      1
    );
    check("global suspend blocks protected routes and leaves the open recovery");

    const afterNull = await nullStamp();
    assert.deepEqual(afterNull, beforeNull);
    check("real null courier profiles were not modified");

    const customer = await user({ label: "apply-then-approve", roles: ["CLIENT"], profile: false });
    await applyForCourier(customer.id, application("PUBLIC_TRANSPORT"));
    await approval.approveWorker(customer.id, admin.id);
    const approved = await prisma.user.findUniqueOrThrow({
      where: { id: customer.id },
      include: { workerProfile: true }
    });
    assert.ok(approved.roles.includes("CLIENT"));
    assert.ok(approved.roles.includes("WORKER"));
    assert.equal(approved.defaultRole, "CLIENT");
    assert.equal(approved.workerProfile?.transportMode, "PUBLIC_TRANSPORT");
    assert.equal(approved.workerProfile?.deliveryEligible, false);
    check("approval adds WORKER, keeps CLIENT defaultRole, and keeps the stored transport");
  } finally {
    if (ioServer) ioServer.close();
    if (server) await new Promise<void>((done) => server!.close(() => done()));
    if (createdUsers.length) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUsers } } });
      await prisma.deliveryRecovery.deleteMany({ where: { courierUserId: { in: createdUsers } } });
      await prisma.gigAssignment.deleteMany({ where: { workerId: { in: createdUsers } } });
      await prisma.payment.deleteMany({ where: { gig: { clientId: { in: createdUsers } } } }).catch(() => undefined);
      await prisma.gig.deleteMany({
        where: { OR: [{ clientId: { in: createdUsers } }, { assignedWorkerId: { in: createdUsers } }] }
      });
      await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
      await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    }
    if (createdCategoryId) {
      await prisma.serviceCategory.deleteMany({ where: { id: createdCategoryId } }).catch(() => undefined);
    }
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources({ server, io: ioServer });
  }

  console.log(`I7 passed ${passed.length} checks`);
}

void main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
