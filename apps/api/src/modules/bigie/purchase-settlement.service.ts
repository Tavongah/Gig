import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

type Db = Prisma.TransactionClient | typeof prisma;

const PLACEHOLDER = new Set(["paid", "cash", "test", "ok", "yes", "confirmed", "done", "complete", "payment"]);
const SETTLED = new Set(["CAPTURED", "PAYOUT_PENDING", "PAID_OUT"]);

function referenceOrThrow(value: string): string {
  const reference = value.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_.:/-]{5,79}$/.test(reference) || PLACEHOLDER.has(reference.toLowerCase())) {
    throw new AppError("Enter the external payment reference. A status word is not a payment.", 422, "PAYMENT_REFERENCE_REQUIRED");
  }
  return reference;
}

async function assertUnusedReference(reference: string) {
  const existing = await prisma.bigiePurchase.findFirst({
    where: {
      OR: [
        { fundingPaymentReference: reference },
        { reimbursementPaymentReference: reference },
        { refundPaymentReference: reference }
      ]
    },
    select: { id: true }
  });
  if (existing) throw new AppError("That payment reference is already recorded.", 409, "DUPLICATE_PAYMENT_REFERENCE");
  const payment = await prisma.payment.findFirst({
    where: {
      OR: [
        { id: reference },
        { stripePaymentIntentId: reference },
        { stripeChargeId: reference },
        { stripeTransferId: reference }
      ]
    },
    select: { status: true, amountCents: true }
  });
  return payment;
}

async function audit(actorId: string, action: string, purchaseId: string, metadata: Prisma.InputJsonValue) {
  await prisma.auditLog.create({
    data: { actorId, action, entity: "BigiePurchase", entityId: purchaseId, metadata }
  });
}

async function load(purchaseId: string) {
  const purchase = await prisma.bigiePurchase.findUnique({
    where: { id: purchaseId },
    include: { task: { select: { id: true, status: true, acceptedHelperId: true, locationCountry: true, destinationCountry: true } } }
  });
  if (!purchase) throw new AppError("Purchase not found.", 404, "NOT_FOUND");
  return purchase;
}

export async function verifyPurchaseFunding(adminId: string, purchaseId: string, paymentReference: string) {
  const reference = referenceOrThrow(paymentReference);
  const purchase = await load(purchaseId);
  if (purchase.fundingVerifiedAt) {
    if (purchase.fundingPaymentReference === reference) return { purchase, created: false };
    throw new AppError("Funding was already verified for this purchase.", 409, "FUNDING_ALREADY_VERIFIED");
  }
  if (purchase.status !== "CUSTOMER_APPROVED" || purchase.approvedProductAmountMinor == null) {
    throw new AppError("The customer has not approved a purchase budget.", 409, "PURCHASE_NOT_APPROVED");
  }
  const payment = await assertUnusedReference(reference);
  if (payment && (!SETTLED.has(payment.status) || payment.amountCents < purchase.approvedProductAmountMinor)) {
    throw new AppError("That payment is not a settled amount covering this budget.", 409, "FUNDING_NOT_VERIFIED");
  }
  const moved = await prisma.bigiePurchase.updateMany({
    where: { id: purchaseId, fundingVerifiedAt: null },
    data: {
      fundingVerifiedAt: new Date(),
      fundingVerifiedById: adminId,
      fundingPaymentReference: reference,
      fundingDisposition: "FUNDING_VERIFIED",
      execution: "NOT_PERMITTED",
      executionBlockReason: "PURCHASE_NOT_AUTHORIZED"
    }
  });
  if (moved.count !== 1) throw new AppError("Funding was already verified for this purchase.", 409, "FUNDING_ALREADY_VERIFIED");
  const updated = await load(purchaseId);
  await audit(adminId, "bigie.purchase.funding_verified", purchaseId, {
    paymentReference: reference,
    matchedProviderPayment: Boolean(payment),
    approvedProductAmountMinor: purchase.approvedProductAmountMinor
  });
  return { purchase: updated, created: true };
}

