import { Prisma } from "@prisma/client";
import { calculateCommission, currencyMinorExponent, type BigieCommissionPolicyInput, type BigieCommissionQuoteInput } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

type Db = Prisma.TransactionClient | typeof prisma;

type ServiceName = BigieCommissionPolicyInput["service"];

const payoutExecuted = false;

function currencyOf(value: string): string {
  const currency = value.trim().toLowerCase();
  if (currencyMinorExponent(currency) == null) throw new AppError("That currency is not available.", 422, "CURRENCY_UNAVAILABLE");
  return currency;
}

function specificity(policy: { originCountryCode: string | null; countryCode: string | null }): number {
  if (policy.originCountryCode) return 2;
  if (policy.countryCode) return 1;
  return 0;
}

export async function selectCommissionPolicy(
  db: Db,
  input: {
    service: ServiceName;
    currency: string;
    countryCode?: string | null;
    originCountryCode?: string | null;
    destinationCountryCode?: string | null;
    at?: Date;
  }
) {
  const currency = currencyOf(input.currency);
  const country = input.countryCode?.trim().toUpperCase() || null;
  const origin = input.originCountryCode?.trim().toUpperCase() || null;
  const destination = input.destinationCountryCode?.trim().toUpperCase() || null;
  const policies = await db.bigieCommissionPolicy.findMany({
    where: { status: "ACTIVE", service: input.service, currency, effectiveFrom: { lte: input.at ?? new Date() } }
  });
  const matches = policies.filter((policy) => {
    if (policy.originCountryCode || policy.destinationCountryCode) {
      return policy.originCountryCode === origin && policy.destinationCountryCode === destination;
    }
    if (policy.countryCode) return policy.countryCode === country;
    return true;
  });
  matches.sort((left, right) => {
    const rank = specificity(right) - specificity(left);
    if (rank !== 0) return rank;
    const time = right.effectiveFrom.getTime() - left.effectiveFrom.getTime();
    if (time !== 0) return time;
    return right.version - left.version;
  });
  return matches[0] ?? null;
}

function presentPolicy(policy: {
  id: string;
  service: string;
  basis: string;
  countryCode: string | null;
  originCountryCode: string | null;
  destinationCountryCode: string | null;
  currency: string;
  percentageBps: number;
  fixedMinor: number;
  minimumMinor: number | null;
  maximumMinor: number | null;
  version: number;
  status: string;
  effectiveFrom: Date;
}) {
  return {
    id: policy.id,
    service: policy.service,
    basis: policy.basis,
    countryCode: policy.countryCode,
    originCountryCode: policy.originCountryCode,
    destinationCountryCode: policy.destinationCountryCode,
    currency: policy.currency,
    percentageBps: policy.percentageBps,
    fixedMinor: policy.fixedMinor,
    minimumMinor: policy.minimumMinor,
    maximumMinor: policy.maximumMinor,
    version: policy.version,
    status: policy.status,
    effectiveFrom: policy.effectiveFrom.toISOString(),
    liveChargeEnabled: false,
    purchaseFundingEnabled: false,
    payoutExecuted
  };
}

export async function createDraftPolicy(adminId: string, input: BigieCommissionPolicyInput) {
  const currency = currencyOf(input.currency);
  const row = await prisma.bigieCommissionPolicy.create({
    data: {
      service: input.service,
      basis: input.basis,
      countryCode: input.countryCode?.toUpperCase() ?? null,
      originCountryCode: input.originCountryCode?.toUpperCase() ?? null,
      destinationCountryCode: input.destinationCountryCode?.toUpperCase() ?? null,
      currency,
      percentageBps: input.percentageBps,
      fixedMinor: input.fixedMinor,
      minimumMinor: input.minimumMinor ?? null,
      maximumMinor: input.maximumMinor ?? null,
      version: input.version,
      status: "DRAFT",
      effectiveFrom: new Date(input.effectiveFrom),
      createdById: adminId
    }
  });
  await prisma.auditLog.create({
    data: { actorId: adminId, action: "bigie.commission.draft", entity: "BigieCommissionPolicy", entityId: row.id, metadata: { service: row.service, version: row.version, status: "DRAFT" } }
  });
  return { policy: presentPolicy(row) };
}

