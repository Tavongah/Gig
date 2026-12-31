/**
 * International launch: payment safety, finance, FX cache, ops, messaging, payouts.
 * Run: npx tsx scripts/test-bigie-international-launch.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import {
  formatCurrencyAmount,
  quoteInternationalCustomerOffer,
  quoteInternationalProviderEarnings,
  quoteWithdrawal
} from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_MANUAL_PAYOUTS = "";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env"), override: false });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const checkout = await import("../src/modules/bigie/international-checkout.service.js");
  const finance = await import("../src/modules/bigie/international-finance.service.js");
  const ops = await import("../src/modules/bigie/delivery-ops.service.js");
  const messaging = await import("../src/modules/bigie/delivery-messaging.service.js");
  const payouts = await import("../src/modules/bigie/payout.service.js");
  const stamp = Date.now();

  const offer = quoteInternationalCustomerOffer({ customerTotalMinor: 10000, currency: "USD" });
  assert.equal(offer.ok, true);
  if (offer.ok) {
    assert.equal(offer.platformFeeMinor, 330);
    assert.equal(offer.commissionMinor, 1451);
    assert.equal(offer.providerEarningsMinor, 8219);
  }
  const counter = quoteInternationalProviderEarnings({ providerEarningsMinor: 8219, currency: "USD" });
  assert.equal(counter.ok, true);
  if (counter.ok) assert.ok(counter.customerTotalMinor > 8219);
  const withdrawal = quoteWithdrawal({ amountMinor: 1000, feeMinor: 0, minimumMinor: 1000 });
  assert.equal(withdrawal.ok, true);
  check("international finance uses 15 percent commission, platform fee, and a 10 dollar minimum withdrawal");

  await prisma.bigieFxRate.create({
    data: {
      baseCurrency: "USD",
      quoteCurrency: "ZAR",
      rate: 17.75,
      source: "test-cache",
      retrievedAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000)
    }
  });
  const quoted = await finance.quoteInternationalOffer({
    customerTotalMinor: 10000,
    customerCurrency: "USD",
    providerCurrency: "ZAR"
  });
  assert.equal(quoted.providerEarningsCurrency, "ZAR");
  assert.ok(quoted.providerEarningsMinor > quoted.customerTotalMinor);
  const reverse = await finance.quoteInternationalCounteroffer({
    providerEarningsMinor: quoted.providerEarningsMinor,
    providerCurrency: "ZAR",
    customerCurrency: "USD"
  });
  assert.equal(reverse.customerCurrency, "USD");
  check("a USD offer can be shown to a South African provider in ZAR and reversed for the customer");
  assert.equal(formatCurrencyAmount(10000, "USD"), "USD 100.00");
  assert.equal(formatCurrencyAmount(quoted.providerEarningsMinor, "ZAR").startsWith("ZAR "), true);
  assert.equal(formatCurrencyAmount(10000, "ZAR").startsWith("USD "), false);
  const zarOffer = await finance.quoteInternationalOffer({
    customerTotalMinor: 177500,
    customerCurrency: "ZAR",
    providerCurrency: "USD"
  });
  assert.equal(zarOffer.currency, "ZAR");
  assert.equal(zarOffer.providerEarningsCurrency, "USD");
  const zarReverse = await finance.quoteInternationalCounteroffer({
    providerEarningsMinor: zarOffer.providerEarningsMinor,
    providerCurrency: "USD",
    customerCurrency: "ZAR"
  });
  assert.equal(zarReverse.customerCurrency, "ZAR");
  check("ZAR customer offers convert to USD provider earnings and reverse without relabelling");
  const { convertAmount } = await import("../src/modules/bigie/fx.service.js");
  const zarToUsd = await convertAmount(177500, "ZAR", "USD");
  const usdToZar = await convertAmount(10000, "USD", "ZAR");
  assert.equal(zarToUsd.amountMinor === 177500, false);
  assert.equal(usdToZar.amountMinor === 10000, false);
  check("checkout conversion changes the amount when the payment currency changes");

  const customer = await prisma.user.create({
    data: { email: `launch-customer-${stamp}@example.com`, fullName: "Launch Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW" }
  });
  const helper = await prisma.user.create({
    data: { email: `launch-helper-${stamp}@example.com`, fullName: "Launch Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZA" }
  });
  const admin = await prisma.user.create({
    data: { email: `launch-admin-${stamp}@example.com`, fullName: "Launch Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW" }
  });
  await prisma.helperProfile.create({
    data: { userId: helper.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") }
  });

  const task = await prisma.bigieTask.create({
    data: {
      customerId: customer.id,
      idempotencyKey: `launch-${stamp}`,
      description: "Two books", declaredValueCents: 4000, declaredCurrency: "USD", declaredItemQuantity: 2, approxWeightGrams: 1500, crossBorderAcknowledged: true,
      status: "OPEN_FOR_OFFERS",
      locationCountry: "ZW",
      destinationCountry: "ZA",
      deliveryScope: "INTERNATIONAL",
      deliveryReach: "INTERNATIONAL",
      customerOfferCents: 10000,
      awaitingAvailability: true
    }
  });
  const queued = await ops.ensureUnmatchedOpsCase(task.id);
  assert.equal(queued.queue, "UNMATCHED");
  const taken = await ops.takeOpsResponsibility(admin.id, task.id);
  assert.equal(taken.case.queue, "ARRANGING");
  await assert.rejects(() => ops.assignVerifiedProvider(admin.id, task.id, customer.id), (error: unknown) => error instanceof Error && "code" in error && error.code === "PROVIDER_NOT_VERIFIED");
  const assigned = await ops.assignVerifiedProvider(admin.id, task.id, helper.id);
  assert.equal(assigned.case.queue, "ASSIGNED");
  const other = await prisma.user.create({
    data: { email: `launch-other-${stamp}@example.com`, fullName: "Other Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZA" }
  });
  await prisma.helperProfile.create({
    data: { userId: other.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1991-01-01") }
  });
  await assert.rejects(() => ops.assignVerifiedProvider(admin.id, task.id, other.id), (error: unknown) => error instanceof Error && "code" in error && error.code === "ALREADY_ASSIGNED");
  check("DUTS can queue, take, and assign an unmatched request without a duplicate assignment");

  const cancelTask = await prisma.bigieTask.create({
    data: {
      customerId: customer.id,
      idempotencyKey: `launch-cancel-${stamp}`,
      status: "OPEN_FOR_OFFERS",
      locationCountry: "GB",
      destinationCountry: "ZW",
      deliveryScope: "INTERNATIONAL",
      deliveryReach: "INTERNATIONAL",
      customerOfferCents: 2500,
      awaitingAvailability: true
    }
  });
  await ops.ensureUnmatchedOpsCase(cancelTask.id);
  await ops.takeOpsResponsibility(admin.id, cancelTask.id);
  await ops.addOpsNote(admin.id, cancelTask.id, "Keep this internal note after cancellation.", true);
  const { cancelBigieTask } = await import("../src/modules/bigie/task-lifecycle.service.js");
  await cancelBigieTask(customer.id, cancelTask.id, "Plans changed before arrangement.");
  const cancelledCase = await ops.getDeliveryOpsCase(cancelTask.id);
  assert.equal(cancelledCase.case.queue, "CANCELLED");
  assert.equal(cancelledCase.case.task.status, "CANCELLED");
  assert.equal(cancelledCase.case.notes.some((note) => note.body === "Keep this internal note after cancellation."), true);
  assert.equal(cancelledCase.case.audit.some((row) => row.action === "CUSTOMER_CANCEL"), true);
  const arranging = await ops.listDeliveryOps("ARRANGING");
  assert.equal(arranging.cases.some((row) => row.taskId === cancelTask.id), false);
  await cancelBigieTask(customer.id, cancelTask.id, "Plans changed before arrangement.");
  const cancelledAgain = await ops.getDeliveryOpsCase(cancelTask.id);
  assert.equal(cancelledAgain.case.audit.filter((row) => row.action === "CUSTOMER_CANCEL").length, 1);
  await assert.rejects(() => ops.takeOpsResponsibility(admin.id, cancelTask.id), (error: unknown) => error instanceof Error && "code" in error && error.code === "INVALID_STATUS_TRANSITION");
  check("customer cancellation moves the operations case out of active queues and keeps notes");

  const partnerTask = await prisma.bigieTask.create({
    data: {
      customerId: customer.id,
      idempotencyKey: `launch-partner-${stamp}`,
      description: "Two books", declaredValueCents: 4000, declaredCurrency: "USD", declaredItemQuantity: 2, approxWeightGrams: 1500, crossBorderAcknowledged: true,
      status: "OPEN_FOR_OFFERS",
      locationCountry: "GB",
      destinationCountry: "ZA",
      deliveryScope: "INTERNATIONAL",
      deliveryReach: "INTERNATIONAL",
      customerOfferCents: 12000,
      paymentCurrency: "GBP",
      awaitingAvailability: true
    }
  });
  await ops.ensureUnmatchedOpsCase(partnerTask.id);
  await ops.takeOpsResponsibility(admin.id, partnerTask.id);
  const partner = await ops.createFulfillmentPartner(admin.id, {
    name: "Launch Partner",
    countryCode: "GB",
    confirmationMethod: "SIGNED_HANDOVER"
  });
  const partnerAssigned = await ops.assignLogisticsPartner(admin.id, partnerTask.id, partner.partner.id);
  assert.equal(partnerAssigned.case.queue, "ASSIGNED");
  await assert.rejects(() => ops.assignVerifiedProvider(admin.id, partnerTask.id, helper.id), (error: unknown) => error instanceof Error && "code" in error && error.code === "ALREADY_ASSIGNED");
  await ops.proposeOpsPrice(admin.id, partnerTask.id, { customerTotalMinor: 13500, currency: "GBP" });
  const waiting = await ops.customerOpsView(customer.id, partnerTask.id);
  assert.equal(waiting.customerApproved, false);
  await assert.rejects(
    () =>
      checkout.createInternationalCheckout(customer.id, partnerTask.id, "DELIVERY_FEE", {
        checkout: { sessions: { retrieve: async () => ({ id: "x", status: "open", url: null }), create: async () => ({ id: "x", status: "open", url: "https://checkout.stripe.test/x" }) } },
        refunds: { create: async () => ({ id: "re" }) }
      }),
    (error: unknown) =>
      error instanceof Error &&
      "code" in error &&
      (error.code === "CUSTOMER_APPROVAL_REQUIRED" ||
        error.code === "CHECKOUT_UNAVAILABLE" ||
        error.code === "PAID_FULFILLMENT_NOT_READY" ||
        error.code === "PAYMENT_NOT_READY" ||
        error.code === "ARRANGEMENT_REQUIRED" ||
        error.code === "AWAITING_AVAILABILITY")
  );
  await ops.approveOpsPrice(customer.id, partnerTask.id);
  const approvedPrice = await ops.customerOpsView(customer.id, partnerTask.id);
  assert.equal(approvedPrice.customerApproved, true);
  await ops.startPartnerDelivery(admin.id, partnerTask.id);
  const confirmed = await ops.recordPartnerConfirmation(admin.id, partnerTask.id, "HANDOVER-1");
  assert.equal(confirmed.case.task.status, "AWAITING_CUSTOMER_CONFIRMATION");
  check("an approved logistics partner can be assigned, priced, started, and confirmed without a duplicate assignment");

  const locked = await messaging.listDeliveryMessages(customer.id, task.id);
  assert.equal(locked.locked, true);
  await assert.rejects(() => messaging.sendDeliveryMessage(customer.id, task.id, "Hello"), (error: unknown) => error instanceof Error && "code" in error && error.code === "MESSAGING_LOCKED");
  const support = await messaging.sendDeliveryMessage(admin.id, task.id, "DUTS is arranging this delivery.", true);
  assert.equal(support.message.support, true);
  const visibleSupport = await messaging.listDeliveryMessages(customer.id, task.id);
  assert.equal(visibleSupport.locked, true);
  assert.equal(visibleSupport.messages.some((row) => row.body === "DUTS is arranging this delivery."), true);
  check("private messaging stays locked before payment while DUTS support can still write");

  await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "ZA" } });
  await prisma.internationalRoute.create({
    data: { originCountry: "ZW", destinationCountry: "ZA", activated: true, operational: true, currencies: ["USD"] }
  });
  await prisma.bigieTask.update({
    where: { id: task.id },
    data: { status: "OFFER_ACCEPTED", acceptedOfferId: `offer-${stamp}`, acceptedHelperId: helper.id, confirmedPriceCents: 10000, awaitingAvailability: false }
  });
  process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
  process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
  process.env.STRIPE_WEBHOOK_SECRET = "whsec_test_secret_value_1234567890";
  process.env.BIGIE_INTERNATIONAL_CHECKOUT = "enabled";
  await assert.rejects(
    () =>
      checkout.createInternationalCheckout(customer.id, task.id, "DELIVERY_FEE", {
        checkout: { sessions: { retrieve: async () => ({ id: "x", status: "open", url: null }), create: async () => ({ id: "x", status: "open", url: "https://checkout.stripe.test/x" }) } },
        refunds: { create: async () => ({ id: "re" }) }
      }),
    (error: unknown) => error instanceof Error && "code" in error && error.code === "PAID_FULFILLMENT_NOT_READY"
  );
  check("an operational route cannot be charged while customs, payout, and support readiness are incomplete");

  const method = await payouts.savePayoutMethod(helper.id, {
    kind: "BANK",
    countryCode: "ZA",
    currency: "ZAR",
    accountName: "Launch Helper",
    institution: "Example Bank",
    accountNumber: "1234567890"
  });
  assert.equal(method.method.accountLast4, "7890");
  await assert.rejects(
    () => payouts.requestWithdrawal(helper.id, { payoutMethodId: method.method.id, amountMinor: 1000, currency: "USD" }),
    (error: unknown) => error instanceof Error && "code" in error && error.code === "INSUFFICIENT_AVAILABLE"
  );
  const listed = await payouts.listWithdrawalsForAdmin();
  assert.equal(listed.withdrawalsRestricted, true);
  await assert.rejects(
    () => payouts.confirmManualPayout(admin.id, "00000000-0000-4000-8000-000000000000", true),
    (error: unknown) => error instanceof Error && "code" in error && error.code === "PAYOUT_RESTRICTED"
  );
  check("manual payout methods store bank details without card secrets and withdrawals stay restricted");

  console.log(`international launch checks: ${passed.length}`);
  await closeLocalTestResources();
}

main().catch(async (error) => {
  console.error(error);
  await closeLocalTestResources();
  process.exitCode = 1;
});