export async function authorizePurchase(adminId: string, purchaseId: string) {
  const purchase = await load(purchaseId);
  if (!purchase.fundingVerifiedAt || !purchase.fundingPaymentReference) {
    throw new AppError("Verify the customer's funding before authorizing a purchase.", 409, "FUNDING_NOT_VERIFIED");
  }
  if (purchase.purchaseAuthorizedAt) return { purchase, created: false };
  if (purchase.approvedProductAmountMinor == null) {
    throw new AppError("The customer has not approved a purchase budget.", 409, "PURCHASE_NOT_APPROVED");
  }
  const moved = await prisma.bigiePurchase.updateMany({
    where: { id: purchaseId, purchaseAuthorizedAt: null, fundingVerifiedAt: { not: null } },
    data: {
      purchaseAuthorizedAt: new Date(),
      purchaseAuthorizedById: adminId,
      execution: "PERMITTED",
      executionBlockReason: null,
      fundingDisposition: "PURCHASE_AUTHORIZED"
    }
  });
  if (moved.count !== 1) throw new AppError("This purchase was already authorized.", 409, "PURCHASE_ALREADY_AUTHORIZED");
  const updated = await load(purchaseId);
  await audit(adminId, "bigie.purchase.authorized", purchaseId, {
    fundingPaymentReference: purchase.fundingPaymentReference,
    approvedProductAmountMinor: purchase.approvedProductAmountMinor,
    agreedDeliveryAmountMinor: purchase.agreedDeliveryAmountMinor
  });
  return { purchase: updated, created: true };
}

export async function confirmPurchasedGoods(
  helperId: string,
  purchaseId: string,
  input: { actualProductAmountMinor: number; evidenceObjectKey: string }
) {
  const purchase = await load(purchaseId);
  if (purchase.task.acceptedHelperId !== helperId) {
    throw new AppError("Only the assigned Bigie can confirm this purchase.", 403, "HELPER_NOT_ASSIGNED");
  }
  if (purchase.execution !== "PERMITTED" || !purchase.purchaseAuthorizedAt || !purchase.fundingVerifiedAt) {
    throw new AppError("This purchase is not authorized. Do not spend your own money.", 409, "PURCHASE_NOT_PERMITTED");
  }
  if (purchase.purchaseConfirmedAt) throw new AppError("This purchase was already confirmed.", 409, "PURCHASE_ALREADY_CONFIRMED");
  const approved = purchase.approvedProductAmountMinor;
  if (approved == null || input.actualProductAmountMinor > approved) {
    throw new AppError("The receipt is above the customer's approved budget.", 409, "BUDGET_EXCEEDED");
  }
  const document = await prisma.bigieTransportDocument.findUnique({ where: { objectKey: input.evidenceObjectKey } });
  if (!document || document.userId !== helperId) throw new AppError("Upload the receipt before confirming the purchase.", 404, "EVIDENCE_NOT_FOUND");
  const refundable = Math.max(0, approved - input.actualProductAmountMinor);
  await prisma.bigiePurchase.update({
    where: { id: purchaseId },
    data: {
      actualProductAmountMinor: input.actualProductAmountMinor,
      evidenceObjectKey: input.evidenceObjectKey,
      purchaseConfirmedAt: new Date(),
      purchaseConfirmedById: helperId,
      refundableAmountMinor: refundable,
      fundingDisposition: refundable > 0 ? "REFUND_REQUIRED" : purchase.fundingDisposition
    }
  });
  await audit(helperId, "bigie.purchase.confirmed", purchaseId, {
    actualProductAmountMinor: input.actualProductAmountMinor,
    approvedProductAmountMinor: approved,
    refundableAmountMinor: refundable
  });
  if (purchase.task.status === "COMPLETED") await noteDeliveryCompletedForPurchase(prisma, purchase.taskId);
  const row = await load(purchaseId);
  return { purchase: row };
}

export async function noteDeliveryCompletedForPurchase(db: Db, taskId: string) {
  const purchase = await db.bigiePurchase.findUnique({ where: { taskId } });
  if (!purchase || purchase.execution !== "PERMITTED" || purchase.actualProductAmountMinor == null || !purchase.evidenceObjectKey) return;
  if (purchase.reimbursementRecordedAt || purchase.reimbursementStatus === "PENDING" || purchase.reimbursementStatus === "RECORDED") return;
  const dispute = await db.bigieSupportReview.findFirst({ where: { taskId, status: "OPEN" }, select: { id: true } });
  if (dispute) return;
  const approved = purchase.approvedProductAmountMinor ?? purchase.actualProductAmountMinor;
  await db.bigiePurchase.update({
    where: { id: purchase.id },
    data: {
      reimbursementMinor: purchase.actualProductAmountMinor,
      reimbursementStatus: "PENDING",
      refundableAmountMinor: Math.max(0, approved - purchase.actualProductAmountMinor),
      fundingDisposition: "REIMBURSEMENT_PENDING"
    }
  });
}

