/**
 * International demand intake stays open without fulfilment.
 * Run: npx tsx scripts/test-bigie-international-demand.ts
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

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
process.env.BIGIE_STAFF_STRIPE_TEST = "";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env"), override: false });
process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
process.env.BIGIE_STAFF_STRIPE_TEST = "";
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
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");

  let server: Server | undefined;
  const stamp = Date.now();
  try {
    const app = express();
    app.use(express.json());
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
    function auth(userId: string, roles: string[]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    const customer = await prisma.user.create({
      data: { email: `demand-customer-${stamp}@example.com`, fullName: "Demand Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "GB", browsingCountry: "GB" }
    });
    const bigie = await prisma.user.create({
      data: { email: `demand-bigie-${stamp}@example.com`, fullName: "Demand Bigie", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    await prisma.helperProfile.create({ data: { userId: bigie.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, bigie.id].join(",");
    const customerHeader = auth(customer.id, ["CLIENT"]);
    const bigieHeader = auth(bigie.id, ["CLIENT"]);

    await prisma.internationalRoute.deleteMany({ where: { originCountry: "GB", destinationCountry: "ZW" } });

    const route = await call("/v1/bigie/routes?origin=GB&destination=ZW", { headers: customerHeader });
    assert.equal(route.status, 200, JSON.stringify(route.body));
    assert.equal(route.body?.requestIntakeAvailable, true);
    assert.equal(route.body?.requestAvailable, false);
    assert.equal(route.body?.awaitingAvailability, true);
    check("a worldwide Zimbabwe route accepts demand before the corridor is operational");

    const draft = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: `demand-${stamp}` }) });
    const taskId = String((draft.body?.task as Json).id);
    const patched = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        category: "PICKUP",
        handoff: true,
        description: "Sealed clothing parcel for the family.",
        publicDescription: "Sealed clothing parcel.",
        preferredTime: "2026-12-28",
        location: { label: "London station", line: "Meeting point", city: "London", country: "GB" },
        destination: { label: "Harare station", line: "Meeting point", city: "Harare", country: "ZW" },
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        recommendTransport: true,
        customerOfferCents: 2500,
        declaredValueCents: 4000,
        crossBorderAcknowledged: true,
        parcelQuantity: 1
      })
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
    assert.equal((confirmed.body?.task as Json).awaitingAvailability, true);
    assert.equal(confirmed.body?.secrets, null);
    check("the customer can submit the international request as awaiting availability");

    const jobs = await call("/v1/bigie/helpers/jobs", { headers: bigieHeader });
    const ids = ((jobs.body?.jobs as Json[] | undefined) ?? []).map((job) => job.id);
    assert.equal(ids.includes(taskId), false);
    const offer = await call(`/v1/bigie/tasks/${taskId}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({ amountCents: 2500, currency: "usd", transportMethod: "BUS", kind: "MATCH", coverageConfirmed: true, arrangementsAccepted: true, carrierAcknowledged: true })
    });
    assert.equal(offer.status, 409, JSON.stringify(offer.body));
    check("matching and offers stay closed while the request awaits availability");

    const unsupported = await call("/v1/bigie/routes?origin=GB&destination=US", { headers: customerHeader });
    assert.equal(unsupported.body?.requestIntakeAvailable, false);
    assert.equal(unsupported.body?.operational, false);
    check("a route that does not touch Zimbabwe stays closed");

    process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";
    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "enabled";
    const opened = await call("/v1/bigie/routes?origin=GB&destination=ZW", { headers: customerHeader });
    assert.equal(opened.body?.requestAvailable, true);
    assert.equal(opened.body?.awaitingAvailability, false);
    const released = await call(`/v1/bigie/tasks/${taskId}`, { headers: customerHeader });
    assert.equal((released.body?.task as Json).awaitingAvailability, false);
    const offerOpen = await call(`/v1/bigie/tasks/${taskId}/offers`, {
      method: "POST",
      headers: bigieHeader,
      body: JSON.stringify({ amountCents: 2500, currency: "usd", transportMethod: "BUS", kind: "MATCH", coverageConfirmed: true, arrangementsAccepted: true, carrierAcknowledged: true })
    });
    assert.notEqual(offerOpen.body?.code, "AWAITING_AVAILABILITY");
    check("an unlisted Zimbabwe corridor opens fulfilment once checkout is authorized");
    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";

    console.log(`international demand checks: ${passed.length}`);
  } finally {
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
