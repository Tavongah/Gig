import { Prisma, type BigieCashReceipt, type BigieEarning, type BigieFinancialSnapshot } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { deliveryFeePaidElectronically } from "./international-checkout.service.js";
import { ensureOpenSupportReview } from "./support-review.service.js";

type Db = Prisma.TransactionClient | typeof prisma;

const METHOD = "CASH_TO_ASSIGNED_BIGIE";
const RECIPIENT = "ASSIGNED_BIGIE";

const STATUS_LABEL: Record<string, string> = {
  AWAITING: "Waiting for both of you to confirm the cash.",
  CUSTOMER_DECLARED: "The customer says they paid the delivery person. The delivery person has not confirmed yet.",
  BIGIE_DECLARED: "The delivery person says they received the cash. The customer has not confirmed yet.",
  CONFIRMED: "Both of you confirmed. The delivery person received the cash. DUTS did not.",
  DISPUTED: "This cash payment is disputed. The delivery record is unchanged."
};

export function outstandingLimitWouldBlock(input: {
  enforcementEnabled: boolean;
  settlementApproved: boolean;
  outstandingMinor: number;
  maxOutstandingMinor: number;
}): boolean {
  if (!input.enforcementEnabled || !input.settlementApproved) return false;
  return input.outstandingMinor >= input.maxOutstandingMinor;
}

async function settlementReady(db: Db, countryCode: string | null | undefined, currency: string): Promise<boolean> {
  const country = countryCode?.trim().toUpperCase();
  if (!country) return false;
  const row = await db.bigiePayoutProvider.findFirst({
    where: { countryCode: country, currency: currency.toLowerCase(), providerApproved: true, operational: true }
  });
  return Boolean(row);
}

function presentReceipt(
  row: BigieCashReceipt,
  extras?: { applicableCommissionMinor: number | null; obligationStatus: string | null; outstandingMinor: number; settlementAvailable: boolean }
) {
  return {
    id: row.id,
    taskId: row.taskId,
    agreedServiceMinor: row.agreedServiceMinor,
    currency: row.currency,
    paymentMethod: METHOD,
    paymentMethodLabel: "Cash",
    cashRecipient: RECIPIENT,
    recipientLabel: "The assigned delivery person",
    dutsReceivedMinor: 0,
    receivedByDuts: false,
    status: row.status,
    statusLabel: STATUS_LABEL[row.status] ?? STATUS_LABEL.AWAITING,
    customerDeclared: Boolean(row.customerDeclaredAt),
    bigieConfirmed: Boolean(row.bigieConfirmedAt),
    customerDeclaredAt: row.customerDeclaredAt?.toISOString() ?? null,
    bigieConfirmedAt: row.bigieConfirmedAt?.toISOString() ?? null,
    confirmed: row.status === "CONFIRMED",
    disputeOpen: row.status === "DISPUTED",
    electronicPaymentsAvailable: true,
    applicableCommissionMinor: extras?.applicableCommissionMinor ?? null,
    obligationStatus: extras?.obligationStatus ?? null,
    outstandingMinor: extras?.outstandingMinor ?? 0,
    settlementAvailable: extras?.settlementAvailable ?? false,
    withdrawable: false
  };
}

async function loadEligible(tx: Db, taskId: string) {
  const rows = await tx.$queryRaw<
    Array<{
      id: string;
      status: string;
      customerId: string;
      acceptedHelperId: string | null;
      deliveryScope: string | null;
      confirmedPriceCents: number | null;
      deliveryConfirmedAt: Date | null;
    }>
  >`
    SELECT "id", "status"::text AS "status", "customerId", "acceptedHelperId", "deliveryScope",
           "confirmedPriceCents", "deliveryConfirmedAt"
    FROM "BigieTask"
    WHERE "id" = ${taskId}
    FOR UPDATE
  `;
  const task = rows[0];
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const snapshot = await tx.bigieFinancialSnapshot.findUnique({ where: { taskId } });
  if (!snapshot || snapshot.service !== "SEND_AND_DELIVER" || snapshot.bookingId || snapshot.purchaseId) {
    throw new AppError("Cash confirmation is only for an agreed Send and Deliver fee.", 409, "CASH_NOT_AVAILABLE");
  }
  const purchase = await tx.bigiePurchase.findFirst({ where: { taskId }, select: { id: true } });
  const booking = await tx.bigieTripBooking.findFirst({ where: { taskId }, select: { id: true } });
  if (purchase || booking) {
    throw new AppError("Cash confirmation is only for an agreed Send and Deliver fee.", 409, "CASH_NOT_AVAILABLE");
  }
  if (!task.acceptedHelperId || task.status === "CANCELLED" || task.status === "DRAFT" || task.status === "OPEN_FOR_OFFERS") {
    throw new AppError("Agree a delivery price with a delivery person before confirming cash.", 409, "CASH_NOT_READY");
  }
  if (await deliveryFeePaidElectronically(taskId)) {
    throw new AppError("This delivery fee was already paid electronically. Do not collect it in cash.", 409, "ELECTRONIC_FEE_ALREADY_PAID");
  }
  const pendingLocal = await tx.bigieLocalPayment.findUnique({ where: { taskId_purpose: { taskId, purpose: "DELIVERY_FEE" } } });
  if (pendingLocal?.status === "PENDING") {
    throw new AppError("An EcoCash payment is already waiting for confirmation. Do not collect this fee in cash.", 409, "ELECTRONIC_FEE_PENDING");
  }
  return { task, snapshot };
}