export async function recordManualReimbursement(adminId: string, purchaseId: string, paymentReference: string) {
  const reference = referenceOrThrow(paymentReference);
  const purchase = await load(purchaseId);
  if (purchase.reimbursementRecordedAt) {
    if (purchase.reimbursementPaymentReference === reference) return { purchase, created: false };
    throw new AppError("This reimbursement was already recorded.", 409, "REIMBURSEMENT_EXISTS");
  }
  if (purchase.reimbursementStatus !== "PENDING" || purchase.reimbursementMinor == null) {
    throw new AppError("Reimbursement waits until the delivery is complete and the receipt is confirmed.", 409, "REIMBURSEMENT_NOT_READY");
  }
  if (purchase.fundingPaymentReference === reference) {
    throw new AppError("The reimbursement reference has to be the outgoing payment, not the customer's funding reference.", 409, "PAYMENT_REFERENCE_REUSED");
  }
  const dispute = await prisma.bigieSupportReview.findFirst({ where: { taskId: purchase.taskId, status: "OPEN" }, select: { id: true } });
  if (dispute) throw new AppError("Resolve the open dispute before recording reimbursement.", 409, "DISPUTE_OPEN");
  const payment = await assertUnusedReference(reference);
  if (payment && (!SETTLED.has(payment.status) || payment.amountCents < purchase.reimbursementMinor)) {
    throw new AppError("That payment does not cover the calculated reimbursement.", 409, "REIMBURSEMENT_NOT_SETTLED");
  }
  const moved = await prisma.bigiePurchase.updateMany({
    where: { id: purchaseId, reimbursementRecordedAt: null, reimbursementStatus: "PENDING" },
    data: {
      reimbursementStatus: "RECORDED",
      reimbursementRecordedAt: new Date(),
      reimbursementRecordedById: adminId,
      reimbursementPaymentReference: reference,
      fundingDisposition: purchase.refundableAmountMinor > 0 ? "REFUND_REQUIRED" : "REIMBURSEMENT_RECORDED"
    }
  });
  if (moved.count !== 1) throw new AppError("This reimbursement was already recorded.", 409, "REIMBURSEMENT_EXISTS");
  const updated = await load(purchaseId);
  await audit(adminId, "bigie.purchase.reimbursement_recorded", purchaseId, {
    paymentReference: reference,
    reimbursementMinor: purchase.reimbursementMinor,
    matchedProviderPayment: Boolean(payment)
  });
  return { purchase: updated, created: true };
}

export async function recordManualRefund(adminId: string, purchaseId: string, paymentReference: string) {
  const reference = referenceOrThrow(paymentReference);
  const purchase = await load(purchaseId);
  if (purchase.refundableAmountMinor <= 0) throw new AppError("This purchase has no unused funds to return.", 409, "REFUND_NOT_REQUIRED");
  if (purchase.refundRecordedAt) {
    if (purchase.refundPaymentReference === reference) return { purchase, created: false };
    throw new AppError("This refund was already recorded.", 409, "REFUND_EXISTS");
  }
  if (reference === purchase.fundingPaymentReference || reference === purchase.reimbursementPaymentReference) {
    throw new AppError("Use the reference of the refund payment.", 409, "PAYMENT_REFERENCE_REUSED");
  }
  await assertUnusedReference(reference);
  const moved = await prisma.bigiePurchase.updateMany({
    where: { id: purchaseId, refundRecordedAt: null },
    data: {
      refundRecordedAt: new Date(),
      refundRecordedById: adminId,
      refundPaymentReference: reference,
      fundingDisposition: "REFUND_RECORDED"
    }
  });
  if (moved.count !== 1) throw new AppError("This refund was already recorded.", 409, "REFUND_EXISTS");
  const updated = await load(purchaseId);
  await audit(adminId, "bigie.purchase.refund_recorded", purchaseId, {
    paymentReference: reference,
    refundableAmountMinor: purchase.refundableAmountMinor
  });
  return { purchase: updated, created: true };
}
