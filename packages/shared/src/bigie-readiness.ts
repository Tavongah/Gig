import { z } from "zod";

export const TRAVELLER_REVIEW_STATUSES = ["PENDING", "APPROVED", "REJECTED", "EXPIRED", "INFORMATION_REQUIRED"] as const;
export const VERIFICATION_DOCUMENT_KINDS = ["IDENTITY_REFERENCE", "TRAVEL_DOCUMENT", "PROOF_OF_TRAVEL"] as const;
export const PARCEL_POLICY_CLASSIFICATIONS = ["PROHIBITED", "RESTRICTED", "PERMIT_REQUIRED"] as const;
export const SAFETY_INCIDENT_KINDS = [
  "INCORRECT_DECLARATION",
  "SUSPECTED_PROHIBITED",
  "DAMAGED_PARCEL",
  "MISSING_PARCEL",
  "CUSTOMS_INCIDENT",
  "TRAVELLER_SAFETY",
  "DELIVERY_REFUSAL",
  "MISSING_DOCUMENTATION"
] as const;

const country = z.string().trim().length(2);
const itemCode = z.string().trim().min(2).max(40).regex(/^[A-Z0-9_]+$/);

export const bigieVerificationSubmitSchema = z
  .object({
    residenceCountryCode: country.optional(),
    departureCountryCode: country.optional(),
    destinationCountryCode: country.optional(),
    departureAt: z.string().datetime().optional(),
    arrivalAt: z.string().datetime().optional(),
    transportMethod: z.string().trim().min(2).max(32).optional(),
    carrierRestrictionNote: z.string().trim().max(280).optional()
  })
  .strict();

export const bigieVerificationDocumentSchema = z
  .object({
    kind: z.enum(VERIFICATION_DOCUMENT_KINDS),
    objectKey: z.string().trim().min(8).max(200).refine((value) => !/^https?:/i.test(value), "A document reference cannot be a public URL."),
    contentType: z.string().trim().min(3).max(80),
    byteSize: z.number().int().positive().max(20_000_000)
  })
  .strict();

export const bigieVerificationReviewSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED", "INFORMATION_REQUIRED"]),
    expiresAt: z.string().datetime().optional(),
    rejectionReason: z.string().trim().max(280).optional(),
    identityStatus: z.enum(["NOT_SUBMITTED", "SUBMITTED", "VERIFIED", "REJECTED"]).optional(),
    travelDocumentStatus: z.enum(["NOT_SUBMITTED", "SUBMITTED", "VERIFIED", "REJECTED"]).optional(),
    proofOfTravelStatus: z.enum(["NOT_SUBMITTED", "SUBMITTED", "VERIFIED", "REJECTED"]).optional()
  })
  .strict();

export const bigieParcelDeclarationSchema = z
  .object({
    bookingId: z.string().uuid().optional(),
    taskId: z.string().uuid().optional(),
    contentsDescription: z.string().trim().min(2).max(280),
    quantity: z.number().int().positive().max(100),
    weightGrams: z.number().int().positive().max(2_000_000),
    lengthMm: z.number().int().positive().max(5_000).optional(),
    widthMm: z.number().int().positive().max(5_000).optional(),
    heightMm: z.number().int().positive().max(5_000).optional(),
    declaredValueMinor: z.number().int().nonnegative().max(100_000_000_000),
    currency: z.string().trim().length(3),
    purpose: z.string().trim().min(2).max(80).optional(),
    originCountryCode: country.optional(),
    destinationCountryCode: country.optional(),
    recipientLabel: z.string().trim().min(2).max(80).optional(),
    handlingNotes: z.string().trim().max(280).optional(),
    itemCode: itemCode.optional()
  })
  .strict();

export const bigieParcelPolicySchema = z
  .object({
    scope: z.enum(["GENERAL", "TRANSPORT", "COUNTRY", "ROUTE"]),
    itemCode,
    classification: z.enum(PARCEL_POLICY_CLASSIFICATIONS),
    originCountryCode: country.optional(),
    destinationCountryCode: country.optional(),
    transportMethod: z.string().trim().min(2).max(32).optional(),
    description: z.string().trim().min(2).max(280)
  })
  .strict();

export const bigieRouteRequirementSchema = z
  .object({
    originCountryCode: country,
    destinationCountryCode: country,
    requirePurpose: z.boolean().optional(),
    requireOriginCountry: z.boolean().optional(),
    requireRecipient: z.boolean().optional(),
    requireDimensions: z.boolean().optional()
  })
  .strict();

export const bigieCustomsAcknowledgementSchema = z
  .object({
    role: z.enum(["SENDER", "TRAVELLER", "RECIPIENT"]),
    originCountryCode: country,
    destinationCountryCode: country,
    bookingId: z.string().uuid().optional()
  })
  .strict();

export const bigieRouteReadinessSchema = z
  .object({
    originCountryCode: country,
    destinationCountryCode: country,
    transportMethods: z.array(z.string().trim().min(2).max(32)).max(8).optional(),
    verificationRequired: z.boolean().optional(),
    parcelPolicyReady: z.boolean().optional(),
    customsReady: z.boolean().optional(),
    paymentProviderReady: z.boolean().optional(),
    payoutProviderReady: z.boolean().optional(),
    supportReady: z.boolean().optional(),
    readinessNote: z.string().trim().max(280).optional()
  })
  .strict();

export const bigieSafetyRefusalSchema = z
  .object({
    reason: z.enum(["DECLARATION_MISMATCH", "UNIDENTIFIED", "PROHIBITED_SUSPECTED", "MISSING_DOCUMENTATION"])
  })
  .strict();

export const bigieSafetyIncidentSchema = z
  .object({
    kind: z.enum(SAFETY_INCIDENT_KINDS),
    note: z.string().trim().min(2).max(500),
    bookingId: z.string().uuid().optional(),
    taskId: z.string().uuid().optional()
  })
  .strict();
