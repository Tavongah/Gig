/**
 * Local Bigie EcoCash reuses the commerce provider, confirms only after a verified status,
 * and keeps cash and electronic collection from both succeeding.
 * Run: npx tsx scripts/test-bigie-local-ecocash.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.COMMERCE_PAYMENT_PROVIDER = "mock";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
process.env.COMMERCE_PAYMENT_PROVIDER = "mock";
assertLocalRegressionDatabase();

type Json = Record<string, unknown>;
const pickup = { label: "Avondale Post Office", city: "Harare", country: "ZW", lat: -17.804, lng: 31.036 };
const dropoff = { label: "Belvedere shops", city: "Harare", country: "ZW", lat: -17.808, lng: 31.04 };

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
  const { resetCommercePaymentProviderForTests } = await import("../src/modules/commerce/payments/payment.service.js");
  const { resetMockCommercePaymentsForTests, simulateMockPaymentOutcome } = await import("../src/modules/commerce/payments/mock.provider.js");
  resetCommercePaymentProviderForTests();
  resetMockCommercePaymentsForTests();

  const emails = ["local-eco-customer@example.com", "local-eco-bigie@example.com", "local-eco-admin@example.com"];
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  let server: Server | undefined;
  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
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
      return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
    }
    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Eco Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW" }
    });
    const helper = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Eco Bigie", roles: ["WORKER"], defaultRole: "WORKER", accountStatus: "ACTIVE", country: "ZW" }
    });
    await prisma.helperProfile.create({ data: { userId: helper.id, status: "APPROVED" } });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: helperProfile.id, userId: helper.id, method: "WALKER", status: "APPROVED" } });
    await prisma.workerProfile.create({
      data: {
        userId: helper.id,
        bio: "eco cover",
        availabilityStatus: "AVAILABLE",
        currentLatitude: pickup.lat,
        currentLongitude: pickup.lng,
        locationUpdatedAt: new Date()
      }
    });
    const admin = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Eco Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW" }
    });
    process.env.BIGIE_PILOT_USER_IDS = helper.id;
    const customerHeader = authHeader(customer.id);
    const helperHeader = authHeader(helper.id, ["WORKER"]);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);

    const draft = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: `local-eco-${Date.now()}` }) });
    assert.equal(draft.status, 201, JSON.stringify(draft.body));
    const taskId = String((draft.body?.task as Json).id);
    const patched = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        category: "PICKUP",
        handoff: true,
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        preferredTime: "As soon as possible",
        location: pickup,
        destination: dropoff,
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 1000
      })
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    const offer = await call(`/v1/bigie/tasks/${taskId}/offers`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ amountCents: 1000, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(offer.status, 201, JSON.stringify(offer.body));
    const offerRow = offer.body?.offer as Json;
    const accepted = await call(`/v1/bigie/tasks/${taskId}/offers/${String(offerRow.id)}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerRow.id, amountCents: 1000, currency: "usd", expectedRevision: offerRow.revision ?? 1, transportMethod: "WALKER" })
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));

    const started = await call(`/v1/bigie/tasks/${taskId}/local-payment`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ purpose: "DELIVERY_FEE", payerPhone: "0772123456" })
    });
    assert.equal(started.status, 200, JSON.stringify(started.body));
    assert.equal(started.body?.status, "PENDING");
    assert.equal(started.body?.amountMinor, 1000);
    const pending = await prisma.bigieLocalPayment.findUniqueOrThrow({ where: { taskId_purpose: { taskId, purpose: "DELIVERY_FEE" } } });
    assert.equal(pending.status, "PENDING");
    assert.equal(pending.amountMinor, 1000);
    assert.match(pending.merchantReference, /^DUTSB-/);

    const cashWhilePending = await call(`/v1/bigie/tasks/${taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(cashWhilePending.status, 409);
    assert.equal(cashWhilePending.body?.code, "ELECTRONIC_FEE_PENDING");

    const unverified = await call(`/v1/bigie/tasks/${taskId}/local-payment/confirm`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ purpose: "DELIVERY_FEE" })
    });
    assert.equal(unverified.status, 200, JSON.stringify(unverified.body));
    assert.equal(unverified.body?.status, "PENDING");
    assert.equal((await prisma.bigieLocalPayment.findUniqueOrThrow({ where: { id: pending.id } })).status, "PENDING");

    await simulateMockPaymentOutcome({ providerPaymentId: pending.providerReference!, status: "PAID" });
    const paid = await call(`/v1/bigie/tasks/${taskId}/local-payment/confirm`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ purpose: "DELIVERY_FEE" })
    });
    assert.equal(paid.status, 200, JSON.stringify(paid.body));
    assert.equal(paid.body?.status, "PAID");
    const cashAfterPaid = await call(`/v1/bigie/tasks/${taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(cashAfterPaid.status, 409);
    assert.equal(cashAfterPaid.body?.code, "ELECTRONIC_FEE_ALREADY_PAID");

    const listed = await call("/v1/admin/local-payments", { headers: adminHeader });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const row = ((listed.body?.payments as Json[]) ?? []).find((item) => item.id === pending.id);
    assert.ok(row);
    assert.equal(row?.provider, "mock");
    assert.equal(row?.grossCustomerPaymentMinor, 1000);
    assert.equal(row?.amountReceivedMinor, 1000);
    assert.equal(row?.providerFeeMinor, null);
    assert.equal(row?.agreedDeliveryFeeMinor, 1000);
    assert.equal(row?.settledAmountMinor, 0);
    assert.equal(row?.outstandingSettlement, true);

    const settled = await call(`/v1/admin/local-payments/${pending.id}/settle`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reference: "ZB-SETTLE-1000" })
    });
    assert.equal(settled.status, 200, JSON.stringify(settled.body));
    const duplicate = await call(`/v1/admin/local-payments/${pending.id}/settle`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reference: "ZB-SETTLE-1001" })
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body?.code, "DUPLICATE_SETTLEMENT");
    console.log("PASS local EcoCash stays pending until verified, blocks cash, and settles once");
  } finally {
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
