import { z } from "zod";

/**
 * ISO 4217 minor-unit exponents for currencies this phase can record.
 * An unknown currency is rejected. Two decimal places are not assumed.
 */
const CURRENCY_MINOR_EXPONENTS: Record<string, number> = {
  usd: 2,
  zwg: 2,
  zwl: 2,
  zar: 2,
  eur: 2,
  gbp: 2,
  bwp: 2,
  jpy: 0,
  kwd: 3
};

export function currencyMinorExponent(currency: string): number | null {
  const code = currency.trim().toLowerCase();
  const exponent = CURRENCY_MINOR_EXPONENTS[code];
  return exponent === undefined ? null : exponent;
}

export function addMinor(left: number, right: number): number {
  if (!Number.isSafeInteger(left) || !Number.isSafeInteger(right)) {
    throw new Error("MINOR_UNIT_REQUIRED");
  }
  const sum = left + right;
  if (!Number.isSafeInteger(sum)) throw new Error("MINOR_UNIT_OVERFLOW");
  return sum;
}

export function formatMinorUnits(amountMinor: number, exponent: number): string {
  if (!Number.isSafeInteger(amountMinor) || !Number.isSafeInteger(exponent) || exponent < 0 || exponent > 6) {
    throw new Error("INVALID_MINOR_AMOUNT");
  }
  const negative = amountMinor < 0;
  const absolute = Math.abs(amountMinor);
  const scale = 10 ** exponent;
  const whole = Math.trunc(absolute / scale);
  const fraction = absolute % scale;
  const fractionText = exponent === 0 ? "" : `.${String(fraction).padStart(exponent, "0")}`;
  return `${negative ? "-" : ""}${whole}${fractionText}`;
}

/**
 * This phase does not create a Stripe charge. A test key and an explicit
 * network flag still do not permit a charge. A live key never does.
 */
export function bigieStripeChargePermitted(input?: {
  key?: string | null;
  network?: string | null;
  charges?: string | null;
}): boolean {
  if (!input?.key?.trim().startsWith("sk_test_")) return false;
  return input.network === "test" && input.charges === "enabled";
}

export function classifyStripeKey(key: string | undefined | null): "live" | "test" | "unconfigured" {
  const trimmed = key?.trim() ?? "";
  if (trimmed.startsWith("sk_live_")) return "live";
  if (trimmed.startsWith("sk_test_")) return "test";
  return "unconfigured";
}

const idempotencyKey = z
  .string()
  .trim()
  .min(8)
  .max(80)
  .regex(/^[A-Za-z0-9_-]+$/, "Use a simple idempotency key.");

export const bigiePurchaseCreateSchema = z
  .object({
    taskId: z.string().uuid(),
    productDescription: z.string().trim().min(3).max(500),
    quantity: z.number().int().min(1).max(99),
    shopName: z.string().trim().min(2).max(160).nullable().optional(),
    referenceNote: z.string().trim().max(240).nullable().optional(),
    evidenceObjectKey: z.string().trim().min(8).max(200).nullable().optional(),
    estimatedProductAmountMinor: z.number().int().min(0).max(100_000_000),
    currency: z.string().trim().length(3)
  })
  .strict();

export const bigiePurchaseAvailabilitySchema = z
  .object({
    availableQuantity: z.number().int().min(0).max(99),
    actualProductAmountMinor: z.number().int().min(0).max(100_000_000),
    expectedDeliveryAmountMinor: z.number().int().min(0).max(100_000_000),
    shopName: z.string().trim().min(2).max(160),
    differenceNote: z.string().trim().max(500).nullable().optional()
  })
  .strict();

export const bigiePurchaseApproveSchema = z
  .object({
    quoteId: z.string().uuid()
  })
  .strict();

export const bigiePurchaseReceiptSchema = z
  .object({
    note: z.string().trim().min(2).max(500)
  })
  .strict();

export const bigieAuthorizationCreateSchema = z
  .object({
    bookingId: z.string().uuid().optional(),
    purchaseId: z.string().uuid().optional(),
    component: z.enum(["PRODUCT", "DELIVERY"]),
    idempotencyKey
  })
  .strict()
  .superRefine((value, ctx) => {
    const targets = Number(Boolean(value.bookingId)) + Number(Boolean(value.purchaseId));
    if (targets !== 1) {
      ctx.addIssue({ code: "custom", message: "Choose one booking or one purchase." });
    }
    if (value.component === "DELIVERY" && !value.bookingId) {
      ctx.addIssue({ code: "custom", path: ["bookingId"], message: "A delivery authorization belongs to a booking." });
    }
    if (value.component === "PRODUCT" && !value.purchaseId) {
      ctx.addIssue({ code: "custom", path: ["purchaseId"], message: "A product authorization belongs to a purchase." });
    }
  });

export type BigiePurchaseCreateInput = z.infer<typeof bigiePurchaseCreateSchema>;
export type BigiePurchaseAvailabilityInput = z.infer<typeof bigiePurchaseAvailabilitySchema>;
export type BigieAuthorizationCreateInput = z.infer<typeof bigieAuthorizationCreateSchema>;
