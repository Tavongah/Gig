import { INTERNATIONAL_MIN_WITHDRAWAL_USD_MINOR, quoteWithdrawal } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { convertAmount } from "./fx.service.js";

function manualPayoutsApproved(): boolean {
  return (process.env.BIGIE_MANUAL_PAYOUTS ?? "").trim() === "approved";
}

async function activePolicy() {
  return (
    (await prisma.bigieInternationalFinancePolicy.findFirst({ where: { status: "ACTIVE" }, orderBy: { updatedAt: "desc" } })) ?? {
      withdrawalFeeMinor: 0,
      withdrawalFeeCurrency: "USD",
      minimumWithdrawalUsdMinor: INTERNATIONAL_MIN_WITHDRAWAL_USD_MINOR
    }
  );
}

export async function listProviderEarnings(helperId: string) {
  const earnings = await prisma.bigieEarning.findMany({ where: { helperId }, orderBy: { createdAt: "desc" }, take: 100 });
  const pending = earnings.filter((row) => row.obligationStatus !== "SETTLED" && row.stage !== "DELIVERY_COMPLETED");
  const available = earnings.filter(
    (row) => row.stage === "DELIVERY_COMPLETED" && row.obligationStatus !== "DISPUTED" && row.obligationStatus !== "SETTLED" && row.financiallySettled === false
  );
  return {
    pending: pending.map(presentEarning),
    available: available.map(presentEarning),
    withdrawalsRestricted: !manualPayoutsApproved(),
    payoutExecuted: false
  };
}

function presentEarning(row: { id: string; currency: string; netMinor: number; stage: string; obligationStatus: string }) {
  return {
    id: row.id,
    currency: row.currency,
    netMinor: row.netMinor,
    stage: row.stage,
    obligationStatus: row.obligationStatus
  };
}

export async function savePayoutMethod(
  helperId: string,
  input: { kind: string; countryCode: string; currency: string; accountName: string; institution?: string; accountNumber?: string; mobileMoneyNumber?: string }
) {
  const kind = input.kind.trim().toUpperCase();
  if (kind !== "BANK" && kind !== "MOBILE_MONEY") throw new AppError("Choose a bank account or mobile money.", 422, "PAYOUT_METHOD_INVALID");
  if (/card|cvv|pin|password/i.test(`${input.accountNumber ?? ""} ${input.mobileMoneyNumber ?? ""}`)) {
    throw new AppError("Do not enter card credentials, security codes, PINs, or banking passwords.", 422, "PAYOUT_SECRET_REJECTED");
  }
  const accountLast4 = input.accountNumber ? input.accountNumber.replace(/\s+/g, "").slice(-4) : null;
  const method = await prisma.bigiePayoutMethod.create({
    data: {
      helperId,
      kind,
      countryCode: input.countryCode.trim().toUpperCase(),
      currency: input.currency.trim().toUpperCase(),
      accountName: input.accountName.trim(),
      institution: input.institution?.trim() || null,
      accountLast4,
      mobileMoneyNumber: input.mobileMoneyNumber?.trim() || null,
      verified: false
    }
  });
  return { method: presentMethod(method) };
}

function presentMethod(method: {
  id: string;
  kind: string;
  countryCode: string;
  currency: string;
  accountName: string;
  institution: string | null;
  accountLast4: string | null;
  mobileMoneyNumber: string | null;
  verified: boolean;
}) {
  return {
    id: method.id,
    kind: method.kind,
    countryCode: method.countryCode,
    currency: method.currency,
    accountName: method.accountName,
    institution: method.institution,
    accountLast4: method.accountLast4,
    mobileMoneyLast4: method.mobileMoneyNumber ? method.mobileMoneyNumber.slice(-4) : null,
    verified: method.verified
  };
}

export async function listPayoutMethods(helperId: string) {
  const methods = await prisma.bigiePayoutMethod.findMany({ where: { helperId }, orderBy: { createdAt: "desc" } });
  return { methods: methods.map(presentMethod) };
}

export async function previewWithdrawal(helperId: string, amountMinor: number, currency: string) {
  const policy = await activePolicy();
  const minimum =
    currency.toUpperCase() === "USD"
      ? policy.minimumWithdrawalUsdMinor
      : (await convertAmount(policy.minimumWithdrawalUsdMinor, "USD", currency)).amountMinor;
  const fee =
    policy.withdrawalFeeCurrency.toUpperCase() === currency.toUpperCase()
      ? policy.withdrawalFeeMinor
      : (await convertAmount(policy.withdrawalFeeMinor, policy.withdrawalFeeCurrency, currency)).amountMinor;
  const quote = quoteWithdrawal({ amountMinor, feeMinor: fee, minimumMinor: minimum });
  if (!quote.ok) throw new AppError("This withdrawal cannot be requested.", 422, quote.code);
  return { ...quote, currency: currency.toUpperCase(), helperId, withdrawalsRestricted: !manualPayoutsApproved() };
}

