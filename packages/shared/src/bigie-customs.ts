/**
 * Manual customs assistance for international deliveries.
 * DUTS records and tracks charges here. Money moves outside the app.
 * Nothing here calculates duty, applies an allowance, or touches delivery earnings.
 */
import { z } from "zod";
import { cleanPlaceText, splitZimbabweAddress } from "./zimbabwe-address.js";

export const CUSTOMS_NOTICE =
  "International packages may be subject to customs duties and taxes. These charges are not included in the delivery fee and are the customer's responsibility. DUTS will assist you if additional customs charges arise.";

export const CUSTOMS_DECLARATION_CONFIRMATION =
  "I confirm this information is accurate and the package contains no prohibited goods.";

export const CUSTOMS_INSPECTION_COPY =
  "Review and inspect the contents before you collect. You can refuse a package that does not match or looks unsafe.";

export const CUSTOMS_NO_SELF_FUNDING_COPY = "You never have to pay customs with your own money.";

/** Two-decimal currencies only, so one minor unit is always a hundredth. ZWG is ZiG. */
export const CUSTOMS_CURRENCIES = ["USD", "ZAR", "GBP", "ZWG", "EUR", "BWP", "ZMW", "MZN", "KES", "AED", "CAD", "AUD", "CNY"] as const;
export type CustomsCurrency = (typeof CUSTOMS_CURRENCIES)[number];

export const CUSTOMS_MAX_MINOR = 2_000_000_000;

export function customsCurrencyLabel(code: string): string {
  return code.toUpperCase() === "ZWG" ? "ZiG" : code.toUpperCase();
}

export function normalizeCustomsCurrency(value: unknown): CustomsCurrency | null {
  if (typeof value !== "string") return null;
  const raw = value.trim().toUpperCase();
  const code = raw === "ZIG" ? "ZWG" : raw;
  return (CUSTOMS_CURRENCIES as readonly string[]).includes(code) ? (code as CustomsCurrency) : null;
}

export const customsCurrencySchema = z
  .string()
  .trim()
  .transform((value, ctx) => {
    const code = normalizeCustomsCurrency(value);
    if (!code) {
      ctx.addIssue({ code: "custom", message: "Choose a supported currency." });
      return z.NEVER;
    }
    return code;
  });

const customsAmountSchema = z.number().int().positive().max(CUSTOMS_MAX_MINOR);

export function parseCustomsAmount(value: string): number | null {
  const text = value.trim().replace(/,/g, "");
  const match = /^(\d{1,8})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) return null;
  const minor = Number(match[1]) * 100 + Number(`${match[2] ?? ""}00`.slice(0, 2));
  return minor > 0 && minor <= CUSTOMS_MAX_MINOR ? minor : null;
}

