import type Stripe from "stripe";
import { assertDeclarationComplete, declarationSelect } from "./delivery-assist.js";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { isUsableStripePublishableKey, isUsableStripeSecretKey } from "../../lib/stripe.js";
import { assertPaidInternationalFulfillmentReady } from "../country/country.service.js";
import { env } from "../../config/env.js";
import { stripePresentmentSupported } from "@gigflow/shared";
import { convertAmount } from "./fx.service.js";
import { quoteInternationalOffer } from "./international-finance.service.js";

export type InternationalChargePurpose = "DELIVERY_FEE" | "PRODUCT_BUDGET";

type SessionRecord = {
  id: string;
  status: string | null;
  url: string | null;
  payment_intent?: string | { id: string } | null;
  amount_total?: number | null;
  currency?: string | null;
  payment_status?: string | null;
  metadata?: Stripe.Metadata | null;
};

export type InternationalCheckoutClient = {
  checkout: {
    sessions: {
      retrieve(id: string): Promise<SessionRecord>;
      create(
        params: Stripe.Checkout.SessionCreateParams,
        options?: { idempotencyKey?: string }
      ): Promise<SessionRecord>;
      expire?(id: string): Promise<SessionRecord>;
    };
  };
  refunds: {
    create(
      params: { payment_intent: string; amount: number; metadata?: Record<string, string> },
      options?: { idempotencyKey?: string }
    ): Promise<{ id: string }>;
  };
};

function paymentSheetRequested(): boolean {
  return (process.env.STRIPE_PAYMENT_SHEET ?? "").trim().toLowerCase() === "enabled";
}

/**
 * Live Checkout stays off unless a separate arm flag, live keys, a webhook
 * secret, and the international checkout flag are all present. A live secret
 * alone does not enable it. Native PaymentSheet keeps it off.
 */
export function internationalLiveCheckoutArmed(): boolean {
  if ((process.env.BIGIE_INTERNATIONAL_CHECKOUT_LIVE ?? "").trim() !== "armed") return false;
  if (process.env.BIGIE_INTERNATIONAL_CHECKOUT !== "enabled") return false;
  if (paymentSheetRequested()) return false;
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  const publishable = process.env.STRIPE_PUBLISHABLE_KEY?.trim() ?? "";
  if (!key.startsWith("sk_live_") || !publishable.startsWith("pk_live_")) return false;
  if (!isUsableStripeSecretKey(key) || !isUsableStripePublishableKey(publishable)) return false;
  return Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());
}

export function internationalCheckoutEnabled(): boolean {
  if (internationalLiveCheckoutArmed()) return true;
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (!key.startsWith("sk_test_") || !isUsableStripeSecretKey(key)) return false;
  if (process.env.BIGIE_INTERNATIONAL_CHECKOUT !== "enabled") return false;
  return isUsableStripePublishableKey(process.env.STRIPE_PUBLISHABLE_KEY);
}

/** Staff-only live test. Does not open public international checkout. */
export function staffStripeTestEnabled(): boolean {
  if ((process.env.BIGIE_STAFF_STRIPE_TEST ?? "").trim() !== "authorized") return false;
  if (paymentSheetRequested()) return false;
  if (!isUsableStripeSecretKey(process.env.STRIPE_SECRET_KEY) || !isUsableStripePublishableKey(process.env.STRIPE_PUBLISHABLE_KEY)) {
    return false;
  }
  return Boolean(process.env.STRIPE_WEBHOOK_SECRET?.trim());
}

export async function internationalCheckoutAllowedFor(customerId: string): Promise<boolean> {
  if (internationalCheckoutEnabled()) return true;
  if (!staffStripeTestEnabled()) return false;
  const user = await prisma.user.findUnique({ where: { id: customerId }, select: { roles: true } });
  return Boolean(user?.roles.includes("ADMIN"));
}

/** Demand intake stays open independently of paid checkout. */
export async function internationalRequestAllowedFor(_customerId: string): Promise<boolean> {
  return true;
}

/** Helpers may see an international job only when that customer was allowed to submit it. */
export async function internationalMatchingOpenForCustomer(customerId: string): Promise<boolean> {
  return internationalRequestAllowedFor(customerId);
}

function purposeOf(value: string): InternationalChargePurpose {
  if (value === "DELIVERY_FEE" || value === "PRODUCT_BUDGET") return value;
  throw new AppError("Choose the delivery fee or the approved product budget.", 422, "PAYMENT_PURPOSE_INVALID");
}

function intentId(value: SessionRecord["payment_intent"]): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

