/**
 * Default-off Buy & Deliver intake and commission activation.
 * Run: npx tsx scripts/test-commercial-activation.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";

process.env.NODE_ENV = "development";
process.env.BIGIE_ENABLED = "true";
delete process.env.BIGIE_BUY_AND_DELIVER_INTAKE;
delete process.env.BIGIE_COMMISSION_ACTIVATION;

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
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { createPurchase } = await import("../src/modules/bigie/purchase.service.js");
  const { activatePolicy, createDraftPolicy } = await import("../src/modules/bigie/finance.service.js");
  const { AppError } = await import("../src/lib/errors.js");

  let server: Server | undefined;
  const emails = ["activation-customer@example.com", "activation-admin@example.com"];
  let policyId = "";

  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/admin", adminRouter);
    app.use("/v1/bigie", bigieRouter);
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
      return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
    }
    function authHeader(userId: string, roles: string[]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.auditLog.deleteMany({ where: { entity: "CommercialActivation", entityId: "default" } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Activation Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Activation Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW" }
    });
    const customerHeader = authHeader(customer.id, ["CLIENT"]);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);

    const markets = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal(markets.status, 200);
    assert.equal((markets.body?.serviceAvailability as Json).buyAndDeliverRequests, false);
    await assert.rejects(
      () => createPurchase(customer.id, {
        taskId: "00000000-0000-4000-8000-000000000099",
        productDescription: "Milk",
        quantity: 1,
        estimatedProductAmountMinor: 200,
        currency: "USD"
      }),
      (error: unknown) => error instanceof AppError && error.code === "BUY_AND_DELIVER_CLOSED"
    );
    check("Buy & Deliver intake stays closed by default");

    const strangerOpen = await call("/v1/admin/commercial-activation/buy-and-deliver", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ enabled: true, ownerApproval: "authorized" })
    });
    assert.equal(strangerOpen.status, 403);
    const missingOwner = await call("/v1/admin/commercial-activation/buy-and-deliver", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ enabled: true, ownerApproval: "authorized" })
    });
    assert.equal(missingOwner.status, 409);
    assert.equal(missingOwner.body?.code, "OWNER_APPROVAL_REQUIRED");
    check("only an administrator can open intake, and only after owner approval");

    process.env.BIGIE_BUY_AND_DELIVER_INTAKE = "authorized";
    const opened = await call("/v1/admin/commercial-activation/buy-and-deliver", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ enabled: true, ownerApproval: "authorized" })
    });
    assert.equal(opened.status, 200, JSON.stringify(opened.body));
    assert.equal(((opened.body?.buyAndDeliver as Json).intakeOpen), true);
    const marketsOpen = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal((marketsOpen.body?.serviceAvailability as Json).buyAndDeliverRequests, true);
    const closed = await call("/v1/admin/commercial-activation/buy-and-deliver", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(((closed.body?.buyAndDeliver as Json).intakeOpen), false);
    check("an administrator can open and close Buy & Deliver intake");

    const draft = await createDraftPolicy(admin.id, {
      service: "SEND_AND_DELIVER",
      basis: "PERCENTAGE_WITH_MINIMUM",
      currency: "usd",
      percentageBps: 2000,
      fixedMinor: 0,
      minimumMinor: 50,
      version: 91001,
      effectiveFrom: new Date(Date.now() - 60_000).toISOString()
    });
    policyId = draft.policy.id;
    await assert.rejects(
      () => activatePolicy(admin.id, policyId),
      (error: unknown) => error instanceof AppError && error.code === "COMMISSION_ACTIVATION_LOCKED"
    );
    const commissionNoOwner = await call("/v1/admin/commercial-activation/commission", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ enabled: true, ownerApproval: "authorized" })
    });
    assert.equal(commissionNoOwner.body?.code, "OWNER_APPROVAL_REQUIRED");
    check("commission policy activation stays locked by default");

    process.env.BIGIE_COMMISSION_ACTIVATION = "authorized";
    const commissionOpen = await call("/v1/admin/commercial-activation/commission", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ enabled: true, ownerApproval: "authorized" })
    });
    assert.equal(commissionOpen.status, 200, JSON.stringify(commissionOpen.body));
    const activated = await activatePolicy(admin.id, policyId);
    assert.equal(activated.policy.status, "ACTIVE");
    assert.equal(activated.policy.liveChargeEnabled, false);
    const commissionClosed = await call("/v1/admin/commercial-activation/commission", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ enabled: false })
    });
    assert.equal(((commissionClosed.body?.commission as Json).activationOpen), false);
    await assert.rejects(
      () => activatePolicy(admin.id, policyId),
      (error: unknown) => error instanceof AppError && error.code === "COMMISSION_ACTIVATION_LOCKED"
    );
    check("an administrator can open commission activation and later close it");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    delete process.env.BIGIE_BUY_AND_DELIVER_INTAKE;
    delete process.env.BIGIE_COMMISSION_ACTIVATION;
    if (policyId) await prisma.bigieCommissionPolicy.delete({ where: { id: policyId } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { entity: "CommercialActivation", entityId: "default" } });
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : "commercial activation test failed");
  process.exitCode = 1;
});