function assertPrice(snapshot: BigieFinancialSnapshot, confirmedPriceCents: number | null, agreedServiceMinor?: number) {
  if (confirmedPriceCents != null && confirmedPriceCents !== snapshot.agreedServiceMinor) {
    throw new AppError("The agreed price cannot be changed.", 409, "PRICE_IMMUTABLE");
  }
  if (agreedServiceMinor != null && agreedServiceMinor !== snapshot.agreedServiceMinor) {
    throw new AppError("The agreed price cannot be changed.", 409, "PRICE_IMMUTABLE");
  }
}

function nextStatus(customerAt: Date | null, bigieAt: Date | null, disputed: boolean): string {
  if (disputed) return "DISPUTED";
  if (customerAt && bigieAt) return "CONFIRMED";
  if (customerAt) return "CUSTOMER_DECLARED";
  if (bigieAt) return "BIGIE_DECLARED";
  return "AWAITING";
}

async function saveSide(
  tx: Prisma.TransactionClient,
  task: { id: string; customerId: string; acceptedHelperId: string | null },
  snapshot: BigieFinancialSnapshot,
  side: "customer" | "bigie"
) {
  const existing = await tx.bigieCashReceipt.findUnique({ where: { taskId: task.id } });
  if (existing?.status === "DISPUTED" || existing?.status === "CONFIRMED") return existing;
  const now = new Date();
  const customerDeclaredAt = side === "customer" ? existing?.customerDeclaredAt ?? now : existing?.customerDeclaredAt ?? null;
  const bigieConfirmedAt = side === "bigie" ? existing?.bigieConfirmedAt ?? now : existing?.bigieConfirmedAt ?? null;
  if (side === "customer" && existing?.customerDeclaredAt) return existing;
  if (side === "bigie" && existing?.bigieConfirmedAt) return existing;
  const status = nextStatus(customerDeclaredAt, bigieConfirmedAt, false);
  const data = {
    customerDeclaredAt,
    bigieConfirmedAt,
    status,
    confirmedAt: status === "CONFIRMED" ? existing?.confirmedAt ?? now : null,
    dutsReceivedMinor: 0,
    paymentMethod: METHOD,
    cashRecipient: RECIPIENT,
    agreedServiceMinor: snapshot.agreedServiceMinor
  };
  if (!existing) {
    return tx.bigieCashReceipt.create({
      data: {
        taskId: task.id,
        snapshotId: snapshot.id,
        customerId: task.customerId,
        helperId: task.acceptedHelperId!,
        currency: snapshot.currency,
        ...data
      }
    });
  }
  return tx.bigieCashReceipt.update({ where: { id: existing.id }, data });
}

async function withCommission(db: Db, row: BigieCashReceipt, viewer: "customer" | "bigie") {
  if (viewer === "customer") return presentReceipt(row);
  const snapshot = await db.bigieFinancialSnapshot.findUnique({ where: { id: row.snapshotId } });
  const earning = snapshot ? await db.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } }) : null;
  const ready = await settlementReady(db, "ZW", row.currency);
  return presentReceipt(row, {
    applicableCommissionMinor: snapshot?.commissionMinor ?? null,
    obligationStatus: earning?.obligationStatus ?? (snapshot?.commissionMinor == null ? null : "ESTIMATED"),
    outstandingMinor: earning?.outstandingMinor ?? 0,
    settlementAvailable: ready
  });
}