function returnBase(): string {
  const configured = env.API_PUBLIC_URL?.trim();
  if (configured) return configured.replace(/\/$/, "");
  return `http://127.0.0.1:${env.PORT}`;
}

export function bigieCheckoutReturnUrl(taskId: string, result: "success" | "cancel"): string {
  return `gigflow://bigie-payment?taskId=${encodeURIComponent(taskId)}&result=${result}`;
}

async function loadTask(taskId: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      customerId: true,
      status: true,
      deliveryScope: true,
      deliveryReach: true,
      requestKind: true,
      confirmedPriceCents: true,
      acceptedOfferId: true,
      demonstration: true,
      commerceOrderId: true,
      commerceCheckoutId: true,
      locationCountry: true,
      destinationCountry: true,
      awaitingAvailability: true,
      ...declarationSelect
    }
  });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  return task;
}

async function assertEligible(customerId: string, taskId: string, purpose: InternationalChargePurpose) {
  const task = await loadTask(taskId);
  if (task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (task.demonstration) throw new AppError("The review demonstration does not take payment.", 409, "REVIEW_DEMONSTRATION");
  if (task.commerceOrderId || task.commerceCheckoutId) {
    throw new AppError("Marketplace checkout is unchanged.", 409, "MARKETPLACE_PAYMENT_UNCHANGED");
  }
  if (task.deliveryScope !== "INTERNATIONAL" || task.deliveryReach !== "INTERNATIONAL") {
    throw new AppError("Electronic payment is only for an international delivery.", 409, "INTERNATIONAL_PAYMENT_ONLY");
  }
  if (await internationalCheckoutAllowedFor(customerId)) assertDeclarationComplete(task);
  if (task.awaitingAvailability) {
    const { releaseAwaitingInternationalTask } = await import("./bigie.service.js");
    if (!(await releaseAwaitingInternationalTask(task.id))) {
      throw new AppError("This request is awaiting availability and confirmation.", 409, "AWAITING_AVAILABILITY");
    }
  }
  if (task.status === "DRAFT" || task.status === "OPEN_FOR_OFFERS" || task.status === "CANCELLED") {
    throw new AppError("Accept a Bigie offer before paying.", 409, "PAYMENT_NOT_READY");
  }
  await assertPaidInternationalFulfillmentReady(task.locationCountry ?? "", task.destinationCountry ?? "");
  if (!(await internationalCheckoutAllowedFor(customerId))) {
    throw new AppError("International card payment is not turned on.", 409, "CHECKOUT_UNAVAILABLE");
  }
  const ops = await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } });
  if (ops?.proposedCustomerTotalMinor && !ops.customerApprovedAt) {
    throw new AppError("Approve the revised delivery price before paying.", 409, "CUSTOMER_APPROVAL_REQUIRED");
  }
  if (!task.acceptedOfferId && !ops?.assignedHelperId && !ops?.partnerId) {
    throw new AppError("A delivery arrangement must be confirmed before payment.", 409, "ARRANGEMENT_REQUIRED");
  }
  if (purpose === "DELIVERY_FEE") {
    if (!task.acceptedOfferId || task.confirmedPriceCents == null || task.confirmedPriceCents < 50) {
      throw new AppError("The agreed delivery fee is not ready for checkout.", 409, "DELIVERY_FEE_NOT_READY");
    }
    const cash = await prisma.bigieCashReceipt.findUnique({ where: { taskId } });
    if (cash && (cash.customerDeclaredAt || cash.bigieConfirmedAt || cash.status === "DISPUTED" || cash.status === "CONFIRMED")) {
      throw new AppError("This delivery fee is already being confirmed in cash.", 409, "CASH_ALREADY_RECORDED");
    }
    return { task, amountMinor: task.confirmedPriceCents, purchaseId: null as string | null, offerId: task.acceptedOfferId };
  }
  const purchase = await prisma.bigiePurchase.findUnique({ where: { taskId } });
  if (!purchase || purchase.approvedProductAmountMinor == null || purchase.approvedProductAmountMinor < 50) {
    throw new AppError("The customer has not approved a product budget.", 409, "PRODUCT_BUDGET_NOT_READY");
  }
  if (purchase.status === "CANCELLED") throw new AppError("This purchase is cancelled.", 409, "PURCHASE_CANCELLED");
  return { task, amountMinor: purchase.approvedProductAmountMinor, purchaseId: purchase.id, offerId: task.acceptedOfferId };
}

