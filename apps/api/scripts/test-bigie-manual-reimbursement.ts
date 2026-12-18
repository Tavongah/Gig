/**
 * Manual Buy & Deliver settlement. No charge and no automated payout.
 * Run: npx tsx scripts/test-bigie-manual-reimbursement.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { classifyStripeKey } from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  const keyClass = classifyStripeKey(process.env.STRIPE_SECRET_KEY);
  const { bigieStripeChargePermitted } = await import("@gigflow/shared");
  assert.equal(
    bigieStripeChargePermitted({
      key: process.env.STRIPE_SECRET_KEY,
      network: process.env.BIGIE_STRIPE_NETWORK,
      charges: process.env.BIGIE_STRIPE_CHARGES
    }),
    false
  );
  console.log(JSON.stringify({
    stripeKeyClass: keyClass,
    stripeWebhookConfigured: Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim()),
    stripeConnectConfigured: Boolean(process.env.STRIPE_CONNECT_CLIENT_ID?.trim()),
    bigieChargesPermitted: false
  }));
  check("Bigie card charges stay off");

  const { prisma } = await import("../src/config/prisma.js");
  const { createBigieDraft, updateBigieDraft, confirmBigieTask } = await import("../src/modules/bigie/bigie.service.js");
  const { createPurchase, confirmAvailability, approveQuote } = await import("../src/modules/bigie/purchase.service.js");
  const settlement = await import("../src/modules/bigie/purchase-settlement.service.js");
  const stamp = Date.now();
  const emails = [`fund-customer-${stamp}@example.com`, `fund-helper-${stamp}@example.com`, `fund-admin-${stamp}@example.com`];
  try {
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Fund Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const helper = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Fund Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const admin = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Fund Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const profile = await prisma.helperProfile.create({ data: { userId: helper.id, status: "APPROVED" } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: profile.id, userId: helper.id, method: "WALKER", status: "APPROVED" } });
    const receipt = await prisma.bigieTransportDocument.create({
      data: {
        transportProfileId: (await prisma.bigieTransportProfile.findFirstOrThrow({ where: { userId: helper.id } })).id,
        userId: helper.id,
        kind: "SUITABILITY_PHOTO",
        objectKey: `test/${helper.id}/receipt`,
        contentType: "image/png",
        byteSize: 8,
        uploadedById: helper.id,
        reviewStatus: "VERIFIED"
      }
    });
    const draft = await createBigieDraft(customer.id, `fund-${stamp}`);
    await updateBigieDraft(customer.id, draft.id, {
      category: "PICKUP",
      handoff: true,
      description: "Collect a sealed parcel from the counter.",
      publicDescription: "Sealed parcel.",
      preferredTime: "As soon as possible",
      recommendTransport: false,
      preferredMethod: "WALKER",
      sizeDeclared: true,
      parcelSize: "SMALL",
      weightBand: "LIGHT",
      itemCategory: "PACKAGE",
      customerOfferCents: 300,
      location: { label: "Avondale", area: "Avondale", city: "Harare", country: "ZW" },
      destination: { label: "Belvedere", area: "Belvedere", city: "Harare", country: "ZW" }
    });
    await confirmBigieTask(customer.id, draft.id);
    const { openBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
    await openBuyAndDeliverIntakeForIsolatedTest(admin.id);
    const created = await createPurchase(customer.id, {
      taskId: draft.id,
      productDescription: "2kg rice",
      quantity: 1,
      estimatedProductAmountMinor: 1000,
      currency: "usd"
    });
    const quoted = await confirmAvailability(helper.id, created.purchase.id, {
      availableQuantity: 1,
      actualProductAmountMinor: 800,
      expectedDeliveryAmountMinor: 300,
      shopName: "Local shop"
    });
    const quoteId = quoted.purchase.quotes[0]?.id;
    assert.ok(quoteId);
    await approveQuote(customer.id, created.purchase.id, quoteId);
    await prisma.bigieTask.update({ where: { id: draft.id }, data: { acceptedHelperId: helper.id, status: "OFFER_ACCEPTED" } });
    await assert.rejects(settlement.verifyPurchaseFunding(admin.id, created.purchase.id, "paid"));
    await assert.rejects(settlement.confirmPurchasedGoods(helper.id, created.purchase.id, {
      actualProductAmountMinor: 800,
      evidenceObjectKey: receipt.objectKey
    }));
    const funded = await settlement.verifyPurchaseFunding(admin.id, created.purchase.id, `BANK-IN-${stamp}`);
    assert.equal(funded.purchase.execution, "NOT_PERMITTED");
    assert.equal(funded.purchase.fundingVerifiedById, admin.id);
    await assert.rejects(settlement.verifyPurchaseFunding(admin.id, created.purchase.id, `BANK-IN-OTHER-${stamp}`));
    const authorized = await settlement.authorizePurchase(admin.id, created.purchase.id);
    assert.equal(authorized.purchase.execution, "PERMITTED");
    assert.equal(authorized.purchase.purchaseAuthorizedById, admin.id);
    await assert.rejects(settlement.confirmPurchasedGoods(helper.id, created.purchase.id, {
      actualProductAmountMinor: 900,
      evidenceObjectKey: receipt.objectKey
    }));
    const bought = await settlement.confirmPurchasedGoods(helper.id, created.purchase.id, {
      actualProductAmountMinor: 700,
      evidenceObjectKey: receipt.objectKey
    });
    assert.equal(bought.purchase.actualProductAmountMinor, 700);
    assert.equal(bought.purchase.refundableAmountMinor, 100);
    await prisma.bigieTask.update({ where: { id: draft.id }, data: { status: "COMPLETED" } });
    await settlement.noteDeliveryCompletedForPurchase(prisma, draft.id);
    const pending = await prisma.bigiePurchase.findUniqueOrThrow({ where: { id: created.purchase.id } });
    assert.equal(pending.reimbursementStatus, "PENDING");
    assert.equal(pending.reimbursementMinor, 700);
    await assert.rejects(settlement.recordManualReimbursement(admin.id, created.purchase.id, `BANK-IN-${stamp}`));
    const paid = await settlement.recordManualReimbursement(admin.id, created.purchase.id, `BANK-OUT-${stamp}`);
    assert.equal(paid.purchase.reimbursementStatus, "RECORDED");
    assert.equal(paid.purchase.reimbursementRecordedById, admin.id);
    await assert.rejects(settlement.recordManualReimbursement(admin.id, created.purchase.id, `BANK-OUT-AGAIN-${stamp}`));
    const refunded = await settlement.recordManualRefund(admin.id, created.purchase.id, `BANK-REFUND-${stamp}`);
    assert.equal(refunded.purchase.fundingDisposition, "REFUND_RECORDED");
    assert.equal(refunded.purchase.refundRecordedById, admin.id);
    assert.equal(await prisma.payment.count({ where: { stripePaymentIntentId: `BANK-OUT-${stamp}` } }), 0);
    check("an administrator records funding, authorization, reimbursement, and the unused refund");
  } finally {
    const intakeAdmin = await prisma.user.findUnique({ where: { email: emails.find((email) => email.includes("admin")) ?? "" }, select: { id: true } });
    if (intakeAdmin) {
      const { closeBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
      await closeBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id).catch(() => undefined);
    }
    const people = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = people.map((person) => person.id);
    if (ids.length) await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    await closeLocalTestResources();
  }
  console.log(`\n${passed.length} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
