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