export async function describeInternationalPayment(taskId: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: {
      customerId: true,
      deliveryScope: true,
      deliveryReach: true,
      confirmedPriceCents: true,
      acceptedOfferId: true,
      status: true,
      requestKind: true,
      paymentCurrency: true
    }
  });
  const charges = await prisma.bigieCardCharge.findMany({ where: { taskId } });
  const delivery = charges.find((row) => row.purpose === "DELIVERY_FEE") ?? null;
  const budget = charges.find((row) => row.purpose === "PRODUCT_BUDGET") ?? null;
  const international = task?.deliveryScope === "INTERNATIONAL" && task.deliveryReach === "INTERNATIONAL";
  const enabled = task ? await internationalCheckoutAllowedFor(task.customerId) : internationalCheckoutEnabled();
  const deliveryPayable =
    international &&
    enabled &&
    Boolean(task?.acceptedOfferId) &&
    (task?.confirmedPriceCents ?? 0) >= 50 &&
    task?.status !== "DRAFT" &&
    task?.status !== "OPEN_FOR_OFFERS" &&
    task?.status !== "CANCELLED" &&
    delivery?.status !== "PAID";
  const purchase = await prisma.bigiePurchase.findUnique({
    where: { taskId },
    select: { approvedProductAmountMinor: true, status: true }
  });
  const budgetPayable =
    international &&
    enabled &&
    (purchase?.approvedProductAmountMinor ?? 0) >= 50 &&
    purchase?.status !== "CANCELLED" &&
    budget?.status !== "PAID";
  return {
    electronicPaymentsAvailable: international && enabled,
    walletsGuaranteed: false,
    deliveryFee: {
      amountMinor: task?.confirmedPriceCents ?? null,
      currency: (delivery?.currency ?? task?.paymentCurrency ?? "usd").toLowerCase(),
      status: delivery?.status ?? "UNPAID",
      payable: deliveryPayable
    },
    productBudget: purchase
      ? {
          amountMinor: purchase.approvedProductAmountMinor,
          currency: (budget?.currency ?? task?.paymentCurrency ?? "usd").toLowerCase(),
          status: budget?.status ?? "UNPAID",
          payable: budgetPayable
        }
      : null
  };
}

async function checkoutMoney(taskId: string, amountMinor: number, requestedCurrency?: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: { paymentCurrency: true, earningsCurrency: true, acceptedHelperId: true }
  });
  const sourceCurrency = (task?.paymentCurrency ?? "USD").trim().toUpperCase();
  const currency = (requestedCurrency ?? sourceCurrency).trim().toUpperCase();
  if (!stripePresentmentSupported(currency)) {
    throw new AppError("That payment currency is not available.", 422, "CURRENCY_UNAVAILABLE");
  }
  const converted =
    currency === sourceCurrency ? { amountMinor, rate: 1 } : await convertAmount(amountMinor, sourceCurrency, currency);
  return {
    amountMinor: converted.amountMinor,
    currency: currency.toLowerCase(),
    paymentCurrency: currency,
    earningsCurrency: (task?.earningsCurrency ?? "USD").toUpperCase(),
    sourceAmountMinor: amountMinor
  };
}

export async function lockInternationalFinance(taskId: string, paidAmountMinor: number, paidCurrency: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: { paymentCurrency: true, earningsCurrency: true, confirmedPriceCents: true, acceptedHelperId: true }
  });
  if (!task) return;
  const paymentCurrency = (task.paymentCurrency ?? paidCurrency).toUpperCase();
  const earningsCurrency = (task.earningsCurrency ?? "USD").toUpperCase();
  const quote = await quoteInternationalOffer({
    customerTotalMinor: paidAmountMinor,
    customerCurrency: paymentCurrency,
    providerCurrency: earningsCurrency
  });
  await prisma.bigieTask.update({
    where: { id: taskId },
    data: {
      paymentCurrency,
      earningsCurrency,
      lockedFxRate: quote.fxRate,
      lockedFxAt: new Date(),
      lockedCustomerTotalMinor: paidAmountMinor,
      lockedProviderEarningsMinor: quote.providerEarningsMinor
    }
  });
}