export async function activatePolicy(adminId: string, policyId: string) {
  const { commissionActivationOpen } = await import("./commercial-activation.service.js");
  if (!(await commissionActivationOpen())) {
    throw new AppError("Commission activation is locked until the business authorizes it.", 409, "COMMISSION_ACTIVATION_LOCKED");
  }
  const policy = await prisma.bigieCommissionPolicy.findUnique({ where: { id: policyId } });
  if (!policy) throw new AppError("Policy not found.", 404, "NOT_FOUND");
  if (policy.status === "ACTIVE") return { policy: presentPolicy(policy) };
  const updated = await prisma.bigieCommissionPolicy.update({
    where: { id: policyId },
    data: { status: "ACTIVE", activatedById: adminId, activatedAt: new Date() }
  });
  await prisma.auditLog.create({
    data: { actorId: adminId, action: "bigie.commission.activate", entity: "BigieCommissionPolicy", entityId: policyId, metadata: { version: updated.version, service: updated.service } }
  });
  return { policy: presentPolicy(updated) };
}

export async function listPoliciesForAdmin() {
  const policies = await prisma.bigieCommissionPolicy.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  const { commercialActivationStatus } = await import("./commercial-activation.service.js");
  const activation = await commercialActivationStatus();
  return { policies: policies.map(presentPolicy), liveChargeEnabled: false, payoutExecuted, activation: activation.commission };
}

export async function quoteCommission(input: BigieCommissionQuoteInput) {
  const currency = currencyOf(input.currency);
  const policy = await selectCommissionPolicy(prisma, { ...input, currency });
  if (!policy) {
    return {
      available: false,
      code: "COMMISSION_POLICY_UNAVAILABLE",
      currency,
      customerTotalMinor: input.serviceAmountMinor,
      estimate: true,
      payoutAvailable: false,
      withdrawable: false,
      payoutExecuted
    };
  }
  const calculated = calculateCommission({
    serviceAmountMinor: input.serviceAmountMinor,
    basis: policy.basis,
    percentageBps: policy.percentageBps,
    fixedMinor: policy.fixedMinor,
    minimumMinor: policy.minimumMinor,
    maximumMinor: policy.maximumMinor
  });
  if (!calculated.ok) {
    return {
      available: false,
      code: calculated.code,
      currency,
      policyId: policy.id,
      policyVersion: policy.version,
      customerTotalMinor: input.serviceAmountMinor,
      estimate: true,
      payoutAvailable: false,
      withdrawable: false,
      payoutExecuted
    };
  }
  return {
    available: true,
    currency,
    policyId: policy.id,
    policyVersion: policy.version,
    commissionMinor: calculated.commissionMinor,
    earningsMinor: calculated.earningsMinor,
    customerDeliveryMinor: input.serviceAmountMinor,
    customerTotalMinor: input.serviceAmountMinor,
    providerFeeMinor: null,
    taxMinor: null,
    estimate: true,
    payoutAvailable: false,
    withdrawable: false,
    payoutExecuted
  };
}

function presentSnapshot(row: {
  id: string;
  service: string;
  customerId: string;
  helperId: string | null;
  currency: string;
  customerDeliveryMinor: number;
  agreedServiceMinor: number;
  productAmountMinor: number;
  policyId: string | null;
  policyVersion: number | null;
  commissionMinor: number | null;
  grossEarningsMinor: number | null;
  providerFeeMinor: number | null;
  taxMinor: number | null;
  customerTotalMinor: number;
  commissionStatus: string;
  estimate: boolean;
  taskId?: string | null;
  bookingId?: string | null;
  purchaseId?: string | null;
}) {
  return {
    id: row.id,
    service: row.service,
    taskId: row.taskId ?? null,
    bookingId: row.bookingId ?? null,
    purchaseId: row.purchaseId ?? null,
    currency: row.currency,
    customerDeliveryMinor: row.customerDeliveryMinor,
    agreedServiceMinor: row.agreedServiceMinor,
    productAmountMinor: row.productAmountMinor,
    policyId: row.policyId,
    policyVersion: row.policyVersion,
    commissionMinor: row.commissionMinor,
    grossEarningsMinor: row.grossEarningsMinor,
    providerFeeMinor: row.providerFeeMinor,
    taxMinor: row.taxMinor,
    customerTotalMinor: row.customerTotalMinor,
    commissionStatus: row.commissionStatus,
    estimate: row.estimate,
    payoutAvailable: false,
    withdrawable: false,
    financiallySettled: false,
    payoutExecuted
  };
}