export async function readCashForActor(actorId: string, taskId: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: { id: true, customerId: true, acceptedHelperId: true, deliveryScope: true, status: true }
  });
  if (!task || (task.customerId !== actorId && task.acceptedHelperId !== actorId)) {
    throw new AppError("Request not found.", 404, "NOT_FOUND");
  }
  const row = await prisma.bigieCashReceipt.findUnique({ where: { taskId } });
  const viewer = task.customerId === actorId ? "customer" : "bigie";
  if (!row) {
    return {
      cash: {
        recorded: false,
        taskId,
        paymentMethod: METHOD,
        paymentMethodLabel: "Cash",
        cashRecipient: RECIPIENT,
        recipientLabel: "The assigned delivery person",
        dutsReceivedMinor: 0,
        receivedByDuts: false,
        status: "AWAITING",
        statusLabel: STATUS_LABEL.AWAITING,
        customerDeclared: false,
        bigieConfirmed: false,
        confirmed: false,
        disputeOpen: false,
        electronicPaymentsAvailable: true,
        withdrawable: false
      }
    };
  }
  return { cash: { ...await withCommission(prisma, row, viewer), recorded: true } };
}

export async function declareCustomerCash(customerId: string, taskId: string, agreedServiceMinor?: number) {
  const receipt = await prisma.$transaction(async (tx) => {
    const { task, snapshot } = await loadEligible(tx, taskId);
    if (task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
    assertPrice(snapshot, task.confirmedPriceCents, agreedServiceMinor);
    const saved = await saveSide(tx, task, snapshot, "customer");
    await tx.auditLog.create({
      data: {
        actorId: customerId,
        action: "bigie.cash.customer_declare",
        entity: "BigieCashReceipt",
        entityId: saved.id,
        metadata: { taskId, status: saved.status, receivedByDuts: false }
      }
    });
    return saved;
  });
  await reconcileSendDeliverCommission(prisma, taskId);
  return { cash: { ...await withCommission(prisma, await prisma.bigieCashReceipt.findUniqueOrThrow({ where: { id: receipt.id } }), "customer"), recorded: true } };
}

export async function confirmBigieCash(helperId: string, taskId: string, agreedServiceMinor?: number) {
  const receipt = await prisma.$transaction(async (tx) => {
    const { task, snapshot } = await loadEligible(tx, taskId);
    if (task.acceptedHelperId !== helperId) throw new AppError("Request not found.", 404, "NOT_FOUND");
    assertPrice(snapshot, task.confirmedPriceCents, agreedServiceMinor);
    const saved = await saveSide(tx, task, snapshot, "bigie");
    await tx.auditLog.create({
      data: {
        actorId: helperId,
        action: "bigie.cash.bigie_confirm",
        entity: "BigieCashReceipt",
        entityId: saved.id,
        metadata: { taskId, status: saved.status, receivedByDuts: false }
      }
    });
    return saved;
  });
  await reconcileSendDeliverCommission(prisma, taskId);
  return { cash: { ...await withCommission(prisma, await prisma.bigieCashReceipt.findUniqueOrThrow({ where: { id: receipt.id } }), "bigie"), recorded: true } };
}

export async function disputeCash(actorId: string, taskId: string, note?: string) {
  return prisma.$transaction(async (tx) => {
    const { task, snapshot } = await loadEligible(tx, taskId);
    const viewer = task.customerId === actorId ? "customer" : task.acceptedHelperId === actorId ? "bigie" : null;
    if (!viewer) throw new AppError("Request not found.", 404, "NOT_FOUND");
    const deliveryBefore = task.deliveryConfirmedAt;
    const statusBefore = task.status;
    let receipt = await tx.bigieCashReceipt.findUnique({ where: { taskId } });
    if (!receipt) {
      receipt = await tx.bigieCashReceipt.create({
        data: {
          taskId,
          snapshotId: snapshot.id,
          customerId: task.customerId,
          helperId: task.acceptedHelperId!,
          currency: snapshot.currency,
          agreedServiceMinor: snapshot.agreedServiceMinor,
          paymentMethod: METHOD,
          cashRecipient: RECIPIENT,
          dutsReceivedMinor: 0,
          status: "DISPUTED",
          disputedAt: new Date()
        }
      });
    } else if (receipt.status !== "DISPUTED") {
      receipt = await tx.bigieCashReceipt.update({
        where: { id: receipt.id },
        data: { status: "DISPUTED", disputedAt: receipt.disputedAt ?? new Date(), dutsReceivedMinor: 0 }
      });
    }
    const review = await ensureOpenSupportReview(tx, {
      taskId,
      reason: "CASH_PAYMENT_DISAGREEMENT",
      openedByUserId: actorId,
      openedByRole: viewer === "customer" ? "CUSTOMER" : "HELPER",
      participantNote: note
    });
    if (receipt.supportReviewId !== review.review.id) {
      receipt = await tx.bigieCashReceipt.update({ where: { id: receipt.id }, data: { supportReviewId: review.review.id } });
    }
    const earning = await tx.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } });
    if (earning && earning.obligationStatus !== "SETTLED") {
      await tx.bigieEarning.update({
        where: { id: earning.id },
        data: { obligationStatus: "DISPUTED", outstandingMinor: 0, financiallySettled: false, payoutAvailable: false }
      });
    }
    const after = await tx.bigieTask.findUniqueOrThrow({
      where: { id: taskId },
      select: { status: true, deliveryConfirmedAt: true, confirmedPriceCents: true }
    });
    if (after.status !== statusBefore || after.deliveryConfirmedAt?.toISOString() !== deliveryBefore?.toISOString()) {
      throw new AppError("A cash dispute cannot change the delivery record.", 409, "DELIVERY_UNCHANGED");
    }
    return { cash: { ...presentReceipt(receipt), recorded: true }, supportReviewId: review.review.id };
  });
}