export async function createInternationalCheckout(
  customerId: string,
  taskId: string,
  purposeInput: string,
  client: InternationalCheckoutClient,
  requestedCurrency?: string
) {
  if (paymentSheetRequested()) {
    throw new AppError("International payment uses hosted Checkout.", 409, "PAYMENT_SHEET_DISABLED");
  }
  const purpose = purposeOf(purposeInput);
  const eligible = await assertEligible(customerId, taskId, purpose);
  const money = await checkoutMoney(taskId, eligible.amountMinor, requestedCurrency);
  const existing = await prisma.bigieCardCharge.findUnique({ where: { taskId_purpose: { taskId, purpose } } });
  if (existing?.status === "PAID") {
    return { alreadyPaid: true, status: "PAID", amountMinor: existing.amountMinor, currency: existing.currency, checkoutUrl: null, awaitingWebhook: false };
  }
  if (existing?.status === "PENDING" && existing.stripeCheckoutSessionId) {
    const current = await client.checkout.sessions.retrieve(existing.stripeCheckoutSessionId);
    if (current.status === "open" && current.url) {
      return { alreadyPaid: false, status: "PENDING", amountMinor: existing.amountMinor, currency: existing.currency, checkoutUrl: current.url, awaitingWebhook: false };
    }
    if (current.status === "complete" || current.payment_status === "paid") {
      return { alreadyPaid: false, status: "PENDING", amountMinor: existing.amountMinor, currency: existing.currency, checkoutUrl: null, awaitingWebhook: true };
    }
    if (current.status === "open") await client.checkout.sessions.expire?.(existing.stripeCheckoutSessionId);
  }
  const attempt = existing ? `${existing.id}:${Date.now()}` : `${taskId}:${purpose}`;
  const idempotencyKey = `bigie:${taskId}:${purpose}:${attempt}`;
  const charge = existing
    ? await prisma.bigieCardCharge.update({
        where: { id: existing.id },
        data: { amountMinor: money.amountMinor, currency: money.currency, status: "PENDING", idempotencyKey, purchaseId: eligible.purchaseId, offerId: eligible.offerId }
      })
    : await prisma.bigieCardCharge.create({
        data: {
          taskId,
          customerId,
          purpose,
          purchaseId: eligible.purchaseId,
          offerId: eligible.offerId,
          amountMinor: money.amountMinor,
          currency: money.currency,
          status: "PENDING",
          idempotencyKey
        }
      });
  await prisma.bigieTask.update({
    where: { id: taskId },
    data: { paymentCurrency: money.paymentCurrency, earningsCurrency: money.earningsCurrency }
  });
  const base = returnBase();
  const session = await client.checkout.sessions.create(
    {
      mode: "payment",
      client_reference_id: charge.id,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: money.currency,
            unit_amount: money.amountMinor,
            product_data: {
              name: purpose === "DELIVERY_FEE" ? "International delivery fee" : "International product budget"
            }
          }
        }
      ],
      payment_intent_data: {
        metadata: { bigieChargeId: charge.id, taskId, purpose, amountMinor: String(money.amountMinor), currency: money.currency }
      },
      metadata: { bigieChargeId: charge.id, taskId, purpose, amountMinor: String(money.amountMinor), currency: money.currency },
      success_url: `${base}/v1/payments/bigie/return/success?taskId=${taskId}`,
      cancel_url: `${base}/v1/payments/bigie/return/cancel?taskId=${taskId}`
    },
    { idempotencyKey: charge.idempotencyKey }
  );
  await prisma.bigieCardCharge.update({
    where: { id: charge.id },
    data: { stripeCheckoutSessionId: session.id, stripePaymentIntentId: intentId(session.payment_intent) }
  });
  return { alreadyPaid: false, status: "PENDING", amountMinor: money.amountMinor, currency: money.currency, checkoutUrl: session.url, awaitingWebhook: false };
}

async function retainCommission(charge: { id: string; taskId: string; stripePaymentIntentId: string | null; customerId: string }) {
  const snapshot = await prisma.bigieFinancialSnapshot.findUnique({ where: { taskId: charge.taskId } });
  if (!snapshot?.commissionMinor || snapshot.commissionMinor <= 0) return;
  const earning = await prisma.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } });
  if (!earning || earning.obligationStatus === "SETTLED" || earning.obligationStatus === "DISPUTED") return;
  const existingEvidence = await prisma.bigieCommissionEvidence.findUnique({ where: { earningId: earning.id } });
  if (existingEvidence) return;
  const reference = charge.stripePaymentIntentId ?? charge.id;
  await prisma.bigieEarning.update({
    where: { id: earning.id },
    data: { obligationStatus: "SETTLED", outstandingMinor: 0, financiallySettled: false, payoutAvailable: false }
  });
  await prisma.bigieCommissionEvidence.create({
    data: { earningId: earning.id, reference, verified: true, recordedById: charge.customerId }
  });
  await prisma.auditLog.create({
    data: {
      actorId: charge.customerId,
      action: "bigie.commission.retained_from_checkout",
      entity: "BigieEarning",
      entityId: earning.id,
      metadata: { collectedRevenue: true, verifiedCommissionReceived: true, financiallySettled: false, reference }
    }
  });
}

