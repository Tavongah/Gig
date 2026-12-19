/**
 * Local and city-to-city EcoCash through the existing ZB Smile&Pay provider.
 * The amount comes from the agreed fee or approved product budget.
 * A redirect or customer reference never marks the payment paid.
 */
import { randomUUID } from "node:crypto";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { getCommercePaymentProvider } from "../commerce/payments/payment.service.js";
import { validateZimbabweMobileForEcoCash } from "../commerce/payments/zw-phone.js";
import { ZbCommercePaymentProvider } from "../commerce/payments/zb.provider.js";

export const LOCAL_PAYMENT_PREFIX = "DUTSB-";

function purposeOf(value: string): "DELIVERY_FEE" | "PRODUCT_BUDGET" {
  if (value === "DELIVERY_FEE" || value === "PRODUCT_BUDGET") return value;
  throw new AppError("Choose the delivery fee or the approved product budget.", 422, "PAYMENT_PURPOSE_INVALID");
}

async function loadPayable(customerId: string, taskId: string, purpose: "DELIVERY_FEE" | "PRODUCT_BUDGET") {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      customerId: true,
      status: true,
      deliveryScope: true,
      confirmedPriceCents: true,
      acceptedOfferId: true,
      demonstration: true,
      commerceOrderId: true,
      commerceCheckoutId: true
    }
  });
  if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (task.demonstration) throw new AppError("The review demonstration does not take payment.", 409, "REVIEW_DEMONSTRATION");
  if (task.commerceOrderId || task.commerceCheckoutId) {
    throw new AppError("Marketplace checkout is unchanged.", 409, "MARKETPLACE_PAYMENT_UNCHANGED");
  }
  if (task.deliveryScope === "INTERNATIONAL") {
    throw new AppError("International delivery uses the existing card checkout.", 409, "INTERNATIONAL_PAYMENT_ONLY");
  }
  if (task.status === "DRAFT" || task.status === "OPEN_FOR_OFFERS" || task.status === "CANCELLED") {
    throw new AppError("Accept a Bigie offer before paying.", 409, "PAYMENT_NOT_READY");
  }
  if (purpose === "DELIVERY_FEE") {
    const cash = await prisma.bigieCashReceipt.findUnique({ where: { taskId } });
    if (cash && (cash.customerDeclaredAt || cash.bigieConfirmedAt || cash.status === "DISPUTED" || cash.status === "CONFIRMED")) {
      throw new AppError("This delivery fee is already being confirmed in cash.", 409, "CASH_ALREADY_RECORDED");
    }
    const snapshot = await prisma.bigieFinancialSnapshot.findUnique({ where: { taskId } });
    const amount = snapshot?.agreedServiceMinor ?? task.confirmedPriceCents;
    if (!task.acceptedOfferId || amount == null || amount < 1) {
      throw new AppError("The agreed delivery fee is not ready for payment.", 409, "DELIVERY_FEE_NOT_READY");
    }
    if (task.confirmedPriceCents != null && task.confirmedPriceCents !== amount) {
      throw new AppError("The agreed price cannot be changed.", 409, "PRICE_IMMUTABLE");
    }
    return { amountMinor: amount, currency: (snapshot?.currency ?? "usd").toLowerCase() };
  }
  const purchase = await prisma.bigiePurchase.findUnique({ where: { taskId } });
  if (!purchase || purchase.approvedProductAmountMinor == null || purchase.approvedProductAmountMinor < 1) {
    throw new AppError("The customer has not approved a product budget.", 409, "PRODUCT_BUDGET_NOT_READY");
  }
  if (purchase.status === "CANCELLED") throw new AppError("This purchase is cancelled.", 409, "PURCHASE_CANCELLED");
  if (purchase.status !== "CUSTOMER_APPROVED") {
    throw new AppError("The customer has not approved a product budget.", 409, "PRODUCT_BUDGET_NOT_READY");
  }
  return { amountMinor: purchase.approvedProductAmountMinor, currency: "usd" };
}

