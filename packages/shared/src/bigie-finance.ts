import { z } from "zod";
import { currencyMinorExponent } from "./bigie-purchase.js";

export const BIGIE_COMMISSION_SERVICES = [
  "MARKETPLACE_DELIVERY",
  "SEND_AND_DELIVER",
  "DOMESTIC_PUBLISHED_TRIP",
  "INTERNATIONAL_PUBLISHED_TRIP",
  "BUY_AND_DELIVER",
  "MERCHANT_PRODUCT"
] as const;

export const BIGIE_COMMISSION_BASES = ["PERCENTAGE", "FIXED", "PERCENTAGE_WITH_MINIMUM"] as const;

const serviceSchema = z.enum(BIGIE_COMMISSION_SERVICES);
const basisSchema = z.enum(BIGIE_COMMISSION_BASES);
const countryCode = z.string().trim().length(2);

/** Half-up division of a non-negative integer. The divisor must be positive. */
export function divideMinorHalfUp(numerator: number, divisor: number): number {
  if (!Number.isSafeInteger(numerator) || numerator < 0 || !Number.isSafeInteger(divisor) || divisor <= 0) {
    throw new Error("INVALID_MINOR_AMOUNT");
  }
  const sum = numerator + Math.floor(divisor / 2);
  if (!Number.isSafeInteger(sum)) throw new Error("MINOR_UNIT_OVERFLOW");
  return Math.floor(sum / divisor);
}

/** Percentage of a minor-unit amount. 10000 basis points is 100 percent. */
export function percentageMinor(amountMinor: number, percentageBps: number): number {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) throw new Error("INVALID_MINOR_AMOUNT");
  if (!Number.isSafeInteger(percentageBps) || percentageBps < 0 || percentageBps > 10_000) {
    throw new Error("INVALID_POLICY");
  }
  const product = amountMinor * percentageBps;
  if (!Number.isSafeInteger(product)) throw new Error("MINOR_UNIT_OVERFLOW");
  return divideMinorHalfUp(product, 10_000);
}

export type CommissionCalculation =
  | { ok: true; commissionMinor: number; earningsMinor: number }
  | { ok: false; code: "INVALID_POLICY" | "COMMISSION_EXCEEDS_SERVICE" };

export function calculateCommission(input: {
  serviceAmountMinor: number;
  basis: (typeof BIGIE_COMMISSION_BASES)[number];
  percentageBps: number;
  fixedMinor: number;
  minimumMinor?: number | null;
  maximumMinor?: number | null;
}): CommissionCalculation {
  const { serviceAmountMinor, basis, percentageBps, fixedMinor } = input;
  if (!Number.isSafeInteger(serviceAmountMinor) || serviceAmountMinor < 0) return { ok: false, code: "INVALID_POLICY" };
  if (!Number.isSafeInteger(percentageBps) || percentageBps < 0 || percentageBps > 10_000) return { ok: false, code: "INVALID_POLICY" };
  if (!Number.isSafeInteger(fixedMinor) || fixedMinor < 0) return { ok: false, code: "INVALID_POLICY" };
  const minimum = input.minimumMinor ?? null;
  const maximum = input.maximumMinor ?? null;
  if (minimum != null && (!Number.isSafeInteger(minimum) || minimum < 0)) return { ok: false, code: "INVALID_POLICY" };
  if (maximum != null && (!Number.isSafeInteger(maximum) || maximum < 0)) return { ok: false, code: "INVALID_POLICY" };
  if (minimum != null && maximum != null && maximum < minimum) return { ok: false, code: "INVALID_POLICY" };

  let commission = 0;
  if (basis === "PERCENTAGE") commission = percentageMinor(serviceAmountMinor, percentageBps);
  else if (basis === "FIXED") commission = fixedMinor;
  else {
    if (minimum == null) return { ok: false, code: "INVALID_POLICY" };
    commission = Math.max(percentageMinor(serviceAmountMinor, percentageBps), minimum);
  }
  if (maximum != null) commission = Math.min(commission, maximum);
  if (commission > serviceAmountMinor || commission < 0) return { ok: false, code: "COMMISSION_EXCEEDS_SERVICE" };
  return { ok: true, commissionMinor: commission, earningsMinor: serviceAmountMinor - commission };
}

const moneyField = z.number().int().nonnegative().max(100_000_000_000);

export const bigieCommissionPolicySchema = z
  .object({
    service: serviceSchema,
    basis: basisSchema,
    countryCode: countryCode.optional(),
    originCountryCode: countryCode.optional(),
    destinationCountryCode: countryCode.optional(),
    currency: z.string().trim().min(3).max(3),
    percentageBps: z.number().int().min(0).max(10_000).default(0),
    fixedMinor: moneyField.default(0),
    minimumMinor: moneyField.nullable().optional(),
    maximumMinor: moneyField.nullable().optional(),
    version: z.number().int().positive().max(10_000),
    effectiveFrom: z.string().datetime()
  })
  .strict()
  .superRefine((input, context) => {
    if (currencyMinorExponent(input.currency) == null) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "CURRENCY_UNAVAILABLE", path: ["currency"] });
    }
    if (input.originCountryCode && !input.destinationCountryCode) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "ROUTE_INCOMPLETE", path: ["destinationCountryCode"] });
    }
    if (input.destinationCountryCode && !input.originCountryCode) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "ROUTE_INCOMPLETE", path: ["originCountryCode"] });
    }
    if (
      input.originCountryCode &&
      input.destinationCountryCode &&
      input.originCountryCode.toUpperCase() === input.destinationCountryCode.toUpperCase()
    ) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "LOCAL_NOT_A_ROUTE", path: ["destinationCountryCode"] });
    }
    if (input.minimumMinor != null && input.maximumMinor != null && input.maximumMinor < input.minimumMinor) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "MAXIMUM_BELOW_MINIMUM", path: ["maximumMinor"] });
    }
    if (input.basis === "PERCENTAGE_WITH_MINIMUM" && input.minimumMinor == null) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "MINIMUM_REQUIRED", path: ["minimumMinor"] });
    }
  });

export const bigieCommissionQuoteSchema = z
  .object({
    service: serviceSchema,
    serviceAmountMinor: moneyField,
    currency: z.string().trim().min(3).max(3),
    countryCode: countryCode.optional(),
    originCountryCode: countryCode.optional(),
    destinationCountryCode: countryCode.optional()
  })
  .strict();

export const bigiePayoutProviderSchema = z
  .object({
    countryCode: countryCode,
    currency: z.string().trim().min(3).max(3),
    providerCode: z.string().trim().min(2).max(40),
    providerApproved: z.boolean().default(false),
    operational: z.boolean().default(false),
    note: z.string().trim().max(280).optional()
  })
  .strict()
  .superRefine((input, context) => {
    if (currencyMinorExponent(input.currency) == null) {
      context.addIssue({ code: z.ZodIssueCode.custom, message: "CURRENCY_UNAVAILABLE", path: ["currency"] });
    }
  });

export type BigieCommissionPolicyInput = z.infer<typeof bigieCommissionPolicySchema>;
export type BigieCommissionQuoteInput = z.infer<typeof bigieCommissionQuoteSchema>;