export async function requestWithdrawal(helperId: string, input: { payoutMethodId: string; amountMinor: number; currency: string }) {
  const method = await prisma.bigiePayoutMethod.findFirst({ where: { id: input.payoutMethodId, helperId } });
  if (!method) throw new AppError("Choose an approved payout method.", 404, "PAYOUT_METHOD_NOT_FOUND");
  const preview = await previewWithdrawal(helperId, input.amountMinor, input.currency);
  const available = await prisma.bigieEarning.aggregate({
    where: {
      helperId,
      currency: input.currency.toLowerCase(),
      stage: "DELIVERY_COMPLETED",
      obligationStatus: { notIn: ["DISPUTED", "SETTLED"] }
    },
    _sum: { netMinor: true }
  });
  const open = await prisma.bigieWithdrawalRequest.aggregate({
    where: { helperId, status: { in: ["REQUESTED", "APPROVED", "PROCESSING"] } },
    _sum: { amountMinor: true }
  });
  const withdrawable = (available._sum.netMinor ?? 0) - (open._sum.amountMinor ?? 0);
  if (input.amountMinor > withdrawable) throw new AppError("That amount is not available for withdrawal.", 409, "INSUFFICIENT_AVAILABLE");
  const created = await prisma.bigieWithdrawalRequest.create({
    data: {
      helperId,
      payoutMethodId: method.id,
      amountMinor: input.amountMinor,
      feeMinor: preview.feeMinor,
      netMinor: preview.netMinor,
      currency: input.currency.toUpperCase(),
      status: "REQUESTED"
    }
  });
  return { withdrawal: created, withdrawalsRestricted: !manualPayoutsApproved() };
}

export async function listOwnWithdrawals(helperId: string) {
  const withdrawals = await prisma.bigieWithdrawalRequest.findMany({ where: { helperId }, orderBy: { createdAt: "desc" } });
  return { withdrawals, withdrawalsRestricted: !manualPayoutsApproved() };
}

export async function listWithdrawalsForAdmin() {
  const withdrawals = await prisma.bigieWithdrawalRequest.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return { withdrawals, withdrawalsRestricted: !manualPayoutsApproved(), manualPayoutsApproved: manualPayoutsApproved() };
}

export async function reviewWithdrawal(adminId: string, withdrawalId: string, action: "APPROVE" | "REJECT", reason?: string) {
  const row = await prisma.bigieWithdrawalRequest.findUnique({ where: { id: withdrawalId } });
  if (!row) throw new AppError("Withdrawal not found.", 404, "NOT_FOUND");
  if (row.status !== "REQUESTED") throw new AppError("This withdrawal cannot be reviewed.", 409, "INVALID_STATUS");
  const updated = await prisma.bigieWithdrawalRequest.update({
    where: { id: withdrawalId },
    data: {
      status: action === "APPROVE" ? "APPROVED" : "REJECTED",
      reviewedById: adminId,
      reviewedAt: new Date(),
      failureReason: action === "REJECT" ? reason ?? "Rejected" : null
    }
  });
  return { withdrawal: updated };
}

export async function recordManualPayout(adminId: string, withdrawalId: string, paymentReference: string) {
  if (!manualPayoutsApproved()) {
    throw new AppError("Manual withdrawals stay restricted until the settlement arrangement is approved.", 409, "PAYOUT_RESTRICTED");
  }
  const row = await prisma.bigieWithdrawalRequest.findUnique({ where: { id: withdrawalId } });
  if (!row || row.status !== "APPROVED") throw new AppError("Approve the withdrawal before recording payment.", 409, "INVALID_STATUS");
  const updated = await prisma.bigieWithdrawalRequest.update({
    where: { id: withdrawalId },
    data: { status: "PROCESSING", paymentReference: paymentReference.trim(), reviewedById: adminId }
  });
  return { withdrawal: updated };
}

export async function confirmManualPayout(adminId: string, withdrawalId: string, success: boolean, failureReason?: string) {
  if (!manualPayoutsApproved()) {
    throw new AppError("Manual withdrawals stay restricted until the settlement arrangement is approved.", 409, "PAYOUT_RESTRICTED");
  }
  const row = await prisma.bigieWithdrawalRequest.findUnique({ where: { id: withdrawalId } });
  if (!row || (row.status !== "PROCESSING" && row.status !== "APPROVED")) {
    throw new AppError("This withdrawal cannot be confirmed.", 409, "INVALID_STATUS");
  }
  const updated = await prisma.bigieWithdrawalRequest.update({
    where: { id: withdrawalId },
    data: {
      status: success ? "PAID" : "FAILED",
      processedAt: new Date(),
      reviewedById: adminId,
      failureReason: success ? null : failureReason ?? "Payment failed"
    }
  });
  return { withdrawal: updated };
}

export async function adminPayoutMethod(withdrawalId: string) {
  const row = await prisma.bigieWithdrawalRequest.findUnique({ where: { id: withdrawalId } });
  if (!row) throw new AppError("Withdrawal not found.", 404, "NOT_FOUND");
  const method = await prisma.bigiePayoutMethod.findUnique({ where: { id: row.payoutMethodId } });
  if (!method) throw new AppError("Payout method not found.", 404, "NOT_FOUND");
  return {
    method: {
      ...presentMethod(method),
      mobileMoneyNumber: method.mobileMoneyNumber
    }
  };
}