async function verifyProductFunding(charge: { purchaseId: string | null; amountMinor: number; stripePaymentIntentId: string | null; customerId: string }) {
  if (!charge.purchaseId || !charge.stripePaymentIntentId) return;
  const purchase = await prisma.bigiePurchase.findUnique({ where: { id: charge.purchaseId } });
  if (!purchase || purchase.approvedProductAmountMinor !== charge.amountMinor || purchase.currency.toLowerCase() !== "usd") return;
  if (purchase.fundingVerifiedAt) return;
  await prisma.bigiePurchase.update({
    where: { id: purchase.id },
    data: {
      fundingVerifiedAt: new Date(),
      fundingPaymentReference: charge.stripePaymentIntentId,
      fundingDisposition: "FUNDING_VERIFIED",
      execution: purchase.execution === "PERMITTED" ? "PERMITTED" : "NOT_PERMITTED"
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId: charge.customerId,
      action: "bigie.purchase.funding_verified_by_checkout",
      entity: "BigiePurchase",
      entityId: purchase.id,
      metadata: { purchaseAuthorized: false, execution: "NOT_PERMITTED", reference: charge.stripePaymentIntentId }
    }
  });
}

async function reverseRetainedCommission(charge: { taskId: string; stripePaymentIntentId: string | null; customerId: string }, actorId: string, reason: "refund" | "dispute") {
  const snapshot = await prisma.bigieFinancialSnapshot.findUnique({ where: { taskId: charge.taskId } });
  if (!snapshot) return;
  const earning = await prisma.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } });
  if (!earning) return;
  const evidence = await prisma.bigieCommissionEvidence.findUnique({ where: { earningId: earning.id } });
  if (evidence && charge.stripePaymentIntentId && evidence.reference === charge.stripePaymentIntentId) {
    await prisma.bigieCommissionEvidence.update({ where: { id: evidence.id }, data: { verified: false } });
  }
  await prisma.bigieEarning.update({
    where: { id: earning.id },
    data: {
      obligationStatus: reason === "dispute" ? "DISPUTED" : "ESTIMATED",
      outstandingMinor: 0,
      financiallySettled: false,
      payoutAvailable: false
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId,
      action: reason === "dispute" ? "bigie.commission.disputed" : "bigie.commission.reversed_after_refund",
      entity: "BigieEarning",
      entityId: earning.id,
      metadata: { collectedRevenue: false, verifiedCommissionReceived: false, financiallySettled: false, bigieNetPayable: false }
    }
  });
}

async function reverseProductFunding(charge: { purchaseId: string | null; stripePaymentIntentId: string | null; customerId: string }, actorId: string) {
  if (!charge.purchaseId || !charge.stripePaymentIntentId) return;
  const purchase = await prisma.bigiePurchase.findUnique({ where: { id: charge.purchaseId } });
  if (!purchase || purchase.fundingPaymentReference !== charge.stripePaymentIntentId || purchase.purchaseAuthorizedAt) return;
  await prisma.bigiePurchase.update({
    where: { id: purchase.id },
    data: {
      fundingVerifiedAt: null,
      fundingPaymentReference: null,
      fundingDisposition: "REFUND_REQUIRED",
      execution: "NOT_PERMITTED"
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId,
      action: "bigie.purchase.funding_reversed",
      entity: "BigiePurchase",
      entityId: purchase.id,
      metadata: { purchaseAuthorized: false, execution: "NOT_PERMITTED" }
    }
  });
}