export async function recordAgreedSnapshot(
  db: Db,
  input: {
    service: ServiceName;
    customerId: string;
    helperId?: string | null;
    currency: string;
    agreedServiceMinor: number;
    productAmountMinor?: number;
    taskId?: string | null;
    bookingId?: string | null;
    purchaseId?: string | null;
    countryCode?: string | null;
    originCountryCode?: string | null;
    destinationCountryCode?: string | null;
  }
) {
  const keys = [
    input.taskId ? { taskId: input.taskId } : null,
    input.bookingId ? { bookingId: input.bookingId } : null,
    input.purchaseId ? { purchaseId: input.purchaseId } : null
  ].filter((item) => item != null);
  if (keys.length) {
    const existing = await db.bigieFinancialSnapshot.findFirst({ where: { OR: keys } });
    if (existing) return existing;
  }
  const currency = input.currency.trim().toLowerCase();
  const productAmountMinor = input.productAmountMinor ?? 0;
  const base = input.service === "BUY_AND_DELIVER" || input.service === "MERCHANT_PRODUCT" ? input.agreedServiceMinor : input.agreedServiceMinor;
  const policy = currencyMinorExponent(currency) == null ? null : await selectCommissionPolicy(db, { ...input, currency });
  const calculated = policy
    ? calculateCommission({
        serviceAmountMinor: base,
        basis: policy.basis,
        percentageBps: policy.percentageBps,
        fixedMinor: policy.fixedMinor,
        minimumMinor: policy.minimumMinor,
        maximumMinor: policy.maximumMinor
      })
    : null;
  if (calculated && calculated.ok === false) {
    throw new AppError("That delivery fee cannot be accepted with the current commission rule.", 409, calculated.code);
  }
  const available = calculated?.ok === true;
  const snapshot = await db.bigieFinancialSnapshot.create({
    data: {
      service: input.service,
      customerId: input.customerId,
      helperId: input.helperId ?? null,
      taskId: input.taskId ?? null,
      bookingId: input.bookingId ?? null,
      purchaseId: input.purchaseId ?? null,
      currency,
      customerDeliveryMinor: input.agreedServiceMinor,
      agreedServiceMinor: input.agreedServiceMinor,
      productAmountMinor,
      policyId: policy?.id ?? null,
      policyVersion: policy?.version ?? null,
      commissionMinor: available ? calculated.commissionMinor : null,
      grossEarningsMinor: available ? calculated.earningsMinor : null,
      providerFeeMinor: null,
      taxMinor: null,
      customerTotalMinor: input.agreedServiceMinor + productAmountMinor,
      commissionStatus: available ? "CALCULATED" : "UNAVAILABLE",
      estimate: true
    }
  });
  if (calculated?.ok === true && input.helperId) {
    await db.bigieEarning.create({
      data: {
        snapshotId: snapshot.id,
        helperId: input.helperId,
        customerId: input.customerId,
        currency,
        grossMinor: input.agreedServiceMinor,
        commissionMinor: calculated.commissionMinor,
        netMinor: calculated.earningsMinor,
        stage: "ESTIMATED",
        payoutAvailable: false,
        financiallySettled: false
      }
    });
  }
  return snapshot;
}

export async function markDeliveryCompleted(db: Db, taskId: string) {
  const snapshot = await db.bigieFinancialSnapshot.findUnique({ where: { taskId } });
  if (!snapshot) return null;
  const earning = await db.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } });
  if (!earning) return null;
  if (earning.stage !== "DELIVERY_COMPLETED" && earning.stage !== "PAYOUT_UNAVAILABLE") {
    await db.bigieEarning.update({
      where: { id: earning.id },
      data: { stage: "DELIVERY_COMPLETED", payoutAvailable: false, financiallySettled: false }
    });
  }
  const { reconcileSendDeliverCommission } = await import("./cash-delivery.service.js");
  return reconcileSendDeliverCommission(db, taskId);
}

export async function completeEarning(actorId: string, earningId: string) {
  const earning = await prisma.bigieEarning.findUnique({ where: { id: earningId } });
  if (!earning || (earning.helperId !== actorId && earning.customerId !== actorId)) {
    throw new AppError("Earning not found.", 404, "NOT_FOUND");
  }
  if (earning.stage === "ESTIMATED") {
    return prisma.bigieEarning.update({
      where: { id: earning.id },
      data: { stage: "DELIVERY_COMPLETED", payoutAvailable: false, financiallySettled: false }
    });
  }
  return earning;
}

export async function refuseSettlement(actorId: string, earningId: string) {
  const earning = await prisma.bigieEarning.findUnique({ where: { id: earningId } });
  if (!earning || (earning.helperId !== actorId && earning.customerId !== actorId)) {
    throw new AppError("Earning not found.", 404, "NOT_FOUND");
  }
  throw new AppError("An unpaid delivery cannot be marked financially settled.", 409, "FINANCIALLY_UNSETTLED");
}

export async function getSnapshotForActor(actorId: string, snapshotId: string) {
  const row = await prisma.bigieFinancialSnapshot.findUnique({ where: { id: snapshotId } });
  if (!row || (row.customerId !== actorId && row.helperId !== actorId)) throw new AppError("Snapshot not found.", 404, "NOT_FOUND");
  return { snapshot: presentSnapshot(row) };
}

