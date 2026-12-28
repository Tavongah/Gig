/**
 * Checkpoint I6 same-account courier application.
 * Synthetic fixtures on 127.0.0.1:55432/duts_gig_dev.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-courier-apply-i6.ts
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
  const { applyForCourier, savePendingCourierProfile } = await import("../src/modules/account/courier-apply.service.js");
  const access = await import("../src/modules/account/legacy-client-access.js");
  const approval = await import("../src/modules/admin/worker-approval.service.js");
  const { canPublishCourierPresence, recheckCourierAuthority } = await import("../src/modules/gigs/courier-authority.js");
  const { expressWorkerInterest } = await import("../src/modules/gigs/gig-workflow.service.js");
  const { findNearbyGigs } = await import("../src/modules/gigs/gig.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");

  const stamp = Date.now();
  const createdUsers: string[] = [];
  const sellerIds: string[] = [];
  let server: Server | undefined;
  let ioServer: { close: () => void } | undefined;
  const previousBigie = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  const previousHold = process.env.COURIER_REVIEW_PRELOCK_MS;

  function email(label: string) {
    return `i6-${stamp}-${label}@example.com`;
  }

  async function user(input: {
    label: string;
    roles: Array<"CLIENT" | "WORKER" | "ADMIN">;
    accountStatus?: "ACTIVE" | "APPROVED" | "PENDING_APPROVAL" | "SUSPENDED" | "REJECTED";
    defaultRole?: "CLIENT" | "WORKER" | "ADMIN";
    courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
    profile?: boolean;
    deliveryEligible?: boolean;
  }) {
    const row = await prisma.user.create({
      data: {
        email: email(input.label),
        fullName: `I6 ${input.label}`,
        passwordHash: "i6-fixture-hash",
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
                  bio: "i6 existing profile",
                  city: "Harare",
                  serviceArea: "Harare",
                  workExperience: "Existing profile",
                  deliveryEligible: input.deliveryEligible ?? false,
                  ...(input.courier ? { courierApprovalStatus: input.courier } : {})
                }
              }
            })
      },
      include: { workerProfile: true, helperProfile: true, ownedSellers: true }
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
        slug: `i6-${stamp}`,
        name: `I6 ${stamp}`,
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
    const grantSource = readFileSync(resolve(here, "../src/modules/account/legacy-client-access.ts"), "utf8");
    const approvalSource = readFileSync(resolve(here, "../src/modules/admin/worker-approval.service.ts"), "utf8");
    assert.equal(applySource.includes("registerWorker"), false);
    assert.equal(applySource.includes("completeProfile"), false);
    assert.equal(applySource.includes("HelperProfile"), false);
    assert.equal(applySource.includes("BigieTask"), false);
    const createData = applySource.slice(applySource.indexOf("const data = {"), applySource.indexOf("serviceCategories"));
    assert.ok(createData.includes("deliveryEligible: false"));
    assert.equal(createData.includes("deliveryEligible: true"), false);
    const userLock = applySource.indexOf('FROM "User"');
    const profileLock = applySource.indexOf('FROM "WorkerProfile"');
    assert.ok(userLock >= 0 && profileLock > userLock);
    const grantFn = grantSource.slice(grantSource.indexOf("export async function runLegacyClientGrantCli"));
    assert.ok(grantFn.includes("REFUSED: --apply requires --user-id or an explicit reviewed id list."));
    assert.equal(grantFn.includes("listEligibleUserIds"), false);
    const approveUpdate = approvalSource.slice(approvalSource.indexOf("status === CourierApprovalStatus.APPROVED"));
    const roleUpdate = approveUpdate.slice(approveUpdate.indexOf("await tx.user.update"), approveUpdate.indexOf("await tx.auditLog.create"));
    assert.equal(roleUpdate.includes("deliveryEligible"), false);
    assert.equal(roleUpdate.includes("accountStatus:"), false);
    assert.ok(roleUpdate.includes("UserRole.WORKER"));
    check("apply does not register a user, grant delivery eligibility, or blanket-grant CLIENT");

    const realBefore = await nullStamp();
    const dry = await access.runLegacyClientGrantCli([]);
    assert.equal(dry.mode, "dry-run");
    assert.equal(dry.granted, 0);
    await assert.rejects(() => access.runLegacyClientGrantCli(["--apply"]), /REFUSED: --apply requires/);
    assert.deepEqual(await nullStamp(), realBefore);
    check("dry-run without ids still classifies and blanket apply is refused");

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

    const admin = await user({ label: "admin", roles: ["ADMIN"], profile: false, accountStatus: "ACTIVE" });
    const otherAdmin = await user({ label: "admin-2", roles: ["ADMIN"], profile: false });
    const customer = await user({ label: "customer", roles: ["CLIENT"], profile: false });
    const seller = await prisma.seller.create({
      data: {
        ownerUserId: customer.id,
        displayName: `I6 seller ${stamp}`,
        phone: `+26376${String(stamp).slice(-7)}`,
        pickupLocationLabel: "Harare",
        pickupLatitude: -17.82,
        pickupLongitude: 31.05,
        pickupContactName: "Counter",
        status: "ACTIVE"
      }
    });
    sellerIds.push(seller.id);
    const token = issueToken(customer);
    const ordersBefore = await prisma.commerceOrder.count({ where: { customerId: customer.id } });

    const unauth = await call("/v1/account/courier/apply", undefined, {
      method: "POST",
      body: JSON.stringify(application("WALKING"))
    });
    assert.equal(unauth.status, 401);
    const mismatch = await call("/v1/account/courier/apply", token, {
      method: "POST",
      body: JSON.stringify({ ...application("WALKING"), userId: admin.id })
    });
    assert.equal(mismatch.status, 403);
    assert.equal(mismatch.body?.code, "USER_MISMATCH");
    const missingMode = await call("/v1/account/courier/apply", token, {
      method: "POST",
      body: JSON.stringify(application(false))
    });
    assert.equal(missingMode.status, 422);
    const badMode = await call("/v1/account/courier/apply", token, {
      method: "POST",
      body: JSON.stringify({ ...application(), transportMode: "CAR" })
    });
    assert.equal(badMode.status, 422);
    const rolePick = await call("/v1/account/courier/apply", token, {
      method: "POST",
      body: JSON.stringify({ ...application("WALKING"), roles: ["WORKER"] })
    });
    assert.equal(rolePick.status, 422);
    check("apply requires the session and rejects another user, a role, and a non phase-1 mode");

    process.env.BIGIE_ENABLED = "true";
    process.env.BIGIE_PILOT_USER_IDS = customer.id;
    const created = await call("/v1/account/courier/apply", token, {
      method: "POST",
      body: JSON.stringify({ ...application("WALKING"), userId: customer.id })
    });
    assert.equal(created.status, 201);
    assert.equal(created.body?.outcome, "PENDING");
    assert.equal(created.body?.created, true);
    assert.equal(created.body?.workerRoleAdded, false);
    assert.equal(created.body?.deliveryEligible, false);
    const bigieCaps = await getAccountCapabilities(customer.id);
    assert.equal(bigieCaps.bigie.available, true);
    assert.equal(bigieCaps.bigie.provider.state, "NOT_APPLIED");
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;

    const reloaded = await prisma.user.findUniqueOrThrow({
      where: { id: customer.id },
      include: { workerProfile: true, helperProfile: true, ownedSellers: true }
    });
    assert.equal(reloaded.id, customer.id);
    assert.deepEqual([...reloaded.roles].sort(), ["CLIENT"]);
    assert.equal(reloaded.accountStatus, "ACTIVE");
    assert.equal(reloaded.defaultRole, "CLIENT");
    assert.equal(reloaded.workerProfile?.courierApprovalStatus, "PENDING");
    assert.equal(reloaded.workerProfile?.deliveryEligible, false);
    assert.equal(reloaded.workerProfile?.transportMode, "WALKING");
    assert.equal(reloaded.workerProfile?.identityVerificationStatus, "PENDING");
    assert.equal(reloaded.workerProfile?.governmentIdFrontKey, null);
    assert.equal(reloaded.helperProfile, null);
    assert.equal(reloaded.ownedSellers[0]?.id, seller.id);
    assert.equal(reloaded.ownedSellers[0]?.status, "ACTIVE");
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: customer.id } }), ordersBefore);
    assert.equal(await prisma.user.count({ where: { email: email("customer") } }), 1);
    assert.equal(await prisma.workerProfile.count({ where: { userId: customer.id } }), 1);
    const caps = await getAccountCapabilities(customer.id);
    assert.equal(caps.courier.state, "PENDING");
    assert.equal(caps.courier.deliveryEligible, false);
    assert.equal(caps.shopping.state, "APPROVED");
    assert.equal(caps.bigie.available, false);
    assert.equal(caps.bigie.provider.state, "UNAVAILABLE");
    const me = await call("/v1/auth/me", token);
    assert.equal(me.status, 200);
    const meRoles = (me.body?.user as Json).roles as string[];
    assert.deepEqual(meRoles, ["CLIENT"]);
    check("a customer application stays on the same account and does not add WORKER or a helper");

    const again = await call("/v1/account/courier/apply", token, {
      method: "POST",
      body: JSON.stringify(application("BICYCLE"))
    });
    assert.equal(again.status, 200);
    assert.equal(again.body?.outcome, "PENDING");
    assert.equal(again.body?.created, false);
    const still = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: customer.id } });
    assert.equal(still.transportMode, "WALKING");
    assert.equal(await prisma.workerProfile.count({ where: { userId: customer.id } }), 1);
    check("a pending application is returned and not replaced");

    const pendingList = await approval.listPendingWorkers();
    assert.ok(pendingList.some((row) => row.id === customer.id));
    const matching = await call("/v1/gigs/worker/matching", token);
    assert.equal(matching.status, 403);
    const nearby = await call("/v1/gigs/nearby", token);
    assert.equal(nearby.status, 403);
    const earnings = await call("/v1/workers/earnings", token);
    assert.equal(earnings.status, 403);
    const withdraw = await call("/v1/workers/withdraw", token, {
      method: "POST",
      body: JSON.stringify({ amountCents: 1000 })
    });
    assert.equal(withdraw.status, 403);
    await assert.rejects(() => expressWorkerInterest("00000000-0000-4000-8000-000000000099", customer.id));
    assert.deepEqual(await findNearbyGigs(customer.id), []);
    assert.equal(
      canPublishCourierPresence({
        roles: reloaded.roles,
        accountStatus: reloaded.accountStatus,
        courierApprovalStatus: "PENDING"
      }),
      false
    );
    check("a pending applicant cannot discover, accept, publish, or change earnings");

    const workerPending = await user({
      label: "worker-pending",
      roles: ["CLIENT", "WORKER"],
      courier: "PENDING",
      deliveryEligible: false
    });
    const workerToken = issueToken(workerPending);
    const workerMatch = await call("/v1/gigs/worker/matching", workerToken);
    assert.equal(workerMatch.status, 403);
    assert.equal(workerMatch.body?.error, "WORKER_PENDING_APPROVAL");
    await assert.rejects(() => expressWorkerInterest("00000000-0000-4000-8000-000000000099", workerPending.id), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "WORKER_PENDING_APPROVAL");
      return true;
    });
    assert.equal(
      canPublishCourierPresence({
        roles: ["WORKER"],
        accountStatus: "ACTIVE",
        courierApprovalStatus: "PENDING"
      }),
      false
    );
    check("WORKER plus a pending column still cannot take courier work");

    const approved = await approval.approveWorker(customer.id, admin.id);
    assert.equal(approved.workerProfile?.courierApprovalStatus, "APPROVED");
    assert.equal(approved.workerProfile?.deliveryEligible, false);
    assert.equal(approved.accountStatus, "ACTIVE");
    const approvedRow = await prisma.user.findUniqueOrThrow({
      where: { id: customer.id },
      include: { workerProfile: true }
    });
    assert.ok(approvedRow.roles.includes("CLIENT"));
    assert.ok(approvedRow.roles.includes("WORKER"));
    assert.equal(approvedRow.roles.includes("ADMIN"), false);
    assert.equal(approvedRow.defaultRole, "CLIENT");
    assert.equal(approvedRow.workerProfile?.transportMode, "WALKING");
    assert.equal(approvedRow.workerProfile?.deliveryEligible, false);
    await assert.rejects(() =>
      recheckCourierAuthority(prisma, customer.id, { delivery: true })
    );
    const approvedCaps = await getAccountCapabilities(customer.id);
    assert.equal(approvedCaps.courier.state, "APPROVED");
    assert.equal(approvedCaps.courier.deliveryEligible, false);
    assert.equal(approvedCaps.shopping.state, "APPROVED");
    const meAfter = await call("/v1/auth/me", token);
    assert.equal(meAfter.status, 200);
    assert.equal((meAfter.body?.user as Json).defaultRole, "CLIENT");
    check("approval adds WORKER, keeps the customer, and leaves delivery eligibility off");

    const rejected = await user({ label: "rejected", roles: ["CLIENT"], profile: false });
    await applyForCourier(rejected.id, application());
    await approval.rejectWorker(rejected.id, admin.id, "not this round");
    const rejectedRow = await prisma.user.findUniqueOrThrow({
      where: { id: rejected.id },
      include: { workerProfile: true }
    });
    assert.deepEqual(rejectedRow.roles, ["CLIENT"]);
    assert.equal(rejectedRow.accountStatus, "ACTIVE");
    assert.equal(rejectedRow.workerProfile?.courierApprovalStatus, "REJECTED");
    const rejectedAgain = await applyForCourier(rejected.id, application());
    assert.equal(rejectedAgain.body.outcome, "REJECTED");
    assert.equal(rejectedAgain.body.created, false);
    assert.equal(await prisma.workerProfile.count({ where: { userId: rejected.id } }), 1);
    check("reject writes the courier column only and does not open a new application");

    const suspendedCourier = await user({ label: "courier-suspended", roles: ["CLIENT"], profile: false });
    await applyForCourier(suspendedCourier.id, application());
    await approval.suspendWorker(suspendedCourier.id, admin.id, "courier only");
    const suspendedCourierRow = await prisma.user.findUniqueOrThrow({
      where: { id: suspendedCourier.id },
      include: { workerProfile: true }
    });
    assert.deepEqual(suspendedCourierRow.roles, ["CLIENT"]);
    assert.equal(suspendedCourierRow.accountStatus, "ACTIVE");
    assert.equal(suspendedCourierRow.workerProfile?.courierApprovalStatus, "SUSPENDED");
    const suspendedCaps = await getAccountCapabilities(suspendedCourier.id);
    assert.equal(suspendedCaps.shopping.state, "APPROVED");
    assert.equal(suspendedCaps.courier.state, "SUSPENDED");
    const suspendedApply = await applyForCourier(suspendedCourier.id, application());
    assert.equal(suspendedApply.body.outcome, "SUSPENDED");
    check("courier suspension leaves shopping and does not reset the application");

    const needsReview = await user({
      label: "needs-review",
      roles: ["CLIENT", "WORKER"],
      courier: null
    });
    const beforeReview = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: needsReview.id } });
    const reviewResult = await applyForCourier(needsReview.id, application("BICYCLE"));
    assert.equal(reviewResult.body.outcome, "NEEDS_REVIEW");
    assert.equal(reviewResult.body.created, false);
    const afterReview = await prisma.user.findUniqueOrThrow({
      where: { id: needsReview.id },
      include: { workerProfile: true }
    });
    assert.deepEqual(afterReview.roles, needsReview.roles);
    assert.equal(afterReview.workerProfile?.courierApprovalStatus, null);
    assert.equal(afterReview.workerProfile?.updatedAt.getTime(), beforeReview.updatedAt.getTime());
    assert.equal(afterReview.workerProfile?.bio, beforeReview.bio);
    const reviewCaps = await getAccountCapabilities(needsReview.id);
    assert.equal(reviewCaps.courier.state, "NEEDS_REVIEW");
    check("a null courier column is needs-review and is not overwritten");

    const already = await user({
      label: "already",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: false
    });
    const alreadyBefore = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: already.id } });
    const alreadyResult = await applyForCourier(already.id, application());
    assert.equal(alreadyResult.body.outcome, "ALREADY_APPROVED");
    const alreadyAfter = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: already.id } });
    assert.equal(alreadyAfter.courierApprovalStatus, "APPROVED");
    assert.equal(alreadyAfter.updatedAt.getTime(), alreadyBefore.updatedAt.getTime());
    check("an approved courier is not reset by apply");

    const workerOnly = await user({
      label: "worker-only",
      roles: ["WORKER"],
      accountStatus: "APPROVED",
      courier: "APPROVED",
      defaultRole: "WORKER"
    });
    const workerOnlyToken = issueToken(workerOnly);
    const workerOnlyApply = await call("/v1/account/courier/apply", workerOnlyToken, {
      method: "POST",
      body: JSON.stringify(application())
    });
    assert.equal(workerOnlyApply.status, 403);
    assert.equal(workerOnlyApply.body?.code, "NOT_A_CUSTOMER");
    check("a worker-only account is not this application");

    const suspendedAccount = await user({
      label: "suspended-account",
      roles: ["CLIENT"],
      accountStatus: "SUSPENDED",
      profile: false
    });
    await assert.rejects(() => applyForCourier(suspendedAccount.id, application()), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "ACCOUNT_SUSPENDED");
      return true;
    });
    const suspendedToken = issueToken({
      id: suspendedAccount.id,
      roles: ["CLIENT"],
      accountStatus: "ACTIVE",
      defaultRole: "CLIENT"
    });
    const suspendedHttp = await call("/v1/account/courier/apply", suspendedToken, {
      method: "POST",
      body: JSON.stringify(application())
    });
    assert.equal(suspendedHttp.status, 403);
    assert.equal(await prisma.workerProfile.count({ where: { userId: suspendedAccount.id } }), 0);
    check("a globally suspended customer cannot apply");

    const tombstone = await user({ label: "tombstone", roles: ["CLIENT"], profile: false });
    await prisma.user.update({
      where: { id: tombstone.id },
      data: {
        email: `deleted+${tombstone.id}@deleted.local`,
        fullName: "Deleted User",
        passwordHash: null
      }
    });
    await assert.rejects(() => applyForCourier(tombstone.id, application()), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "ACCOUNT_DELETED");
      return true;
    });
    assert.equal(await prisma.workerProfile.count({ where: { userId: tombstone.id } }), 0);
    check("a deleted account cannot apply");

    await assert.rejects(() => applyForCourier("00000000-0000-4000-8000-000000000077", application()), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "ACCOUNT_DELETED");
      return true;
    });
    check("a missing account cannot apply");

    const conflictUser = await user({ label: "p2002", roles: ["CLIENT"], profile: false });
    const conflict = await prisma.$transaction(async (tx) => {
      const first = await savePendingCourierProfile(tx, conflictUser.id, application("BICYCLE"));
      const second = await savePendingCourierProfile(tx, conflictUser.id, {
        ...application("PUBLIC_TRANSPORT"),
        bio: "A different bio that must not replace the first profile row."
      });
      return { first, second };
    });
    assert.equal(conflict.first.created, true);
    assert.equal(conflict.second.created, false);
    assert.equal(conflict.first.profile.id, conflict.second.profile.id);
    assert.equal(conflict.second.profile.bio, conflict.first.profile.bio);
    assert.equal(conflict.second.profile.courierApprovalStatus, "PENDING");
    check("a unique profile conflict returns the existing row");

    const parallel = await user({ label: "parallel", roles: ["CLIENT"], profile: false });
    const parallelToken = issueToken(parallel);
    const both = await Promise.all([
      call("/v1/account/courier/apply", parallelToken, { method: "POST", body: JSON.stringify(application()) }),
      call("/v1/account/courier/apply", parallelToken, { method: "POST", body: JSON.stringify(application()) })
    ]);
    assert.ok(both.every((row) => row.status === 200 || row.status === 201));
    assert.equal(await prisma.workerProfile.count({ where: { userId: parallel.id } }), 1);
    check("two applies at once leave one profile");

    const self = await user({ label: "self", roles: ["CLIENT", "ADMIN"], profile: false });
    await applyForCourier(self.id, application());
    await assert.rejects(() => approval.approveWorker(self.id, self.id), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "SELF_APPROVAL");
      return true;
    });
    const selfRow = await prisma.user.findUniqueOrThrow({
      where: { id: self.id },
      include: { workerProfile: true }
    });
    assert.equal(selfRow.workerProfile?.courierApprovalStatus, "PENDING");
    assert.equal(selfRow.roles.includes("WORKER"), false);
    check("self-review stays blocked");

    const race = await user({ label: "race", roles: ["CLIENT"], profile: false });
    await applyForCourier(race.id, application());
    process.env.COURIER_REVIEW_PRELOCK_MS = "500";
    const raceResults = await Promise.allSettled([
      approval.approveWorker(race.id, admin.id),
      approval.rejectWorker(race.id, otherAdmin.id, "other")
    ]);
    delete process.env.COURIER_REVIEW_PRELOCK_MS;
    const raceRow = await prisma.user.findUniqueOrThrow({
      where: { id: race.id },
      include: { workerProfile: true }
    });
    assert.ok(raceRow.workerProfile?.courierApprovalStatus === "APPROVED" || raceRow.workerProfile?.courierApprovalStatus === "REJECTED");
    assert.equal(raceResults.filter((row) => row.status === "fulfilled").length, 1);
    if (raceRow.workerProfile?.courierApprovalStatus === "APPROVED") {
      assert.ok(raceRow.roles.includes("WORKER"));
    } else {
      assert.equal(raceRow.roles.includes("WORKER"), false);
    }
    assert.ok(raceRow.roles.includes("CLIENT"));
    assert.equal(raceRow.accountStatus, "ACTIVE");
    check("concurrent reviews keep one winner");

    const globalRace = await user({ label: "global-race", roles: ["CLIENT"], profile: false });
    await applyForCourier(globalRace.id, application());
    process.env.COURIER_REVIEW_PRELOCK_MS = "800";
    const approvalPromise = approval.approveWorker(globalRace.id, admin.id);
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    await approval.suspendAccountGlobally(globalRace.id, otherAdmin.id, "i6 global suspension");
    await assert.rejects(approvalPromise, (error: unknown) => {
      assert.equal((error as { code?: string }).code, "ACCOUNT_SUSPENDED");
      return true;
    });
    const globalRow = await prisma.user.findUniqueOrThrow({
      where: { id: globalRace.id },
      include: { workerProfile: true }
    });
    assert.equal(globalRow.accountStatus, "SUSPENDED");
    assert.equal(globalRow.workerProfile?.courierApprovalStatus, "PENDING");
    assert.equal(globalRow.roles.includes("WORKER"), false);
    await assert.rejects(() => approval.reactivateWorker(globalRace.id, admin.id), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "ACCOUNT_SUSPENDED");
      return true;
    });
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: globalRace.id } })).accountStatus, "SUSPENDED");
    delete process.env.COURIER_REVIEW_PRELOCK_MS;
    check("global suspension wins the race and reactivate does not clear it");

    const deleteRace = await user({ label: "delete-race", roles: ["CLIENT"], profile: false });
    await applyForCourier(deleteRace.id, application());
    process.env.COURIER_REVIEW_PRELOCK_MS = "800";
    const deleteApproval = approval.approveWorker(deleteRace.id, admin.id);
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
    await prisma.user.update({
      where: { id: deleteRace.id },
      data: {
        email: `deleted+${deleteRace.id}@deleted.local`,
        fullName: "Deleted User",
        passwordHash: null
      }
    });
    await assert.rejects(deleteApproval);
    const deletedRow = await prisma.user.findUniqueOrThrow({
      where: { id: deleteRace.id },
      include: { workerProfile: true }
    });
    assert.equal(deletedRow.fullName, "Deleted User");
    assert.equal(deletedRow.passwordHash, null);
    assert.equal(deletedRow.roles.includes("WORKER"), false);
    assert.equal(deletedRow.workerProfile?.courierApprovalStatus, "PENDING");
    delete process.env.COURIER_REVIEW_PRELOCK_MS;
    check("deletion during review is not restored");

    const legacy = await user({
      label: "legacy",
      roles: ["WORKER"],
      accountStatus: "APPROVED",
      defaultRole: "WORKER",
      courier: "APPROVED",
      deliveryEligible: false
    });
    const granted = await access.runLegacyClientGrantCli(["--apply", "--reviewed-id", legacy.id]);
    assert.equal(granted.granted, 1);
    const legacyRow = await prisma.user.findUniqueOrThrow({ where: { id: legacy.id } });
    assert.ok(legacyRow.roles.includes("CLIENT"));
    assert.ok(legacyRow.roles.includes("WORKER"));
    assert.equal(legacyRow.defaultRole, "WORKER");
    const legacyCaps = await getAccountCapabilities(legacy.id);
    assert.equal(legacyCaps.shopping.state, "APPROVED");
    assert.equal(legacyCaps.courier.state, "APPROVED");
    check("an explicit reviewed id can grant shopping to one legacy worker");

    const noProfileCaps = await getAccountCapabilities((await user({ label: "plain", roles: ["CLIENT"], profile: false })).id);
    assert.equal(noProfileCaps.courier.state, "NOT_APPLIED");
    assert.equal(noProfileCaps.courier.deliveryEligible, false);
    assert.equal(noProfileCaps.seller.state, "NOT_APPLIED");
    check("no courier row is not applied and delivery eligibility stays separate");

    assert.deepEqual(await nullStamp(), realBefore);
    check("the real null courier profile was not modified");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    if (previousBigie === undefined) delete process.env.BIGIE_ENABLED;
    else process.env.BIGIE_ENABLED = previousBigie;
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    if (previousHold === undefined) delete process.env.COURIER_REVIEW_PRELOCK_MS;
    else process.env.COURIER_REVIEW_PRELOCK_MS = previousHold;
    ioServer?.close();
    server?.closeAllConnections?.();
    server?.close();
    if (sellerIds.length) await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } }).catch(() => undefined);
    if (createdUsers.length) {
      await prisma.auditLog.deleteMany({
        where: { OR: [{ entityId: { in: createdUsers } }, { actorId: { in: createdUsers } }] }
      }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: createdUsers } } }).catch(() => undefined);
    }
    if (createdCategoryId) {
      await prisma.serviceCategory.delete({ where: { id: createdCategoryId } }).catch(() => undefined);
    }
    await Promise.race([prisma.$disconnect(), new Promise((resolveClose) => setTimeout(resolveClose, 2000))]);
  }
}

void main().then(() => process.exit(0)).catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]").replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exit(1);
});
