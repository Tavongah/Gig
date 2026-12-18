/**
 * Reporting, blocking, and moderation.
 * Uses the isolated local regression database only.
 *
 * Run: npx tsx scripts/test-content-safety.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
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

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { safetyRouter } = await import("../src/modules/safety/safety.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
  const {
    assertAcceptablePublicText,
    assertDirectMessageAllowed,
    deliveryStillNeedsContact
  } = await import("../src/modules/safety/safety.service.js");
  const { AppError } = await import("../src/lib/errors.js");

  assert.equal(deliveryStillNeedsContact("IN_PROGRESS"), true);
  assert.equal(deliveryStillNeedsContact("COMPLETED"), false);
  assert.throws(() => assertAcceptablePublicText("cocaine for sale tonight"), (error: unknown) => {
    return error instanceof AppError && error.code === "CONTENT_NOT_ALLOWED";
  });
  assert.doesNotThrow(() => assertAcceptablePublicText("Two litres of milk from the tuck shop"));
  check("prohibited public text is rejected and ordinary shopping text is kept");

  const emails = ["safety-reporter@example.com", "safety-other@example.com", "safety-admin@example.com"];
  let server: Server | undefined;
  const created = { userIds: [] as string[], productId: "", messageId: "", gigId: "", merchantId: "", categoryId: "" };

  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/safety", safetyRouter);
    app.use("/v1/admin", adminRouter);
    app.use((error: unknown, _req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
      const text = await response.text();
      let body: Json | null = null;
      if (text) {
        try {
          body = JSON.parse(text) as Json;
        } catch {
          body = null;
        }
      }
      return { status: response.status, body, text };
    }

    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const reporter = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Safety Reporter", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const other = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Safety Other", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Safety Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE" }
    });
    created.userIds = [reporter.id, other.id, admin.id];

    const merchant = await prisma.merchant.create({
      data: {
        name: "Safety Demo Shop",
        contactName: "Owner",
        phone: "+263770000111",
        whatsappPhone: `+26377${Date.now().toString().slice(-7)}`,
        locationLabel: "Harare",
        latitude: -17.8,
        longitude: 31.05,
        ownerUserId: other.id
      }
    });
    created.merchantId = merchant.id;
    const product = await prisma.product.create({
      data: {
        merchantId: merchant.id,
        name: "Safety milk",
        normalizedName: "safety milk",
        priceCents: 100
      }
    });
    created.productId = product.id;

    let category = await prisma.serviceCategory.findFirst({ select: { id: true } });
    if (!category) {
      const made = await prisma.serviceCategory.create({
        data: {
          slug: `safety-${Date.now()}`,
          name: "Safety",
          description: "Safety test",
          iconName: "cube",
          baseRateCents: 100,
          hourlyRateCents: 100
        }
      });
      category = { id: made.id };
      created.categoryId = made.id;
    }
    const gig = await prisma.gig.create({
      data: {
        clientId: reporter.id,
        serviceCategoryId: category.id,
        title: "Safety delivery",
        description: "Historical delivery evidence",
        urgency: "STANDARD",
        size: "SMALL",
        estimatedHours: 1,
        distanceMiles: 1,
        startsAt: new Date(),
        addressLine1: "Avondale",
        city: "Harare",
        region: "Harare",
        postalCode: "0000",
        latitude: -17.8,
        longitude: 31.05,
        status: "COMPLETED",
        assignedWorkerId: other.id,
        priceBreakdown: {},
        totalCents: 0,
        platformFeeCents: 0,
        workerPayoutCents: 0
      }
    });
    created.gigId = gig.id;
    const thread = await prisma.chatThread.create({ data: { gigId: gig.id } });
    const message = await prisma.chatMessage.create({
      data: { threadId: thread.id, senderId: other.id, body: "I am outside with the parcel." }
    });
    created.messageId = message.id;
    const messagesBefore = await prisma.chatMessage.count({ where: { threadId: thread.id } });

    const reporterHeader = authHeader(reporter.id);
    const otherHeader = authHeader(other.id);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);

    const report = await call("/v1/safety/reports", {
      method: "POST",
      headers: reporterHeader,
      body: JSON.stringify({
        targetType: "LISTING",
        targetId: product.id,
        category: "SCAM",
        details: "The price on the listing does not match the shelf."
      })
    });
    assert.equal(report.status, 201, JSON.stringify(report.body));
    assert.equal((report.body?.report as Json).status, "OPEN");
    assert.equal(report.body?.message, "Report received. DUTS will review it.");
    assert.equal(JSON.stringify(report.body).includes(reporter.id), false);
    const reportId = String((report.body?.report as Json).id);
    check("a listing report confirms without exposing the reporter");

    const messageReport = await call("/v1/safety/reports", {
      method: "POST",
      headers: reporterHeader,
      body: JSON.stringify({ targetType: "MESSAGE", targetId: message.id, category: "HARASSMENT" })
    });
    assert.equal(messageReport.status, 201, JSON.stringify(messageReport.body));
    check("a message can be reported");

    const selfReport = await call("/v1/safety/reports", {
      method: "POST",
      headers: reporterHeader,
      body: JSON.stringify({ targetType: "USER", targetId: reporter.id, category: "SPAM" })
    });
    assert.equal(selfReport.status, 422);
    check("a person cannot report their own account");

    const blocked = await call("/v1/safety/blocks", {
      method: "POST",
      headers: reporterHeader,
      body: JSON.stringify({ userId: other.id })
    });
    assert.equal(blocked.status, 201, JSON.stringify(blocked.body));
    assert.equal(await prisma.chatMessage.count({ where: { threadId: thread.id } }), messagesBefore);
    assert.equal(await prisma.commerceOrder.count({ where: { merchantId: merchant.id } }), 0);
    await assert.rejects(assertDirectMessageAllowed(reporter.id, other.id, "COMPLETED"), (error: unknown) => {
      return error instanceof AppError && error.code === "USER_BLOCKED";
    });
    await assertDirectMessageAllowed(reporter.id, other.id, "IN_PROGRESS");
    check("blocking keeps history and still allows an active delivery conversation");

    const customerList = await call("/v1/admin/safety/reports", { headers: reporterHeader });
    assert.equal(customerList.status, 403);
    const adminList = await call("/v1/admin/safety/reports", { headers: adminHeader });
    assert.equal(adminList.status, 200, JSON.stringify(adminList.body));
    const listed = (adminList.body?.reports as Json[]).find((row) => row.id === reportId);
    assert.equal((listed?.reporter as Json).id, reporter.id);
    check("only an admin can review reports, and the admin can see the reporter");

    const hidden = await call(`/v1/admin/safety/reports/${reportId}/resolve`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ action: "HIDE_LISTING", note: "Listing removed from the shop." })
    });
    assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
    const hiddenProduct = await prisma.product.findUniqueOrThrow({ where: { id: product.id } });
    const hiddenFlag = await prisma.$queryRaw<Array<{ moderationHidden: boolean }>>`
      SELECT "moderationHidden" FROM "Product" WHERE "id" = ${product.id}
    `;
    assert.equal(hiddenFlag[0]?.moderationHidden, true);
    assert.equal(hiddenProduct.name, "Safety milk");
    const audit = await prisma.auditLog.findFirst({
      where: { entityId: reportId, action: "content.moderation.hide_listing" }
    });
    assert.ok(audit);
    check("hiding a listing keeps the product row and writes an audit record");

    const userReport = await call("/v1/safety/reports", {
      method: "POST",
      headers: reporterHeader,
      body: JSON.stringify({ targetType: "USER", targetId: other.id, category: "HARASSMENT" })
    });
    assert.equal(userReport.status, 201);
    const userReportId = String((userReport.body?.report as Json).id);
    const suspended = await call(`/v1/admin/safety/reports/${userReportId}/resolve`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ action: "SUSPEND_USER" })
    });
    assert.equal(suspended.status, 200, JSON.stringify(suspended.body));
    const suspendedUser = await prisma.user.findUniqueOrThrow({ where: { id: other.id } });
    assert.equal(suspendedUser.accountStatus, "SUSPENDED");
    assert.equal(await prisma.chatMessage.count({ where: { id: message.id } }), 1);
    check("suspending the reported account leaves the message in place");

    const otherStillBlocked = await call("/v1/safety/blocks", {
      method: "POST",
      headers: otherHeader,
      body: JSON.stringify({ userId: reporter.id })
    });
    assert.notEqual(otherStillBlocked.status, 500);
    check("content safety routes answer without a server failure");

    console.log(`content safety checks ${passed.length}`);
  } finally {
    const { prisma } = await import("../src/config/prisma.js");
    if (created.messageId) await prisma.chatMessage.deleteMany({ where: { id: created.messageId } }).catch(() => undefined);
    if (created.gigId) {
      await prisma.chatThread.deleteMany({ where: { gigId: created.gigId } }).catch(() => undefined);
      await prisma.gig.deleteMany({ where: { id: created.gigId } }).catch(() => undefined);
    }
    if (created.userIds.length) {
      for (const id of created.userIds) {
        await prisma.$executeRaw`DELETE FROM "ContentReport" WHERE "reporterId" = ${id} OR "reviewedById" = ${id}`.catch(() => undefined);
        await prisma.$executeRaw`DELETE FROM "UserBlock" WHERE "blockerId" = ${id} OR "blockedUserId" = ${id}`.catch(() => undefined);
      }
      await prisma.auditLog.deleteMany({ where: { actorId: { in: created.userIds } } }).catch(() => undefined);
    }
    if (created.productId) await prisma.product.deleteMany({ where: { id: created.productId } }).catch(() => undefined);
    if (created.merchantId) await prisma.merchant.deleteMany({ where: { id: created.merchantId } }).catch(() => undefined);
    if (created.categoryId) await prisma.serviceCategory.deleteMany({ where: { id: created.categoryId } }).catch(() => undefined);
    if (created.userIds.length) await prisma.user.deleteMany({ where: { id: { in: created.userIds } } }).catch(() => undefined);
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources({ server });
  }
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