export async function reconcileSendDeliverCommission(db: Db, taskId: string): Promise<BigieEarning | null> {
  const snapshot = await db.bigieFinancialSnapshot.findUnique({ where: { taskId } });
  if (!snapshot || snapshot.service !== "SEND_AND_DELIVER" || snapshot.bookingId || snapshot.purchaseId) return null;
  const earning = await db.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } });
  if (!earning || earning.obligationStatus === "SETTLED") return earning;
  const receipt = await db.bigieCashReceipt.findUnique({ where: { taskId } });
  const task = await db.bigieTask.findUnique({ where: { id: taskId }, select: { status: true, locationCountry: true } });
  if (receipt?.status === "DISPUTED") {
    return db.bigieEarning.update({
      where: { id: earning.id },
      data: { obligationStatus: "DISPUTED", outstandingMinor: 0, financiallySettled: false, payoutAvailable: false }
    });
  }
  if (snapshot.commissionMinor == null || snapshot.policyId == null) return earning;
  if (receipt?.status !== "CONFIRMED" || task?.status !== "COMPLETED") return earning;
  return db.bigieEarning.update({
    where: { id: earning.id },
    data: {
      obligationStatus: "OUTSTANDING",
      outstandingMinor: snapshot.commissionMinor,
      financiallySettled: false,
      payoutAvailable: false,
      commissionMinor: snapshot.commissionMinor,
      grossMinor: snapshot.agreedServiceMinor,
      netMinor: snapshot.grossEarningsMinor ?? snapshot.agreedServiceMinor - snapshot.commissionMinor
    }
  });
}

export async function assertNewPaidDeliveryAllowed(db: Db, helperId: string, countryCode: string | null, currency: string) {
  const money = currency.toLowerCase();
  const country = (countryCode ?? "").trim().toUpperCase();
  const limits = await db.bigieOutstandingLimit.findMany({
    where: { service: "SEND_AND_DELIVER", currency: money, enforcementEnabled: true }
  });
  const limit = limits.find((row) => row.countryCode === country) ?? limits.find((row) => row.countryCode === "");
  if (!limit) return;
  const ready = await settlementReady(db, country || null, money);
  const outstanding = await db.bigieEarning.aggregate({
    where: { helperId, obligationStatus: "OUTSTANDING" },
    _sum: { outstandingMinor: true }
  });
  if (
    outstandingLimitWouldBlock({
      enforcementEnabled: limit.enforcementEnabled,
      settlementApproved: ready,
      outstandingMinor: outstanding._sum.outstandingMinor ?? 0,
      maxOutstandingMinor: limit.maxOutstandingMinor
    })
  ) {
    throw new AppError(
      "New paid deliveries are paused until the commission you owe is settled. You can still finish deliveries you already accepted.",
      409,
      "OUTSTANDING_COMMISSION_LIMIT"
    );
  }
}

