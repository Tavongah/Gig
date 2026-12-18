/**
 * Unified delivery request: customer submits, helper sees the job, offer, accept.
 * Refuses every database except the isolated regression database.
 *
 * Run: npx tsx scripts/test-bigie-unified-request.ts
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
  process.env.BIGIE_ENABLED = "true";
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");

  let server: Server | undefined;
  const emails = ["unified-customer@example.com", "unified-walker@example.com"];
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;

  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/commerce", customerCommerceRouter);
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
      let parsed: Json | null = null;
      if (text) {
        try {
          parsed = JSON.parse(text) as Json;
        } catch {
          parsed = null;
        }
      }
      return { status: response.status, body: parsed };
    }

    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const ordersBefore = await prisma.commerceOrder.count();

    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Unified Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW" }
    });
    const walker = await prisma.user.create({
      data: {
        email: emails[1]!,
        fullName: "Unified Walker",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "ACTIVE",
        country: "ZW",
        helperProfile: { create: { status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } },
        workerProfile: {
          create: {
            bio: "unified cover",
            availabilityStatus: "AVAILABLE",
            currentLatitude: -17.804,
            currentLongitude: 31.036,
            locationUpdatedAt: new Date()
          }
        }
      }
    });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: walker.id } });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: helperProfile.id, userId: walker.id, method: "WALKER", status: "APPROVED" }
    });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, walker.id].join(",");
    const customerHeader = authHeader(customer.id);
    const walkerHeader = authHeader(walker.id, ["WORKER"]);

    const created = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: `unified-${Date.now()}` })
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const taskId = String((created.body?.task as Json).id);
    const patched = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        category: "PICKUP",
        handoff: true,
        requestKind: "PRODUCT_COLLECTION",
        description: "1 x sealed grocery parcel",
        publicDescription: "1 x sealed grocery parcel",
        privateInstructions: "Collect from the shop counter.",
        preferredTime: "As soon as possible",
        recommendTransport: true,
        sizeDeclared: true,
        parcelSize: "SMALL",
        weightBand: "LIGHT",
        itemCategory: "OTHER",
        customerOfferCents: 500,
        pickupArrangement: "HOME",
        deliveryArrangement: "HOME",
        location: { label: "Avondale shops", area: "Avondale", city: "Harare", country: "ZW" },
        destination: { label: "Belvedere shops", area: "Belvedere", city: "Harare", country: "ZW" }
      })
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal((confirmed.body?.task as Json).status, "OPEN_FOR_OFFERS");
    check("customer can submit a unified local delivery request");

    const listed = await call("/v1/bigie/tasks", { headers: customerHeader });
    assert.equal(listed.status, 200, JSON.stringify(listed.body));
    const tasks = (listed.body?.tasks as Json[]) ?? [];
    assert.ok(tasks.some((task) => task.id === taskId));
    check("customer can open my deliveries");

    const jobs = await call("/v1/bigie/helpers/jobs", { headers: walkerHeader });
    assert.equal(jobs.status, 200, JSON.stringify(jobs.body));
    const jobRows = (jobs.body?.jobs as Json[]) ?? [];
    assert.ok(jobRows.some((job) => job.id === taskId), JSON.stringify(jobRows.map((job) => job.id)));
    check("eligible Bigie sees the incoming delivery request");

    const offered = await call(`/v1/bigie/tasks/${taskId}/offers`, {
      method: "POST",
      headers: walkerHeader,
      body: JSON.stringify({
        amountCents: 500,
        currency: "usd",
        transportMethod: "WALKER",
        kind: "MATCH",
        coverageConfirmed: true,
        arrangementsAccepted: true
      })
    });
    assert.equal(offered.status, 201, JSON.stringify(offered.body));
    const offerId = String((offered.body?.offer as Json).id);
    check("Bigie can accept the proposed fee");

    const counter = await call(`/v1/bigie/tasks/${taskId}/offers`, {
      method: "POST",
      headers: walkerHeader,
      body: JSON.stringify({
        amountCents: 700,
        currency: "usd",
        transportMethod: "WALKER",
        kind: "COUNTER",
        expectedRevision: 1,
        coverageConfirmed: true,
        arrangementsAccepted: true
      })
    });
    assert.ok(counter.status === 200 || counter.status === 201, JSON.stringify(counter.body));
    check("Bigie can send a counteroffer");

    const accepted = await call(`/v1/bigie/tasks/${taskId}/offers/${offerId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        offerId,
        amountCents: 700,
        currency: "usd",
        expectedRevision: 2,
        transportMethod: "WALKER",
        arrangementsAccepted: true
      })
    });
    assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
    assert.equal((accepted.body?.task as Json).status, "OFFER_ACCEPTED");
    check("customer can accept a Bigie offer");

    const secrets = confirmed.body?.secrets as Json;
    assert.equal(typeof secrets?.pickupPin, "string");
    assert.equal(typeof secrets?.deliveryPin, "string");
    const picked = await call(`/v1/bigie/tasks/${taskId}/pickup-pin`, {
      method: "POST",
      headers: walkerHeader,
      body: JSON.stringify({ pin: secrets.pickupPin })
    });
    assert.equal(picked.status, 200, JSON.stringify(picked.body));
    check("Bigie can confirm pickup with the customer code");

    const delivered = await call(`/v1/bigie/tasks/${taskId}/delivery-pin`, {
      method: "POST",
      headers: walkerHeader,
      body: JSON.stringify({ pin: secrets.deliveryPin })
    });
    assert.equal(delivered.status, 200, JSON.stringify(delivered.body));
    check("Bigie can confirm delivery with the customer code");

    const completed = await call(`/v1/bigie/tasks/${taskId}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    check("customer can confirm delivery completion");

    const cash = await call(`/v1/bigie/tasks/${taskId}/cash`, { headers: customerHeader });
    assert.equal(cash.status, 200, JSON.stringify(cash.body));
    check("cash payment status remains available after completion");

    const international = await call("/v1/bigie/routes?origin=ZA&destination=ZW", { headers: customerHeader });
    assert.equal(international.status, 200, JSON.stringify(international.body));
    assert.equal(international.body?.bookingAvailable, false);
    check("inactive international corridor stays unavailable");

    const markets = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal(markets.status, 200, JSON.stringify(markets.body));
    const availability = markets.body?.serviceAvailability as Json | undefined;
    assert.equal(availability?.buyAndDeliverRequests, false);
    check("Buy and Deliver intake stays closed");

    const ordersAfter = await prisma.commerceOrder.count();
    assert.equal(ordersAfter, ordersBefore);
    check("marketplace orders were not wiped");

    const config = await call("/v1/commerce/public-config");
    assert.equal(config.status, 200);
    check("marketplace public config still responds");
  } finally {
    process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    const { prisma } = await import("../src/config/prisma.js");
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    await closeLocalTestResources();
  }

  console.log(JSON.stringify({ ok: true, passed }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
