/**
 * Stage J2 Bigie operations: modules, helper/transport independence,
 * support notes vs resolve, task monitor, stale/ownership, no financial writes.
 * Synthetic rows on 127.0.0.1:55432/duts_gig_dev. Isolated Redis 56379.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-j2-admin-ops.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));

function email(label: string) {
  return `j2-${stamp}-${label}@example.test`;
}

function leaked(value: unknown, needle: string): boolean {
  return JSON.stringify(value).includes(needle);
}

async function main() {
  process.env.NODE_ENV = "test";
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j2-${stamp}:`;
  const previousFlag = process.env.BIGIE_ENABLED;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  const helperSource = readFileSync(resolve(here, "../src/modules/bigie/helper.service.ts"), "utf8");
  assert.equal(helperSource.includes("deliveryEligible"), false);
  assert.equal(helperSource.includes("accountStatus"), false);
  assert.equal(helperSource.includes("prisma.user"), false);
  assert.equal(helperSource.includes("prisma.workerProfile"), false);
  const supportSource = readFileSync(resolve(here, "../src/modules/bigie/support-review.service.ts"), "utf8");
  for (const banned of ["prisma.user", "prisma.payment", "prisma.gig", "prisma.commerceOrder"]) {
    assert.equal(supportSource.includes(banned), false, banned);
  }
  check("helper and support mutation files stay isolated from courier and commerce writes");

  const STREET = "99 J2 Secret Lane";
  const PHONE = "+263770009921";

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j2-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", {
    fullName: "J2 Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const admin2 = await person("admin-2", {
    fullName: "J2 Admin Two",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const customer = await person("customer", {
    fullName: "J2 Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const pendingHelper = await person("pending-helper", {
    fullName: "J2 Pending Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "PENDING" } }
  });
  const approvedHelper = await person("approved-helper", {
    fullName: "J2 Approved Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const rejectedHelper = await person("rejected-helper", {
    fullName: "J2 Rejected Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "REJECTED" } }
  });
  const suspendedHelper = await person("suspended-helper", {
    fullName: "J2 Suspended Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "SUSPENDED" } }
  });
  const multiHelper = await person("multi-helper", {
    fullName: "J2 Multi Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });

  const pendingProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: pendingHelper.id } });
  const approvedProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: approvedHelper.id } });
  const multiProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: multiHelper.id } });
  const suspendedProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: suspendedHelper.id } });

  const walkerPending = await prisma.bigieTransportProfile.create({
    data: {
      userId: approvedHelper.id,
      helperProfileId: approvedProfile.id,
      method: "WALKER",
      status: "PENDING"
    }
  });
  const walkerApproved = await prisma.bigieTransportProfile.create({
    data: {
      userId: multiHelper.id,
      helperProfileId: multiProfile.id,
      method: "WALKER",
      status: "APPROVED"
    }
  });
  const bikeApproved = await prisma.bigieTransportProfile.create({
    data: {
      userId: multiHelper.id,
      helperProfileId: multiProfile.id,
      method: "MOTORBIKE",
      status: "APPROVED"
    }
  });

  async function seedTask(
    key: string,
    status: "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION" | "OFFER_ACCEPTED",
    helperId: string,
    method: "WALKER" | "MOTORBIKE",
    amount: number
  ) {
    const task = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j2-${stamp}-${key}`,
        status,
        category: "ERRAND",
        description: "Synthetic J2 task",
        publicDescription: "Collect a sealed parcel",
        privateInstructions: "gate 12",
        contactNumber: PHONE,
        locationLine: STREET,
        locationCity: "Harare",
        confirmedPriceCents: amount,
        confirmedAt: new Date(),
        acceptedHelperId: helperId,
        acceptedTransportMethod: method,
        startedAt: status === "OFFER_ACCEPTED" ? null : new Date(),
        helperFinishedAt: status === "AWAITING_CUSTOMER_CONFIRMATION" ? new Date() : null
      }
    });
    const offer = await prisma.bigieOffer.create({
      data: {
        taskId: task.id,
        helperId,
        amountCents: amount,
        currency: "usd",
        status: "CONFIRMED",
        transportMethod: method,
        kind: "MATCH",
        revision: 1
      }
    });
    await prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
    return task;
  }

  const activeWalker = await seedTask("active-walker", "IN_PROGRESS", multiHelper.id, "WALKER", 2500);
  const disagreeTask = await seedTask("disagree", "AWAITING_CUSTOMER_CONFIRMATION", multiHelper.id, "WALKER", 3100);
  const cancelTask = await seedTask("cancel-start", "IN_PROGRESS", multiHelper.id, "WALKER", 2700);
  const providerTask = await seedTask("provider-sus", "IN_PROGRESS", suspendedHelper.id, "WALKER", 1800);
  const transportTask = await seedTask("transport-sus", "IN_PROGRESS", multiHelper.id, "MOTORBIKE", 1900);

  await prisma.bigieSupportReview.create({
    data: { taskId: disagreeTask.id, reason: "COMPLETION_DISAGREEMENT", status: "OPEN", openedByUserId: customer.id }
  });
  await prisma.bigieSupportReview.create({
    data: { taskId: cancelTask.id, reason: "CANCEL_AFTER_START", status: "OPEN", openedByUserId: customer.id }
  });
  await prisma.bigieSupportReview.create({
    data: { taskId: providerTask.id, reason: "PROVIDER_SUSPENDED", status: "OPEN" }
  });
  await prisma.bigieSupportReview.create({
    data: { taskId: transportTask.id, reason: "TRANSPORT_SUSPENDED", status: "OPEN" }
  });

  const ordersBefore = await prisma.commerceOrder.count();
  const paymentsBefore = await prisma.payment.count();
  const gigsBefore = await prisma.gig.count();

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (httpServer.address() as AddressInfo).port;
  const token = issueToken(admin);
  const token2 = issueToken(admin2);
  const ns = `j2-${stamp}`;

  async function call(path: string, init: RequestInit = {}, auth = token) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${auth}`);
    headers.set("x-duts-test-ns", ns);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body };
  }

  try {
    process.env.BIGIE_ENABLED = "";
    delete process.env.BIGIE_ENABLED;
    const hidden = await call("/v1/admin/bigie/helpers");
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "FEATURE_DISABLED");
    process.env.BIGIE_ENABLED = "true";
    check("flag off returns FEATURE_DISABLED");

    const modulesRes = await call("/v1/admin/operations");
    assert.equal(modulesRes.status, 200);
    const modules = (modulesRes.body?.modules ?? []) as Array<{
      id: string;
      available: boolean;
      openCount?: number;
      label: string;
    }>;
    const supportMod = modules.find((row) => row.id === "bigie-support");
    const helperMod = modules.find((row) => row.id === "helper-reviews");
    const transportMod = modules.find((row) => row.id === "transport-reviews");
    const monitorMod = modules.find((row) => row.id === "task-monitor");
    const recoveryMod = modules.find((row) => row.id === "delivery-recovery");
    assert.equal(recoveryMod?.available, true);
    assert.equal(supportMod?.available, true);
    assert.equal(helperMod?.available, true);
    assert.equal(transportMod?.available, true);
    assert.equal(monitorMod?.available, true);
    assert.ok((supportMod?.openCount ?? 0) >= 4);
    assert.ok((helperMod?.openCount ?? 0) >= 1);
    assert.ok((transportMod?.openCount ?? 0) >= 1);
    assert.ok((monitorMod?.openCount ?? 0) >= 1);
    for (const id of ["disputes", "notifications", "audit"]) {
      const row = modules.find((item) => item.id === id);
      assert.equal(row?.available, false);
      assert.equal("openCount" in (row ?? {}), false);
    }
    check("operations nav uses DB-derived Bigie counts and leaves future slots without counts");

    const identityBefore = await prisma.user.findUniqueOrThrow({
      where: { id: pendingHelper.id },
      select: { roles: true, defaultRole: true, accountStatus: true }
    });
    const { attachReviewableIdentity } = await import("./bigie-identity-fixture.js");
    await attachReviewableIdentity(pendingHelper.id);
    const pendingDetail = await call(`/v1/admin/bigie/helpers/${pendingProfile.id}`);
    assert.equal(pendingDetail.status, 200);
    const pendingAccount = pendingDetail.body?.account as {
      roles: string[];
      courierApprovalStatus: string | null;
      accountStatus: string;
    };
    assert.deepEqual(pendingAccount.roles, ["CLIENT"]);
    assert.equal(pendingAccount.courierApprovalStatus, null);
    const approved = await call(`/v1/admin/bigie/helpers/${pendingProfile.id}/approve`, {
      method: "POST",
      body: JSON.stringify({ expectedUpdatedAt: (pendingDetail.body?.profile as { expectedUpdatedAt: string }).expectedUpdatedAt })
    });
    assert.equal(approved.status, 200);
    assert.equal((approved.body?.profile as { status: string }).status, "APPROVED");
    const identityAfter = await prisma.user.findUniqueOrThrow({
      where: { id: pendingHelper.id },
      select: { roles: true, defaultRole: true, accountStatus: true }
    });
    assert.deepEqual(identityAfter, identityBefore);
    assert.deepEqual((approved.body?.account as { roles: string[] }).roles, ["CLIENT"]);
    assert.equal((approved.body?.account as { courierApprovalStatus: string | null }).courierApprovalStatus, null);
    assert.equal(await prisma.workerProfile.count({ where: { userId: pendingHelper.id } }), 0);
    const stale = await call(`/v1/admin/bigie/helpers/${pendingProfile.id}/approve`, {
      method: "POST",
      body: JSON.stringify({ expectedUpdatedAt: "2000-01-01T00:00:00.000Z" })
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.body?.code, "HELPER_STALE");
    check("helper approval does not grant WORKER, courier, or ADMIN and stale writes 409");

    const noReactivate = await call(`/v1/admin/bigie/helpers/${suspendedProfile.id}/approve`, {
      method: "POST",
      body: "{}"
    });
    assert.equal(noReactivate.status, 409);
    assert.equal(noReactivate.body?.code, "INVALID_STATUS_TRANSITION");
    check("suspended helper has no reactivation transition");

    const walkerBefore = await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: walkerApproved.id } });
    const bikeSuspend = await call(`/v1/admin/bigie/transport/${bikeApproved.id}/suspend`, {
      method: "POST",
      body: JSON.stringify({ reason: "Method only" })
    });
    assert.equal(bikeSuspend.status, 200);
    assert.equal((bikeSuspend.body?.profile as { status: string }).status, "SUSPENDED");
    const walkerAfter = await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: walkerApproved.id } });
    assert.equal(walkerAfter.status, walkerBefore.status);
    assert.equal(walkerAfter.method, "WALKER");
    const stillMulti = await prisma.user.findUniqueOrThrow({
      where: { id: multiHelper.id },
      select: { roles: true, accountStatus: true }
    });
    assert.deepEqual(stillMulti.roles, ["CLIENT"]);
    assert.equal(stillMulti.accountStatus, "ACTIVE");
    const approveWalkerPending = await call(`/v1/admin/bigie/transport/${walkerPending.id}/approve`, {
      method: "POST",
      body: "{}"
    });
    assert.equal(approveWalkerPending.status, 200);
    assert.equal((approveWalkerPending.body?.profile as { method: string }).method, "WALKER");
    check("transport approve/suspend is independent per method");

    const overview = await call("/v1/admin/bigie/support-reviews/overview");
    assert.equal(overview.status, 200);
    assert.ok(Number(overview.body?.open) >= 4);
    assert.ok(Number(overview.body?.completionDisagreement) >= 1);
    assert.ok(Number(overview.body?.cancelAfterStart) >= 1);
    assert.ok(Number(overview.body?.providerSuspended) >= 1);
    assert.ok(Number(overview.body?.transportSuspended) >= 1);
    const listed = await call("/v1/admin/bigie/support-reviews?status=OPEN&limit=20");
    assert.equal(listed.status, 200);
    assert.equal(leaked(listed.body, STREET), false);
    assert.equal(leaked(listed.body, PHONE), false);
    const reviews = (listed.body?.reviews as Array<{ id: string; reason: string; taskId: string }>) ?? [];
    const cancelReview = reviews.find((row) => row.taskId === cancelTask.id);
    assert.equal(cancelReview?.reason, "CANCEL_AFTER_START");
    const detail = await call(`/v1/admin/bigie/support-reviews/${cancelReview!.id}`);
    assert.equal(detail.status, 200);
    assert.equal(leaked(detail.body, STREET), false);
    assert.equal(leaked(detail.body, PHONE), false);
    const review = detail.body?.review as {
      expectedUpdatedAt: string;
      status: string;
      currentTask: { status: string };
    };
    const claimed = await call(`/v1/admin/bigie/support-reviews/${cancelReview!.id}`, {
      method: "PATCH",
      body: JSON.stringify({ assignToSelf: true, expectedUpdatedAt: review.expectedUpdatedAt })
    });
    assert.equal(claimed.status, 200);
    const afterClaim = claimed.body?.review as { expectedUpdatedAt: string; status: string };
    const noted = await call(`/v1/admin/bigie/support-reviews/${cancelReview!.id}`, {
      method: "PATCH",
      body: JSON.stringify({ internalNote: "Keep open.", expectedUpdatedAt: afterClaim.expectedUpdatedAt })
    });
    assert.equal(noted.status, 200);
    assert.equal((noted.body?.review as { status: string }).status, "OPEN");
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: cancelTask.id } })).status, "IN_PROGRESS");
    const owned = await call(
      `/v1/admin/bigie/support-reviews/${cancelReview!.id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ assignToSelf: true })
      },
      token2
    );
    assert.equal(owned.status, 409);
    assert.equal(owned.body?.code, "REVIEW_OWNED");
    check("support note stays open, hides private fields, and ownership 409s");

    const disagree = reviews.find((row) => row.taskId === disagreeTask.id);
    const disagreeDetail = await call(`/v1/admin/bigie/support-reviews/${disagree!.id}`);
    const resolved = await call(`/v1/admin/bigie/support-reviews/${disagree!.id}/resolve`, {
      method: "POST",
      body: JSON.stringify({
        resolutionNote: "Customer still needs to confirm.",
        expectedUpdatedAt: (disagreeDetail.body?.review as { expectedUpdatedAt: string }).expectedUpdatedAt
      })
    });
    assert.equal(resolved.status, 200);
    assert.equal((resolved.body?.review as { status: string }).status, "RESOLVED");
    const afterResolve = await prisma.bigieTask.findUniqueOrThrow({ where: { id: disagreeTask.id } });
    assert.equal(afterResolve.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal(afterResolve.customerConfirmedAt, null);
    check("resolving a review does not complete the task or fabricate confirmation");

    const duplicate = await prisma.bigieSupportReview
      .create({
        data: { taskId: cancelTask.id, reason: "CANCEL_AFTER_START", status: "OPEN" }
      })
      .then(() => "created")
      .catch((error: { code?: string }) => error.code ?? "failed");
    assert.equal(duplicate, "P2002");
    check("duplicate open support review hits the unique index");

    const monitor = await call("/v1/admin/bigie/tasks?limit=20");
    assert.equal(monitor.status, 200);
    assert.equal(leaked(monitor.body, STREET), false);
    assert.equal(leaked(monitor.body, PHONE), false);
    assert.equal(leaked(monitor.body, "gate 12"), false);
    const tasks = (monitor.body?.tasks as Array<{ id: string; acceptedTransportMethod: string | null }>) ?? [];
    const walkerRow = tasks.find((row) => row.id === activeWalker.id);
    assert.equal(walkerRow?.acceptedTransportMethod, "WALKER");
    const taskDetail = await call(`/v1/admin/bigie/tasks/${activeWalker.id}`);
    assert.equal(taskDetail.status, 200);
    assert.equal((taskDetail.body as { readOnly: boolean }).readOnly, true);
    assert.equal(leaked(taskDetail.body, STREET), false);
    const offers = ((taskDetail.body as { offers: Array<{ revision: number; transportMethod: string }> }).offers) ?? [];
    assert.equal(offers[0]?.revision, 1);
    assert.equal(offers[0]?.transportMethod, "WALKER");
    check("task monitor is read-only and matches persisted transport methods");

    const forced = await call(`/v1/admin/bigie/tasks/${activeWalker.id}/force-cancel`, {
      method: "POST",
      body: JSON.stringify({
        reason: "Stranded",
        expectedUpdatedAt: ((taskDetail.body as { task: { expectedUpdatedAt: string } }).task).expectedUpdatedAt
      })
    });
    assert.equal(forced.status, 200);
    assert.equal((forced.body?.task as { status: string }).status, "CANCELLED");
    assert.equal((forced.body?.task as { confirmedPriceCents: number }).confirmedPriceCents, 2500);
    assert.ok(String(forced.body?.notice ?? "").toLowerCase().includes("refund"));
    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.gig.count(), gigsBefore);
    check("force-cancel does not refund, create payments, gigs, or commerce orders");

    const page = await call("/v1/admin/bigie/helpers?status=PENDING&limit=1");
    assert.equal(page.status, 200);
    assert.ok(Array.isArray(page.body?.helpers));
    check("helper list is server-paginated");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.bigieSupportReview.deleteMany({
      where: { task: { customerId: { in: createdUsers } } }
    });
    await prisma.bigieOffer.deleteMany({
      where: { OR: [{ helperId: { in: createdUsers } }, { task: { customerId: { in: createdUsers } } }] }
    });
    await prisma.bigieTranscriptEntry.deleteMany({
      where: { task: { customerId: { in: createdUsers } } }
    }).catch(() => undefined);
    await prisma.bigieTask.deleteMany({
      where: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] }
    });
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j2-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J2 admin ops passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j2 ops failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