export async function recordOutstandingLimit(
  adminId: string,
  input: { service: "SEND_AND_DELIVER"; currency: string; countryCode?: string; maxOutstandingMinor: number; enforcementEnabled?: boolean }
) {
  if (input.enforcementEnabled === true) {
    throw new AppError("Outstanding commission limits are not being enforced.", 409, "LIMIT_ENFORCEMENT_LOCKED");
  }
  const currency = input.currency.trim().toLowerCase();
  const countryCode = input.countryCode?.trim().toUpperCase() ?? "";
  const row = await prisma.bigieOutstandingLimit.upsert({
    where: { service_currency_countryCode: { service: input.service, currency, countryCode } },
    create: {
      service: input.service,
      currency,
      countryCode,
      maxOutstandingMinor: input.maxOutstandingMinor,
      enforcementEnabled: false,
      createdById: adminId
    },
    update: { maxOutstandingMinor: input.maxOutstandingMinor, enforcementEnabled: false }
  });
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "bigie.commission.limit",
      entity: "BigieOutstandingLimit",
      entityId: row.id,
      metadata: { enforcementEnabled: false, maxOutstandingMinor: row.maxOutstandingMinor }
    }
  });
  return { limit: { ...row, enforcementEnabled: false, active: false } };
}

const PLACEHOLDER_REFERENCE = new Set(["paid", "cash", "test", "ok", "yes", "confirmed", "done", "complete", "payment"]);

function commissionReferenceOrThrow(value: string | undefined, verified: boolean | undefined): string {
  const reference = value?.trim() ?? "";
  if (!verified || !/^[A-Za-z0-9][A-Za-z0-9_.:/-]{7,79}$/.test(reference) || PLACEHOLDER_REFERENCE.has(reference.toLowerCase())) {
    throw new AppError("Commission cannot be marked settled without verified evidence.", 409, "COMMISSION_EVIDENCE_REQUIRED");
  }
  return reference;
}

export async function settleCommissionObligation(
  adminId: string,
  earningId: string,
  input: { reference?: string; verified?: boolean }
) {
  const reference = commissionReferenceOrThrow(input.reference, input.verified);
  const earning = await prisma.bigieEarning.findUnique({ where: { id: earningId } });
  if (!earning) throw new AppError("Earning not found.", 404, "NOT_FOUND");
  const reusedPurchase = await prisma.bigiePurchase.findFirst({
    where: {
      OR: [
        { fundingPaymentReference: reference },
        { reimbursementPaymentReference: reference },
        { refundPaymentReference: reference }
      ]
    },
    select: { id: true }
  });
  if (reusedPurchase) throw new AppError("That payment reference is already recorded.", 409, "DUPLICATE_PAYMENT_REFERENCE");
  const reusedEvidence = await prisma.bigieCommissionEvidence.findFirst({
    where: { reference, earningId: { not: earningId } },
    select: { id: true }
  });
  if (reusedEvidence) throw new AppError("That payment reference is already recorded.", 409, "DUPLICATE_PAYMENT_REFERENCE");

  return prisma.$transaction(async (tx) => {
    const current = await tx.bigieEarning.findUnique({ where: { id: earningId } });
    if (!current) throw new AppError("Earning not found.", 404, "NOT_FOUND");
    const evidence = await tx.bigieCommissionEvidence.findUnique({ where: { earningId } });
    if (current.obligationStatus === "SETTLED" && evidence?.reference === reference) {
      return {
        recorded: false,
        collectedRevenue: evidence.verified,
        verifiedCommissionReceived: evidence.verified,
        financiallySettled: false,
        obligationStatus: "SETTLED",
        outstandingMinor: 0
      };
    }
    if (evidence) throw new AppError("This commission already has a collection record.", 409, "DUPLICATE_COLLECTION");
    if (current.obligationStatus === "DISPUTED") {
      throw new AppError("A disputed commission cannot be recorded as collected.", 409, "COMMISSION_DISPUTED");
    }
    if (current.obligationStatus !== "OUTSTANDING" || current.outstandingMinor <= 0) {
      throw new AppError("This commission is not outstanding.", 409, "COMMISSION_NOT_OUTSTANDING");
    }
    const moved = await tx.bigieEarning.updateMany({
      where: { id: earningId, obligationStatus: "OUTSTANDING", outstandingMinor: { gt: 0 } },
      data: { obligationStatus: "SETTLED", outstandingMinor: 0, financiallySettled: false, payoutAvailable: false }
    });
    if (moved.count !== 1) throw new AppError("This commission already has a collection record.", 409, "DUPLICATE_COLLECTION");
    await tx.bigieCommissionEvidence.create({
      data: { earningId, reference, verified: true, recordedById: adminId }
    });
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: "bigie.commission.manual_recorded",
        entity: "BigieEarning",
        entityId: earningId,
        metadata: { collectedRevenue: true, verifiedCommissionReceived: true, financiallySettled: false, manual: true, outstandingMinor: 0 }
      }
    });
    return {
      recorded: true,
      collectedRevenue: true,
      verifiedCommissionReceived: true,
      financiallySettled: false,
      obligationStatus: "SETTLED",
      outstandingMinor: 0
    };
  });
}

