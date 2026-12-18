/**
 * Bigie Stage B helper registration and approval.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Creates only bigie-stage-b-* users and deletes them. No paid orders, resets, or reseeds.
 *
 * Run: npx tsx scripts/test-bigie-stage-b.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const helperSource = readFileSync(resolve(here, "../src/modules/bigie/helper.service.ts"), "utf8");
const approvalSource = readFileSync(resolve(here, "../src/modules/admin/worker-approval.service.ts"), "utf8");
assert.equal(helperSource.includes("deliveryEligible"), false);
assert.equal(helperSource.includes("accountStatus"), false);
assert.equal(helperSource.includes("prisma.user"), false);
assert.equal(helperSource.includes("prisma.workerProfile"), false);
assert.equal(approvalSource.includes("HelperProfile"), false);
assert.equal(approvalSource.includes("helperProfile"), false);
check("helper approval code does not touch courier eligibility");

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { bigieAdminRouter } = await import("../src/modules/bigie/bigie-admin.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");

  let server: Server | undefined;
  const emails = [
    "bigie-stage-b-shopper@example.com",
    "bigie-stage-b-rejected@example.com",
    "bigie-stage-b-customer@example.com",
    "bigie-stage-b-admin@example.com",
    "bigie-stage-b-self@example.com",
    "bigie-stage-b-courier@example.com"
  ];
  const profileIds: string[] = [];

  try {
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    assert.ok(
      migrations.some((row) => row.migration_name === "20261122143000_bigie_helper_profile"),
      "migration 20261122143000_bigie_helper_profile is not applied"
    );

    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin/bigie", bigieAdminRouter);
    app.use("/v1/admin", adminRouter);
    app.use("/v1/commerce", customerCommerceRouter);
    app.use((error: unknown, _req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`${base}${path}`, init);
      const text = await response.text();
      let body: Json | null = null;
      if (text) body = JSON.parse(text) as Json;
      return { status: response.status, body };
    }

    function authHeader(userId: string, roles: Array<"CLIENT" | "WORKER" | "ADMIN">, accountStatus = "ACTIVE", defaultRole = roles[0] ?? "CLIENT") {
      const token = jwt.sign({ sub: userId, roles, accountStatus, defaultRole }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    async function identity(userId: string) {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        include: { workerProfile: { select: { id: true, deliveryEligible: true } } }
      });
      return {
        roles: [...user.roles].sort(),
        defaultRole: user.defaultRole,
        accountStatus: user.accountStatus,
        workerProfileId: user.workerProfile?.id ?? null,
        deliveryEligible: user.workerProfile?.deliveryEligible ?? null
      };
    }

    async function assertCustomerRead(header: Record<string, string>, label: string) {
      const orders = await call("/v1/commerce/orders", { headers: header });
      assert.equal(orders.status, 200, label);
      assert.ok(Array.isArray(orders.body?.orders), label);
    }

    delete process.env.BIGIE_ENABLED;
    const disabledApply = await call("/v1/bigie/helpers/apply", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    assert.equal(disabledApply.status, 404);
    assert.equal(disabledApply.body?.code, "FEATURE_DISABLED");
    const disabledAdmin = await call("/v1/admin/bigie/helpers");
    assert.equal(disabledAdmin.status, 404);
    assert.equal(disabledAdmin.body?.code, "FEATURE_DISABLED");
    check("flag off returns 404");

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });

    const shopper = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Bigie Helper Shopper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const rejectedUser = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Bigie Helper Rejected", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const customer = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Bigie Regular Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Bigie Helper Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const selfUser = await prisma.user.create({
      data: {
        email: emails[4]!,
        fullName: "Bigie Self Approver",
        roles: ["CLIENT", "ADMIN"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE"
      }
    });
    const courier = await prisma.user.create({
      data: {
        email: emails[5]!,
        fullName: "Bigie Courier Fixture",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "PENDING_APPROVAL"
      }
    });
    await prisma.workerProfile.create({
      data: { userId: courier.id, bio: "Courier fixture", deliveryEligible: true, transportMode: "MOTORBIKE" }
    });
    process.env.BIGIE_PILOT_USER_IDS = [shopper.id, rejectedUser.id, customer.id, selfUser.id].join(",");

    const shopperHeader = authHeader(shopper.id, ["CLIENT"]);
    const rejectedHeader = authHeader(rejectedUser.id, ["CLIENT"]);
    const customerHeader = authHeader(customer.id, ["CLIENT"]);
    const adminHeader = authHeader(admin.id, ["ADMIN"], "ACTIVE", "ADMIN");
    const selfHeader = authHeader(selfUser.id, ["CLIENT", "ADMIN"]);
    const before = await identity(shopper.id);
    const ordersBefore = await prisma.commerceOrder.count();
    const paymentsBefore = await prisma.payment.count();

    const applied = await call("/v1/bigie/helpers/apply", { method: "POST", headers: shopperHeader, body: "{}" });
    assert.equal(applied.status, 201);
    const appliedProfile = applied.body?.profile as Json;
    assert.equal(appliedProfile.status, "DRAFT");
    profileIds.push(String(appliedProfile.id));
    const duplicate = await call("/v1/bigie/helpers/apply", { method: "POST", headers: shopperHeader, body: "{}" });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body?.code, "HELPER_PROFILE_EXISTS");
    assert.equal(await prisma.helperProfile.count({ where: { userId: shopper.id } }), 1);
    assert.deepEqual(await identity(shopper.id), before);
    await assertCustomerRead(shopperHeader, "pending customer");
    const applyAudit = await prisma.auditLog.findFirst({ where: { entityId: String(appliedProfile.id), action: "bigie.helper.apply" } });
    assert.ok(applyAudit);
    assert.deepEqual(applyAudit.metadata, { from: null, to: "DRAFT" });
    check("customer applies once and stays a customer");

    const customerJobs = await call("/v1/bigie/helpers/jobs", { headers: customerHeader });
    assert.equal(customerJobs.status, 403);
    assert.equal(customerJobs.body?.code, "HELPER_NOT_APPROVED");
    check("regular customer cannot open helper jobs");

    const denied = await call(`/v1/admin/bigie/helpers/${appliedProfile.id}/approve`, { method: "POST", headers: shopperHeader, body: "{}" });
    assert.equal(denied.status, 403);
    assert.equal(denied.body?.error, "FORBIDDEN");
    check("non-admin cannot approve");

    const selfApplied = await call("/v1/bigie/helpers/apply", { method: "POST", headers: selfHeader, body: "{}" });
    assert.equal(selfApplied.status, 201);
    const selfProfile = selfApplied.body?.profile as Json;
    profileIds.push(String(selfProfile.id));
    const selfApprove = await call(`/v1/admin/bigie/helpers/${selfProfile.id}/approve`, { method: "POST", headers: selfHeader, body: "{}" });
    assert.equal(selfApprove.status, 403);
    assert.equal(selfApprove.body?.code, "SELF_APPROVAL");
    assert.equal((await prisma.helperProfile.findUniqueOrThrow({ where: { id: String(selfProfile.id) } })).status, "DRAFT");
    check("self-approval rejected");

    const courierApprove = await call(`/v1/admin/workers/${courier.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(courierApprove.status, 200);
    const courierAfter = await identity(courier.id);
    assert.equal(courierAfter.accountStatus, "PENDING_APPROVAL");
    assert.equal(
      (await prisma.workerProfile.findUniqueOrThrow({ where: { userId: courier.id } })).courierApprovalStatus,
      "APPROVED"
    );
    assert.deepEqual(courierAfter.roles, ["WORKER"]);
    assert.equal(courierAfter.deliveryEligible, true);
    assert.equal(await prisma.helperProfile.count({ where: { userId: courier.id } }), 0);
    check("courier approval does not create a helper profile");

    const { attachReviewableIdentity } = await import("./bigie-identity-fixture.js");
    await attachReviewableIdentity(shopper.id);
    await prisma.helperProfile.update({ where: { userId: shopper.id }, data: { status: "PENDING" } });
    const approved = await call(`/v1/admin/bigie/helpers/${appliedProfile.id}/approve`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(approved.status, 200);
    assert.equal((approved.body?.profile as Json).status, "APPROVED");
    assert.deepEqual(await identity(shopper.id), before);
    await assertCustomerRead(shopperHeader, "approved customer");
    const jobs = await call("/v1/bigie/helpers/jobs", { headers: shopperHeader });
    assert.equal(jobs.status, 200);
    assert.ok(Array.isArray(jobs.body?.jobs));
    for (const job of (jobs.body?.jobs as Json[]) ?? []) {
      assert.equal(Object.prototype.hasOwnProperty.call(job, "location"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(job, "lat"), false);
      assert.equal(job.availability, "open");
    }
    const approveAudit = await prisma.auditLog.findFirst({
      where: { entityId: String(appliedProfile.id), action: "bigie.helper.approve" }
    });
    assert.ok(approveAudit);
    assert.equal(approveAudit.actorId, admin.id);
    assert.deepEqual(approveAudit.metadata, { from: "PENDING", to: "APPROVED" });
    check("helper approval leaves the customer account unchanged");

    const rejectedApply = await call("/v1/bigie/helpers/apply", { method: "POST", headers: rejectedHeader, body: "{}" });
    assert.equal(rejectedApply.status, 201);
    const rejectedProfile = rejectedApply.body?.profile as Json;
    profileIds.push(String(rejectedProfile.id));
    await attachReviewableIdentity(rejectedUser.id);
    await prisma.helperProfile.update({ where: { userId: rejectedUser.id }, data: { status: "PENDING" } });
    const rejected = await call(`/v1/admin/bigie/helpers/${rejectedProfile.id}/reject`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Not this round" })
    });
    assert.equal(rejected.status, 200);
    assert.equal((rejected.body?.profile as Json).status, "REJECTED");
    const rejectedBefore = {
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      workerProfileId: null,
      deliveryEligible: null
    };
    assert.deepEqual(await identity(rejectedUser.id), rejectedBefore);
    await assertCustomerRead(rejectedHeader, "rejected customer");
    const rejectAudit = await prisma.auditLog.findFirst({
      where: { entityId: String(rejectedProfile.id), action: "bigie.helper.reject" }
    });
    assert.ok(rejectAudit);
    assert.equal(JSON.stringify(rejectAudit.metadata).includes("Not this round"), false);
    check("rejected helper still uses the customer route");

    const suspended = await call(`/v1/admin/bigie/helpers/${appliedProfile.id}/suspend`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reason: "Suspended for the regression" })
    });
    assert.equal(suspended.status, 200);
    assert.equal((suspended.body?.profile as Json).status, "SUSPENDED");
    const suspendedJobs = await call("/v1/bigie/helpers/jobs", { headers: shopperHeader });
    assert.equal(suspendedJobs.status, 403);
    assert.equal(suspendedJobs.body?.code, "HELPER_SUSPENDED");
    assert.deepEqual(await identity(shopper.id), before);
    await assertCustomerRead(shopperHeader, "suspended customer");
    const suspendAudit = await prisma.auditLog.findFirst({
      where: { entityId: String(appliedProfile.id), action: "bigie.helper.suspend" }
    });
    assert.ok(suspendAudit);
    check("suspended helper cannot open jobs and can still shop");

    const listed = await call("/v1/admin/bigie/helpers", { headers: adminHeader });
    assert.equal(listed.status, 200);
    const listedJson = JSON.stringify(listed.body);
    assert.equal(listedJson.includes("@"), false);
    assert.equal(listedJson.toLowerCase().includes("phone"), false);
    assert.equal(listedJson.toLowerCase().includes("address"), false);
    const me = await call("/v1/bigie/helpers/me", { headers: shopperHeader });
    assert.equal(me.status, 200);
    assert.equal((me.body?.profile as Json).status, "SUSPENDED");
    assert.equal(JSON.stringify(me.body).includes("@"), false);
    check("helper list and status stay free of contact details");

    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    check("helper flow creates no orders or payments");

    delete process.env.BIGIE_ENABLED;
    const hidden = await call("/v1/bigie/helpers/me", { headers: shopperHeader });
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "FEATURE_DISABLED");
    check("flag off hides helper status");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
    if (profileIds.length) {
      await prisma.auditLog.deleteMany({ where: { entity: "HelperProfile", entityId: { in: profileIds } } }).catch(() => undefined);
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server?.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
