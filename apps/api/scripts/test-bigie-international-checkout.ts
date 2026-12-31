/**
 * International Bigie hosted Checkout. Stripe calls in this file are fakes.
 * No Stripe test-mode charge is created.
 * Run: npx tsx scripts/test-bigie-international-checkout.ts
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
import Stripe from "stripe";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env"), override: false });
process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";
process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

function fakeStripe() {
  let creates = 0;
  let refunds = 0;
  const sessions = new Map<string, { id: string; status: string; url: string; payment_status: string; amount_total: number; currency: string }>();
  return {
    counts: () => ({ creates, refunds }),
    client: {
      checkout: {
        sessions: {
          async retrieve(id: string) {
            const row = sessions.get(id);
            if (!row) throw new Error("missing session");
            return row;
          },
          async create(params: { line_items?: Array<{ price_data?: { unit_amount?: number } }> }) {
            creates += 1;
            const id = `cs_test_${creates}`;
            const amount = params.line_items?.[0]?.price_data?.unit_amount ?? 0;
            const row = { id, status: "open", url: `https://checkout.stripe.test/${id}`, payment_status: "unpaid", amount_total: amount, currency: "usd" };
            sessions.set(id, row);
            return { ...row, payment_intent: `pi_test_${creates}` };
          },
          async expire(id: string) {
            const row = sessions.get(id);
            if (row) row.status = "expired";
            return row ?? { id, status: "expired", url: null, payment_status: "unpaid", amount_total: 0, currency: "usd" };
          }
        }
      },
      refunds: {
        async create() {
          refunds += 1;
          return { id: `re_test_${refunds}` };
        }
      }
    }
  };
}

async function main() {
  const express = (await import("express")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { paymentRouter } = await import("../src/modules/payments/payment.routes.js");
  const { activatePolicy, createDraftPolicy, recordAgreedSnapshot } = await import("../src/modules/bigie/finance.service.js");
  const { declareCustomerCash } = await import("../src/modules/bigie/cash-delivery.service.js");
  const { listObligationsForAdmin } = await import("../src/modules/bigie/cash-delivery.service.js");
  const checkout = await import("../src/modules/bigie/international-checkout.service.js");
  const stamp = Date.now();
  const emails = [`pay-customer-${stamp}@example.com`, `pay-bigie-${stamp}@example.com`, `pay-admin-${stamp}@example.com`];
  let policyId: string | null = null;
  let server: Server | undefined;
  try {
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Checkout Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const bigie = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Checkout Bigie", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Checkout Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW" }
    });
    const local = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `pay-local-${stamp}`,
        status: "OFFER_ACCEPTED",
        locationCountry: "ZW",
        locationCity: "Harare",
        destinationCountry: "ZW",
        destinationCity: "Bulawayo",
        deliveryScope: "LOCAL",
        deliveryReach: "CITY_TO_CITY",
        confirmedPriceCents: 1000,
        acceptedOfferId: `offer-local-${stamp}`,
        acceptedHelperId: bigie.id
      }
    });
    const stripe = fakeStripe();
    await assert.rejects(
      () => checkout.createInternationalCheckout(customer.id, local.id, "DELIVERY_FEE", stripe.client),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "INTERNATIONAL_PAYMENT_ONLY"
    );
    check("a local or city delivery cannot open international checkout");

    const task = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `pay-intl-${stamp}`,
        status: "OFFER_ACCEPTED",
        locationCountry: "ZW",
        locationCity: "Harare",
        destinationCountry: "GB",
        destinationCity: "London",
        deliveryScope: "INTERNATIONAL",
        deliveryReach: "INTERNATIONAL",
        confirmedPriceCents: 1000,
        acceptedOfferId: `offer-intl-${stamp}`,
        acceptedHelperId: bigie.id,
        description: "Two books", declaredValueCents: 4000, declaredCurrency: "USD", declaredItemQuantity: 2, approxWeightGrams: 1500, crossBorderAcknowledged: true
      }
    });
    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "enabled";
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "GB" } });
    await prisma.internationalRoute.create({
      data: { originCountry: "ZW", destinationCountry: "GB", activated: false, operational: false, currencies: ["USD"] }
    });
    await assert.rejects(
      () => checkout.createInternationalCheckout(customer.id, task.id, "DELIVERY_FEE", stripe.client),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "PAID_FULFILLMENT_NOT_READY"
    );
    check("an unapproved corridor cannot be paid");

    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "GB" } });
    await prisma.internationalRoute.create({
      data: {
        originCountry: "ZW",
        destinationCountry: "GB",
        activated: true,
        operational: true,
        currencies: ["USD"],
        customsReady: true,
        fundingProviderReady: true,
        payoutProviderReady: true,
        parcelPolicyReady: true,
        supportReady: true
      }
    });
    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
    await assert.rejects(
      () => checkout.createInternationalCheckout(customer.id, task.id, "DELIVERY_FEE", stripe.client),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "CHECKOUT_UNAVAILABLE"
    );
    check("checkout stays off until the flag is enabled");

    process.env.BIGIE_STAFF_STRIPE_TEST = "authorized";
    await assert.rejects(
      () => checkout.createInternationalCheckout(customer.id, task.id, "DELIVERY_FEE", stripe.client),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "CHECKOUT_UNAVAILABLE"
    );
    check("ordinary customers cannot use the staff Stripe test");

    const staffTask = await prisma.bigieTask.create({
      data: {
        customerId: admin.id,
        idempotencyKey: `pay-staff-${stamp}`,
        status: "OFFER_ACCEPTED",
        locationCountry: "ZW",
        locationCity: "Harare",
        destinationCountry: "GB",
        destinationCity: "London",
        deliveryScope: "INTERNATIONAL",
        deliveryReach: "INTERNATIONAL",
        confirmedPriceCents: 100,
        acceptedOfferId: `offer-staff-${stamp}`,
        acceptedHelperId: bigie.id,
        description: "Two books", declaredValueCents: 4000, declaredCurrency: "USD", declaredItemQuantity: 2, approxWeightGrams: 1500, crossBorderAcknowledged: true
      }
    });
    const staffOpened = await checkout.createInternationalCheckout(admin.id, staffTask.id, "DELIVERY_FEE", stripe.client);
    assert.equal(staffOpened.amountMinor, 100);
    assert.ok(staffOpened.checkoutUrl);
    check("an admin can open the staff-only Stripe test without public checkout");

    delete process.env.BIGIE_STAFF_STRIPE_TEST;
    await assert.rejects(
      () => checkout.createInternationalCheckout(admin.id, staffTask.id, "DELIVERY_FEE", stripe.client),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "CHECKOUT_UNAVAILABLE"
    );
    check("the staff Stripe test stays off until it is authorized");

    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "enabled";
    const draft = await createDraftPolicy(admin.id, {
      service: "SEND_AND_DELIVER",
      basis: "PERCENTAGE_WITH_MINIMUM",
      currency: "usd",
      percentageBps: 2000,
      minimumMinor: 50,
      fixedMinor: 0,
      version: 9000 + (stamp % 1000),
      effectiveFrom: new Date().toISOString(),
      originCountryCode: "ZW",
      destinationCountryCode: "GB"
    });
    policyId = draft.policy.id;
    await activatePolicy(admin.id, policyId);
    await recordAgreedSnapshot(prisma, {
      service: "SEND_AND_DELIVER",
      customerId: customer.id,
      helperId: bigie.id,
      currency: "usd",
      agreedServiceMinor: 1000,
      taskId: task.id,
      originCountryCode: "ZW",
      destinationCountryCode: "GB"
    });
    const opened = await checkout.createInternationalCheckout(customer.id, task.id, "DELIVERY_FEE", stripe.client);
    assert.equal(opened.amountMinor, 1000);
    assert.equal(opened.status, "PENDING");
    assert.ok(opened.checkoutUrl);
    const again = await checkout.createInternationalCheckout(customer.id, task.id, "DELIVERY_FEE", stripe.client);
    assert.equal(again.checkoutUrl, opened.checkoutUrl);
    assert.equal(stripe.counts().creates, 2);
    const stored = await prisma.bigieCardCharge.findUniqueOrThrow({ where: { taskId_purpose: { taskId: task.id, purpose: "DELIVERY_FEE" } } });
    assert.equal(stored.status, "PENDING");
    check("the server prices the delivery fee and reuses one open checkout");

    const mismatched = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.completed",
      data: {
        object: {
          id: stored.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "paid",
          amount_total: 50,
          currency: "usd",
          metadata: { bigieChargeId: stored.id }
        }
      }
    });
    assert.equal(mismatched.status, "FAILED");
    assert.equal((await prisma.bigieCardCharge.findUniqueOrThrow({ where: { id: stored.id } })).status, "FAILED");
    check("a webhook with the wrong amount does not mark the fee paid");

    const replacement = await checkout.createInternationalCheckout(customer.id, task.id, "DELIVERY_FEE", stripe.client);
    assert.equal(replacement.amountMinor, 1000);
    const current = await prisma.bigieCardCharge.findUniqueOrThrow({ where: { id: stored.id } });
    const paid = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.completed",
      data: {
        object: {
          id: current.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "paid",
          amount_total: 1000,
          currency: "usd",
          payment_intent: current.stripePaymentIntentId,
          metadata: { bigieChargeId: current.id }
        }
      }
    });
    assert.equal(paid.status, "PAID");
    const duplicate = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.completed",
      data: {
        object: {
          id: current.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "paid",
          amount_total: 1000,
          currency: "usd",
          metadata: { bigieChargeId: current.id }
        }
      }
    });
    assert.equal(duplicate.duplicate, true);
    assert.equal(await prisma.bigieCardCharge.count({ where: { taskId: task.id, purpose: "DELIVERY_FEE", status: "PAID" } }), 1);
    check("a verified webhook marks one payment paid and a repeat does not charge again");

    await assert.rejects(
      () => declareCustomerCash(customer.id, task.id),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "ELECTRONIC_FEE_ALREADY_PAID"
    );
    check("a paid delivery fee cannot also be collected in cash");

    const obligations = await listObligationsForAdmin();
    const earning = obligations.obligations.find((row) => row.grossMinor === 1000 && row.netMinor === 800);
    assert.equal(earning?.outstandingMinor, 0);
    assert.equal(earning?.verifiedCommissionReceived, true);
    assert.equal(earning?.collectedRevenue, true);
    assert.equal(earning?.financiallySettled, false);
    check("commission retained from the delivery fee is verified received and the Bigie is not marked paid");

    const purchase = await prisma.bigiePurchase.create({
      data: {
        taskId: task.id,
        customerId: customer.id,
        status: "CUSTOMER_APPROVED",
        productDescription: "Tea",
        quantity: 1,
        estimatedProductAmountMinor: 800,
        approvedProductAmountMinor: 800,
        agreedDeliveryAmountMinor: 1000,
        currency: "usd",
        currencyExponent: 2,
        execution: "NOT_PERMITTED",
        fundingDisposition: "UNAVAILABLE"
      }
    });
    const budget = await checkout.createInternationalCheckout(customer.id, task.id, "PRODUCT_BUDGET", stripe.client);
    assert.equal(budget.amountMinor, 800);
    const budgetRow = await prisma.bigieCardCharge.findUniqueOrThrow({ where: { taskId_purpose: { taskId: task.id, purpose: "PRODUCT_BUDGET" } } });
    await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.completed",
      data: {
        object: {
          id: budgetRow.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "paid",
          amount_total: 800,
          currency: "usd",
          payment_intent: budgetRow.stripePaymentIntentId,
          metadata: { bigieChargeId: budgetRow.id }
        }
      }
    });
    const funded = await prisma.bigiePurchase.findUniqueOrThrow({ where: { id: purchase.id } });
    assert.ok(funded.fundingVerifiedAt);
    assert.equal(funded.execution, "NOT_PERMITTED");
    assert.equal(funded.purchaseAuthorizedAt, null);
    check("a product payment verifies funding and does not authorize the purchase");

    const failed = await checkout.applyBigieCheckoutEvent({
      type: "payment_intent.payment_failed",
      data: { object: { id: "pi_unused", status: "requires_payment_method", url: null, metadata: { bigieChargeId: current.id } } }
    });
    assert.equal(failed.status, "PAID");
    const cancelTarget = await prisma.bigieCardCharge.create({
      data: {
        taskId: local.id,
        customerId: customer.id,
        purpose: "DELIVERY_FEE",
        amountMinor: 1000,
        currency: "usd",
        status: "PENDING",
        idempotencyKey: `cancel-${stamp}`,
        stripeCheckoutSessionId: `cs_cancel_${stamp}`
      }
    });
    await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.expired",
      data: { object: { id: cancelTarget.stripeCheckoutSessionId ?? "", status: "expired", url: null, metadata: { bigieChargeId: cancelTarget.id } } }
    });
    assert.equal((await prisma.bigieCardCharge.findUniqueOrThrow({ where: { id: cancelTarget.id } })).status, "CANCELLED");
    const asyncPaid = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.async_payment_succeeded",
      data: {
        object: {
          id: current.stripeCheckoutSessionId ?? "",
          status: "complete",
          url: null,
          payment_status: "paid",
          amount_total: 1000,
          currency: "usd",
          metadata: { bigieChargeId: current.id }
        }
      }
    });
    assert.equal(asyncPaid.duplicate, true);
    check("failed and cancelled checkout events do not mark a payment successful");

    const refunded = await checkout.refundInternationalCharge(admin.id, current.id, stripe.client);
    const refundedAgain = await checkout.refundInternationalCharge(admin.id, current.id, stripe.client);
    assert.equal(refunded.duplicate, false);
    assert.equal(refundedAgain.duplicate, true);
    assert.equal(stripe.counts().refunds, 1);
    const reversed = (await listObligationsForAdmin()).obligations.find((row) => row.grossMinor === 1000 && row.netMinor === 800);
    assert.equal(reversed?.verifiedCommissionReceived, false);
    assert.equal(reversed?.collectedRevenue, false);
    assert.equal(reversed?.financiallySettled, false);
    assert.equal(reversed?.outstandingMinor, 0);
    const disputed = await checkout.applyBigieCheckoutEvent({
      type: "charge.dispute.created",
      data: { object: { id: "dp_test", status: "needs_response", url: null, payment_intent: current.stripePaymentIntentId } }
    });
    assert.equal(disputed.status, "DISPUTED");
    const afterDispute = (await listObligationsForAdmin()).obligations.find((row) => row.grossMinor === 1000 && row.netMinor === 800);
    assert.equal(afterDispute?.obligationStatus, "DISPUTED");
    assert.equal(afterDispute?.collectedRevenue, false);
    assert.equal(afterDispute?.financiallySettled, false);
    const { recordLocalRefund } = await import("../src/modules/bigie/local-electronic-payment.service.js");
    const budgetRefund = await recordLocalRefund(admin.id, budgetRow.id, `staff-refund-${stamp}`, 800, stripe.client);
    const budgetRefundAgain = await recordLocalRefund(admin.id, budgetRow.id, `staff-refund-${stamp}`, 800, stripe.client);
    assert.equal(budgetRefund.duplicate, false);
    assert.equal(budgetRefundAgain.duplicate, true);
    const unfunded = await prisma.bigiePurchase.findUniqueOrThrow({ where: { id: purchase.id } });
    assert.equal(unfunded.fundingVerifiedAt, null);
    assert.equal(unfunded.fundingPaymentReference, null);
    assert.equal(unfunded.fundingDisposition, "REFUND_REQUIRED");
    assert.equal(unfunded.execution, "NOT_PERMITTED");
    assert.equal(unfunded.purchaseAuthorizedAt, null);
    check("a refund is idempotent and reverses retained commission, funding, and disputed earnings");

    const app = express();
    app.use("/v1/payments/webhook", express.raw({ type: "application/json" }));
    app.use("/v1/payments", paymentRouter);
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;
    const payload = JSON.stringify({
      id: "evt_bigie_test",
      object: "event",
      type: "checkout.session.completed",
      data: { object: { id: "cs_unknown", object: "checkout.session", metadata: { bigieChargeId: current.id }, payment_status: "paid", amount_total: 1000, currency: "usd" } }
    });
    const header = Stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
    const bad = await fetch(`http://127.0.0.1:${port}/v1/payments/webhook`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": "bad" }, body: payload });
    assert.equal(bad.status, 400);
    const good = await fetch(`http://127.0.0.1:${port}/v1/payments/webhook`, { method: "POST", headers: { "content-type": "application/json", "stripe-signature": header }, body: payload });
    assert.equal(good.status, 200);
    const redirect = await fetch(`http://127.0.0.1:${port}/v1/payments/bigie/return/success?taskId=${task.id}`, { redirect: "manual" });
    assert.equal(redirect.status, 302);
    assert.match(redirect.headers.get("location") ?? "", /gigflow:\/\/bigie-payment/);
    assert.equal((await prisma.bigieCardCharge.findUniqueOrThrow({ where: { id: current.id } })).status, "PAID");
    check("webhook signatures are verified and the return page does not decide payment success");

    const reviewer = await prisma.user.create({
      data: { email: `pay-reviewer-${stamp}@example.com`, fullName: "Reviewer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", appStoreReviewer: true }
    });
    const demo = await prisma.bigieTask.create({
      data: {
        customerId: reviewer.id,
        idempotencyKey: `pay-demo-${stamp}`,
        status: "OFFER_ACCEPTED",
        locationCountry: "ZW",
        destinationCountry: "GB",
        deliveryScope: "INTERNATIONAL",
        deliveryReach: "INTERNATIONAL",
        confirmedPriceCents: 1000,
        acceptedOfferId: `offer-demo-${stamp}`,
        acceptedHelperId: bigie.id,
        demonstration: true
      }
    });
    await assert.rejects(
      () => checkout.createInternationalCheckout(reviewer.id, demo.id, "DELIVERY_FEE", stripe.client),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "REVIEW_DEMONSTRATION"
    );
    check("a reviewer demonstration cannot create a payment");

    process.env.BIGIE_STAFF_STRIPE_TEST = "authorized";
    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
    await assert.rejects(
      () => checkout.createStaffStripeVerificationCheckout(customer.id, stripe.client),
      (error: unknown) => error instanceof Error && "code" in error && error.code === "FORBIDDEN"
    );
    const staffCheckout = await checkout.createStaffStripeVerificationCheckout(admin.id, stripe.client);
    assert.equal(staffCheckout.amountMinor, 100);
    assert.equal(staffCheckout.deliveryCreated, false);
    assert.ok(staffCheckout.checkoutUrl);
    const staffAgain = await checkout.createStaffStripeVerificationCheckout(admin.id, stripe.client);
    assert.equal(staffAgain.chargeId, staffCheckout.chargeId);
    const staffCharge = await prisma.bigieCardCharge.findUniqueOrThrow({ where: { id: staffCheckout.chargeId } });
    assert.equal(staffCharge.purpose, "STAFF_VERIFICATION");
    const staffVerifyTask = await prisma.bigieTask.findUniqueOrThrow({ where: { id: staffCharge.taskId } });
    assert.equal(staffVerifyTask.status, "CANCELLED");
    assert.equal(staffVerifyTask.acceptedHelperId, null);
    const staffPaid = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.completed",
      data: {
        object: {
          id: staffCharge.stripeCheckoutSessionId,
          payment_status: "paid",
          amount_total: 100,
          currency: "usd",
          payment_intent: "pi_staff_verify",
          metadata: { bigieChargeId: staffCharge.id }
        }
      }
    });
    assert.equal(staffPaid.status, "PAID");
    const staffDuplicate = await checkout.applyBigieCheckoutEvent({
      type: "checkout.session.completed",
      data: {
        object: {
          id: staffCharge.stripeCheckoutSessionId,
          payment_status: "paid",
          amount_total: 100,
          currency: "usd",
          payment_intent: "pi_staff_verify",
          metadata: { bigieChargeId: staffCharge.id }
        }
      }
    });
    assert.equal(staffDuplicate.duplicate, true);
    const staffRefund = await checkout.refundInternationalCharge(admin.id, staffCharge.id, stripe.client);
    assert.equal(staffRefund.amountMinor, 100);
    const staffRefundAgain = await checkout.refundInternationalCharge(admin.id, staffCharge.id, stripe.client);
    assert.equal(staffRefundAgain.duplicate, true);
    await checkout.applyBigieCheckoutEvent({
      type: "charge.refunded",
      data: { object: { payment_intent: "pi_staff_verify", amount_refunded: 100, metadata: { bigieChargeId: staffCharge.id } } }
    });
    const staffSettled = await prisma.bigieCardCharge.findUniqueOrThrow({ where: { id: staffCharge.id } });
    assert.equal(staffSettled.refundedMinor, 100);
    assert.equal(await prisma.bigieFinancialSnapshot.count({ where: { taskId: staffVerifyTask.id } }), 0);
    check("an isolated staff checkout can verify payment, webhook, refund, and duplicate prevention without a Bigie");
    delete process.env.BIGIE_STAFF_STRIPE_TEST;

    console.log(JSON.stringify({ ok: true, passed: passed.length, stripeTestModeCharges: 0 }));
  } finally {
    if (server) await new Promise<void>((done) => server!.close(() => done()));
    if (policyId) await prisma.bigieCommissionPolicy.delete({ where: { id: policyId } }).catch(() => undefined);
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "GB" } }).catch(() => undefined);
    const users = await prisma.user.findMany({ where: { email: { in: emails.concat([`pay-reviewer-${stamp}@example.com`]) } }, select: { id: true } });
    const ids = users.map((row) => row.id);
    if (ids.length) {
      const earnings = await prisma.bigieEarning.findMany({ where: { customerId: { in: ids } }, select: { id: true } });
      await prisma.bigieCommissionEvidence.deleteMany({ where: { earningId: { in: earnings.map((row) => row.id) } } }).catch(() => undefined);
      await prisma.bigieEarning.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieFinancialSnapshot.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigiePurchase.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    await closeLocalTestResources();
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