export async function describeLocalPayment(customerId: string, taskId: string) {
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId }, select: { customerId: true } });
  if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const rows = await prisma.bigieLocalPayment.findMany({ where: { taskId } });
  const purchase = await prisma.bigiePurchase.findUnique({
    where: { taskId },
    select: { approvedProductAmountMinor: true, status: true }
  });
  const delivery = rows.find((row) => row.purpose === "DELIVERY_FEE") ?? null;
  const budget = rows.find((row) => row.purpose === "PRODUCT_BUDGET") ?? null;
  const budgetAmount = budget?.amountMinor ?? purchase?.approvedProductAmountMinor ?? null;
  return {
    provider: "zb",
    method: "ECOCASH",
    cardPayments: false,
    deliveryFee: delivery
      ? { amountMinor: delivery.amountMinor, status: delivery.status, paid: delivery.status === "PAID" }
      : null,
    productBudget:
      budgetAmount && purchase?.status !== "CANCELLED"
        ? { amountMinor: budgetAmount, status: budget?.status ?? "UNPAID", paid: budget?.status === "PAID" }
        : null
  };
}

export async function startLocalEcoCashPayment(customerId: string, taskId: string, purposeInput: string, payerPhone: string) {
  const purpose = purposeOf(purposeInput);
  const payable = await loadPayable(customerId, taskId, purpose);
  if (payable.currency !== "usd") {
    throw new AppError("EcoCash USD is the local electronic payment.", 409, "ZB_ECOCASH_USD_ONLY");
  }
  const phone = validateZimbabweMobileForEcoCash(payerPhone);
  if (!phone.ok) throw new AppError(phone.reason, 400, "INVALID_PAYER_PHONE");
  const provider = getCommercePaymentProvider();
  if (provider.name !== "zb" && provider.name !== "mock") {
    throw new AppError("EcoCash is not configured yet. Choose cash on delivery, or try again later.", 503, "ZB_NOT_CONFIGURED");
  }
  const existing = await prisma.bigieLocalPayment.findUnique({ where: { taskId_purpose: { taskId, purpose } } });
  if (existing?.status === "PAID") {
    return { alreadyPaid: true, status: "PAID", amountMinor: existing.amountMinor, awaitingConfirmation: false };
  }
  if (existing?.status === "PENDING") {
    return { alreadyPaid: false, status: "PENDING", amountMinor: existing.amountMinor, awaitingConfirmation: true };
  }
  const id = existing?.id ?? randomUUID();
  const merchantReference = `${LOCAL_PAYMENT_PREFIX}${id.replace(/-/g, "").slice(0, 16).toUpperCase()}`;
  const payment = existing
    ? await prisma.bigieLocalPayment.update({
        where: { id: existing.id },
        data: { amountMinor: payable.amountMinor, status: "PENDING", merchantReference, provider: provider.name }
      })
    : await prisma.bigieLocalPayment.create({
        data: {
          id,
          taskId,
          customerId,
          purpose,
          amountMinor: payable.amountMinor,
          currency: "usd",
          provider: provider.name,
          status: "PENDING",
          merchantReference,
          idempotencyKey: `bigie-local:${taskId}:${purpose}`
        }
      });
  const initiated = await provider.initiatePayment({
    commerceOrderId: payment.id,
    orderNumber: 0,
    amountCents: payment.amountMinor,
    currency: "usd",
    payerPhoneE164: phone.e164,
    attemptId: payment.id,
    paymentMethod: "ECOCASH",
    merchantReference
  });
  await prisma.bigieLocalPayment.update({
    where: { id: payment.id },
    data: { providerReference: initiated.providerPaymentId }
  });
  return { alreadyPaid: false, status: "PENDING", amountMinor: payment.amountMinor, awaitingConfirmation: true };
}

