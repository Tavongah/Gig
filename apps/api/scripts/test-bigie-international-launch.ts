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
  check("manual payout methods store bank details without card secrets and withdrawals stay restricted");

  console.log(`international launch checks: ${passed.length}`);
  await closeLocalTestResources();
}

main().catch(async (error) => {
  console.error(error);
  await closeLocalTestResources();
  process.exitCode = 1;
});