export async function listOwnEarnings(helperId: string) {
  const rows = await prisma.bigieEarning.findMany({ where: { helperId }, orderBy: { createdAt: "desc" }, take: 50 });
  const { cashEarningsSummary } = await import("./cash-delivery.service.js");
  const summary = await cashEarningsSummary(helperId);
  return {
    summary,
    earnings: rows.map((row) => ({
      id: row.id,
      currency: row.currency,
      grossMinor: row.grossMinor,
      commissionMinor: row.commissionMinor,
      netMinor: row.netMinor,
      stage: row.stage,
      estimate: row.stage === "ESTIMATED",
      payoutAvailable: false,
      withdrawable: false,
      financiallySettled: false,
      providerReference: null,
      payoutExecuted
    }))
  };
}

export async function listSnapshotsForAdmin() {
  const rows = await prisma.bigieFinancialSnapshot.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return { snapshots: rows.map(presentSnapshot) };
}

export async function listEarningsForAdmin() {
  const rows = await prisma.bigieEarning.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return {
    earnings: rows.map((row) => ({
      id: row.id,
      currency: row.currency,
      grossMinor: row.grossMinor,
      netMinor: row.netMinor,
      commissionMinor: row.commissionMinor,
      stage: row.stage,
      obligationStatus: row.obligationStatus,
      outstandingMinor: row.outstandingMinor,
      financiallySettled: false,
      payoutAvailable: false,
      payoutExecuted,
      collectedRevenue: false
    }))
  };
}

export async function recordPayoutProvider(
  adminId: string,
  input: { countryCode: string; currency: string; providerCode: string; providerApproved?: boolean; operational?: boolean; note?: string }
) {
  const currency = currencyOf(input.currency);
  const row = await prisma.bigiePayoutProvider.upsert({
    where: {
      countryCode_currency_providerCode: {
        countryCode: input.countryCode.toUpperCase(),
        currency,
        providerCode: input.providerCode.trim().toUpperCase()
      }
    },
    create: {
      countryCode: input.countryCode.toUpperCase(),
      currency,
      providerCode: input.providerCode.trim().toUpperCase(),
      providerApproved: input.providerApproved ?? false,
      operational: input.operational ?? false,
      note: input.note,
      createdById: adminId
    },
    update: {
      providerApproved: input.providerApproved ?? false,
      operational: input.operational ?? false,
      note: input.note
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "bigie.payout.readiness",
      entity: "BigiePayoutProvider",
      entityId: row.id,
      metadata: { countryCode: row.countryCode, currency: row.currency, providerApproved: row.providerApproved, operational: row.operational, transferCreated: false }
    }
  });
  return presentPayout(row);
}

function presentPayout(row: { id: string; countryCode: string; currency: string; providerCode: string; providerApproved: boolean; operational: boolean; note: string | null }) {
  const ready = row.providerApproved && row.operational;
  return {
    id: row.id,
    countryCode: row.countryCode,
    currency: row.currency,
    providerCode: row.providerCode,
    providerApproved: row.providerApproved,
    operational: row.operational,
    note: row.note,
    payoutAvailable: ready,
    transferCreated: false,
    payoutExecuted
  };
}

export async function payoutReadiness(countryCode: string, currencyInput: string) {
  const currency = currencyOf(currencyInput);
  const rows = await prisma.bigiePayoutProvider.findMany({ where: { countryCode: countryCode.toUpperCase(), currency } });
  const ready = rows.find((row) => row.providerApproved && row.operational);
  return {
    countryCode: countryCode.toUpperCase(),
    currency,
    payoutAvailable: Boolean(ready),
    status: ready ? "READY" : "UNAVAILABLE",
    transferCreated: false,
    payoutExecuted,
    providers: rows.map(presentPayout)
  };
}

export async function listPayoutProvidersForAdmin() {
  const rows = await prisma.bigiePayoutProvider.findMany({ orderBy: { updatedAt: "desc" }, take: 100 });
  return { providers: rows.map(presentPayout), transferCreated: false };
}

export async function quoteOffers(
  offers: Array<{ id: string; amountCents: number; currency: string }>,
  countryCode?: string | null
) {
  const quotes = [];
  for (const offer of offers) {
    const quote = await quoteCommission({
      service: "SEND_AND_DELIVER",
      serviceAmountMinor: offer.amountCents,
      currency: offer.currency,
      countryCode: countryCode ?? undefined
    });
    quotes.push({ offerId: offer.id, ...quote });
  }
  return quotes;
}