export async function listCashReceiptsForAdmin() {
  const rows = await prisma.bigieCashReceipt.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return {
    receipts: rows.map((row) => presentReceipt(row)),
    receivedByDuts: false
  };
}

export async function listObligationsForAdmin() {
  const rows = await prisma.bigieEarning.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  const evidence = await prisma.bigieCommissionEvidence.findMany({
    where: { earningId: { in: rows.map((row) => row.id) }, verified: true },
    select: { earningId: true }
  });
  const recorded = new Set(evidence.map((row) => row.earningId));
  return {
    obligations: rows.map((row) => {
      const verifiedCommissionReceived = recorded.has(row.id) && row.obligationStatus === "SETTLED";
      return {
        id: row.id,
        currency: row.currency,
        grossMinor: row.grossMinor,
        commissionMinor: row.commissionMinor,
        netMinor: row.netMinor,
        stage: row.stage,
        obligationStatus: row.obligationStatus,
        outstandingMinor: row.outstandingMinor,
        financiallySettled: false,
        payoutAvailable: false,
        collectedRevenue: verifiedCommissionReceived,
        collectionReferenceRecorded: recorded.has(row.id),
        verifiedCommissionReceived,
        manuallyRecorded: verifiedCommissionReceived
      };
    })
  };
}

export async function listOutstandingLimitsForAdmin() {
  const rows = await prisma.bigieOutstandingLimit.findMany({ orderBy: { updatedAt: "desc" }, take: 100 });
  return { limits: rows.map((row) => ({ ...row, active: false })), enforcementEnabled: false };
}

export async function cashEarningsSummary(helperId: string) {
  const receipts = await prisma.bigieCashReceipt.findMany({
    where: { helperId },
    orderBy: { createdAt: "desc" },
    take: 50
  });
  const snapshots = await prisma.bigieFinancialSnapshot.findMany({
    where: { helperId, service: "SEND_AND_DELIVER" },
    select: { id: true, taskId: true, commissionMinor: true, agreedServiceMinor: true }
  });
  const taskIds = snapshots.map((row) => row.taskId).filter((id): id is string => Boolean(id));
  const completed = taskIds.length
    ? await prisma.bigieTask.count({ where: { id: { in: taskIds }, status: "COMPLETED" } })
    : 0;
  const confirmed = receipts.filter((row) => row.status === "CONFIRMED");
  const disputed = receipts.filter((row) => row.status === "DISPUTED");
  const confirmedCashReceivedMinor = confirmed.reduce((sum, row) => sum + row.agreedServiceMinor, 0);
  const applicableCommissionMinor = confirmed.reduce((sum, row) => {
    const snapshot = snapshots.find((item) => item.id === row.snapshotId);
    return sum + (snapshot?.commissionMinor ?? 0);
  }, 0);
  const outstanding = await prisma.bigieEarning.aggregate({
    where: { helperId, obligationStatus: "OUTSTANDING" },
    _sum: { outstandingMinor: true }
  });
  return {
    completedDeliveries: completed,
    confirmedCashReceivedMinor,
    applicableCommissionMinor,
    outstandingCommissionMinor: outstanding._sum.outstandingMinor ?? 0,
    netEarningsMinor: confirmedCashReceivedMinor - applicableCommissionMinor,
    disputedMinor: disputed.reduce((sum, row) => sum + row.agreedServiceMinor, 0),
    settlementAvailable: false,
    withdrawable: false,
    receivedByDutsMinor: 0,
    receipts: receipts.map((row) => presentReceipt(row))
  };
}
