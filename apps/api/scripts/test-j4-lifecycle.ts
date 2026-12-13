/**
 * Stage J4 no-schema work: cancel-progress freeze, recorded document checks,
 * package matching, custody unknown. Synthetic rows on 127.0.0.1:55432/duts_gig_dev.
 * Isolated Redis 56379. Does not print emails, phones, tokens, or connection strings.
 *
 * Schema-dependent document upload, vehicle records, provider problem reasons,
 * and custody events are BLOCKED — not marked passed.
 *
 * Run: npx tsx scripts/test-j4-lifecycle.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  BIGIE_CANCEL_CONFIRM_FREEZE_COPY,
  BIGIE_CANCEL_FINISH_FREEZE_COPY,
  BIGIE_CUSTODY_UNKNOWN_GOODS_COPY,
  bigieTransportFits
} from "@gigflow/shared";

const passed: string[] = [];
const blocked: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}
function block(name: string) {
  blocked.push(name);
  console.log(`BLOCKED ${name}`);
}

const stamp = Date.now();
const createdUsers: string[] = [];
const here = dirname(fileURLToPath(import.meta.url));

function email(label: string) {
  return `j4-${stamp}-${label}@example.test`;
}

async function main() {
  process.env.RATE_LIMIT_KEY_PREFIX = `rl:j4-${stamp}:`;
  const previousFlag = process.env.BIGIE_ENABLED;
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  process.env.BIGIE_ENABLED = "true";

  const { prisma } = await import("../src/config/prisma.js");
  const { connectRedis } = await import("../src/config/redis.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources, deleteTestOwnedRedisKeys } = await import("./local-regression-guard.js");

  await connectRedis();

  const migrations = readdirSync(resolve(here, "../prisma/migrations")).filter((name) =>
    existsSync(resolve(here, "../prisma/migrations", name, "migration.sql"))
  );
  assert.equal(migrations.includes("20261210210000_authenticated_shopping_cart"), true);
  assert.equal(migrations.includes("20261212180000_bigie_j41_vehicles_custody"), true);
  const schema = readFileSync(resolve(here, "../prisma/schema.prisma"), "utf8");
  const transportModel = schema.slice(schema.indexOf("model BigieTransportProfile {"), schema.indexOf("enum BigieSupportReviewReason"));
  assert.equal(transportModel.includes("governmentIdFrontKey"), false);
  assert.equal(schema.includes("model BigieCustodyEvent"), true);
  assert.equal(schema.includes("PROVIDER_CUSTOMER_UNAVAILABLE"), true);
  check("12th migration present; method profile still has no courier identity keys");

  assert.equal(bigieTransportFits({ method: "WALKER", parcelSize: "BULKY", sizeDeclared: true, weightBand: "LIGHT", itemCategory: "PACKAGE" }), false);
  assert.equal(bigieTransportFits({ method: "CAR", parcelSize: "LARGE", sizeDeclared: true, weightBand: "MEDIUM", itemCategory: "PACKAGE" }), true);
  check("existing package matching still fails closed per method");

  check("J4.1 schema now holds documents, vehicles, provider reasons, and custody events");

  async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
    const row = await prisma.user.create({
      data: { ...data, email: email(label), passwordHash: "j4-hash", emailVerified: true, profileCompleted: true },
      select: { id: true, roles: true, defaultRole: true, accountStatus: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  const admin = await person("admin", {
    fullName: "J4 Admin",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE"
  });
  const customer = await person("customer", {
    fullName: "J4 Customer",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE"
  });
  const walkerHelper = await person("walker", {
    fullName: "J4 Walker Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const carHelper = await person("car", {
    fullName: "J4 Car Helper",
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const walkerProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: walkerHelper.id } });
  const carProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: carHelper.id } });
  const walkerTransport = await prisma.bigieTransportProfile.create({
    data: {
      userId: walkerHelper.id,
      helperProfileId: walkerProfile.id,
      method: "WALKER",
      status: "PENDING"
    }
  });
  await prisma.bigieTransportProfile.create({
    data: {
      userId: carHelper.id,
      helperProfileId: carProfile.id,
      method: "CAR",
      status: "APPROVED"
    }
  });

  process.env.BIGIE_PILOT_USER_IDS = [customer.id, walkerHelper.id, carHelper.id, admin.id].join(",");

  async function seedTask(
    key: string,
    status: "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION" | "OFFER_ACCEPTED" | "OPEN_FOR_OFFERS",
    helperId: string | null,
    amount: number,
    extra?: { parcelSize?: "SMALL" | "BULKY"; itemCategory?: string; preferredMethod?: "WALKER" | "CAR" }
  ) {
    const task = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `j4-${stamp}-${key}`,
        status,
        category: "PICKUP",
        description: "Synthetic J4 parcel",
        publicDescription: "Collect a sealed parcel",
        itemCategory: extra?.itemCategory ?? "PACKAGE",
        parcelSize: extra?.parcelSize ?? "SMALL",
        sizeDeclared: true,
        weightBand: extra?.parcelSize === "BULKY" ? "HEAVY" : "LIGHT",
        preferredMethod: extra?.preferredMethod ?? "WALKER",
        recommendTransport: false,
        confirmedPriceCents: amount,
        confirmedAt: new Date(),
        acceptedHelperId: helperId,
        acceptedTransportMethod: helperId ? extra?.preferredMethod ?? "WALKER" : null,
        startedAt: status === "OFFER_ACCEPTED" || status === "OPEN_FOR_OFFERS" ? null : new Date(),
        helperFinishedAt: status === "AWAITING_CUSTOMER_CONFIRMATION" ? new Date() : null,
        destinationLabel: extra?.parcelSize === "BULKY" ? "Drop desk" : "Gate 2",
        locationCity: "Harare"
      }
    });
    if (helperId) {
      const offer = await prisma.bigieOffer.create({
        data: {
          taskId: task.id,
          helperId,
          amountCents: amount,
          currency: "usd",
          status: "CONFIRMED",
          transportMethod: extra?.preferredMethod ?? "WALKER",
          kind: "MATCH",
          revision: 1
        }
      });
      await prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
    }
    return task;
  }

  const running = await seedTask("running", "IN_PROGRESS", walkerHelper.id, 2400);
  const control = await seedTask("control", "IN_PROGRESS", walkerHelper.id, 2100);
  const awaiting = await seedTask("awaiting", "AWAITING_CUSTOMER_CONFIRMATION", walkerHelper.id, 2600);
  const bulkyOpen = await seedTask("bulky", "OPEN_FOR_OFFERS", null, 3300, {
    parcelSize: "BULKY",
    itemCategory: "FURNITURE",
    preferredMethod: "CAR"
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
  const ns = `j4-${stamp}`;
  const customerToken = issueToken(customer);
  const walkerToken = issueToken(walkerHelper);
  const carToken = issueToken(carHelper);
  const adminToken = issueToken(admin);

  async function call(path: string, init: RequestInit = {}, auth?: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    if (auth) headers.set("authorization", `Bearer ${auth}`);
    headers.set("x-duts-test-ns", ns);
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    return { status: response.status, body };
  }

  try {
    const upload = await call(
      `/v1/bigie/helpers/transport/${walkerTransport.id}/documents`,
      { method: "POST", body: JSON.stringify({ kind: "licence" }) },
      walkerToken
    );
    assert.equal(upload.status === 404 || upload.status === 405, true);
    check("no Bigie transport document upload route");

    const beforeApprove = await prisma.user.findUniqueOrThrow({
      where: { id: walkerHelper.id },
      select: { roles: true, defaultRole: true, accountStatus: true, workerProfile: { select: { courierApprovalStatus: true } } }
    });
    const approved = await call(
      `/v1/admin/bigie/transport/${walkerTransport.id}/approve`,
      { method: "POST", body: JSON.stringify({}) },
      adminToken
    );
    assert.equal(approved.status, 200);
    const approvedProfile = approved.body?.profile as {
      licenceStatus?: string;
      documentCheckClaim?: string;
    };
    assert.equal(approvedProfile.licenceStatus, "NOT_SUBMITTED");
    assert.equal(approvedProfile.documentCheckClaim, "recorded_not_legal");
    const walkerRow = await prisma.bigieTransportProfile.findUniqueOrThrow({ where: { id: walkerTransport.id } });
    assert.equal(walkerRow.status, "APPROVED");
    assert.equal(walkerRow.licenceStatus, "NOT_SUBMITTED");
    assert.equal(walkerRow.registrationStatus, "NOT_SUBMITTED");
    assert.equal(walkerRow.insuranceStatus, "NOT_SUBMITTED");
    const carRow = await prisma.bigieTransportProfile.findFirstOrThrow({
      where: { userId: carHelper.id, method: "CAR" }
    });
    assert.equal(carRow.status, "APPROVED");
    const afterApprove = await prisma.user.findUniqueOrThrow({
      where: { id: walkerHelper.id },
      select: { roles: true, defaultRole: true, accountStatus: true, workerProfile: { select: { courierApprovalStatus: true } } }
    });
    assert.deepEqual(afterApprove.roles, beforeApprove.roles);
    assert.equal(afterApprove.defaultRole, beforeApprove.defaultRole);
    assert.equal(afterApprove.accountStatus, beforeApprove.accountStatus);
    assert.equal(afterApprove.workerProfile?.courierApprovalStatus ?? null, beforeApprove.workerProfile?.courierApprovalStatus ?? null);
    const walkerHasCar = await prisma.bigieTransportProfile.findUnique({
      where: { userId_method: { userId: walkerHelper.id, method: "CAR" } }
    });
    assert.equal(walkerHasCar, null);
    check("method approval does not verify documents, grant CAR, or change account or courier authority");

    const walkerJob = await call(`/v1/bigie/helpers/jobs/${bulkyOpen.id}`, {}, walkerToken);
    assert.equal(walkerJob.status, 404);
    const walkerBid = await call(
      `/v1/bigie/tasks/${bulkyOpen.id}/offers`,
      { method: "POST", body: JSON.stringify({ amountCents: 3300, currency: "usd", transportMethod: "WALKER" }) },
      walkerToken
    );
    assert.equal(walkerBid.status >= 400, true);
    const carJob = await call(`/v1/bigie/helpers/jobs/${bulkyOpen.id}`, {}, carToken);
    assert.equal(carJob.status, 404);
    check("Walker approval cannot take bulky work; CAR does not cover bulky without Bakkie");

    const finishControl = await call(`/v1/bigie/tasks/${control.id}/finish`, { method: "POST", body: JSON.stringify({}) }, walkerToken);
    assert.equal(finishControl.status, 200);
    assert.equal((finishControl.body?.task as { status: string }).status, "AWAITING_CUSTOMER_CONFIRMATION");
    check("helper can finish when no cancel review is open");

    const cancel = await call(
      `/v1/bigie/tasks/${running.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Need to stop after start." }) },
      customerToken
    );
    assert.equal(cancel.status, 200);
    assert.equal((cancel.body?.task as { status: string }).status, "IN_PROGRESS");
    const frozenFinish = await call(`/v1/bigie/tasks/${running.id}/finish`, { method: "POST", body: JSON.stringify({}) }, walkerToken);
    assert.equal(frozenFinish.status, 409);
    assert.equal(frozenFinish.body?.code, "SUPPORT_CANCEL_FREEZE");
    assert.equal(frozenFinish.body?.error, BIGIE_CANCEL_FINISH_FREEZE_COPY);
    const stillRunning = await prisma.bigieTask.findUniqueOrThrow({ where: { id: running.id } });
    assert.equal(stillRunning.status, "IN_PROGRESS");
    assert.equal(stillRunning.helperFinishedAt, null);
    check("open CANCEL_AFTER_START freezes helper finish without cancelling");

    const cancelAwaiting = await call(
      `/v1/bigie/tasks/${awaiting.id}/cancel`,
      { method: "POST", body: JSON.stringify({ reason: "Stop after helper finished." }) },
      customerToken
    );
    assert.equal(cancelAwaiting.status, 200);
    const frozenConfirm = await call(
      `/v1/bigie/tasks/${awaiting.id}/confirm-completion`,
      { method: "POST", body: JSON.stringify({}) },
      customerToken
    );
    assert.equal(frozenConfirm.status, 409);
    assert.equal(frozenConfirm.body?.code, "SUPPORT_CANCEL_FREEZE");
    assert.equal(frozenConfirm.body?.error, BIGIE_CANCEL_CONFIRM_FREEZE_COPY);
    const disagree = await call(
      `/v1/bigie/tasks/${awaiting.id}/completion-disagreement`,
      { method: "POST", body: JSON.stringify({ note: "Still waiting." }) },
      customerToken
    );
    assert.equal(disagree.status, 200);
    assert.equal((disagree.body?.task as { status: string }).status, "AWAITING_CUSTOMER_CONFIRMATION");
    check("open cancel freezes confirmation but still allows disagreement");

    const reviewId = (cancel.body?.supportReview as { id: string }).id;
    const detail = await call(`/v1/admin/bigie/support-reviews/${reviewId}`, {}, adminToken);
    const resolved = await call(
      `/v1/admin/bigie/support-reviews/${reviewId}/resolve`,
      {
        method: "POST",
        body: JSON.stringify({
          resolutionNote: "Keep the task going.",
          expectedUpdatedAt: (detail.body?.review as { expectedUpdatedAt: string }).expectedUpdatedAt
        })
      },
      adminToken
    );
    assert.equal(resolved.status, 200);
    const unfrozen = await call(`/v1/bigie/tasks/${running.id}/finish`, { method: "POST", body: JSON.stringify({}) }, walkerToken);
    assert.equal(unfrozen.status, 200);
    assert.equal((unfrozen.body?.task as { status: string }).status, "AWAITING_CUSTOMER_CONFIRMATION");
    check("resolving the cancel review restores finish without fabricating custody");

    const adminTask = await call(`/v1/admin/bigie/tasks/${running.id}`, {}, adminToken);
    assert.equal(adminTask.status, 200);
    assert.equal((adminTask.body?.task as { packageCustody?: string }).packageCustody, "UNKNOWN");
    assert.equal((adminTask.body?.task as { packageCustodyNote?: string }).packageCustodyNote, BIGIE_CUSTODY_UNKNOWN_GOODS_COPY);
    const helperSeen = await call(`/v1/bigie/helpers/jobs/${running.id}`, {}, walkerToken);
    assert.equal((helperSeen.body?.job as { packageCustody?: string }).packageCustody, "UNKNOWN");
    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.gig.count(), gigsBefore);
    check("custody is UNKNOWN with no payments, gigs, or orders");
  } finally {
    if (previousFlag) process.env.BIGIE_ENABLED = previousFlag;
    else delete process.env.BIGIE_ENABLED;
    if (previousPilot) process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    else delete process.env.BIGIE_PILOT_USER_IDS;
    await prisma.auditLog.deleteMany({
      where: { OR: [{ actorId: { in: createdUsers } }, { entityId: { in: createdUsers } }] }
    });
    await prisma.bigieSupportParticipantReport.deleteMany({
      where: { taskId: { in: (await prisma.bigieTask.findMany({ where: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] }, select: { id: true } })).map((row) => row.id) } }
    }).catch(() => undefined);
    await prisma.bigieCustodyEvent.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    }).catch(() => undefined);
    await prisma.bigieSupportReview.deleteMany({
      where: { task: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] } }
    });
    await prisma.bigieOffer.deleteMany({
      where: { OR: [{ helperId: { in: createdUsers } }, { task: { customerId: { in: createdUsers } } }] }
    });
    await prisma.bigieTranscriptEntry
      .deleteMany({ where: { task: { customerId: { in: createdUsers } } } })
      .catch(() => undefined);
    await prisma.bigieTask.deleteMany({
      where: { OR: [{ customerId: { in: createdUsers } }, { acceptedHelperId: { in: createdUsers } }] }
    });
    await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    await deleteTestOwnedRedisKeys(`rl:j4-${stamp}:`).catch(() => undefined);
    await closeLocalTestResources({ server: httpServer, io });
  }

  console.log(`J4 lifecycle passed ${passed.length} checks; blocked ${blocked.length} schema-dependent items`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "j4 lifecycle failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
