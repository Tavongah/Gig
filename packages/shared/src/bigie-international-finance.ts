import { currencyMinorExponent } from "./bigie-purchase.js";
import { calculateCommission, divideMinorHalfUp, percentageMinor } from "./bigie-finance.js";

/** Agreed international starting commission. Local policies stay unchanged. */
export const INTERNATIONAL_COMMISSION_BPS = 1500;
export const INTERNATIONAL_COMMISSION_MINIMUM_USD_MINOR = 50;
export const INTERNATIONAL_PLATFORM_FEE_BPS = 300;
export const INTERNATIONAL_PLATFORM_FEE_FIXED_USD_MINOR = 30;
export const INTERNATIONAL_MIN_WITHDRAWAL_USD_MINOR = 1000;
export const INTERNATIONAL_QUOTE_TTL_MS = 30 * 60 * 1000;
export const INTERNATIONAL_FX_CACHE_TTL_MS = 15 * 60 * 1000;

/** Stripe presentment currencies used by DUTS international checkout. */
export const STRIPE_PRESENTMENT_CURRENCIES = [
  "USD",
  "ZAR",
  "GBP",
  "EUR",
  "AUD",
  "CAD",
  "AED",
  "NGN",
  "KES",
  "INR",
  "CNY",
  "NZD"
] as const;

export function stripePresentmentSupported(currency: string): boolean {
  return (STRIPE_PRESENTMENT_CURRENCIES as readonly string[]).includes(currency.trim().toUpperCase());
}

/** Display a minor-unit amount with its actual currency code. Never relabel without conversion. */
export function formatCurrencyAmount(amountMinor: number, currency = "USD"): string {
  const code = currency.trim().toUpperCase() || "USD";
  const exponent = currencyMinorExponent(code) ?? 2;
  const negative = amountMinor < 0;
  const absolute = Math.abs(amountMinor);
  const scale = 10 ** exponent;
  const whole = Math.trunc(absolute / scale);
  const fraction = absolute % scale;
  const fractionText = exponent === 0 ? "" : `.${String(fraction).padStart(exponent, "0")}`;
  return `${negative ? "-" : ""}${code} ${whole}${fractionText}`;
}

export function convertMinorAmount(input: {
  amountMinor: number;
  fromCurrency: string;
  toCurrency: string;
  rate: number;
}): number {
  const from = input.fromCurrency.trim().toUpperCase();
  const to = input.toCurrency.trim().toUpperCase();
  if (from === to) return input.amountMinor;
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor < 0) throw new Error("INVALID_MINOR_AMOUNT");
  if (!Number.isFinite(input.rate) || input.rate <= 0) throw new Error("INVALID_FX_RATE");
  const fromExp = currencyMinorExponent(from);
  const toExp = currencyMinorExponent(to);
  if (fromExp == null || toExp == null) throw new Error("CURRENCY_UNAVAILABLE");
  const major = input.amountMinor / 10 ** fromExp;
  const converted = major * input.rate;
  const scaled = converted * 10 ** toExp;
  if (!Number.isFinite(scaled) || scaled < 0) throw new Error("MINOR_UNIT_OVERFLOW");
  return Math.round(scaled);
}

export type InternationalFinanceQuote =
  | {
      ok: true;
      customerTotalMinor: number;
      platformFeeMinor: number;
      serviceAmountMinor: number;
      commissionMinor: number;
      providerEarningsMinor: number;
      currency: string;
    }
  | { ok: false; code: "INVALID_POLICY" | "COMMISSION_EXCEEDS_SERVICE" | "UNPROFITABLE" | "CURRENCY_UNAVAILABLE" };

/**
 * Customer offer is the total payable amount.
 * Platform fee is taken from that total. Commission is taken from the remainder.
 * Provider earnings are what remains before withdrawal fees.
 */
