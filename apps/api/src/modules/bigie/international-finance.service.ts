import {
  INTERNATIONAL_QUOTE_TTL_MS,
  convertMinorAmount,
  dutsManagedCustomerTotal,
  quoteInternationalCustomerOffer,
  quoteInternationalProviderEarnings
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { convertAmount, getExchangeRate } from "./fx.service.js";

async function activePolicy() {
  const policy = await prisma.bigieInternationalFinancePolicy.findFirst({
    where: { status: "ACTIVE" },
    orderBy: { updatedAt: "desc" }
  });
  return (
    policy ?? {
      commissionBps: 1500,
      commissionMinimumUsdMinor: 50,
      platformFeeBps: 300,
      platformFeeFixedUsdMinor: 30,
      withdrawalFeeMinor: 0,
      withdrawalFeeCurrency: "USD",
      minimumWithdrawalUsdMinor: 1000,
      contributionMarginBps: 1500,
      minimumContributionUsdMinor: 50
    }
  );
}

async function usdMinorToCurrency(usdMinor: number, currency: string) {
  if (currency === "USD") return usdMinor;
  const converted = await convertAmount(usdMinor, "USD", currency);
  return converted.amountMinor;
}

export async function quoteInternationalOffer(input: {
  customerTotalMinor: number;
  customerCurrency: string;
  providerCurrency: string;
}) {
  const policy = await activePolicy();
  const customerCurrency = input.customerCurrency.trim().toUpperCase();
  const providerCurrency = input.providerCurrency.trim().toUpperCase();
  const commissionMinimumMinor = await usdMinorToCurrency(policy.commissionMinimumUsdMinor, customerCurrency);
  const platformFeeFixedMinor = await usdMinorToCurrency(policy.platformFeeFixedUsdMinor, customerCurrency);
  const quote = quoteInternationalCustomerOffer({
    customerTotalMinor: input.customerTotalMinor,
    currency: customerCurrency,
    commissionBps: policy.commissionBps,
    commissionMinimumMinor,
    platformFeeBps: policy.platformFeeBps,
    platformFeeFixedMinor
  });
  if (!quote.ok) throw new AppError("This international price cannot be quoted.", 422, quote.code);
  const earnings = await convertAmount(quote.providerEarningsMinor, customerCurrency, providerCurrency);
  const quotedAt = new Date();
  return {
    ...quote,
    providerCurrency,
    providerEarningsMinor: earnings.amountMinor,
    providerEarningsCurrency: providerCurrency,
    fxRate: earnings.rate,
    fxSource: earnings.source,
    quotedAt: quotedAt.toISOString(),
    expiresAt: new Date(quotedAt.getTime() + INTERNATIONAL_QUOTE_TTL_MS).toISOString(),
    localPricingUnchanged: true
  };
}

export async function quoteInternationalCounteroffer(input: {
  providerEarningsMinor: number;
  providerCurrency: string;
  customerCurrency: string;
}) {
  const policy = await activePolicy();
  const providerCurrency = input.providerCurrency.trim().toUpperCase();
  const customerCurrency = input.customerCurrency.trim().toUpperCase();
  const earningsInCustomer = await convertAmount(input.providerEarningsMinor, providerCurrency, customerCurrency);
  const commissionMinimumMinor = await usdMinorToCurrency(policy.commissionMinimumUsdMinor, customerCurrency);
  const platformFeeFixedMinor = await usdMinorToCurrency(policy.platformFeeFixedUsdMinor, customerCurrency);
  const quote = quoteInternationalProviderEarnings({
    providerEarningsMinor: earningsInCustomer.amountMinor,
    currency: customerCurrency,
    commissionBps: policy.commissionBps,
    commissionMinimumMinor,
    platformFeeBps: policy.platformFeeBps,
    platformFeeFixedMinor
  });
  if (!quote.ok) throw new AppError("This counteroffer cannot be quoted.", 422, quote.code);
  const quotedAt = new Date();
  return {
    ...quote,
    customerCurrency,
    providerEarningsMinor: input.providerEarningsMinor,
    providerCurrency,
    fxRate: earningsInCustomer.rate,
    quotedAt: quotedAt.toISOString(),
    expiresAt: new Date(quotedAt.getTime() + INTERNATIONAL_QUOTE_TTL_MS).toISOString()
  };
}

export async function quoteInternationalOffers(
  offers: Array<{ id: string; amountCents: number; currency: string }>,
  customerCurrency?: string | null,
  providerCurrency?: string | null
) {
  const quotes = [];
  for (const offer of offers) {
    const quoted = await quoteInternationalOffer({
      customerTotalMinor: offer.amountCents,
      customerCurrency: (offer.currency || customerCurrency || "USD").toUpperCase(),
      providerCurrency: (providerCurrency || offer.currency || customerCurrency || "USD").toUpperCase()
    });
    quotes.push({
      offerId: offer.id,
      available: true,
      commissionMinor: quoted.commissionMinor,
      platformFeeMinor: quoted.platformFeeMinor,
      earningsMinor: quoted.providerEarningsMinor,
      customerTotalMinor: quoted.customerTotalMinor,
      currency: quoted.currency,
      providerCurrency: quoted.providerCurrency,
      payoutAvailable: false,
      estimate: true,
      withdrawable: false
    });
  }
  return quotes;
}

export async function listInternationalChargesForAdmin() {
  const charges = await prisma.bigieCardCharge.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      task: {
        select: {
          paymentCurrency: true,
          earningsCurrency: true,
          confirmedPriceCents: true,
          customerOfferCents: true,
          acceptedHelperId: true,
          deliveryScope: true,
          lockedFxRate: true,
          lockedCustomerTotalMinor: true,
          lockedProviderEarningsMinor: true
        }
      }
    }
  });
  const rows = [];
  for (const charge of charges) {
    const originalCurrency = charge.currency.toUpperCase();
    const customerCurrency = (charge.task.paymentCurrency ?? originalCurrency).toUpperCase();
    const providerCurrency = (charge.task.earningsCurrency ?? customerCurrency).toUpperCase();
    const snapshot = await prisma.bigieFinancialSnapshot.findUnique({ where: { taskId: charge.taskId } });
    const earning = snapshot ? await prisma.bigieEarning.findUnique({ where: { snapshotId: snapshot.id } }) : null;
    let convertedAmountMinor = charge.task.lockedCustomerTotalMinor ?? charge.amountMinor;
    let convertedCurrency = customerCurrency;
    let fxRate = charge.task.lockedFxRate != null ? Number(charge.task.lockedFxRate) : 1;
    if (charge.task.lockedCustomerTotalMinor == null && customerCurrency !== originalCurrency) {
      const converted = await convertAmount(charge.amountMinor, originalCurrency, customerCurrency);
      convertedAmountMinor = converted.amountMinor;
      convertedCurrency = customerCurrency;
      fxRate = converted.rate;
    } else if (charge.task.lockedCustomerTotalMinor == null) {
      convertedAmountMinor = charge.amountMinor;
      convertedCurrency = originalCurrency;
    }
    rows.push({
      id: charge.id,
      taskId: charge.taskId,
      purpose: charge.purpose,
      status: charge.status,
      originalAmountMinor: charge.amountMinor,
      originalCurrency,
      customerCurrency,
      convertedAmountMinor,
      convertedCurrency,
      fxRate,
      commissionMinor: snapshot?.commissionMinor ?? earning?.commissionMinor ?? null,
      platformFeeMinor: snapshot ? Math.max(0, snapshot.customerTotalMinor - snapshot.agreedServiceMinor) : null,
      providerEarningsMinor: charge.task.lockedProviderEarningsMinor ?? earning?.netMinor ?? snapshot?.grossEarningsMinor ?? null,
      providerCurrency: (earning?.currency ?? snapshot?.currency ?? providerCurrency).toUpperCase(),
      refundedMinor: charge.refundedMinor,
      stripeFeeMinor: snapshot?.providerFeeMinor ?? null,
      snapshotLocked: Boolean(snapshot)
    });
  }
  return { charges: rows };
}

export async function quoteDutsManagedPrice(fulfillmentCostMinor: number, currency: string) {
  const policy = await activePolicy();
  const minimumContributionMinor = await usdMinorToCurrency(policy.minimumContributionUsdMinor, currency);
  return {
    customerTotalMinor: dutsManagedCustomerTotal({
      fulfillmentCostMinor,
      contributionMarginBps: policy.contributionMarginBps,
      minimumContributionMinor
    }),
    currency: currency.toUpperCase(),
    fulfillmentCostMinor
  };
}

export async function internationalFinancePolicyView() {
  return activePolicy();
}

export { getExchangeRate, convertMinorAmount };