export async function applyBigieCheckoutEvent(event: { type: string; data: { object: SessionRecord & { id?: string; metadata?: Stripe.Metadata | null; payment_intent?: string | { id: string } | null; last_payment_error?: { message?: string } } } }) {
  const object = event.data.object;
  if (event.type === "charge.dispute.created") {
    const paymentIntent = intentId(object.payment_intent);
    if (!paymentIntent) return { handled: false };
    const disputed = await prisma.bigieCardCharge.findUnique({ where: { stripePaymentIntentId: paymentIntent } });
    if (!disputed) return { handled: false };
    if (disputed.purpose === "DELIVERY_FEE") await reverseRetainedCommission(disputed, disputed.customerId, "dispute");
    if (disputed.purpose === "PRODUCT_BUDGET") await reverseProductFunding(disputed, disputed.customerId);
    return { handled: true, status: "DISPUTED" };
  }
  const chargeId = object.metadata?.bigieChargeId;
  const paymentIntent = intentId(object.payment_intent);
  const charge = chargeId
    ? await prisma.bigieCardCharge.findUnique({ where: { id: chargeId } })
    : event.type === "charge.refunded" && paymentIntent
      ? await prisma.bigieCardCharge.findUnique({ where: { stripePaymentIntentId: paymentIntent } })
      : null;
  if (!charge) return { handled: false };
  if (event.type === "charge.refunded") {
    if (charge.refundedMinor >= charge.amountMinor) return { handled: true, status: "REFUNDED", duplicate: true };
    const reported = (object as { amount_refunded?: number }).amount_refunded;
    const refundedMinor = typeof reported === "number" ? Math.min(charge.amountMinor, reported) : charge.amountMinor;
    const refunded = await prisma.bigieCardCharge.update({
      where: { id: charge.id },
      data: { refundedMinor }
    });
    if (refunded.refundedMinor >= refunded.amountMinor && refunded.purpose === "DELIVERY_FEE") {
      await reverseRetainedCommission(refunded, refunded.customerId, "refund");
    }
    if (refunded.refundedMinor >= refunded.amountMinor && refunded.purpose === "PRODUCT_BUDGET") {
      await reverseProductFunding(refunded, refunded.customerId);
    }
    await prisma.auditLog.create({
      data: {
        actorId: refunded.customerId,
        action: "bigie.checkout.refund_webhook",
        entity: "BigieCardCharge",
        entityId: refunded.id,
        metadata: { purpose: refunded.purpose, refundedMinor: refunded.refundedMinor }
      }
    });
    return { handled: true, status: "REFUNDED" };
  }
  if (event.type === "checkout.session.expired") {
    if (charge.status === "PENDING" && charge.stripeCheckoutSessionId === object.id) {
      await prisma.bigieCardCharge.update({ where: { id: charge.id }, data: { status: "CANCELLED" } });
    }
    return { handled: true, status: "CANCELLED" };
  }
  if (event.type === "payment_intent.payment_failed" || event.type === "checkout.session.async_payment_failed") {
    if (charge.status === "PENDING") {
      await prisma.bigieCardCharge.update({ where: { id: charge.id }, data: { status: "FAILED" } });
    }
    return { handled: true, status: charge.status === "PAID" ? "PAID" : "FAILED" };
  }
  if (event.type !== "checkout.session.completed" && event.type !== "checkout.session.async_payment_succeeded") {
    return { handled: true, ignored: true };
  }
  if (charge.stripeCheckoutSessionId && object.id && charge.stripeCheckoutSessionId !== object.id) {
    return { handled: true, ignored: true };
  }
  if (charge.status === "PAID") return { handled: true, status: "PAID", duplicate: true };
  const paidAmount = object.amount_total ?? null;
  const currency = (object.currency ?? "").toLowerCase();
  if (object.payment_status !== "paid" && object.payment_status !== "no_payment_required") {
    return { handled: true, status: "PENDING" };
  }
  if (paidAmount !== charge.amountMinor || currency !== charge.currency.toLowerCase()) {
    await prisma.bigieCardCharge.update({ where: { id: charge.id }, data: { status: "FAILED" } });
    await prisma.auditLog.create({
      data: {
        actorId: charge.customerId,
        action: "bigie.checkout.amount_rejected",
        entity: "BigieCardCharge",
        entityId: charge.id,
        metadata: { expected: charge.amountMinor, received: paidAmount, currency }
      }
    });
    return { handled: true, status: "FAILED" };
  }
  const paidIntent = intentId(object.payment_intent) ?? charge.stripePaymentIntentId;
  const saved = await prisma.bigieCardCharge.update({
    where: { id: charge.id },
    data: { status: "PAID", paidAt: new Date(), stripePaymentIntentId: paidIntent }
  });
  if (saved.purpose === "DELIVERY_FEE") await retainCommission(saved);
  if (saved.purpose === "PRODUCT_BUDGET") await verifyProductFunding(saved);
  await lockInternationalFinance(saved.taskId, saved.amountMinor, saved.currency);
  return { handled: true, status: "PAID" };
}