export function customsAmountInput(minor: number): string {
  return `${Math.trunc(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}

export function formatCustomsAmount(minor: number, currency: string): string {
  return `${customsCurrencyLabel(currency)} ${customsAmountInput(minor)}`;
}

export function parseKilogramsToGrams(value: string): number | null {
  const text = value.trim();
  if (!/^\d{1,4}(\.\d{1,3})?$/.test(text)) return null;
  const grams = Math.round(Number(text) * 1000);
  return grams > 0 && grams <= 2_000_000 ? grams : null;
}

export const CUSTOMS_REQUEST_KINDS = ["FUNDS_NEEDED", "ALREADY_PAID"] as const;
export type CustomsRequestKind = (typeof CUSTOMS_REQUEST_KINDS)[number];

export const CUSTOMS_KIND_LABELS: Record<CustomsRequestKind, string> = {
  FUNDS_NEEDED: "I need money to pay customs.",
  ALREADY_PAID: "I have already paid customs."
};

export const CUSTOMS_STATUSES = [
  "PENDING_REVIEW",
  "INFO_REQUIRED",
  "AWAITING_CUSTOMER",
  "APPROVED",
  "FUNDS_SENT",
  "REIMBURSED",
  "REJECTED",
  "RESOLVED"
] as const;
export type CustomsStatus = (typeof CUSTOMS_STATUSES)[number];

export const CUSTOMS_STATUS_LABELS: Record<CustomsStatus, string> = {
  PENDING_REVIEW: "Pending review",
  INFO_REQUIRED: "Additional information required",
  AWAITING_CUSTOMER: "Awaiting customer confirmation",
  APPROVED: "Approved",
  FUNDS_SENT: "Funds sent",
  REIMBURSED: "Reimbursed",
  REJECTED: "Rejected",
  RESOLVED: "Resolved"
};

export const CUSTOMS_CLOSED_STATUSES: CustomsStatus[] = ["REJECTED", "RESOLVED"];

export const CUSTOMS_RESOLUTIONS = ["CLEARED", "CUSTOMER_REFUSED", "CANNOT_CLEAR", "RETURNED_TO_SENDER", "OTHER"] as const;
export type CustomsResolution = (typeof CUSTOMS_RESOLUTIONS)[number];

export const CUSTOMS_RESOLUTION_LABELS: Record<CustomsResolution, string> = {
  CLEARED: "Cleared through customs",
  CUSTOMER_REFUSED: "Customer refused to pay",
  CANNOT_CLEAR: "Goods cannot be cleared",
  RETURNED_TO_SENDER: "Returned to sender",
  OTHER: "Other lawful resolution"
};

/** How an administrator confirmed that customs released the goods. A payment receipt alone is not one of these. */
export const CUSTOMS_CLEARANCE_BASES = ["CLEARANCE_DOCUMENT", "CUSTOMS_AUTHORITY", "BIGIE_CONFIRMED_RELEASE"] as const;
export type CustomsClearanceBasis = (typeof CUSTOMS_CLEARANCE_BASES)[number];

export const CUSTOMS_CLEARANCE_BASIS_LABELS: Record<CustomsClearanceBasis, string> = {
  CLEARANCE_DOCUMENT: "Verified customs release document",
  CUSTOMS_AUTHORITY: "Confirmed with the customs authority or clearing agent",
  BIGIE_CONFIRMED_RELEASE: "The Bigie confirmed the goods were released"
};

export const CUSTOMS_DECLARATION_UPDATE_COPY =
  "A full customs declaration is required for international deliveries. Update the DUTS app, or use the DUTS website, and submit the request again.";

/** True when every mandatory declaration field is present. */
export function customsDeclarationComplete(task: {
  description?: string | null;
  declaredValueCents?: number | null;
  declaredCurrency?: string | null;
  declaredItemQuantity?: number | null;
  approxWeightGrams?: number | null;
  crossBorderAcknowledged?: boolean | null;
}): boolean {
  return Boolean(
    task.description?.trim() &&
      task.declaredValueCents != null &&
      normalizeCustomsCurrency(task.declaredCurrency) &&
      (task.declaredItemQuantity ?? 0) > 0 &&
      (task.approxWeightGrams ?? 0) > 0 &&
      task.crossBorderAcknowledged === true
  );
}

export const CUSTOMS_DOCUMENT_KINDS = ["ASSESSMENT", "RECEIPT", "SUPPORTING", "PAYMENT_PROOF", "PACKAGE_PHOTO", "PACKAGE_DOCUMENT"] as const;
export type CustomsDocumentKind = (typeof CUSTOMS_DOCUMENT_KINDS)[number];

export const CUSTOMS_DOCUMENT_LABELS: Record<CustomsDocumentKind, string> = {
  ASSESSMENT: "Customs assessment",
  RECEIPT: "Official receipt",
  SUPPORTING: "Supporting document",
  PAYMENT_PROOF: "Payment proof",
  PACKAGE_PHOTO: "Package photo",
  PACKAGE_DOCUMENT: "Package document"
};

/** Evidence that must be verified before approval. */
export function customsEvidenceKinds(kind: string): CustomsDocumentKind[] {
  return kind === "ALREADY_PAID" ? ["RECEIPT"] : ["ASSESSMENT", "RECEIPT"];
}

const idempotencyKey = z.string().trim().min(8).max(80).regex(/^[A-Za-z0-9_-]+$/);
const fileFields = {
  file: z.string().min(1).max(7_200_000),
  claimedType: z.string().trim().max(80).optional()
};
const message = z.string().trim().min(2).max(500);

export const customsRequestCreateSchema = z
  .object({
    idempotencyKey,
    kind: z.enum(CUSTOMS_REQUEST_KINDS),
    amountMinor: customsAmountSchema,
    currency: customsCurrencySchema,
    details: z.string().trim().max(1000).optional(),
    evidence: z.object(fileFields).strict().optional()
  })
  .strict();

export const customsDocumentUploadSchema = z
  .object({ kind: z.enum(["ASSESSMENT", "RECEIPT", "SUPPORTING"]), ...fileFields })
  .strict();

export const customsAdminDocumentSchema = z
  .object({ kind: z.enum(["ASSESSMENT", "RECEIPT", "SUPPORTING", "PAYMENT_PROOF"]), ...fileFields })
  .strict();

export const packageDocumentUploadSchema = z
  .object({ kind: z.enum(["PACKAGE_PHOTO", "PACKAGE_DOCUMENT"]), ...fileFields })
  .strict();

export const customsReplySchema = z.object({ message }).strict();

export const customsCustomerResponseSchema = z
  .object({ decision: z.enum(["CONFIRM", "DECLINE"]), message: z.string().trim().max(500).optional() })
  .strict();

export const customsAdminActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("APPROVE"), message: message.optional() }).strict(),
  z.object({ action: z.literal("REJECT"), message }).strict(),
  z.object({ action: z.literal("REQUEST_INFO"), message }).strict(),
  z.object({ action: z.literal("ASK_CUSTOMER"), message: message.optional() }).strict(),
  z.object({ action: z.literal("NOTE"), message: z.string().trim().min(1).max(2000) }).strict(),
  z.object({ action: z.literal("HOLD"), blocksDelivery: z.boolean() }).strict(),
  z
    .object({
      action: z.literal("CONFIRM_CLEARANCE"),
      basis: z.enum(CUSTOMS_CLEARANCE_BASES),
      message,
      documentId: z.string().trim().min(1).max(80).optional()
    })
    .strict(),
  z.object({ action: z.literal("RESOLVE"), resolution: z.enum(CUSTOMS_RESOLUTIONS), message: message.optional() }).strict()
]);

export const customsDocumentReviewSchema = z.object({ decision: z.enum(["VERIFIED", "REJECTED"]) }).strict();

export const customsPaymentSchema = z
  .object({
    idempotencyKey,
    amountMinor: customsAmountSchema,
    currency: customsCurrencySchema,
    reference: z.string().trim().min(3).max(120),
    paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    evidence: z.object(fileFields).strict().optional()
  })
  .strict();

export type CustomsRequestCreateInput = z.infer<typeof customsRequestCreateSchema>;
export type CustomsAdminActionInput = z.infer<typeof customsAdminActionSchema>;
export type CustomsPaymentInput = z.infer<typeof customsPaymentSchema>;
export type CustomsFileInput = { file: string; claimedType?: string };

/** A client-side key for one submission. Retries reuse it. */
export function newCustomsKey(): string {
  return `customs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 8)}`;
}

export function customsRouteLabel(route: Partial<CustomsRoute> | null | undefined): string {
  const end = (city?: string | null, country?: string | null) => [city, country].filter(Boolean).join(", ") || "Unknown";
  return `${end(route?.originCity, route?.originCountry)} to ${end(route?.destinationCity, route?.destinationCountry)}`;
}

export function customsDeclarationLines(declaration: CustomsDeclaration): string[] {
  return [
    `Quantity: ${declaration.quantity}`,
    declaration.declaredValueMinor != null ? `Estimated value: ${formatCustomsAmount(declaration.declaredValueMinor, declaration.currency)}` : null,
    declaration.approxWeightGrams ? `Approximate weight: ${Number((declaration.approxWeightGrams / 1000).toFixed(2))} kg` : null
  ].filter((line): line is string => Boolean(line));
}

export type CustomsRoute = { originCountry: string | null; originCity: string | null; destinationCountry: string | null; destinationCity: string | null };
export type CustomsDeclaration = {
  contents: string | null;
  quantity: number;
  declaredValueMinor: number | null;
  currency: string;
  approxWeightGrams: number | null;
  weightBand: string | null;
  confirmed: boolean;
};
export type CustomsDocumentView = { id: string; kind: CustomsDocumentKind; contentType: string; byteSize: number; reviewStatus: string; createdAt: string };
export type CustomsEventView = { id: string; action: string; actorRole: string; fromStatus: string | null; toStatus: string | null; message: string | null; createdAt: string };
export type CustomsRequestView = {
  id: string;
  taskId: string;
  kind: CustomsRequestKind;
  status: CustomsStatus;
  amountMinor: number;
  currency: string;
  details: string | null;
  route: CustomsRoute;
  packageInfo: CustomsDeclaration;
  blocksDelivery: boolean;
  clearance: { clearedAt: string; basis: CustomsClearanceBasis } | null;
  customerDecision: string | null;
  resolution: CustomsResolution | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  documents: CustomsDocumentView[];
  payment: { kind: string; amountMinor: number; currency: string; paidOn: string; reference?: string } | null;
  history: CustomsEventView[];
};
export type CustomsAssistance = { status: CustomsStatus; blocksDelivery: boolean };
export type LocationConfirmation = { customerConfirmedAt: string | null; helperConfirmedAt: string | null; open: boolean };
export type FlexibleAddressView = { accepted: true; matched: boolean; country: "ZW"; formattedAddress: string; place: string; city: string; latitude: number | null; longitude: number | null };

/** Uses text typed in the search box when the customer did not fill the other fields. */
export function settleManualPlace(input: { search?: string; area?: string; city?: string }): { area: string; city: string } {
  const area = cleanPlaceText(input.area, 120);
  const city = cleanPlaceText(input.city, 80);
  if (city) return { area, city };
  const typed = splitZimbabweAddress(input.search);
  return { area: area || cleanPlaceText(typed.place, 120), city: typed.city };
}
