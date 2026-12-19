/**
 * Stripe webhook routing, async payment events, disputes, and idempotency.
 * Uses local fixtures and signed test payloads. Creates no Stripe charge.
 * Run: npx tsx scripts/test-stripe-webhook-events.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import Stripe from "stripe";
import { FulfillmentType, GigStatus, PaymentLifecycle, PaymentStatus } from "@prisma/client";

process.env.NODE_ENV = "test";
process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env"), override: false });
process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";
assertLocalRegressionDatabase();

const REQUIRED_EVENTS = [
  "account.updated",
  "charge.dispute.created",
  "charge.refunded",
  "checkout.session.async_payment_failed",
  "checkout.session.async_payment_succeeded",
  "checkout.session.completed",
  "checkout.session.expired",
  "payment_intent.amount_capturable_updated",
  "payment_intent.canceled",
  "payment_intent.payment_failed",
  "payment_intent.succeeded"
] as const;

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  const express = (await import("express")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { paymentRouter } = await import("../src/modules/payments/payment.routes.js");
  const checkout = await import("../src/modules/bigie/international-checkout.service.js");
  const payments = await import("../src/modules/payments/payment.service.js");
  const stamp = Date.now();
  const emails = [`wh-client-${stamp}@example.com`, `wh-bigie-${stamp}@example.com`];
  let server: Server | undefined;
  let categoryId: string | null = null;
  try {
    const routeSource = readFileSync(resolve(here, "../src/modules/payments/payment.routes.ts"), "utf8");
    for (const event of REQUIRED_EVENTS) {
      assert.equal(routeSource.includes(`"${event}"`) || routeSource.includes(`case "${event}"`), true, event);
    }
    check("the webhook route names all 11 required Stripe events");

    const customer = await prisma.user.create({
      data: {
        email: emails[0]!,
        fullName: "Webhook Customer",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "ZW"
      }
    });
    const category = await prisma.serviceCategory.create({
      data: {
        slug: `webhook-regression-${stamp}`,
        name: "Webhook Regression",
        description: "Synthetic category for webhook regression",
        iconName: "handyman",
        baseRateCents: 2500,
        hourlyRateCents: 3500,
        distanceRateCents: 175,
        launchPhase: "MVP",
        isActive: true
      }
    });
    categoryId = category.id;
    const gig = await prisma.gig.create({
      data: {
        clientId: customer.id,
        serviceCategoryId: category.id,
        title: "Webhook fixture",
        description: "Synthetic gig for webhook regression",
        status: GigStatus.WORKER_SELECTED,
        fulfillmentType: FulfillmentType.LOCAL_HELP,
        pricingType: "FIXED",
        urgency: "STANDARD",
        size: "MEDIUM",
        estimatedHours: 1,
        distanceMiles: 1,
        demandMultiplier: 1,
        startsAt: new Date(),
        addressLine1: "1 Test St",
        city: "Harare",
        region: "Harare",
        postalCode: "0000",
        country: "ZW",
        latitude: -17.8252,
        longitude: 31.0335,
        taxCents: 0,
        totalCents: 5000,
        platformFeeCents: 1000,
        workerPayoutCents: 4000,
        authorizationBufferCents: 0,
        maximumAuthorizedAmountCents: 5000,
        priceBreakdown: { note: "webhook-test" },
        paymentStatus: PaymentLifecycle.PAYMENT_PENDING,
        paymentIntentId: `pi_wh_${stamp}`,
        checkoutSessionId: `cs_wh_${stamp}`,
        payment: {
          create: {
            amountCents: 5000,
            platformFeeCents: 1000,
            workerPayoutCents: 4000,
            status: PaymentStatus.REQUIRES_PAYMENT_METHOD,
            currency: "usd",
            stripePaymentIntentId: `pi_wh_${stamp}`,
            stripeCheckoutSessionId: `cs_wh_${stamp}`
          }
        }
      }
    });

    await payments.handleCheckoutSessionAsyncPaymentFailed({
      id: gig.checkoutSessionId,
      metadata: { gigId: gig.id }
    } as never);
    assert.equal((await prisma.gig.findUniqueOrThrow({ where: { id: gig.id } })).paymentStatus, PaymentLifecycle.PAYMENT_FAILED);
    await payments.handleCheckoutSessionAsyncPaymentFailed({
      id: gig.checkoutSessionId,
      metadata: { gigId: gig.id }
    } as never);
    assert.equal((await prisma.gig.findUniqueOrThrow({ where: { id: gig.id } })).paymentStatus, PaymentLifecycle.PAYMENT_FAILED);
    check("asynchronous payment failure marks a pending gig failed and stays idempotent");

    await prisma.gig.update({
      where: { id: gig.id },
      data: { paymentStatus: PaymentLifecycle.PAYMENT_CAPTURED }
    });
    await payments.handleCheckoutSessionAsyncPaymentFailed({
      id: gig.checkoutSessionId,
      metadata: { gigId: gig.id }
    } as never);
    assert.equal((await prisma.gig.findUniqueOrThrow({ where: { id: gig.id } })).paymentStatus, PaymentLifecycle.PAYMENT_CAPTURED);
    check("asynchronous payment failure does not unwind a captured payment");

    await payments.handleChargeDisputeCreated({
      id: `dp_wh_${stamp}`,
      payment_intent: gig.paymentIntentId
    } as never);
    assert.equal((await prisma.gig.findUniqueOrThrow({ where: { id: gig.id } })).status, GigStatus.DISPUTED);
    await payments.handleChargeDisputeCreated({
      id: `dp_wh_${stamp}`,
      payment_intent: gig.paymentIntentId
    } as never);
    assert.equal((await prisma.gig.findUniqueOrThrow({ where: { id: gig.id } })).status, GigStatus.DISPUTED);
    check("a courier dispute marks the gig disputed and a repeat stays disputed");

    const bigieCustomer = await prisma.user.create({
      data: {
        email: emails[1]!,
        fullName: "Webhook Bigie Customer",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "ZW"
      }
    });
    const task = await prisma.bigieTask.create({
      data: {
        customerId: bigieCustomer.id,
        idempotencyKey: `wh-async-${stamp}`,
        status: "OFFER_ACCEPTED",
        locationCountry: "ZW",
        destinationCountry: "ZW",
        confirmedPriceCents: 1000
      }
    });
    const pending = await prisma.bigieCardCharge.create({
      data: {
        taskId: task.id,
        customerId: bigieCustomer.id,
        purpose: "DELIVERY_FEE",
        amountMinor: 1000,
        currency: "usd",
        status: "PENDING",
        idempotencyKey: `wh-async-charge-${stamp}`,
        stripeCheckoutSessionId: `cs_async_${stamp}`
      }
    });
    const unpaid = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.completed",
      data: {
        object: {
          id: pending.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "unpaid",
          amount_total: 1000,
          currency: "usd",
          metadata: { bigieChargeId: pending.id }
        }
      }
    });
    assert.equal(unpaid.status, "PENDING");
    const asyncPaid = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.async_payment_succeeded",
      data: {
        object: {
          id: pending.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "paid",
          amount_total: 1000,
          currency: "usd",
          payment_intent: `pi_async_${stamp}`,
          metadata: { bigieChargeId: pending.id }
        }
      }
    });
    assert.equal(asyncPaid.status, "PAID");
    const asyncPaidAgain = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.async_payment_succeeded",
      data: {
        object: {
          id: pending.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "paid",
          amount_total: 1000,
          currency: "usd",
          payment_intent: `pi_async_${stamp}`,
          metadata: { bigieChargeId: pending.id }
        }
      }
    });
    assert.equal(asyncPaidAgain.duplicate, true);
    assert.equal(await prisma.bigieCardCharge.count({ where: { taskId: task.id, status: "PAID" } }), 1);
    check("asynchronous payment success marks one Bigie charge paid and a repeat does not pay twice");

    const failTask = await prisma.bigieTask.create({
      data: {
        customerId: bigieCustomer.id,
        idempotencyKey: `wh-async-fail-${stamp}`,
        status: "OFFER_ACCEPTED",
        locationCountry: "ZW",
        destinationCountry: "ZW",
        confirmedPriceCents: 1200
      }
    });
    const failCharge = await prisma.bigieCardCharge.create({
      data: {
        taskId: failTask.id,
        customerId: bigieCustomer.id,
        purpose: "DELIVERY_FEE",
        amountMinor: 1200,
        currency: "usd",
        status: "PENDING",
        idempotencyKey: `wh-async-fail-charge-${stamp}`,
        stripeCheckoutSessionId: `cs_async_fail_${stamp}`
      }
    });
    const asyncFailed = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.async_payment_failed",
      data: {
        object: {
          id: failCharge.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "unpaid",
          metadata: { bigieChargeId: failCharge.id }
        }
      }
    });
    assert.equal(asyncFailed.status, "FAILED");
    check("asynchronous payment failure marks a pending Bigie charge failed");

    const app = express();
    app.use("/v1/payments/webhook", express.raw({ type: "application/json" }));
    app.use("/v1/payments", paymentRouter);
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;

    async function postEvent(type: string, object: Record<string, unknown>, signature?: string) {
      const payload = JSON.stringify({
        id: `evt_${type}_${stamp}`,
        object: "event",
        type,
        data: { object }
      });
      const header =
        signature ??
        Stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
      return fetch(`http://127.0.0.1:${port}/v1/payments/webhook`, {
        method: "POST",
        headers: { "content-type": "application/json", "stripe-signature": header },
        body: payload
      });
    }

    const unsigned = await fetch(`http://127.0.0.1:${port}/v1/payments/webhook`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}"
    });
    assert.equal(unsigned.status, 400);
    const bad = await postEvent("checkout.session.completed", { id: "cs_bad", object: "checkout.session" }, "bad");
    assert.equal(bad.status, 400);
    check("unsigned and badly signed webhooks are rejected");

    for (const event of REQUIRED_EVENTS) {
      const object =
        event === "charge.dispute.created"
          ? { id: `dp_route_${stamp}`, object: "dispute", payment_intent: `pi_missing_${stamp}` }
          : event === "charge.refunded"
            ? { id: `ch_route_${stamp}`, object: "charge", payment_intent: `pi_missing_${stamp}`, amount_refunded: 0 }
            : event === "account.updated"
              ? { id: `acct_missing_${stamp}`, object: "account" }
              : event.startsWith("payment_intent.")
                ? { id: `pi_missing_${stamp}`, object: "payment_intent", metadata: {} }
                : { id: `cs_missing_${stamp}`, object: "checkout.session", metadata: {}, payment_status: "unpaid" };
      const response = await postEvent(event, object);
      assert.equal(response.status, 200, event);
    }
    const duplicate = await postEvent("checkout.session.async_payment_succeeded", {
      id: pending.stripeCheckoutSessionId,
      object: "checkout.session",
      payment_status: "paid",
      amount_total: 1000,
      currency: "usd",
      metadata: { bigieChargeId: pending.id }
    });
    assert.equal(duplicate.status, 200);
    assert.equal((await prisma.bigieCardCharge.findUniqueOrThrow({ where: { id: pending.id } })).status, "PAID");
    check("all 11 signed events are accepted and a duplicate async success stays paid once");

    console.log(JSON.stringify({ ok: true, passed: passed.length, stripeTestModeCharges: 0 }));
  } finally {
    if (server) await new Promise<void>((done) => server!.close(() => done()));
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((row) => row.id);
    if (ids.length) {
      await prisma.bigieCardCharge.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.payment.deleteMany({ where: { gig: { clientId: { in: ids } } } }).catch(() => undefined);
      await prisma.gig.deleteMany({ where: { clientId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    if (categoryId) await prisma.serviceCategory.delete({ where: { id: categoryId } }).catch(() => undefined);
    await closeLocalTestResources();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
