/**
 * Stage H derived account capabilities.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Synthetic users only. No paid orders, resets, or reseeds. No new migration.
 *
 * Run: npx tsx scripts/test-account-capabilities.ts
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
process.env.NODE_ENV = "test";
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const serviceSource = readFileSync(resolve(here, "../src/modules/account/capabilities.service.ts"), "utf8");
const routeSource = readFileSync(resolve(here, "../src/modules/account/account.routes.ts"), "utf8");
assert.equal(serviceSource.includes(".update("), false);
assert.equal(serviceSource.includes(".create("), false);
assert.equal(serviceSource.includes(".delete("), false);
assert.equal(serviceSource.includes("ownedMerchants"), false);
assert.equal(serviceSource.includes("rejectionReason"), false);
assert.equal(routeSource.includes("CAPABILITY_NOT_WRITABLE"), true);
assert.equal(readFileSync(resolve(here, "../prisma/schema.prisma"), "utf8").includes("model AccountCapability"), false);
check("capability summary is derived and does not add a model");

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { accountRouter } = await import("../src/modules/account/account.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
  const { sellerAdminRouter } = await import("../src/modules/commerce/seller.routes.js");

  let server: Server | undefined;
  const stamp = Date.now();
  const emails = [
    `stage-h-customer-${stamp}@example.com`,
    `stage-h-pending-${stamp}@example.com`,
    `stage-h-approved-${stamp}@example.com`,
    `stage-h-rejected-${stamp}@example.com`,
    `stage-h-helper-suspended-${stamp}@example.com`,
    `stage-h-seller-${stamp}@example.com`,
    `stage-h-outsider-${stamp}@example.com`,
    `stage-h-merchant-${stamp}@example.com`,
    `stage-h-courier-pending-${stamp}@example.com`,
    `stage-h-courier-approved-${stamp}@example.com`,
    `stage-h-worker-only-${stamp}@example.com`,
    `stage-h-global-${stamp}@example.com`,
    `stage-h-admin-${stamp}@example.com`,
    `stage-h-offlist-${stamp}@example.com`
  ];
  const previous = {
    BIGIE_ENABLED: process.env.BIGIE_ENABLED,
    BIGIE_PILOT_USER_IDS: process.env.BIGIE_PILOT_USER_IDS
  };
  const sellerIds: string[] = [];
  const merchantIds: string[] = [];

  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/account", accountRouter);
    app.use("/v1/admin/commerce", sellerAdminRouter);
    app.use("/v1/admin", adminRouter);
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

    function authHeader(
      userId: string,
      roles: Array<"CLIENT" | "WORKER" | "ADMIN">,
      accountStatus = "ACTIVE",
      defaultRole = roles[0] ?? "CLIENT"
    ) {
      const token = jwt.sign({ sub: userId, roles, accountStatus, defaultRole }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    async function identity(userId: string) {
      const user = await prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          roles: true,
          defaultRole: true,
          accountStatus: true,
          workerProfile: { select: { deliveryEligible: true, transportMode: true } },
          helperProfile: { select: { status: true } }
        }
      });
      return {
        roles: [...user.roles].sort(),
        defaultRole: user.defaultRole,
        accountStatus: user.accountStatus,
        deliveryEligible: user.workerProfile?.deliveryEligible ?? null,
        transportMode: user.workerProfile?.transportMode ?? null,
        helperStatus: user.helperProfile?.status ?? null
      };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } });

    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Stage H Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const pendingHelper = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Stage H Pending Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const approvedHelper = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Stage H Approved Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const rejectedHelper = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Stage H Rejected Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const suspendedHelper = await prisma.user.create({
      data: { email: emails[4]!, fullName: "Stage H Suspended Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const sellerOwner = await prisma.user.create({
      data: { email: emails[5]!, fullName: "Stage H Seller Owner", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const outsider = await prisma.user.create({
      data: { email: emails[6]!, fullName: "Stage H Outsider", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const merchantOwner = await prisma.user.create({
      data: { email: emails[7]!, fullName: "Stage H Merchant Owner", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const courierPending = await prisma.user.create({
      data: {
        email: emails[8]!,
        fullName: "Stage H Pending Courier",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "PENDING_APPROVAL",
        workerProfile: {
          create: {
            bio: "Pending courier fixture",
            deliveryEligible: false,
            transportMode: "BICYCLE",
            courierApprovalStatus: "PENDING"
          }
        }
      }
    });
    const courierApproved = await prisma.user.create({
      data: {
        email: emails[9]!,
        fullName: "Stage H Approved Courier",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "APPROVED",
        workerProfile: {
          create: {
            bio: "Approved courier fixture",
            deliveryEligible: true,
            transportMode: "MOTORBIKE",
            courierApprovalStatus: "APPROVED"
          }
        }
      }
    });
    const workerOnly = await prisma.user.create({
      data: {
        email: emails[10]!,
        fullName: "Stage H Worker Only",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "PENDING_APPROVAL",
        workerProfile: { create: { bio: "Worker only fixture", deliveryEligible: false } }
      }
    });
    const globalSuspended = await prisma.user.create({
      data: { email: emails[11]!, fullName: "Stage H Suspended Account", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "SUSPENDED" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[12]!, fullName: "Stage H Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    const offlist = await prisma.user.create({
      data: { email: emails[13]!, fullName: "Stage H Off List", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });

    async function helper(userId: string, status: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED", withTransports = false) {
      return prisma.helperProfile.create({
        data: {
          userId,
          status,
          rejectionReason: "stage-h-private-note",
          transports: withTransports
            ? {
                create: [
                  { userId, method: "WALKER", status: "APPROVED" },
                  { userId, method: "MOTORBIKE", status: "SUSPENDED", statusReason: "stage-h-private-transport" },
                  { userId, method: "CAR", status: "PENDING" },
                  { userId, method: "TRICYCLE", status: "REJECTED" },
                  { userId, method: "BAKKIE", status: "APPROVED" }
                ]
              }
            : undefined
        }
      });
    }

    await helper(pendingHelper.id, "PENDING");
    await helper(approvedHelper.id, "APPROVED", true);
    await helper(rejectedHelper.id, "REJECTED");
    await helper(suspendedHelper.id, "SUSPENDED");
    await helper(globalSuspended.id, "APPROVED", true);
    await helper(offlist.id, "APPROVED");

    const activeSeller = await prisma.seller.create({
      data: {
        ownerUserId: sellerOwner.id,
        displayName: `Stage H Active ${stamp}`,
        phone: `+26377${String(stamp).slice(-7)}`,
        pickupLocationLabel: "Harare",
        pickupLatitude: -17.82,
        pickupLongitude: 31.05,
        pickupContactName: "Counter",
        status: "ACTIVE",
        notes: "stage-h-private-seller-note"
      }
    });
    const suspendedSeller = await prisma.seller.create({
      data: {
        ownerUserId: sellerOwner.id,
        displayName: `Stage H Suspended Shop ${stamp}`,
        phone: `+26378${String(stamp).slice(-7)}`,
        pickupLocationLabel: "Harare",
        pickupLatitude: -17.83,
        pickupLongitude: 31.06,
        pickupContactName: "Counter",
        status: "SUSPENDED"
      }
    });
    sellerIds.push(activeSeller.id, suspendedSeller.id);
    const merchant = await prisma.merchant.create({
      data: {
        name: `Stage H Merchant ${stamp}`,
        ownerUserId: merchantOwner.id,
        contactName: "Owner",
        phone: `+26379${String(stamp).slice(-7)}`,
        whatsappPhone: `+26379${String(stamp).slice(-7)}`,
        locationLabel: "Harare",
        latitude: -17.84,
        longitude: 31.04,
        notes: "stage-h-private-merchant-note"
      }
    });
    merchantIds.push(merchant.id);

    const before = new Map<string, Awaited<ReturnType<typeof identity>>>();
    for (const user of [
      customer,
      pendingHelper,
      approvedHelper,
      rejectedHelper,
      suspendedHelper,
      sellerOwner,
      outsider,
      merchantOwner,
      courierPending,
      courierApproved,
      workerOnly,
      globalSuspended,
      admin,
      offlist
    ]) {
      before.set(user.id, await identity(user.id));
    }

    const guest = await call("/v1/account/capabilities");
    assert.equal(guest.status, 401);
    const guestPost = await call("/v1/account/capabilities", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "seller", state: "APPROVED" })
    });
    assert.equal(guestPost.status, 401);
    check("guest capabilities are rejected");

    delete process.env.BIGIE_ENABLED;
    process.env.BIGIE_PILOT_USER_IDS = customer.id;
    const customerHeader = authHeader(customer.id, ["CLIENT"]);
    const flagOff = await call("/v1/account/capabilities", { headers: customerHeader });
    assert.equal(flagOff.status, 200);
    assert.equal(flagOff.body?.admin, false);
    const flagOffBigie = flagOff.body?.bigie as Json;
    assert.equal(flagOffBigie.available, false);
    assert.equal((flagOffBigie.customer as Json).state, "UNAVAILABLE");
    assert.equal((flagOffBigie.provider as Json).state, "UNAVAILABLE");
    assert.equal((flagOff.body?.shopping as Json).state, "APPROVED");
    check("flag off keeps Bigie unavailable and does not grant it");

    process.env.BIGIE_ENABLED = "true";
    process.env.BIGIE_PILOT_USER_IDS = "";
    const notListed = await call("/v1/account/capabilities", { headers: authHeader(offlist.id, ["CLIENT"]) });
    assert.equal(notListed.status, 200);
    const notListedBigie = notListed.body?.bigie as Json;
    assert.equal(notListedBigie.available, true);
    assert.equal((notListedBigie.customer as Json).state, "APPROVED");
    assert.equal((notListedBigie.provider as Json).state, "UNAVAILABLE");
    assert.notEqual((notListedBigie.provider as Json).state, "APPROVED");
    check("allowlist miss still shops as a customer and does not report an approved helper");

    process.env.BIGIE_PILOT_USER_IDS = [
      customer.id,
      pendingHelper.id,
      approvedHelper.id,
      rejectedHelper.id,
      suspendedHelper.id,
      sellerOwner.id,
      outsider.id,
      merchantOwner.id,
      globalSuspended.id,
      admin.id,
      courierApproved.id
    ].join(",");

    function assertPrivate(body: Json | null) {
      const json = JSON.stringify(body);
      assert.equal(json.includes("stage-h-private-note"), false);
      assert.equal(json.includes("stage-h-private-transport"), false);
      assert.equal(json.includes("stage-h-private-seller-note"), false);
      assert.equal(json.includes("stage-h-private-merchant-note"), false);
      assert.equal(json.toLowerCase().includes("phone"), false);
      assert.equal(/balance|wallet|ledger|payout|commission/i.test(json), false);
      assert.equal(Object.prototype.hasOwnProperty.call(body, "roles"), false);
      assert.equal(Object.prototype.hasOwnProperty.call(body, "isAdmin"), false);
      assert.equal(body?.admin, false);
    }

    const customerBody = await call("/v1/account/capabilities", { headers: customerHeader });
    assert.equal(customerBody.status, 200);
    assertPrivate(customerBody.body);
    assert.equal((customerBody.body?.shopping as Json).state, "APPROVED");
    assert.equal((customerBody.body?.seller as Json).state, "NOT_APPLIED");
    assert.equal((customerBody.body?.seller as Json).selfService, false);
    const customerBigie = customerBody.body?.bigie as Json;
    assert.equal(customerBigie.available, true);
    assert.equal((customerBigie.customer as Json).state, "APPROVED");
    assert.equal((customerBigie.provider as Json).state, "NOT_APPLIED");
    assert.equal((customerBody.body?.courier as Json).state, "NOT_APPLIED");
    assert.equal((customerBody.body?.affiliate as Json).state, "UNAVAILABLE");
    assert.equal((customerBody.body?.affiliate as Json).implemented, false);
    assert.equal((customerBody.body?.earnings as Json).state, "UNAVAILABLE");
    assert.equal((customerBody.body?.earnings as Json).implemented, false);
    assert.notEqual((customerBody.body?.affiliate as Json).state, "APPROVED");
    check("customer-only summary stays shopping and does not invent seller, courier, or affiliate");

    async function providerState(userId: string, roles: Array<"CLIENT" | "WORKER" | "ADMIN"> = ["CLIENT"], accountStatus = "ACTIVE") {
      const response = await call("/v1/account/capabilities", { headers: authHeader(userId, roles, accountStatus) });
      assert.equal(response.status, 200);
      assertPrivate(response.body);
      return response.body as Json;
    }

    const pendingBody = await providerState(pendingHelper.id);
    assert.equal(((pendingBody.bigie as Json).provider as Json).state, "PENDING");
    assert.equal((pendingBody.shopping as Json).state, "APPROVED");
    const approvedBody = await providerState(approvedHelper.id);
    assert.equal(((approvedBody.bigie as Json).provider as Json).state, "APPROVED");
    assert.equal((approvedBody.shopping as Json).state, "APPROVED");
    const transports = (approvedBody.bigie as Json).transports as Array<{ method: string; state: string }>;
    assert.equal(transports.length, 9);
    const transportMap = Object.fromEntries(transports.map((row) => [row.method, row.state]));
    assert.equal(transportMap.WALKER, "APPROVED");
    assert.equal(transportMap.MOTORBIKE, "SUSPENDED");
    assert.equal(transportMap.CAR, "PENDING");
    assert.equal(transportMap.TRICYCLE, "REJECTED");
    assert.equal(transportMap.BAKKIE, "APPROVED");
    assert.equal(transportMap.BICYCLE, "NOT_APPLIED");
    assert.equal(transportMap.BUS, "NOT_APPLIED");
    assert.equal(transportMap.VAN, "NOT_APPLIED");
    assert.equal(transportMap.TRUCK, "NOT_APPLIED");
    assert.equal((approvedBody.shopping as Json).state, "APPROVED");
    const rejectedBody = await providerState(rejectedHelper.id);
    assert.equal(((rejectedBody.bigie as Json).provider as Json).state, "REJECTED");
    const helperSuspendedBody = await providerState(suspendedHelper.id);
    assert.equal(((helperSuspendedBody.bigie as Json).provider as Json).state, "SUSPENDED");
    assert.equal((helperSuspendedBody.shopping as Json).state, "APPROVED");
    assert.equal(helperSuspendedBody.globallyRestricted, false);
    check("helper pending, approved, rejected, and suspended stay separate from shopping");
    check("one suspended transport leaves the other methods and shopping alone");

    const sellerBody = await providerState(sellerOwner.id);
    assert.equal((sellerBody.seller as Json).state, "APPROVED");
    assert.equal((sellerBody.seller as Json).selfService, false);
    assert.equal(Object.prototype.hasOwnProperty.call(sellerBody.seller, "count"), false);
    const outsiderBody = await providerState(outsider.id);
    assert.equal((outsiderBody.seller as Json).state, "NOT_APPLIED");
    const merchantBody = await providerState(merchantOwner.id);
    assert.equal((merchantBody.seller as Json).state, "NOT_APPLIED");
    check("seller state follows owned seller rows and ignores merchant ownership");

    const pendingCourierBody = await providerState(courierPending.id, ["WORKER"], "PENDING_APPROVAL");
    assert.equal((pendingCourierBody.courier as Json).state, "PENDING");
    assert.equal((pendingCourierBody.shopping as Json).state, "APPROVED");
    assert.equal((pendingCourierBody.courier as Json).deliveryEligible, false);
    assert.equal(Object.prototype.hasOwnProperty.call(pendingCourierBody.courier, "transportMode"), false);
    const approvedCourierBody = await providerState(courierApproved.id, ["WORKER"], "APPROVED");
    assert.equal((approvedCourierBody.courier as Json).state, "APPROVED");
    assert.equal((approvedCourierBody.shopping as Json).state, "APPROVED");
    assert.equal((approvedCourierBody.courier as Json).deliveryEligible, true);
    assert.equal(((approvedCourierBody.bigie as Json).customer as Json).state, "APPROVED");
    assert.equal(((approvedCourierBody.bigie as Json).provider as Json).state, "NOT_APPLIED");
    assert.equal(Object.prototype.hasOwnProperty.call(approvedCourierBody.courier, "transportMode"), false);
    check("pending and approved couriers keep their courier state without a Bigie approval");

    const workerBefore = before.get(workerOnly.id);
    const workerBody = await providerState(workerOnly.id, ["WORKER"], "PENDING_APPROVAL");
    assert.equal((workerBody.shopping as Json).state, "APPROVED");
    assert.deepEqual(await identity(workerOnly.id), workerBefore);
    assert.deepEqual((await identity(workerOnly.id)).roles, ["WORKER"]);
    assert.equal((await identity(workerOnly.id)).accountStatus, "PENDING_APPROVAL");
    check("worker-only role set stays unchanged");

    const globalResponse = await call("/v1/account/capabilities", {
      headers: authHeader(globalSuspended.id, ["CLIENT"], "SUSPENDED")
    });
    assert.equal(globalResponse.status, 403);
    assert.equal(globalResponse.body?.error, "ACCOUNT_SUSPENDED");
    assert.equal(globalResponse.body?.code, "ACCOUNT_SUSPENDED");
    assert.notEqual((globalResponse.body?.shopping as Json | undefined)?.state, "APPROVED");
    check("global suspension restricts shopping and does not grant capabilities");

    const adminBody = await providerState(admin.id, ["ADMIN"], "ACTIVE");
    assert.equal(adminBody.admin, false);
    assert.equal((adminBody.shopping as Json).state, "APPROVED");
    assert.equal(((adminBody.bigie as Json).customer as Json).state, "APPROVED");
    assert.equal((adminBody.courier as Json).state, "NOT_APPLIED");
    check("admin flag stays false and an admin can still shop as a customer");

    const posted = await call("/v1/account/capabilities", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ capability: "seller", state: "APPROVED", roles: ["ADMIN", "WORKER"], accountStatus: "APPROVED" })
    });
    assert.equal(posted.status, 405);
    assert.equal(posted.body?.code, "CAPABILITY_NOT_WRITABLE");
    assert.deepEqual(await identity(customer.id), before.get(customer.id));
    assert.equal((await prisma.seller.count({ where: { ownerUserId: customer.id } })), 0);
    assert.equal((await prisma.helperProfile.count({ where: { userId: customer.id } })), 0);
    check("posting a capability name does not approve anything");

    const forbiddenSellers = await call("/v1/admin/commerce/sellers", { headers: customerHeader });
    assert.equal(forbiddenSellers.status, 403);
    const forbiddenApprove = await call(`/v1/admin/workers/${courierPending.id}/approve`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(forbiddenApprove.status, 403);
    assert.equal((await identity(courierPending.id)).accountStatus, "PENDING_APPROVAL");
    assert.deepEqual((await identity(courierPending.id)).roles, ["WORKER"]);
    check("a normal user still cannot call admin seller or worker routes");

    for (const [userId, snapshot] of before) {
      assert.deepEqual(await identity(userId), snapshot, userId);
    }
    check("no role, status, courier, or helper mutation");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    if (previous.BIGIE_ENABLED === undefined) delete process.env.BIGIE_ENABLED;
    else process.env.BIGIE_ENABLED = previous.BIGIE_ENABLED;
    if (previous.BIGIE_PILOT_USER_IDS === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previous.BIGIE_PILOT_USER_IDS;
    if (sellerIds.length) await prisma.seller.deleteMany({ where: { id: { in: sellerIds } } }).catch(() => undefined);
    if (merchantIds.length) await prisma.merchant.deleteMany({ where: { id: { in: merchantIds } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server?.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources({ server });
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exitCode = 1;
});