export async function confirmLocalPaymentFromProvider(merchantReference: string) {
  if (!merchantReference.startsWith(LOCAL_PAYMENT_PREFIX)) return null;
  const payment = await prisma.bigieLocalPayment.findUnique({ where: { merchantReference } });
  if (!payment) return null;
  if (payment.status === "PAID") return { applied: false, duplicate: true, status: "PAID" };
  const provider = getCommercePaymentProvider();
  if (!(provider instanceof ZbCommercePaymentProvider) && provider.name !== "mock") {
    throw new AppError("EcoCash confirmation is unavailable.", 503, "ZB_PROVIDER_INACTIVE");
  }
  const verified =
    provider instanceof ZbCommercePaymentProvider
      ? await provider.getPaymentStatusByOrderReference(merchantReference)
      : await provider.getPaymentStatus(payment.providerReference ?? merchantReference);
  if (!verified || verified.status !== "PAID") {
    if (verified && verified.status !== "PENDING") {
      await prisma.bigieLocalPayment.update({ where: { id: payment.id }, data: { status: verified.status } });
    }
    return { applied: false, duplicate: false, status: verified?.status ?? "PENDING" };
  }
  if (verified.amountCents != null && verified.amountCents !== payment.amountMinor) {
    throw new AppError("Payment amount mismatch.", 409, "PAYMENT_AMOUNT_MISMATCH");
  }
  const moved = await prisma.bigieLocalPayment.updateMany({
    where: { id: payment.id, status: "PENDING" },
    data: { status: "PAID", paidAt: new Date(), providerReference: verified.providerPaymentId }
  });
  if (moved.count === 1) {
    const paid = await prisma.bigieLocalPayment.findUniqueOrThrow({ where: { id: payment.id } });
    if (paid.purpose === "DELIVERY_FEE") await retainLocalCommission(paid);
    if (paid.purpose === "PRODUCT_BUDGET") await verifyLocalProductFunding(paid);
  }
  return { applied: moved.count === 1, duplicate: moved.count !== 1, status: "PAID" };
}

async function retainLocalCommission(payment: { taskId: string; merchantReference: string; customerId: string }) {
  const snapshot = await prisma.bigieFinancialSnapshot.findUnique({ where: { taskId: payment.taskId } });
  if (!snapshot?.commissionMinor || snapshot.commissionMinor <= 0) return;
  const earning = await prisma.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } });
  if (!earning || earning.obligationStatus === "SETTLED" || earning.obligationStatus === "DISPUTED") return;
  const existingEvidence = await prisma.bigieCommissionEvidence.findUnique({ where: { earningId: earning.id } });
  if (existingEvidence) return;
  await prisma.bigieEarning.update({
    where: { id: earning.id },
    data: { obligationStatus: "SETTLED", outstandingMinor: 0, financiallySettled: false, payoutAvailable: false }
  });
  await prisma.bigieCommissionEvidence.create({
    data: { earningId: earning.id, reference: payment.merchantReference, verified: true, recordedById: payment.customerId }
  });
  await prisma.auditLog.create({
    data: {
      actorId: payment.customerId,
      action: "bigie.commission.retained_from_local_payment",
      entity: "BigieEarning",
      entityId: earning.id,
      metadata: { collectedRevenue: true, verifiedCommissionReceived: true, financiallySettled: false, reference: payment.merchantReference }
    }
  });
}

async function verifyLocalProductFunding(payment: { taskId: string; amountMinor: number; merchantReference: string; customerId: string }) {
  const purchase = await prisma.bigiePurchase.findUnique({ where: { taskId: payment.taskId } });
  if (!purchase || purchase.approvedProductAmountMinor !== payment.amountMinor || purchase.currency.toLowerCase() !== "usd") return;
  if (purchase.fundingVerifiedAt) return;
  await prisma.bigiePurchase.update({
    where: { id: purchase.id },
    data: {
      fundingVerifiedAt: new Date(),
      fundingPaymentReference: payment.merchantReference,
      fundingDisposition: "FUNDING_VERIFIED",
      execution: "NOT_PERMITTED",
      executionBlockReason: "PURCHASE_NOT_AUTHORIZED"
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId: payment.customerId,
      action: "bigie.purchase.funding_verified_by_local_payment",
      entity: "BigiePurchase",
      entityId: purchase.id,
      metadata: { purchaseAuthorized: false, execution: "NOT_PERMITTED", reference: payment.merchantReference }
    }
  });
}

