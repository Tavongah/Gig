/**
 * Staff-only international requests stay closed to ordinary customers.
 * Run: npx tsx scripts/test-bigie-staff-international.ts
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
process.env.BIGIE_INTERNATIONAL_CHECKOUT_LIVE = "";
process.env.BIGIE_STAFF_STRIPE_TEST = "";
process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env"), override: false });
process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
process.env.BIGIE_INTERNATIONAL_CHECKOUT_LIVE = "";
process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";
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
  const { internationalMatchingOpenForCustomer } = await import("../src/modules/bigie/international-checkout.service.js");

  let server: Server | undefined;
  const stamp = Date.now();
  const emails = [`staff-intl-customer-${stamp}@example.com`, `staff-intl-admin-${stamp}@example.com`];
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
      data: { email: emails[0]!, fullName: "Ordinary Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Staff Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const customerHeader = auth(customer.id, ["CLIENT"]);
    const adminHeader = auth(admin.id, ["ADMIN"]);

    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZA", destinationCountry: "ZW" } });
    await prisma.internationalRoute.create({
      data: { originCountry: "ZA", destinationCountry: "ZW", activated: true, operational: true, currencies: ["USD"] }
    });
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "ZA" } });
    await prisma.internationalRoute.create({
      data: { originCountry: "ZW", destinationCountry: "ZA", activated: false, operational: false, currencies: ["USD"] }
    });

    async function draftAndConfirm(header: Record<string, string>, key: string) {
      const draft = await call("/v1/bigie/drafts", { method: "POST", headers: header, body: JSON.stringify({ idempotencyKey: key }) });
      const taskId = String((draft.body?.task as Json).id);
      const patched = await call(`/v1/bigie/tasks/${taskId}`, {
        method: "PATCH",
        headers: header,
        body: JSON.stringify({
          category: "PICKUP",
          handoff: true,
          description: "Sealed clothing parcel for the family.",
          publicDescription: "Sealed clothing parcel.",
          preferredTime: "This weekend",
          location: { label: "Johannesburg station", line: "Meeting point", city: "Johannesburg", country: "ZA" },
          destination: { label: "Harare station", line: "Meeting point", city: "Harare", country: "ZW" },
          itemCategory: "PACKAGE",
          parcelSize: "SMALL",
          sizeDeclared: true,
          weightBand: "LIGHT",
          recommendTransport: true,
          customerOfferCents: 100,
          declaredValueCents: 4000,
          declaredCurrency: "USD", declaredItemQuantity: 1, approxWeightGrams: 1500, crossBorderAcknowledged: true,
          parcelQuantity: 1
        })
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      return call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: header, body: "{}" });
    }

    const closedRoute = await call("/v1/bigie/routes?origin=ZA&destination=ZW", { headers: customerHeader });
    assert.equal(closedRoute.body?.requestAvailable, true);
    assert.equal(closedRoute.body?.requestIntakeAvailable, true);
    const customerClosed = await draftAndConfirm(customerHeader, `staff-closed-customer-${stamp}`);
    assert.equal(customerClosed.status, 200, JSON.stringify(customerClosed.body));
    assert.equal((customerClosed.body?.task as Json).awaitingAvailability, false);
    const adminClosed = await draftAndConfirm(adminHeader, `staff-closed-admin-${stamp}`);
    assert.equal(adminClosed.status, 200, JSON.stringify(adminClosed.body));
    assert.equal((adminClosed.body?.task as Json).awaitingAvailability, false);
    check("an operational corridor accepts demand and matching while paid booking stays separate");

    process.env.BIGIE_STAFF_STRIPE_TEST = "authorized";
    const customerRoute = await call("/v1/bigie/routes?origin=ZA&destination=ZW", { headers: customerHeader });
    const adminRoute = await call("/v1/bigie/routes?origin=ZA&destination=ZW", { headers: adminHeader });
    assert.equal(customerRoute.body?.requestAvailable, true);
    assert.equal(adminRoute.body?.requestAvailable, true);
    const customerBlocked = await draftAndConfirm(customerHeader, `staff-open-customer-${stamp}`);
    assert.equal(customerBlocked.status, 200, JSON.stringify(customerBlocked.body));
    assert.equal((customerBlocked.body?.task as Json).awaitingAvailability, false);
    const adminOpened = await draftAndConfirm(adminHeader, `staff-open-admin-${stamp}`);
    assert.equal(adminOpened.status, 200, JSON.stringify(adminOpened.body));
    assert.equal((adminOpened.body?.task as Json).deliveryScope, "INTERNATIONAL");
    assert.equal((adminOpened.body?.task as Json).awaitingAvailability, false);
    check("ordinary customers and staff can both submit on an operational corridor");

    assert.equal(await internationalMatchingOpenForCustomer(customer.id), true);
    assert.equal(await internationalMatchingOpenForCustomer(admin.id), true);
    check("matching stays open for demand while paid checkout remains separately gated");

    const reverse = await call("/v1/bigie/routes?origin=ZW&destination=ZA", { headers: adminHeader });
    assert.equal(reverse.body?.requestAvailable, false);
    check("Zimbabwe to South Africa stays closed");

    console.log(`staff international checks: ${passed.length}`);
  } finally {
    delete process.env.BIGIE_STAFF_STRIPE_TEST;
    const { prisma } = await import("../src/config/prisma.js");
    await prisma.internationalRoute.updateMany({
      where: { originCountry: "ZA", destinationCountry: "ZW" },
      data: { activated: false, operational: false }
    }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