export function quoteInternationalCustomerOffer(input: {
  customerTotalMinor: number;
  currency: string;
  commissionBps?: number;
  commissionMinimumMinor?: number;
  platformFeeBps?: number;
  platformFeeFixedMinor?: number;
  knownCostMinor?: number;
  minimumContributionMinor?: number;
}): InternationalFinanceQuote {
  const currency = input.currency.trim().toUpperCase();
  if (currencyMinorExponent(currency) == null) return { ok: false, code: "CURRENCY_UNAVAILABLE" };
  if (!Number.isSafeInteger(input.customerTotalMinor) || input.customerTotalMinor < 0) {
    return { ok: false, code: "INVALID_POLICY" };
  }
  const platformFeeBps = input.platformFeeBps ?? INTERNATIONAL_PLATFORM_FEE_BPS;
  const platformFixed = input.platformFeeFixedMinor ?? INTERNATIONAL_PLATFORM_FEE_FIXED_USD_MINOR;
  const commissionBps = input.commissionBps ?? INTERNATIONAL_COMMISSION_BPS;
  const commissionMinimum = input.commissionMinimumMinor ?? INTERNATIONAL_COMMISSION_MINIMUM_USD_MINOR;
  const platformFeeMinor = percentageMinor(input.customerTotalMinor, platformFeeBps) + platformFixed;
  if (platformFeeMinor >= input.customerTotalMinor) return { ok: false, code: "UNPROFITABLE" };
  const serviceAmountMinor = input.customerTotalMinor - platformFeeMinor;
  const commission = calculateCommission({
    serviceAmountMinor,
    basis: "PERCENTAGE_WITH_MINIMUM",
    percentageBps: commissionBps,
    fixedMinor: 0,
    minimumMinor: commissionMinimum
  });
  if (!commission.ok) return { ok: false, code: commission.code };
  const knownCost = input.knownCostMinor ?? 0;
  const contribution = input.minimumContributionMinor ?? 0;
  const dutsTake = platformFeeMinor + commission.commissionMinor;
  if (dutsTake < knownCost + contribution) return { ok: false, code: "UNPROFITABLE" };
  return {
    ok: true,
    customerTotalMinor: input.customerTotalMinor,
    platformFeeMinor,
    serviceAmountMinor,
    commissionMinor: commission.commissionMinor,
    providerEarningsMinor: commission.earningsMinor,
    currency
  };
}

/**
 * Provider counteroffer is the amount the provider wants to earn before withdrawal fees.
 * The customer sees the corresponding total payable amount.
 */
export function quoteInternationalProviderEarnings(input: {
  providerEarningsMinor: number;
  currency: string;
  commissionBps?: number;
  commissionMinimumMinor?: number;
  platformFeeBps?: number;
  platformFeeFixedMinor?: number;
}): InternationalFinanceQuote {
  const currency = input.currency.trim().toUpperCase();
  if (currencyMinorExponent(currency) == null) return { ok: false, code: "CURRENCY_UNAVAILABLE" };
  if (!Number.isSafeInteger(input.providerEarningsMinor) || input.providerEarningsMinor < 0) {
    return { ok: false, code: "INVALID_POLICY" };
  }
  const commissionBps = input.commissionBps ?? INTERNATIONAL_COMMISSION_BPS;
  const commissionMinimum = input.commissionMinimumMinor ?? INTERNATIONAL_COMMISSION_MINIMUM_USD_MINOR;
  const platformFeeBps = input.platformFeeBps ?? INTERNATIONAL_PLATFORM_FEE_BPS;
  const platformFixed = input.platformFeeFixedMinor ?? INTERNATIONAL_PLATFORM_FEE_FIXED_USD_MINOR;
  let low = input.providerEarningsMinor;
  let high = Math.max(input.providerEarningsMinor * 4, input.providerEarningsMinor + 10_000);
  let best: InternationalFinanceQuote | null = null;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const quote = quoteInternationalCustomerOffer({
      customerTotalMinor: mid,
      currency,
      commissionBps,
      commissionMinimumMinor: commissionMinimum,
      platformFeeBps,
      platformFeeFixedMinor: platformFixed
    });
    if (quote.ok && quote.providerEarningsMinor >= input.providerEarningsMinor) {
      best = quote;
      high = mid - 1;
    } else {
      low = mid + 1;
    }
  }
  return best ?? { ok: false, code: "UNPROFITABLE" };
}

export function quoteWithdrawal(input: {
  amountMinor: number;
  feeMinor: number;
  minimumMinor: number;
}): { ok: true; feeMinor: number; netMinor: number } | { ok: false; code: "BELOW_MINIMUM" | "FEE_EXCEEDS_AMOUNT" | "INVALID_AMOUNT" } {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) return { ok: false, code: "INVALID_AMOUNT" };
  if (!Number.isSafeInteger(input.feeMinor) || input.feeMinor < 0) return { ok: false, code: "INVALID_AMOUNT" };
  if (input.amountMinor < input.minimumMinor) return { ok: false, code: "BELOW_MINIMUM" };
  if (input.feeMinor >= input.amountMinor) return { ok: false, code: "FEE_EXCEEDS_AMOUNT" };
  return { ok: true, feeMinor: input.feeMinor, netMinor: input.amountMinor - input.feeMinor };
}

export function dutsManagedCustomerTotal(input: {
  fulfillmentCostMinor: number;
  contributionMarginBps: number;
  minimumContributionMinor: number;
}): number {
  const margin = Math.max(
    percentageMinor(input.fulfillmentCostMinor, input.contributionMarginBps),
    input.minimumContributionMinor
  );
  const total = input.fulfillmentCostMinor + margin;
  if (!Number.isSafeInteger(total)) throw new Error("MINOR_UNIT_OVERFLOW");
  return total;
}

export { divideMinorHalfUp };