export async function pollLocalPayment(customerId: string, taskId: string, purposeInput: string) {
  const purpose = purposeOf(purposeInput);
  const payment = await prisma.bigieLocalPayment.findUnique({ where: { taskId_purpose: { taskId, purpose } } });
  if (!payment || payment.customerId !== customerId) throw new AppError("Payment not found.", 404, "NOT_FOUND");
  return confirmLocalPaymentFromProvider(payment.merchantReference);
}

export async function listLocalPaymentsForAdmin() {
  const [localRows, cardRows] = await Promise.all([
    prisma.bigieLocalPayment.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.bigieCardCharge.findMany({ orderBy: { createdAt: "desc" }, take: 100 })
  ]);
  const taskIds = [...localRows.map((row) => row.taskId), ...cardRows.map((row) => row.taskId)];
  const snapshots = await prisma.bigieFinancialSnapshot.findMany({ where: { taskId: { in: taskIds } } });
  const purchases = await prisma.bigiePurchase.findMany({
    where: { taskId: { in: taskIds } },
    select: { taskId: true, reimbursementMinor: true, reimbursementStatus: true, reimbursementPaymentReference: true }
  });
  const byTask = new Map(snapshots.map((row) => [row.taskId, row]));
  const purchaseByTask = new Map(purchases.map((row) => [row.taskId, row]));
  const present = (
    row: {
      id: string;
      taskId: string;
      purpose: string;
      amountMinor: number;
      status: string;
      refundedMinor: number;
      settlementReference: string | null;
      settledAt: Date | null;
      disputeOpen: boolean;
    },
    provider: string
  ) => {
    const snapshot = byTask.get(row.taskId);
    const purchase = purchaseByTask.get(row.taskId);
    const received = row.status === "PAID" ? row.amountMinor - row.refundedMinor : 0;
    return {
      id: row.id,
      taskId: row.taskId,
      purpose: row.purpose,
      provider,
      grossCustomerPaymentMinor: row.amountMinor,
      amountReceivedMinor: received,
      providerFeeMinor: snapshot?.providerFeeMinor ?? null,
      agreedDeliveryFeeMinor: snapshot?.agreedServiceMinor ?? null,
      commissionMinor: snapshot?.commissionMinor ?? null,
      netBigieMinor: snapshot?.grossEarningsMinor ?? null,
      productBudgetMinor: row.purpose === "PRODUCT_BUDGET" ? row.amountMinor : snapshot?.productAmountMinor ?? 0,
      purchaseReimbursementMinor: purchase?.reimbursementMinor ?? 0,
      purchaseReimbursementStatus: purchase?.reimbursementStatus ?? null,
      purchaseReimbursementReference: purchase?.reimbursementPaymentReference ?? null,
      refundedMinor: row.refundedMinor,
      disputeOpen: row.disputeOpen,
      status: row.status,
      settlementReference: row.settlementReference,
      settled: Boolean(row.settledAt),
      settledAmountMinor: row.settledAt ? received : 0,
      outstandingSettlement: row.status === "PAID" && received > 0 && !row.settledAt && !row.disputeOpen
    };
  };
  return {
    payments: [
      ...localRows.map((row) => present(row, row.provider)),
      ...cardRows.map((row) => present(row, "stripe"))
    ]
  };
}