export async function refundInternationalCharge(
  adminId: string,
  chargeId: string,
  client: InternationalCheckoutClient
) {
  const charge = await prisma.bigieCardCharge.findUnique({ where: { id: chargeId } });
  if (!charge || charge.status !== "PAID" || !charge.stripePaymentIntentId) {
    throw new AppError("There is no electronic payment to refund.", 409, "REFUND_NOT_AVAILABLE");
  }
  const remaining = charge.amountMinor - charge.refundedMinor;
  if (remaining <= 0) {
    return { refundId: charge.stripeRefundId, amountMinor: 0, duplicate: true };
  }
  const refund = await client.refunds.create(
    { payment_intent: charge.stripePaymentIntentId, amount: remaining, metadata: { bigieChargeId: charge.id, adminId } },
    { idempotencyKey: `bigie-refund-${charge.id}-${charge.refundedMinor}-${remaining}` }
  );
  const refunded = await prisma.bigieCardCharge.update({
    where: { id: charge.id },
    data: { refundedMinor: charge.amountMinor, stripeRefundId: refund.id }
  });
  if (refunded.refundedMinor >= refunded.amountMinor && refunded.purpose === "DELIVERY_FEE") {
    await reverseRetainedCommission(refunded, adminId, "refund");
  }
  if (refunded.refundedMinor >= refunded.amountMinor && refunded.purpose === "PRODUCT_BUDGET") {
    await reverseProductFunding(refunded, adminId);
  }
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "bigie.checkout.refund",
      entity: "BigieCardCharge",
      entityId: charge.id,
      metadata: { refundId: refund.id, amountMinor: remaining }
    }
  });
  return { refundId: refund.id, amountMinor: remaining, duplicate: false };
}

export async function deliveryFeePaidElectronically(taskId: string): Promise<boolean> {
  const row = await prisma.bigieCardCharge.findUnique({ where: { taskId_purpose: { taskId, purpose: "DELIVERY_FEE" } } });
  if (row?.status === "PAID") return true;
  const local = await prisma.bigieLocalPayment.findUnique({ where: { taskId_purpose: { taskId, purpose: "DELIVERY_FEE" } } });
  return local?.status === "PAID";
}

const STAFF_VERIFICATION_KEY = "staff-stripe-verification";
const STAFF_VERIFICATION_PURPOSE = "STAFF_VERIFICATION";
const STAFF_VERIFICATION_AMOUNT = 100;

async function requireStaffStripeAdmin(adminId: string) {
  if (!staffStripeTestEnabled()) {
    throw new AppError("The staff Stripe test is not authorized.", 409, "STAFF_STRIPE_TEST_CLOSED");
  }
  const user = await prisma.user.findUnique({ where: { id: adminId }, select: { roles: true } });
  if (!user?.roles.includes("ADMIN")) {
    throw new AppError("Only an administrator can run the staff Stripe test.", 403, "FORBIDDEN");
  }
}

async function staffVerificationTask(adminId: string) {
  const existing = await prisma.bigieTask.findUnique({
    where: { customerId_idempotencyKey: { customerId: adminId, idempotencyKey: STAFF_VERIFICATION_KEY } }
  });
  if (existing) return existing;
  return prisma.bigieTask.create({
    data: {
      customerId: adminId,
      idempotencyKey: STAFF_VERIFICATION_KEY,
      status: "CANCELLED",
      cancelledAt: new Date(),
      cancellationReason: "Staff Stripe verification only. This is not a delivery.",
      cancelledByUserId: adminId,
      category: "PICKUP",
      description: "Staff Stripe verification. Not a delivery request.",
      publicDescription: "Staff Stripe verification.",
      locationCountry: "ZW",
      locationCity: "Harare",
      destinationCountry: "GB",
      destinationCity: "London",
      deliveryScope: "INTERNATIONAL",
      deliveryReach: "INTERNATIONAL",
      customerOfferCents: STAFF_VERIFICATION_AMOUNT,
      confirmedPriceCents: STAFF_VERIFICATION_AMOUNT,
      crossBorderAcknowledged: true,
      awaitingAvailability: false
    }
  });
}

export async function describeStaffStripeVerification(adminId: string) {
  await requireStaffStripeAdmin(adminId);
  const task = await prisma.bigieTask.findUnique({
    where: { customerId_idempotencyKey: { customerId: adminId, idempotencyKey: STAFF_VERIFICATION_KEY } }
  });
  const charge = task
    ? await prisma.bigieCardCharge.findUnique({
        where: { taskId_purpose: { taskId: task.id, purpose: STAFF_VERIFICATION_PURPOSE } }
      })
    : null;
  return {
    amountMinor: STAFF_VERIFICATION_AMOUNT,
    currency: "usd",
    publicCheckoutOpen: internationalCheckoutEnabled(),
    deliveryCreated: false,
    charge: charge
      ? {
          id: charge.id,
          status: charge.status,
          amountMinor: charge.amountMinor,
          refundedMinor: charge.refundedMinor,
          paidAt: charge.paidAt?.toISOString() ?? null,
          stripeRefundId: charge.stripeRefundId
        }
      : null
  };
}

