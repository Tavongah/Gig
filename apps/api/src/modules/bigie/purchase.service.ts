import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import {
  addMinor,
  currencyMinorExponent,
  zimbabweLinkedRoute,
  type BigiePurchaseAvailabilityInput,
  type BigiePurchaseCreateInput
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { assertInternationalDeliveryOpen } from "../country/country.service.js";
import { AppError } from "../../lib/errors.js";

const BLOCK_REASON = "NO_APPROVED_MERCHANT_PAYOUT";

type PurchaseRow = Prisma.BigiePurchaseGetPayload<{ include: { quotes: true; task: { select: { id: true; status: true; serviceability: true } } } }>;

function isUnique(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002";
}

async function assertApprovedHelper(userId: string) {
  try {
    const { requireApprovedHelper } = await import("./helper.service.js");
    await requireApprovedHelper(userId);
  } catch (error) {
    if (error instanceof AppError && error.code === "HELPER_NOT_APPROVED") {
      throw new AppError("Helper approval is required. Apply through the existing helper application.", 403, "HELPER_NOT_APPROVED");
    }
    throw error;
  }
}

function present(row: PurchaseRow) {
  const approved = row.approvedProductAmountMinor;
  const total = approved == null ? null : addMinor(approved, row.agreedDeliveryAmountMinor);
  return {
    id: row.id,
    taskId: row.taskId,
    status: row.status,
    productDescription: row.productDescription,
    quantity: row.quantity,
    shopName: row.shopName,
    referenceNote: row.referenceNote,
    estimatedProductAmountMinor: row.estimatedProductAmountMinor,
    approvedProductAmountMinor: row.approvedProductAmountMinor,
    approvedQuantity: row.approvedQuantity,
    actualProductAmountMinor: row.actualProductAmountMinor,
    agreedDeliveryAmountMinor: row.agreedDeliveryAmountMinor,
    customerApprovedTotalMinor: total,
    currency: row.currency,
    currencyExponent: row.currencyExponent,
    execution: row.execution,
    executionBlockReason: row.executionBlockReason,
    fundingDisposition: row.fundingDisposition,
    fundingVerifiedAt: row.fundingVerifiedAt,
    fundingPaymentReference: row.fundingPaymentReference,
    purchaseAuthorizedAt: row.purchaseAuthorizedAt,
    purchaseConfirmedAt: row.purchaseConfirmedAt,
    reimbursementMinor: row.reimbursementMinor,
    reimbursementStatus: row.reimbursementStatus,
    reimbursementRecordedAt: row.reimbursementRecordedAt,
    reimbursementPaymentReference: row.reimbursementPaymentReference,
    refundRecordedAt: row.refundRecordedAt,
    refundPaymentReference: row.refundPaymentReference,
    refundableAmountMinor: row.refundableAmountMinor,
    adjustmentMinor: row.adjustmentMinor,
    cashAccepted: false,
    purchasePermitted: row.execution === "PERMITTED",
    chargeExecuted: false,
    task: row.task,
    quotes: row.quotes.map((quote) => ({
      id: quote.id,
      availableQuantity: quote.availableQuantity,
      actualProductAmountMinor: quote.actualProductAmountMinor,
      expectedDeliveryAmountMinor: quote.expectedDeliveryAmountMinor,
      shopName: quote.shopName,
      differenceNote: quote.differenceNote,
      status: quote.status,
      createdAt: quote.createdAt
    }))
  };
}

async function loadOwned(purchaseId: string, customerId: string) {
  const row = await prisma.bigiePurchase.findUnique({
    where: { id: purchaseId },
    include: { quotes: { orderBy: { createdAt: "asc" } }, task: { select: { id: true, status: true, serviceability: true, locationCountry: true } } }
  });
  if (!row || row.customerId !== customerId) throw new AppError("Purchase not found.", 404, "NOT_FOUND");
  return row;
}

async function audit(actorId: string, action: string, purchaseId: string, metadata: Prisma.InputJsonValue) {
  await prisma.auditLog.create({
    data: { actorId, action, entity: "BigiePurchase", entityId: purchaseId, metadata }
  });
}

export async function createPurchase(customerId: string, input: BigiePurchaseCreateInput) {
  const { assertBuyAndDeliverIntakeOpen } = await import("./commercial-activation.service.js");
  await assertBuyAndDeliverIntakeOpen();
  const task = await prisma.bigieTask.findUnique({ where: { id: input.taskId } });
  if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (task.category !== "PICKUP" && task.category !== "DROPOFF") {
    throw new AppError("Buy & Deliver is a delivery request.", 422, "BIGIE_DELIVERY_ONLY");
  }
  if (task.status !== "DRAFT" && task.status !== "OPEN_FOR_OFFERS") {
    throw new AppError("This request can no longer take a purchase.", 409, "INVALID_STATUS_TRANSITION");
  }
  if (task.customerOfferCents == null) throw new AppError("Add a delivery fee before the purchase.", 422, "DELIVERY_FEE_REQUIRED");
  const country = (task.locationCountry ?? "ZW").toUpperCase();
  const destination = (task.destinationCountry ?? country).toUpperCase();
  const international = country !== destination;
  if (international && !zimbabweLinkedRoute(country, destination)) {
    throw new AppError("This country pair is not available yet.", 409, "INTERNATIONAL_BOOKING_UNAVAILABLE");
  }
  if (international) await assertInternationalDeliveryOpen(customerId, country, destination);
  const market = international ? null : await prisma.countryMarket.findUnique({ where: { code: country } });
  const expected = international ? "usd" : (market?.defaultCurrency ?? "USD").toLowerCase();
  if (input.currency.toLowerCase() !== expected) {
    throw new AppError(
      international ? "Zimbabwe international delivery uses US dollars." : "That currency is not available for this request.",
      422,
      "CURRENCY_NOT_ALLOWED"
    );
  }
  const exponent = currencyMinorExponent(expected);
  if (exponent == null) throw new AppError("That currency has no known minor unit.", 422, "CURRENCY_EXPONENT_UNKNOWN");
  if (input.evidenceObjectKey) {
    const document = await prisma.bigieTransportDocument.findUnique({ where: { objectKey: input.evidenceObjectKey } });
    if (!document || document.userId !== customerId) throw new AppError("That attachment is not available.", 404, "EVIDENCE_NOT_FOUND");
  }
  try {
    const created = await prisma.bigiePurchase.create({
      data: {
        id: randomUUID(),
        taskId: task.id,
        customerId,
        productDescription: input.productDescription.trim(),
        quantity: input.quantity,
        shopName: input.shopName?.trim() || null,
        referenceNote: input.referenceNote?.trim() || null,
        evidenceObjectKey: input.evidenceObjectKey ?? null,
        estimatedProductAmountMinor: input.estimatedProductAmountMinor,
        agreedDeliveryAmountMinor: task.customerOfferCents,
        currency: expected,
        currencyExponent: exponent,
        execution: "NOT_PERMITTED",
        executionBlockReason: BLOCK_REASON,
        fundingDisposition: "UNAVAILABLE"
      },
      include: { quotes: true, task: { select: { id: true, status: true, serviceability: true } } }
    });
    await audit(customerId, "bigie.purchase.create", created.id, {
      estimatedProductAmountMinor: created.estimatedProductAmountMinor,
      agreedDeliveryAmountMinor: created.agreedDeliveryAmountMinor,
      currency: created.currency
    });
    return { purchase: present(created) };
  } catch (error) {
    if (!isUnique(error)) throw error;
    const existing = await prisma.bigiePurchase.findUnique({
      where: { taskId: task.id },
      include: { quotes: true, task: { select: { id: true, status: true, serviceability: true } } }
    });
    if (!existing || existing.customerId !== customerId) throw error;
    return { purchase: present(existing) };
  }
}

export async function listOwnPurchases(customerId: string) {
  const rows = await prisma.bigiePurchase.findMany({
    where: { customerId },
    orderBy: { createdAt: "desc" },
    include: { quotes: { orderBy: { createdAt: "asc" } }, task: { select: { id: true, status: true, serviceability: true } } }
  });
  return { purchases: rows.map(present) };
}

export async function getOwnPurchase(customerId: string, purchaseId: string) {
  return { purchase: present(await loadOwned(purchaseId, customerId)) };
}

export async function confirmAvailability(helperId: string, purchaseId: string, input: BigiePurchaseAvailabilityInput) {
  await assertApprovedHelper(helperId);
  const purchase = await prisma.bigiePurchase.findUnique({ where: { id: purchaseId } });
  if (!purchase) throw new AppError("Purchase not found.", 404, "NOT_FOUND");
  if (purchase.status === "CANCELLED" || purchase.status === "PRODUCT_UNAVAILABLE") {
    throw new AppError("That action doesn't match this purchase.", 409, "INVALID_STATUS_TRANSITION");
  }
  const unavailable = input.availableQuantity === 0;
  const materialDifference =
    unavailable ||
    input.actualProductAmountMinor !== (purchase.approvedProductAmountMinor ?? purchase.estimatedProductAmountMinor) ||
    input.availableQuantity !== (purchase.approvedQuantity ?? purchase.quantity) ||
    input.expectedDeliveryAmountMinor !== purchase.agreedDeliveryAmountMinor ||
    Boolean(input.differenceNote?.trim()) ||
    (purchase.approvedProductAmountMinor == null && input.actualProductAmountMinor > purchase.estimatedProductAmountMinor);
  const quote = await prisma.bigiePurchaseQuote.create({
    data: {
      id: randomUUID(),
      purchaseId,
      helperId,
      availableQuantity: input.availableQuantity,
      actualProductAmountMinor: input.actualProductAmountMinor,
      expectedDeliveryAmountMinor: input.expectedDeliveryAmountMinor,
      shopName: input.shopName.trim(),
      differenceNote: input.differenceNote?.trim() || null,
      status: "PROPOSED"
    }
  });
  const nextStatus = unavailable
    ? "PRODUCT_UNAVAILABLE"
    : purchase.status === "CUSTOMER_APPROVED" && materialDifference
      ? "DIFFERENCE_PENDING"
      : purchase.status === "CUSTOMER_APPROVED"
        ? "CUSTOMER_APPROVED"
        : "AVAILABILITY_CONFIRMED";
  await prisma.bigiePurchase.update({
    where: { id: purchaseId },
    data: {
      status: nextStatus,
      shopName: input.shopName.trim(),
      actualProductAmountMinor: unavailable ? null : input.actualProductAmountMinor
    }
  });
  await audit(helperId, "bigie.purchase.availability", purchaseId, {
    quoteId: quote.id,
    availableQuantity: input.availableQuantity,
    actualProductAmountMinor: input.actualProductAmountMinor
  });
  const row = await prisma.bigiePurchase.findUniqueOrThrow({
    where: { id: purchaseId },
    include: { quotes: { orderBy: { createdAt: "asc" } }, task: { select: { id: true, status: true, serviceability: true } } }
  });
  return { purchase: present(row) };
}

export async function approveQuote(customerId: string, purchaseId: string, quoteId: string) {
  const purchase = await loadOwned(purchaseId, customerId);
  const quote = purchase.quotes.find((item) => item.id === quoteId);
  if (!quote || quote.status !== "PROPOSED") throw new AppError("That confirmation is not available.", 404, "NOT_FOUND");
  if (quote.availableQuantity < 1) throw new AppError("An unavailable product cannot be approved.", 409, "PRODUCT_UNAVAILABLE");
  const previous = purchase.approvedProductAmountMinor;
  const adjustment = previous == null ? 0 : Math.max(0, previous - quote.actualProductAmountMinor);
  const held = await prisma.bigieProviderAuthorization.findFirst({
    where: { purchaseId, component: "PRODUCT", status: "AUTHORIZED", livemode: false }
  });
  const refundable = held ? Math.max(0, held.amountMinor - quote.actualProductAmountMinor) : 0;
  await prisma.$transaction([
    prisma.bigiePurchaseQuote.updateMany({ where: { purchaseId, status: "APPROVED" }, data: { status: "REJECTED" } }),
    prisma.bigiePurchaseQuote.update({ where: { id: quoteId }, data: { status: "APPROVED" } }),
    prisma.bigiePurchase.update({
      where: { id: purchaseId },
      data: {
        status: "CUSTOMER_APPROVED",
        approvedProductAmountMinor: quote.actualProductAmountMinor,
        approvedQuantity: quote.availableQuantity,
        actualProductAmountMinor: quote.actualProductAmountMinor,
        agreedDeliveryAmountMinor: quote.expectedDeliveryAmountMinor,
        shopName: quote.shopName,
        approvedQuoteId: quoteId,
        adjustmentMinor: adjustment,
        refundableAmountMinor: refundable,
        fundingDisposition: "FUNDING_NOT_VERIFIED",
        execution: "NOT_PERMITTED",
        executionBlockReason: "FUNDING_NOT_VERIFIED"
      }
    })
  ]);
  await audit(customerId, "bigie.purchase.approve", purchaseId, {
    quoteId,
    approvedProductAmountMinor: quote.actualProductAmountMinor,
    agreedDeliveryAmountMinor: quote.expectedDeliveryAmountMinor
  });
  const approvedPurchase = await loadOwned(purchaseId, customerId);
  const { recordAgreedSnapshot } = await import("./finance.service.js");
  await recordAgreedSnapshot(prisma, {
    service: "BUY_AND_DELIVER",
    customerId,
    currency: approvedPurchase.currency,
    agreedServiceMinor: quote.expectedDeliveryAmountMinor,
    productAmountMinor: quote.actualProductAmountMinor,
    purchaseId,
    countryCode: approvedPurchase.task.locationCountry
  });
  return { purchase: present(approvedPurchase) };
}

export async function rejectPriceChange(actorId: string, purchaseId: string) {
  const purchase = await prisma.bigiePurchase.findUnique({ where: { id: purchaseId } });
  if (!purchase || (purchase.customerId !== actorId && !(await prisma.helperProfile.findUnique({ where: { userId: actorId } })))) {
    throw new AppError("Purchase not found.", 404, "NOT_FOUND");
  }
  throw new AppError("An approved amount changes only when the customer approves a quote.", 409, "PRICE_INCREASE_REQUIRES_APPROVAL");
}

export async function executePurchase(customerId: string, purchaseId: string) {
  const purchase = await loadOwned(purchaseId, customerId);
  if (purchase.status !== "CUSTOMER_APPROVED" || purchase.approvedProductAmountMinor == null) {
    throw new AppError("The customer has not approved a purchase amount.", 409, "PURCHASE_NOT_APPROVED");
  }
  const held = await prisma.bigieProviderAuthorization.findFirst({
    where: { purchaseId, component: "PRODUCT", status: "AUTHORIZED", livemode: false }
  });
  if (held && held.amountMinor !== purchase.approvedProductAmountMinor) {
    throw new AppError("The authorized amount does not match the approved purchase.", 409, "AMOUNT_MISMATCH");
  }
  if (held) {
    await prisma.bigiePurchase.update({
      where: { id: purchaseId },
      data: {
        status: "REFUND_REQUIRED",
        fundingDisposition: "REFUND_REQUIRED",
        refundableAmountMinor: held.amountMinor,
        execution: "NOT_PERMITTED",
        executionBlockReason: BLOCK_REASON
      }
    });
    await prisma.bigieProviderAuthorization.update({
      where: { id: held.id },
      data: { status: "REFUND_REQUIRED", refundRequiredAmountMinor: held.amountMinor }
    });
  }
  await audit(customerId, "bigie.purchase.execute_blocked", purchaseId, {
    reason: BLOCK_REASON,
    refundableAmountMinor: held?.amountMinor ?? 0
  });
  throw new AppError(
    "This shop cannot be paid through an approved mechanism, so the purchase stays unfunded.",
    409,
    "PURCHASE_FUNDING_UNAVAILABLE"
  );
}

export async function recordReceipt(customerId: string, purchaseId: string, note: string) {
  const purchase = await loadOwned(purchaseId, customerId);
  if (purchase.execution !== "PERMITTED") {
    throw new AppError("A receipt needs a permitted purchase, and this one is not permitted.", 409, "PURCHASE_NOT_PERMITTED");
  }
  await audit(customerId, "bigie.purchase.receipt", purchaseId, { note });
  return { purchase: present(purchase), recorded: true };
}

export async function cancelPurchase(customerId: string, purchaseId: string) {
  const purchase = await loadOwned(purchaseId, customerId);
  const taskStatus = purchase.task.status;
  const held = await prisma.bigieProviderAuthorization.findFirst({
    where: { purchaseId, component: "PRODUCT", status: { in: ["AUTHORIZED", "REFUND_REQUIRED"] }, livemode: false }
  });
  const refundable = held?.amountMinor ?? 0;
  await prisma.bigiePurchase.update({
    where: { id: purchaseId },
    data: {
      status: refundable > 0 ? "REFUND_REQUIRED" : "CANCELLED",
      fundingDisposition: refundable > 0 ? "REFUND_REQUIRED" : purchase.fundingDisposition,
      refundableAmountMinor: refundable,
      execution: "NOT_PERMITTED",
      executionBlockReason: BLOCK_REASON
    }
  });
  if (held && held.status === "AUTHORIZED") {
    await prisma.bigieProviderAuthorization.update({
      where: { id: held.id },
      data: { status: "REFUND_REQUIRED", refundRequiredAmountMinor: refundable }
    });
  }
  const task = await prisma.bigieTask.findUnique({ where: { id: purchase.taskId }, select: { status: true } });
  if (task?.status !== taskStatus) throw new AppError("The delivery was changed unexpectedly.", 409, "INVALID_STATUS_TRANSITION");
  await audit(customerId, "bigie.purchase.cancel", purchaseId, { refundableAmountMinor: refundable, refundExecuted: false });
  return { purchase: present(await loadOwned(purchaseId, customerId)), refundExecuted: false };
}

export async function listPurchasesForAdmin() {
  const rows = await prisma.bigiePurchase.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      customer: { select: { id: true, email: true, fullName: true } },
      task: { select: { id: true, status: true, serviceability: true, locationCountry: true, destinationCountry: true } },
      quotes: { orderBy: { createdAt: "desc" }, take: 1 }
    }
  });
  const ids = rows.map((row) => row.id);
  const authorizations = ids.length
    ? await prisma.bigieProviderAuthorization.findMany({
        where: { purchaseId: { in: ids } },
        select: { id: true, purchaseId: true, component: true, status: true, amountMinor: true, currency: true, provider: true, livemode: true }
      })
    : [];
  return {
    purchases: rows.map((row) => ({
      id: row.id,
      status: row.status,
      customer: row.customer,
      task: row.task,
      productDescription: row.productDescription,
      quantity: row.quantity,
      estimatedProductAmountMinor: row.estimatedProductAmountMinor,
      approvedProductAmountMinor: row.approvedProductAmountMinor,
      actualProductAmountMinor: row.actualProductAmountMinor,
      agreedDeliveryAmountMinor: row.agreedDeliveryAmountMinor,
      currency: row.currency,
      currencyExponent: row.currencyExponent,
      execution: row.execution,
      executionBlockReason: row.executionBlockReason,
      fundingDisposition: row.fundingDisposition,
      fundingPaymentReference: row.fundingPaymentReference,
      purchaseAuthorizedAt: row.purchaseAuthorizedAt,
      evidenceObjectKey: row.evidenceObjectKey,
      reimbursementMinor: row.reimbursementMinor,
      reimbursementStatus: row.reimbursementStatus,
      reimbursementPaymentReference: row.reimbursementPaymentReference,
      refundableAmountMinor: row.refundableAmountMinor,
      refundPaymentReference: row.refundPaymentReference,
      authorizations: authorizations.filter((item) => item.purchaseId === row.id)
    }))
  };
}
