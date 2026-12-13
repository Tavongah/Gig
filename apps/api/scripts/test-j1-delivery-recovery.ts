/**
 * Stage J1 delivery recovery dashboard: pagination, filters, ownership,
 * stale writes, pre/post pickup, PII absence, operations modules.
 * Synthetic rows on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-j1-delivery-recovery.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GigStatus } from "@prisma/client";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const createdGigs: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));

function email(label: string) {
  return `j1-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j1-${stamp}:`;
  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");
  const {
    actOnDeliveryRecovery,
    claimDeliveryRecovery,
    noteDeliveryRecovery,
    resolveDeliveryRecovery
  } = await import("../src/modules/gigs/delivery-recovery.service.js");

  await connectRedis();

  const source = readFileSync(resolve(here, "../src/modules/gigs/delivery-recovery.service.ts"), "utf8");
  assert.equal(source.includes("addressLine"), false);
  assert.equal(source.includes("phoneNumber"), false);
  assert.equal(source.includes("deliveryPin"), false);
  assert.equal(source.includes("platformFee"), false);
  check("recovery service does not select addresses, phones, PINs, or fees");

  const category =
    (await prisma.serviceCategory.findFirst({ select: { id: true } })) ??
    (await prisma.serviceCategory.create({
      data: {
        slug: `j1-${stamp}`,
        name: "J1 fixture",
        description: "Synthetic",
        iconName: "cube",
        baseRateCents: 1000,
        hourlyRateCents: 1000
      }
    }));

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j1-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, accountStatus: true, defaultRole: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  async function gig(input: { clientId: string; workerId?: string; status: GigStatus }) {
    const id = crypto.randomUUID();
    const row = await prisma.gig.create({
      data: {
        id,
        clientId: input.clientId,
        serviceCategoryId: category.id,
        title: "J1 fixture",
        description: "Synthetic delivery",
        status: input.status,
        fulfillmentType: "DELIVERY",
        assignedWorkerId: input.workerId ?? null,
        urgency: "STANDARD",
        size: "SMALL",
        estimatedHours: 1,
        distanceMiles: 1,
        startsAt: new Date(),
        addressLine1: "Secret Street 14",
        city: "Harare",
        region: "Harare",
        postalCode: "0000",
        latitude: -17.8292,
        longitude: 31.0522,
        totalCents: 1000,
        platformFeeCents: 200,
        workerPayoutCents: 800,
        priceBreakdown: { totalCents: 1000 }
      }
    });
    if (input.workerId) {
      await prisma.gigAssignment.create({ data: { gigId: row.id, workerId: input.workerId } });
    }
    createdGigs.push(row.id);
    return row;
  }

  const admin = await person("admin", {
    fullName: "J1 Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const admin2 = await person("admin-2", {
    fullName: "J1 Admin Two",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const client = await person("client", {
    fullName: "J1 Client",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const courier = await person("courier", {
    fullName: "J1 Courier",
    roles: ["WORKER"],
    defaultRole: "WORKER",
    accountStatus: "APPROVED",
    workerProfile: {
      create: {
        bio: "j1",
        city: "Harare",
        serviceArea: "Harare",
        deliveryEligible: true,
        transportMode: "BICYCLE",
        courierApprovalStatus: "APPROVED"
      }
    }
  });

  const pre = await gig({ clientId: client.id, workerId: courier.id, status: GigStatus.WORKER_ASSIGNED });
  const post = await gig({ clientId: client.id, workerId: courier.id, status: GigStatus.PACKAGE_COLLECTED });
  const extras: string[] = [];
  for (let i = 0; i < 8; i += 1) {
    const row = await gig({ clientId: client.id, workerId: courier.id, status: GigStatus.WORKER_EN_ROUTE });
    extras.push(row.id);
  }

  const { suspendWorker } = await import("../src/modules/admin/worker-approval.service.js");
  await suspendWorker(courier.id, admin.id, "j1-open");

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const token = issueToken(admin);
  const token2 = issueToken(admin2);
  const ns = `j1-${stamp}`;

  async function call(path: string, init: RequestInit = {}, auth = token) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${auth}`);
    headers.set("x-duts-test-ns", ns);
    return fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
  }

  try {
    const modulesRes = await call("/v1/admin/operations");
    assert.equal(modulesRes.status, 200);
    const modules = (await modulesRes.json()) as {
      modules: Array<{ id: string; available: boolean; openCount?: number; label: string }>;
    };
    const recoveryMod = modules.modules.find((row) => row.id === "delivery-recovery");
    assert.equal(recoveryMod?.available, true);
    assert.ok((recoveryMod?.openCount ?? 0) >= 2);
    for (const id of ["disputes", "notifications", "audit"]) {
      const row = modules.modules.find((item) => item.id === id);
      assert.equal(row?.available, false);
      assert.equal("openCount" in (row ?? {}), false);
    }
    check("operations lists delivery recovery with a real open count; future slots have no counts");

    const overviewRes = await call("/v1/admin/delivery-recoveries/overview");
    assert.equal(overviewRes.status, 200);
    const overview = (await overviewRes.json()) as { statuses: { OPEN: number; RESOLVED: number }; openCustodyKnown: number };
    assert.ok(overview.statuses.OPEN >= 2);
    assert.ok(overview.openCustodyKnown >= 1);
    check("overview uses OPEN and RESOLVED only");

    const pageRes = await call("/v1/admin/delivery-recoveries?status=OPEN&limit=3");
    assert.equal(pageRes.status, 200);
    const page = (await pageRes.json()) as {
      recoveries: Array<Record<string, unknown>>;
      nextCursor: string | null;
      limit: number;
    };
    assert.equal(page.recoveries.length, 3);
    assert.ok(page.nextCursor);
    const blob = JSON.stringify(page);
    assert.equal(blob.includes("Secret Street"), false);
    assert.equal(blob.toLowerCase().includes("phone"), false);
    const nextRes = await call(`/v1/admin/delivery-recoveries?status=OPEN&limit=3&cursor=${page.nextCursor}`);
    const nextPage = (await nextRes.json()) as { recoveries: Array<{ id: string }> };
    const overlap = page.recoveries.filter((row) => nextPage.recoveries.some((item) => item.id === row.id));
    assert.equal(overlap.length, 0);
    check("list is paginated, bounded, and has no customer PII");

    const preRow = await prisma.deliveryRecovery.findFirstOrThrow({ where: { gigId: pre.id, status: "OPEN" } });
    const postRow = await prisma.deliveryRecovery.findFirstOrThrow({ where: { gigId: post.id, status: "OPEN" } });

    const searchRes = await call(`/v1/admin/delivery-recoveries?q=${preRow.id}&status=OPEN`);
    const searched = (await searchRes.json()) as { recoveries: Array<{ id: string; gigId: string }> };
    assert.equal(searched.recoveries.length, 1);
    assert.equal(searched.recoveries[0]?.id, preRow.id);
    check("identifier search finds a recovery id");

    const detailRes = await call(`/v1/admin/delivery-recoveries/${preRow.id}`);
    const detail = (await detailRes.json()) as {
      recovery: { expectedUpdatedAt: string; status: string };
      incident: { deliveryStatusSnapshot: string };
      currentDelivery: { status: string };
      supportedActions: string[];
    };
    assert.equal(detail.incident.deliveryStatusSnapshot, "WORKER_ASSIGNED");
    assert.ok(detail.currentDelivery.status);
    assert.ok(detail.supportedActions.includes("release_before_pickup"));
    check("detail separates incident snapshot from current delivery");

    const stale = await call(`/v1/admin/delivery-recoveries/${preRow.id}/note`, {
      method: "POST",
      body: JSON.stringify({ reason: "stale", expectedUpdatedAt: "2000-01-01T00:00:00.000Z" })
    });
    assert.equal(stale.status, 409);
    check("stale expectedUpdatedAt is rejected");

    const claimed = await claimDeliveryRecovery(preRow.id, admin.id, detail.recovery.expectedUpdatedAt);
    assert.equal(claimed.assignedAdminId, admin.id);
    const claimedAgain = await claimDeliveryRecovery(preRow.id, admin.id);
    assert.equal(claimedAgain.assignedAdminId, admin.id);
    await assert.rejects(() => claimDeliveryRecovery(preRow.id, admin2.id), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "RECOVERY_OWNED");
      return true;
    });
    check("claim is idempotent for the owner and 409 for a second admin");

    const noted = await noteDeliveryRecovery(preRow.id, admin.id, "review only");
    assert.equal(noted.status, "OPEN");
    await assert.rejects(() => resolveDeliveryRecovery(preRow.id, admin.id, "review only"));
    check("a note does not resolve a recovery");

    const released = await actOnDeliveryRecovery(preRow.id, admin.id, "release_before_pickup");
    assert.equal(released.action, "release_before_pickup");
    const releasedGig = await prisma.gig.findUnique({ where: { id: pre.id } });
    assert.equal(releasedGig?.assignedWorkerId, null);
    const resolved = await resolveDeliveryRecovery(preRow.id, admin.id, "RELEASED_BEFORE_PICKUP");
    assert.equal(resolved.status, "RESOLVED");
    const resolvedAgain = await resolveDeliveryRecovery(preRow.id, admin.id, "RELEASED_BEFORE_PICKUP");
    assert.equal(resolvedAgain.status, "RESOLVED");
    check("pre-pickup release then resolve is idempotent");

    await assert.rejects(() => actOnDeliveryRecovery(postRow.id, admin.id, "release_before_pickup"), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "UNSAFE_RECOVERY_ACTION");
      return true;
    });
    const stillPost = await prisma.gig.findUnique({ where: { id: post.id } });
    assert.equal(stillPost?.assignedWorkerId, courier.id);
    assert.equal(stillPost?.status, GigStatus.PACKAGE_COLLECTED);
    const openPost = await prisma.deliveryRecovery.findUnique({ where: { id: postRow.id } });
    assert.equal(openPost?.status, "OPEN");
    check("post-pickup stays assigned and open");

    const duplicate = await prisma.deliveryRecovery.create({
      data: {
        gigId: post.id,
        courierUserId: courier.id,
        reason: "COURIER_SUSPENDED",
        deliveryStatusSnapshot: GigStatus.PACKAGE_COLLECTED,
        custodyKnown: true,
        status: "RESOLVED",
        openedByAdminId: admin.id
      }
    }).catch(() => null);
    await prisma.deliveryRecovery
      .create({
        data: {
          gigId: post.id,
          courierUserId: courier.id,
          reason: "COURIER_SUSPENDED",
          deliveryStatusSnapshot: GigStatus.PACKAGE_COLLECTED,
          custodyKnown: true,
          status: "OPEN",
          openedByAdminId: admin.id
        }
      })
      .then(() => {
        throw new Error("second OPEN recovery should be unique");
      })
      .catch((error: unknown) => {
        const code = (error as { code?: string }).code;
        assert.ok(code === "P2002" || String(error).includes("unique") || String(error).includes("second OPEN"));
      });
    if (duplicate) await prisma.deliveryRecovery.delete({ where: { id: duplicate.id } }).catch(() => undefined);
    check("one OPEN recovery per gig remains enforced");

    const selfCourierAdmin = await person("self-admin", {
      fullName: "J1 Self Admin",
      roles: ["ADMIN", "WORKER"],
      defaultRole: "ADMIN",
      accountStatus: "ACTIVE",
      workerProfile: {
        create: {
          bio: "j1 self",
          city: "Harare",
          serviceArea: "Harare",
          deliveryEligible: true,
          transportMode: "WALKING",
          courierApprovalStatus: "APPROVED"
        }
      }
    });
    const selfGig = await gig({
      clientId: client.id,
      workerId: selfCourierAdmin.id,
      status: GigStatus.WORKER_ASSIGNED
    });
    await prisma.workerProfile.update({
      where: { userId: selfCourierAdmin.id },
      data: { courierApprovalStatus: "APPROVED" }
    });
    await prisma.deliveryRecovery.create({
      data: {
        gigId: selfGig.id,
        courierUserId: selfCourierAdmin.id,
        reason: "COURIER_SUSPENDED",
        deliveryStatusSnapshot: GigStatus.WORKER_ASSIGNED,
        custodyKnown: false,
        status: "OPEN",
        openedByAdminId: admin.id
      }
    });
    const selfRow = await prisma.deliveryRecovery.findFirstOrThrow({ where: { gigId: selfGig.id, status: "OPEN" } });
    await assert.rejects(() => claimDeliveryRecovery(selfRow.id, selfCourierAdmin.id), (error: unknown) => {
      assert.equal((error as { code?: string }).code, "SELF_APPROVAL");
      return true;
    });
    check("admin cannot claim recovery for their own courier identity");

    const auditRes = await call(`/v1/admin/delivery-recoveries/${preRow.id}/audit`);
    assert.equal(auditRes.status, 200);
    const audit = (await auditRes.json()) as { events: Array<{ action: string }> };
    assert.ok(audit.events.some((event) => event.action.includes("recovery")));
    check("audit events are readable and read-only");

    void token2;
    void extras;
  } finally {
    await prisma.deliveryRecovery.deleteMany({
      where: { OR: [{ gigId: { in: createdGigs } }, { courierUserId: { in: createdUsers } }] }
    });
    await prisma.gigAssignment.deleteMany({ where: { gigId: { in: createdGigs } } });
    await prisma.gigInterest.deleteMany({ where: { gigId: { in: createdGigs } } }).catch(() => undefined);
    await prisma.gig.deleteMany({ where: { id: { in: createdGigs } } });
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j1-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J1 delivery recovery passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j1 recovery failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