export async function createStaffStripeVerificationCheckout(adminId: string, client: InternationalCheckoutClient) {
  await requireStaffStripeAdmin(adminId);
  if (paymentSheetRequested()) {
    throw new AppError("International payment uses hosted Checkout.", 409, "PAYMENT_SHEET_DISABLED");
  }
  const task = await staffVerificationTask(adminId);
  const existing = await prisma.bigieCardCharge.findUnique({
    where: { taskId_purpose: { taskId: task.id, purpose: STAFF_VERIFICATION_PURPOSE } }
  });
  if (existing?.status === "PAID") {
    return {
      alreadyPaid: true,
      status: "PAID",
      amountMinor: existing.amountMinor,
      currency: "usd",
      checkoutUrl: null,
      chargeId: existing.id,
      refundedMinor: existing.refundedMinor,
      deliveryCreated: false
    };
  }
  if (existing?.status === "PENDING" && existing.stripeCheckoutSessionId) {
    const current = await client.checkout.sessions.retrieve(existing.stripeCheckoutSessionId);
    if (current.status === "open" && current.url) {
      return {
        alreadyPaid: false,
        status: "PENDING",
        amountMinor: existing.amountMinor,
        currency: "usd",
        checkoutUrl: current.url,
        chargeId: existing.id,
        refundedMinor: existing.refundedMinor,
        deliveryCreated: false
      };
    }
    if (current.status === "complete" || current.payment_status === "paid") {
      return {
        alreadyPaid: false,
        status: "PENDING",
        amountMinor: existing.amountMinor,
        currency: "usd",
        checkoutUrl: null,
        chargeId: existing.id,
        awaitingWebhook: true,
        refundedMinor: existing.refundedMinor,
        deliveryCreated: false
      };
    }
    if (current.status === "open") await client.checkout.sessions.expire?.(existing.stripeCheckoutSessionId);
  }
  const attempt = existing ? `${existing.id}:${Date.now()}` : `${task.id}:${STAFF_VERIFICATION_PURPOSE}`;
  const idempotencyKey = `bigie:${task.id}:${STAFF_VERIFICATION_PURPOSE}:${attempt}`;
  const charge = existing
    ? await prisma.bigieCardCharge.update({
        where: { id: existing.id },
        data: { amountMinor: STAFF_VERIFICATION_AMOUNT, currency: "usd", status: "PENDING", idempotencyKey }
      })
    : await prisma.bigieCardCharge.create({
        data: {
          taskId: task.id,
          customerId: adminId,
          purpose: STAFF_VERIFICATION_PURPOSE,
          amountMinor: STAFF_VERIFICATION_AMOUNT,
          currency: "usd",
          status: "PENDING",
          idempotencyKey
        }
      });
  const base = returnBase();
  const session = await client.checkout.sessions.create(
    {
      mode: "payment",
      client_reference_id: charge.id,
      line_items: [
        {
          quantity: 1,
          price_data: {
            currency: "usd",
            unit_amount: STAFF_VERIFICATION_AMOUNT,
            product_data: { name: "DUTS staff Stripe verification" }
          }
        }
      ],
      payment_intent_data: {
        metadata: {
          bigieChargeId: charge.id,
          taskId: task.id,
          purpose: STAFF_VERIFICATION_PURPOSE,
          amountMinor: String(STAFF_VERIFICATION_AMOUNT)
        }
      },
      metadata: {
        bigieChargeId: charge.id,
        taskId: task.id,
        purpose: STAFF_VERIFICATION_PURPOSE,
        amountMinor: String(STAFF_VERIFICATION_AMOUNT)
      },
      success_url: `${base}/v1/payments/bigie/return/success?taskId=${task.id}`,
      cancel_url: `${base}/v1/payments/bigie/return/cancel?taskId=${task.id}`
    },
    { idempotencyKey: charge.idempotencyKey }
  );
  await prisma.bigieCardCharge.update({
    where: { id: charge.id },
    data: { stripeCheckoutSessionId: session.id, stripePaymentIntentId: intentId(session.payment_intent) }
  });
  return {
    alreadyPaid: false,
    status: "PENDING",
    amountMinor: STAFF_VERIFICATION_AMOUNT,
    currency: "usd",
    checkoutUrl: session.url,
    chargeId: charge.id,
    refundedMinor: 0,
    deliveryCreated: false
  };
}