export async function settleLocalPayment(adminId: string, paymentId: string, referenceInput: string) {
  const reference = referenceInput.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{7,79}$/.test(reference)) {
    throw new AppError("Enter the actual settlement payment reference.", 409, "SETTLEMENT_REFERENCE_REQUIRED");
  }
  const reusedLocal = await prisma.bigieLocalPayment.findFirst({
    where: { settlementReference: reference, id: { not: paymentId } },
    select: { id: true }
  });
  const reusedCard = await prisma.bigieCardCharge.findFirst({
    where: { settlementReference: reference, id: { not: paymentId } },
    select: { id: true }
  });
  if (reusedLocal || reusedCard) throw new AppError("That settlement reference is already recorded.", 409, "DUPLICATE_SETTLEMENT");
  const payment = await prisma.bigieLocalPayment.findUnique({ where: { id: paymentId } });
  if (payment) {
    if (payment.status !== "PAID") throw new AppError("Only a verified payment can be settled.", 409, "PAYMENT_NOT_PAID");
    if (payment.disputeOpen) throw new AppError("A disputed payment cannot be settled.", 409, "PAYMENT_DISPUTED");
    if (payment.refundedMinor >= payment.amountMinor) throw new AppError("A refunded payment cannot be settled.", 409, "PAYMENT_REFUNDED");
    if (payment.settledAt && payment.settlementReference === reference) {
      return { recorded: false, settled: true, settlementReference: reference };
    }
    if (payment.settledAt) throw new AppError("This payment is already settled.", 409, "DUPLICATE_SETTLEMENT");
    const moved = await prisma.bigieLocalPayment.updateMany({
      where: { id: paymentId, status: "PAID", settledAt: null, disputeOpen: false },
      data: { settlementReference: reference, settledAt: new Date(), settledById: adminId }
    });
    if (moved.count !== 1) throw new AppError("This payment is already settled.", 409, "DUPLICATE_SETTLEMENT");
    await prisma.auditLog.create({
      data: {
        actorId: adminId,
        action: "bigie.local_payment.settled",
        entity: "BigieLocalPayment",
        entityId: paymentId,
        metadata: { manual: true }
      }
    });
    return { recorded: true, settled: true, settlementReference: reference };
  }
  const charge = await prisma.bigieCardCharge.findUnique({ where: { id: paymentId } });
  if (!charge) throw new AppError("Payment not found.", 404, "NOT_FOUND");
  if (charge.status !== "PAID") throw new AppError("Only a verified payment can be settled.", 409, "PAYMENT_NOT_PAID");
  if (charge.disputeOpen) throw new AppError("A disputed payment cannot be settled.", 409, "PAYMENT_DISPUTED");
  if (charge.refundedMinor >= charge.amountMinor) throw new AppError("A refunded payment cannot be settled.", 409, "PAYMENT_REFUNDED");
  if (charge.settledAt && charge.settlementReference === reference) {
    return { recorded: false, settled: true, settlementReference: reference };
  }
  if (charge.settledAt) throw new AppError("This payment is already settled.", 409, "DUPLICATE_SETTLEMENT");
  const moved = await prisma.bigieCardCharge.updateMany({
    where: { id: paymentId, status: "PAID", settledAt: null, disputeOpen: false },
    data: { settlementReference: reference, settledAt: new Date(), settledById: adminId }
  });
  if (moved.count !== 1) throw new AppError("This payment is already settled.", 409, "DUPLICATE_SETTLEMENT");
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "bigie.card_charge.settled",
      entity: "BigieCardCharge",
      entityId: paymentId,
      metadata: { manual: true }
    }
  });
  return { recorded: true, settled: true, settlementReference: reference };
}

export async function recordLocalRefund(
  adminId: string,
  paymentId: string,
  referenceInput: string,
  amountMinor: number,
  client?: import("./international-checkout.service.js").InternationalCheckoutClient
) {
  const reference = referenceInput.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{7,79}$/.test(reference)) {
    throw new AppError("Enter the actual refund payment reference.", 409, "REFUND_REFERENCE_REQUIRED");
  }
  const payment = await prisma.bigieLocalPayment.findUnique({ where: { id: paymentId } });
  if (!payment) {
    const charge = await prisma.bigieCardCharge.findUnique({ where: { id: paymentId } });
    if (!charge) throw new AppError("Payment not found.", 404, "NOT_FOUND");
    if (charge.settledAt) throw new AppError("A settled payment needs a separate recovery record.", 409, "PAYMENT_ALREADY_SETTLED");
    const remaining = charge.amountMinor - charge.refundedMinor;
    if (amountMinor !== remaining && !(remaining <= 0 && amountMinor === charge.amountMinor)) {
      throw new AppError("The refund cannot exceed the verified payment.", 409, "REFUND_AMOUNT_INVALID");
    }
    const { refundInternationalCharge } = await import("./international-checkout.service.js");
    const stripeClient = client ?? ((await import("../../lib/stripe.js")).getStripe() as import("./international-checkout.service.js").InternationalCheckoutClient);
    return refundInternationalCharge(adminId, charge.id, stripeClient);
  }
  if (payment.status !== "PAID") throw new AppError("Only a verified payment can be refunded.", 409, "PAYMENT_NOT_PAID");
  if (payment.settledAt) throw new AppError("A settled payment needs a separate recovery record.", 409, "PAYMENT_ALREADY_SETTLED");
  if (payment.refundReference === reference) return { recorded: false, refundedMinor: payment.refundedMinor };
  if (payment.refundedMinor > 0) throw new AppError("This payment already has a refund.", 409, "DUPLICATE_REFUND");
  if (!Number.isInteger(amountMinor) || amountMinor < 1 || amountMinor > payment.amountMinor) {
    throw new AppError("The refund cannot exceed the verified payment.", 409, "REFUND_AMOUNT_INVALID");
  }
  const refunded = await prisma.bigieLocalPayment.update({
    where: { id: payment.id },
    data: { refundedMinor: amountMinor, refundReference: reference }
  });
  if (refunded.purpose === "PRODUCT_BUDGET" && refunded.refundedMinor >= refunded.amountMinor) {
    const purchase = await prisma.bigiePurchase.findUnique({ where: { taskId: refunded.taskId } });
    if (purchase && purchase.fundingPaymentReference === refunded.merchantReference && !purchase.purchaseAuthorizedAt) {
      await prisma.bigiePurchase.update({
        where: { id: purchase.id },
        data: {
          fundingVerifiedAt: null,
          fundingPaymentReference: null,
          fundingDisposition: "REFUND_REQUIRED",
          execution: "NOT_PERMITTED"
        }
      });
    }
  }
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "bigie.local_payment.refund_recorded",
      entity: "BigieLocalPayment",
      entityId: paymentId,
      metadata: { manual: true, refundedMinor: amountMinor }
    }
  });
  return { recorded: true, refundedMinor: refunded.refundedMinor };
}

export async function recordLocalDispute(adminId: string, paymentId: string, noteInput: string) {
  const note = noteInput.trim();
  if (note.length < 3) throw new AppError("Describe the dispute.", 422, "DISPUTE_NOTE_REQUIRED");
  const payment = await prisma.bigieLocalPayment.findUnique({ where: { id: paymentId } });
  if (payment) {
    if (payment.settledAt) throw new AppError("A settled payment needs a separate recovery record.", 409, "PAYMENT_ALREADY_SETTLED");
    await prisma.bigieLocalPayment.update({ where: { id: payment.id }, data: { disputeOpen: true } });
    await prisma.auditLog.create({
      data: { actorId: adminId, action: "bigie.local_payment.disputed", entity: "BigieLocalPayment", entityId: paymentId, metadata: { manual: true } }
    });
    return { disputeOpen: true };
  }
  const charge = await prisma.bigieCardCharge.findUnique({ where: { id: paymentId } });
  if (!charge) throw new AppError("Payment not found.", 404, "NOT_FOUND");
  if (charge.settledAt) throw new AppError("A settled payment needs a separate recovery record.", 409, "PAYMENT_ALREADY_SETTLED");
  await prisma.bigieCardCharge.update({ where: { id: charge.id }, data: { disputeOpen: true } });
  await prisma.auditLog.create({
    data: { actorId: adminId, action: "bigie.card_charge.disputed", entity: "BigieCardCharge", entityId: paymentId, metadata: { manual: true } }
  });
  return { disputeOpen: true };
}
