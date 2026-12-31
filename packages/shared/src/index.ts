import { z } from "zod";

export const userRoles = ["CLIENT", "WORKER", "ADMIN"] as const;
export const launchPhases = ["MVP", "PHASE_2"] as const;
export const gigStatuses = [
  "POSTED",
  "WORKER_SELECTED",
  "SEARCHING_FOR_WORKER",
  "WORKER_ASSIGNED",
  "WORKER_EN_ROUTE",
  "WORKER_ARRIVED",
  "PACKAGE_COLLECTED",
  "EN_ROUTE_TO_DROPOFF",
  "ARRIVED_AT_DROPOFF",
  "IN_PROGRESS",
  "WAITING_EXTRA_TIME_APPROVAL",
  "WAITING_CUSTOMER_CONFIRMATION",
  "COMPLETED",
  "CANCELLED",
  "DRAFT",
  "DISPUTED"
] as const;

export const defaultCommissionRate = 0.2;
export const urgencyMultipliers = {
  STANDARD: 1,
  SOON: 1.15,
  URGENT: 1.3
} as const;

export type UserRole = (typeof userRoles)[number];
export type LaunchPhase = (typeof launchPhases)[number];
export type GigStatus = (typeof gigStatuses)[number];

export { MAX_WORKER_TRAVEL_MILES, MAX_CHAT_MESSAGE_LENGTH, MAX_AVATAR_URL_LENGTH } from "./limits.js";
export {
  INTERNATIONAL_BOOKING_AVAILABLE,
  classifyBigieCountries,
  zimbabweLinkedRoute,
  internationalCountryPair,
  isIsoCountryCode,
  normalizeCountryCode,
  normalizeCurrencyCode,
  countryDisplayName,
  listSearchableCountries,
  BIGIE_COUNTRY_NAMES,
  type BigieDeliveryScope,
  type BigieScopeDecision
} from "./country.js";
import { MAX_WORKER_TRAVEL_MILES } from "./limits.js";

export const geoPointSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  addressLine1: z.string().min(5).max(150),
  addressLine2: z.string().max(160).optional(),
  city: z.string().min(2).max(80),
  region: z.string().min(2).max(80),
  postalCode: z.string().min(3).max(20),
  country: z.string().length(2).default("US")
});

export const onboardingSchema = z
  .object({
    role: z.enum(["CLIENT", "WORKER"]),
    fullName: z.string().min(2).max(100),
    phoneNumber: z.string().min(7).max(24),
    workerProfile: z
      .object({
        serviceCategoryIds: z.array(z.string().uuid()).min(1),
        bio: z.string().min(20).max(500),
        hasVehicle: z.boolean(),
        backgroundCheckConsent: z.literal(true),
        travelDistanceMiles: z.number().min(1).max(MAX_WORKER_TRAVEL_MILES).default(10),
        hourlyRateCents: z.number().int().min(1000).max(50000).optional(),
        minJobAmountCents: z.number().int().min(1000).max(100000).default(5000)
      })
      .optional()
  })
  .superRefine((data, ctx) => {
    if (data.role === "WORKER" && !data.workerProfile) {
      ctx.addIssue({
        code: "custom",
        path: ["workerProfile"],
        message: "Worker profile details are required."
      });
    }
  });

export const workerAvailabilitySchema = z.object({
  serviceCategoryIds: z.array(z.string().uuid()).min(1),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  travelDistanceMiles: z.number().min(1).max(MAX_WORKER_TRAVEL_MILES),
  hourlyRateCents: z.number().int().min(1000).max(50000).optional(),
  minJobAmountCents: z.number().int().min(1000).max(100000).default(5000)
});

/** Update gig filters without going online or sending GPS. */
export const workerPreferencesSchema = z.object({
  serviceCategoryIds: z.array(z.string().uuid()).min(1),
  travelDistanceMiles: z.number().min(1).max(MAX_WORKER_TRAVEL_MILES),
  hourlyRateCents: z.number().int().min(1000).max(50000).optional(),
  minJobAmountCents: z.number().int().min(1000).max(100000).default(5000)
});

export type OnboardingInput = z.infer<typeof onboardingSchema>;
export type WorkerAvailabilityInput = z.infer<typeof workerAvailabilitySchema>;
export type WorkerPreferencesInput = z.infer<typeof workerPreferencesSchema>;

import type { GigEstimateInput } from "./gig-validation.js";
import {
  estimateResponseMinutes as locationEstimateResponseMinutes,
  haversineMiles as locationHaversineMiles,
  haversineMeters as locationHaversineMeters
} from "./location.js";
import { resolveHourlyRateCents } from "./pricing-constants.js";

export {
  DEFAULT_MATCHING_RADIUS_MILES,
  GIG_SEARCHING_STATUSES,
  MAX_COORDINATE_DRIFT_MILES,
  compareWorkersForMatching,
  coordinatesAreConsistent,
  formatDistanceMiles,
  getEffectiveMatchingRadiusMiles,
  getGigMatchingRadiusMiles,
  isWithinMatchingRadius,
  type AddressSuggestion,
  type GeocodedAddress,
  type GigSize,
  type GigUrgency as LocationGigUrgency,
  type RankedWorkerCandidate
} from "./location.js";

export {
  ALLOWED_PHOTO_MIME_TYPES,
  BOOKING_TIME_BUFFER_MINUTES,
  GIG_VALIDATION_MESSAGES,
  MAX_DESCRIPTION_LENGTH,
  MAX_GIG_PHOTOS,
  MAX_PHOTO_BYTES,
  MAX_PREFERRED_DAYS_AHEAD,
  MIN_DESCRIPTION_LENGTH,
  MVP_SERVICE_SLUGS,
  buildCreateGigPayload,
  buildStartsAtIso,
  createGigSchema,
  getBookingWindow,
  gigEstimateSchema,
  isPostGigFormComplete,
  isValidPreferredDateTime,
  mapValidationPath,
  postGigLocationSchema,
  preferredDateTimeError,
  sanitizeUserText,
  validatePhotoFile,
  validatePhotoReference,
  validatePostGigForm,
  zodErrorsToFieldMap,
  type CreateGigInput,
  type GeoPointInput,
  type GigEstimateInput,
  type GigUrgency,
  type PostGigFormValues,
  type PostGigPhoto,
  type PostGigValidationResult
} from "./gig-validation.js";

export { createReviewSchema, type CreateReviewInput } from "./review-validation.js";
export { paymentLifecycleStatuses, type PaymentLifecycleStatus } from "./payment.js";
export {
  formatMoney,
  gigFlowStatuses,
  gigNeedsCompletionApproval,
  gigNeedsExtraTimeApproval,
  gigNeedsPaymentAfterWorkerSelection,
  gigNeedsWorkerSelection,
  isCustomerRematching,
  isFixedPricing,
  isTimeBasedPricing,
  calculateTimeBasedAuthorization,
  billableSecondsFromWorkWindow,
  pricingTypes,
  roundBillableMinutes,
  workerCancelOutcome,
  type GigFlowStatus,
  type PricingType
} from "./gig-flow.js";

export {
  DEFAULT_BILLING_INCREMENT_MINUTES,
  DEFAULT_HOURLY_RATE,
  DEFAULT_HOURLY_RATE_CENTS,
  formatHourlyRateLabel,
  resolveHourlyRateCents
} from "./pricing-constants.js";

export {
  isRequestGigPricingType,
  recommendedPricingForService,
  resolvePricingType,
  REQUEST_GIG_PRICING_TYPES,
  SERVICE_PRICING_RECOMMENDATIONS,
  type PricingDecisionInput,
  type RequestGigPricingType
} from "./pricing-recommendations.js";

export {
  CUSTOMER_JOURNEY_PROGRESS,
  customerJourneyHeadline,
  customerJourneyProgressIndex,
  customerJourneyStageLabel,
  customerJourneyStages,
  liveTrackingWorkerStatus,
  resolveCustomerJourneyStage,
  type CustomerJourneyStage
} from "./customer-journey.js";

export {
  accountStatuses,
  changePasswordSchema,
  customerRegisterSchema,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  workerRegisterSchema,
  courierApplySchema,
  socialLoginSchema,
  phoneOtpRequestSchema,
  phoneOtpVerifySchema,
  completeProfileSchema,
  type AccountStatus,
  type AuthProvider,
  type ChangePasswordInput,
  type CompleteProfileInput,
  type CustomerRegisterInput,
  type ForgotPasswordInput,
  type LoginInput,
  type PhoneOtpRequestInput,
  type PhoneOtpVerifyInput,
  type ResetPasswordInput,
  type SocialLoginInput,
  type WorkerRegisterInput,
  type CourierApplyInput
} from "./auth.js";

export interface PriceBreakdown {
  baseRateCents: number;
  hourlyRateCents: number;
  laborCents: number;
  distanceFeeCents: number;
  urgencyFeeCents: number;
  estimatedHours: number;
  serviceMultiplier: number;
  urgencyMultiplier: number;
  demandMultiplier: number;
  /** Service charge before tax (customer-facing subtotal). */
  totalCents: number;
  platformFeeCents: number;
  workerPayoutCents: number;
  commissionRate: number;
  /** Applied when location is known (estimate/create). */
  taxRateBps?: number;
  taxAmountCents?: number;
  /** totalCents + taxAmountCents (+ customer fee if any). */
  customerTotalCents?: number;
}

export {
  CT_SALES_TAX_RATE_BPS,
  calculateApplicableTaxCents,
  calculateCustomerTotalCents,
  resolveTaxRateBps,
  type TaxCalculation,
  type TaxLocationInput
} from "./tax.js";

export {
  buildCustomerPricingView,
  buildWorkerEarningsView,
  type AdminFinancialView,
  type CustomerPricingView,
  type WorkerEarningsView
} from "./financial-views.js";

export { DUTS_JOURNEY_LABELS, gigStatusLabel, type DutsJourneyStatus } from "./gig-status-map.js";

export { APP_BRAND, brandSanitizeText } from "./brand.js";

export { DUTS_FLOW_EVENTS, type DutsFlowEvent, type DutsFlowLogPayload } from "./flow-events.js";

export {
  merchantCategories,
  merchantCategoryLabels,
  commerceOrderStatuses,
  commercePaymentStatuses,
  whatsappParties,
  whatsappConversationStates,
  commerceCustomerStatusCopy,
  commerceShopUiStatusLabel,
  normalizeProductSearchName,
  expandSearchTerms,
  PRODUCT_ALIAS_MAP,
  createMerchantSchema,
  updateMerchantSchema,
  upsertProductSchema,
  LISTING_IMAGE_LIMIT,
  listingImageInputSchema,
  listingVariationInputSchema,
  DEFAULT_MARKETPLACE_MERCHANT_RADIUS_KM,
  PILOT_READY_MIN_PRODUCTS,
  type MerchantCategory,
  type CommerceOrderStatus,
  type CommercePaymentStatus,
  type WhatsAppParty,
  type WhatsAppConversationState,
  type RequestedShoppingItem
} from "./commerce.js";

export {
  catalogProductStatuses,
  catalogProductSources,
  CATALOG_PRODUCT_SCAN_LIMIT,
  ADMIN_CATALOG_LIST_LIMIT,
  MERCHANT_CATALOG_SEARCH_LIMIT_MAX,
  UNRESOLVED_LEGACY_CATALOG_PRODUCT_IDS,
  isUnresolvedLegacyCatalogProduct,
  STOREFRONT_SHOW_APPROVED_CATALOG_WITHOUT_OFFERS,
  STOREFRONT_CATALOG_PAGE_SIZE,
  STOREFRONT_CATALOG_PAGE_SIZE_MAX,
  isPublicStorefrontCatalogProduct,
  adminCatalogViews,
  normalizeBarcode,
  createCatalogProductSchema,
  updateCatalogProductSchema,
  searchCatalogProductsSchema,
  linkMerchantOfferSchema,
  submitMerchantCatalogProductSchema,
  catalogSearchHaystack,
  catalogImageAcquisitionStatuses,
  catalogImageQueueKinds,
  catalogImageQueueTabs,
  catalogImageAcquisitionPacks,
  catalogImageAcquisitionPriorities,
  catalogImageSourceTypes,
  catalogImageRejectionReasons,
  catalogImageValidationChecksSchema,
  assignCatalogImageAcquisitionSchema,
  rejectCatalogImageAcquisitionSchema,
  listCatalogImageQueueSchema,
  type CatalogProductStatus,
  type CatalogProductSource,
  type StorefrontProductCard,
  type AdminCatalogView,
  type CatalogImageAcquisitionStatus,
  type CatalogImageQueueKind,
  type CatalogImageQueueTab,
  type CatalogImageAcquisitionPack,
  type CatalogImageAcquisitionPriority,
  type CatalogImageSourceType,
  type CatalogImageRejectionReason
} from "./catalog.js";

export {
  CANONICAL_CATALOG_CATEGORIES,
  applyFutureCatalogCategory,
  catalogCategoriesForCustomerQuery,
  categoryFromShopOffer,
  classifyCatalogCategory,
  fuzzyCatalogCategoryForCustomerQuery,
  sameCatalogCategoryFamily,
  summarizeCategoryClassifications,
  type CanonicalCatalogCategory,
  type CatalogCategoryClassification,
  type CatalogCategoryInput,
  type CategoryConfidence
} from "./catalog-category-classifier.js";

export {
  STOREFRONT_CATEGORIES,
  STOREFRONT_CATEGORY_STATES,
  allLiveCatalogCategories,
  canPurchaseStorefrontCategory,
  comingSoonCategories,
  featuredLiveCategories,
  isAlcoholRestrictedCategory,
  matchComingSoonFromSearch,
  parseAlcoholCommerceEnabled,
  resolveStorefrontCategory,
  slugifyStorefrontCategory,
  storefrontCategoryIcon,
  type ResolvedStorefrontCategory,
  type StorefrontCategoryConfig,
  type StorefrontCategoryState
} from "./storefront-categories.js";

export {
  FULFILLMENT_NOTE,
  addFulfillmentNote,
  customerFulfillmentHint,
  fulfillmentAdminLabel,
  merchantNotificationAdminLabel,
  hasFulfillmentNote,
  isAssistedFulfillment,
  isAssistedPickupConfirmationRequired,
  needsFulfillmentAttention,
  parseFulfillmentNotes,
  parseGuaranteedOrderIntakeEnabled,
  type FulfillmentNoteToken
} from "./guaranteed-order-intake.js";

export {
  chooseShortestPickupRoute,
  evaluateCombinedRoute,
  fulfillmentLabelAt,
  FULFILLMENT_LABELS,
  merchantFulfillmentRef,
  MULTI_SHOP_TESTING_DEFAULTS,
  parseMaxShopsPerCheckout,
  parseMerchantFulfillmentRef,
  parseMultiShopCheckoutEnabled,
  parseMultiShopMaxExtraRouteKm,
  parseMultiShopMaxExtraRouteRatio,
  parseMultiShopMaxPickupRouteKm,
  pathDistanceKm,
  permute,
  type CombinedRouteLimits,
  type CombinedRouteResult,
  type FulfillmentLabel,
  type GeoPoint,
  type MultiShopAllocation,
  type PickupCandidate
} from "./multi-shop-checkout.js";

export {
  resolveCustomerPrimaryMerchant,
  type CustomerPrimaryShop,
  type CustomerPrimaryShopInput
} from "./customer-primary-shop.js";

export {
  cartLineIdentity,
  formatFlavorCustomerLine,
  formatFlavorFulfillmentLine,
  isFlavorInquiry,
  matchFlavorFromText,
  merchantCanFulfillFlavor,
  normalizeFlavorName,
  parseProductFlavorOptionsEnabled,
  resolveFlavorPreference,
  unmatchedFlavorMention,
  type FlavorOptionPublic,
  type FlavorPreference
} from "./product-flavor.js";

export {
  parseUnlistedItemCodEnabled,
  parseUnlistedItemRequestEnabled,
  parseUnlistedRequestText,
  UNLISTED_POST_PURCHASE_STATUSES,
  UNLISTED_PRE_PURCHASE_RELEASE_STATUSES,
  unlistedItemMaxPriceCents,
  unlistedItemMinPriceCents,
  unlistedItemSearchTtlSeconds,
  validateUnlistedFoundPriceCents,
  type ParsedUnlistedRequest
} from "./unlisted-item-request.js";

export {
  commitSellerFulfillmentSchema,
  confirmSellerFulfillmentPaymentSchema,
  createCustomerSellerPurchaseSchema,
  createSellerFulfillmentSchema,
  customerSellerPaymentLabel,
  customerSellerPurchaseStatusLabel,
  createSellerOfferSchema,
  createSellerSchema,
  parseSellerMarketplaceEnabled,
  sellerFulfillmentAttentionSchema,
  sellerFulfillmentStatuses,
  sellerCommissionRateSchema,
  sellerLedgerKinds,
  sellerOfferStatuses,
  sellerSettlementStatuses,
  sellerStatuses,
  splitSellerMerchandiseCents,
  updateSellerOfferSchema,
  updateSellerSchema,
  type SellerFulfillmentStatus,
  type SellerMerchandiseSplit,
  type SellerOfferStatus,
  type SellerSettlementStatus,
  type SellerStatus
} from "./seller-marketplace.js";

export {
  merchantCartBlockedBySellerPilot,
  planSellerPilotCartAdd,
  type SellerPilotCartAddResult,
  type SellerPilotCartLine
} from "./seller-pilot-cart.js";

export {
  compareSmartBasketMatches,
  coverageRatio,
  evaluateMerchantCoverage,
  offerQuantitySatisfied,
  parseSmartBasketEnabled,
  rankSmartBasketMatches,
  type CoverageCatalog,
  type CoverageOffer,
  type SmartBasketAvailableLine,
  type SmartBasketMatch,
  type SmartBasketMissingLine,
  type SmartBasketMissingReason,
  type SmartBasketRankInput,
  type SmartBasketRequestedItem
} from "./smart-basket.js";


export function calculateTieredCommissionRate(totalCents: number): number {
  if (totalCents < 10_000) {
    return 0.2;
  }

  if (totalCents <= 30_000) {
    return 0.15;
  }

  return 0.1;
}

/**
 * MVP pricing:
 * - FIXED: predefined category base rate (no hourly labor).
 * - Timed (HOURLY / ESTIMATE_TIMER): Hours × DEFAULT_HOURLY_RATE ($25/hr).
 *   Base rate is not added for timed jobs so customer total tracks Hours × $25.
 */
export function calculatePriceEstimate(
  input: GigEstimateInput,
  category: {
    baseRateCents: number;
    hourlyRateCents: number;
    distanceRateCents: number;
    multiplier: number;
  }
): PriceBreakdown {
  const urgencyMultiplier = urgencyMultipliers[input.urgency];
  const pricingType = input.pricingType ?? "FIXED";
  const demandMultiplier = input.demandMultiplier ?? 1;
  const isFixed = pricingType === "FIXED";
  const hourlyRateCents = resolveHourlyRateCents(pricingType);
  const laborCents = isFixed ? 0 : Math.round(hourlyRateCents * input.estimatedHours);
  const baseRateCents = isFixed ? category.baseRateCents : 0;
  const distanceFeeCents = Math.round(category.distanceRateCents * input.distanceMiles);
  // Timed MVP: Hours × $25 (no category multiplier). Fixed keeps category multiplier.
  const serviceMultiplier = isFixed ? category.multiplier : 1;
  const subtotal = baseRateCents + laborCents + distanceFeeCents;
  const standardTotalCents = Math.round(subtotal * serviceMultiplier * demandMultiplier);
  const totalCents = Math.round(subtotal * serviceMultiplier * urgencyMultiplier * demandMultiplier);
  const urgencyFeeCents = Math.max(0, totalCents - standardTotalCents);
  const commissionRate = calculateTieredCommissionRate(totalCents);
  const platformFeeCents = Math.round(totalCents * commissionRate);

  return {
    baseRateCents,
    hourlyRateCents,
    laborCents,
    distanceFeeCents,
    urgencyFeeCents,
    estimatedHours: input.estimatedHours,
    serviceMultiplier,
    urgencyMultiplier,
    demandMultiplier,
    totalCents,
    platformFeeCents,
    workerPayoutCents: totalCents - platformFeeCents,
    commissionRate
  };
}

export function haversineMiles(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return locationHaversineMiles(lat1, lon1, lat2, lon2);
}

export function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return locationHaversineMeters(lat1, lon1, lat2, lon2);
}

export function estimateResponseMinutes(distanceMiles: number): number {
  return locationEstimateResponseMinutes(distanceMiles);
}

export {
  BIGIE_CATEGORY_OPTIONS,
  BIGIE_DELIVERY_ONLY_COPY,
  BIGIE_STORED_CATEGORY_LABELS,
  BIGIE_STORED_OTHER_LABELS,
  BIGIE_CONFIRMED_COPY,
  BIGIE_MAX_OFFER_CENTS,
  BIGIE_AWAITING_CONFIRM_COPY,
  BIGIE_COMPLETED_COPY,
  BIGIE_CANCEL_AFTER_START_COPY,
  BIGIE_CANCEL_REQUEST_RECEIVED_COPY,
  BIGIE_DISAGREEMENT_COPY,
  BIGIE_HELPER_SUSPENDED_READONLY_COPY,
  BIGIE_PARTICIPANT_STATUS_OPEN_COPY,
  BIGIE_PARTICIPANT_STATUS_RESOLVED_COPY,
  BIGIE_PROVIDER_PROBLEM_UNAVAILABLE_COPY,
  BIGIE_PROVIDER_PROBLEM_COPY,
  BIGIE_PROVIDER_SUPPORT_REASONS,
  BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY,
  BIGIE_IDENTITY_PRIVACY_NOTICE,
  BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION,
  BIGIE_APPLICATION_REVIEW_COPY,
  BIGIE_APPLICATION_RECEIVED_COPY,
  BIGIE_APPLICATION_DOCUMENTS_NEEDED_COPY,
  BIGIE_VERIFIED_LABEL,
  bigieIdentityDraftSchema,
  bigieIdentityDocumentSchema,
  BIGIE_DOCUMENT_UPLOAD_POLICY_COPY,
  BIGIE_VEHICLE_INDEPENDENCE_COPY,
  BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY,
  BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY,
  BIGIE_WALKER_POLICY_COPY,
  BIGIE_MOTORIZED_POLICY_COPY,
  BIGIE_NO_INSURANCE_GUARANTEE_COPY,
  BIGIE_NO_PASSENGER_COPY,
  BIGIE_CUSTODY_UNKNOWN_GOODS_COPY,
  BIGIE_CUSTODY_NO_HANDOFF_RECORDED_COPY,
  BIGIE_CANCEL_FINISH_FREEZE_COPY,
  BIGIE_CANCEL_CONFIRM_FREEZE_COPY,
  BIGIE_CANCEL_PROGRESS_POLICY_COPY,
  bigieHasOpenCancelAfterStart,
  bigieLooksLikeGoodsMovement,
  bigiePackageCustodyNote,
  BIGIE_SAFETY_COPY,
  BIGIE_SUPPORT_NO_REFUND_COPY,
  BIGIE_HELPER_SELECTED_COPY,
  BIGIE_IN_PROGRESS_COPY,
  BIGIE_OFFER_ACCEPTED_COPY,
  BIGIE_AGREED_AMOUNT_COPY,
  BIGIE_NO_BUILTIN_CHAT_COPY,
  BIGIE_PUBLIC_SUMMARY_PROMPT,
  BIGIE_PUBLIC_SUMMARY_UNSAFE,
  BIGIE_PRIVATE_NOTE_PROMPT,
  BIGIE_PRIVATE_NOTE_HAS_CONTACT,
  BIGIE_CONTACT_PROMPT,
  BIGIE_CONTACT_NUMBER_PROMPT,
  BIGIE_CONTACT_NUMBER_INVALID,
  BIGIE_TIME_UNSAFE,
  BIGIE_PILOT_ACCEPT_DOES_NOT_CHARGE_COPY,
  BIGIE_PILOT_DUTS_DOES_NOT_COLLECT_COPY,
  BIGIE_PILOT_NO_PLATFORM_FEE_COPY,
  BIGIE_PILOT_PAY_DIRECT_COPY,
  BIGIE_PILOT_PAYMENT_DISCLOSURE,
  BIGIE_OFFER_CURRENCY,
  BIGIE_REVIEW_RECORDED_COPY,
  BIGIE_SUPPORT_REVIEW_COPY,
  BIGIE_OFFERS_WAITING_COPY,
  BIGIE_PRICE_PROMPT,
  BIGIE_PRICE_INVALID,
  BIGIE_OFFER_CHANGED_COPY,
  BIGIE_LEGACY_PRICE_COPY,
  BIGIE_MIN_OFFER_CENTS,
  BIGIE_DEFAULT_MIN_DELIVERY_FEE_CENTS,
  BIGIE_HANDOFF_OPTIONS,
  BIGIE_OPENING,
  BIGIE_OTHER_OPTIONS,
  BIGIE_SUMMARY_INTRO,
  BIGIE_TIME_OPTIONS,
  BIGIE_UNRECOGNIZED,
  applyBigieInput,
  bigieCancelSchema,
  bigieCategoryLabel,
  bigieDeliveryOnlyRejection,
  isBigieNewDeliveryCategory,
  bigieCompletionDisagreementSchema,
  bigieConfirmSchema,
  bigieConversationFromTask,
  bigieCreateDraftSchema,
  bigieHelperPublicName,
  bigieNeedsDestination,
  bigieContainsContact,
  bigiePublicTextOrNull,
  bigieOfferAcceptSchema,
  bigieOfferCreateSchema,
  bigieProviderSupportSchema,
  bigieCustodyReportSchema,
  bigieVehicleRegisterSchema,
  bigieDocumentUploadSchema,
  bigiePatchSchema,
  bigiePlaceSchema,
  bigiePrompt,
  bigieSummaryRows,
  createBigieConversation,
  detectBigieRefusal,
  firstBigieRefusal,
  firstBigiePlaceRefusal,
  BIGIE_REQUEST_KINDS,
  BIGIE_HANDOVER_ARRANGEMENTS,
  isProductRequestKind,
  type BigieRequestKind,
  type BigieHandoverArrangement,
  normalizeBigieOfferCurrency,
  parseBigieEnabled,
  parseBigieAccess,
  type BigieAccessMode,
  parseBigiePublicCustomers,
  isBigiePublicCustomerAccess,
  isBigiePilotUserId,
  isBigieCustomerAccessAllowed,
  parseBigieMotorizedEnabled,
  bigieMotorizedEnabled,
  parseBigieDocumentUploadsEnabled,
  bigieDocumentUploadsEnabled,
  parseBigieContactNumber,
  parseBigieOfferCents,
  parseBigieUsdToCents,
  parseMinDeliveryFeeCents,
  parseNewDeliveryFeeCents,
  parseNewDeliveryUsdToCents,
  formatBigieUsd,
  bigieOfferPricePosition,
  refusalInBigiePatch,
  validateBigieConfirm,
  BIGIE_HANDLING_UNSAFE,
  BIGIE_TRANSPORT_CUSTOMER_OPTIONS,
  BIGIE_TRANSPORT_METHODS,
  BIGIE_TRANSPORT_UNSUITABLE,
  bigieSuitableTransportMethods,
  bigieTransportFits,
  bigieTransportLabel,
  bigieTransportSelectionReady,
  isBigieTransportMethod,
  type BigieTransportMethod,
  type BigieParcelSize,
  type BigieWeightBand,
  type BigieItemCategory,
  type BigieApplyResult,
  type BigieCancelInput,
  type BigieCategory,
  type BigieCompletionDisagreementInput,
  type BigieOfferAcceptInput,
  type BigieOfferCreateInput,
  type BigieCollected,
  type BigieConfirmInput,
  type BigieConfirmResult,
  type BigieConversation,
  type BigieOtherKind,
  type BigiePatchInput,
  type BigiePlaceInput,
  type BigiePrompt,
  type BigieRefusal,
  type BigieRefusalCode,
  type BigieStep,
  type BigieTranscriptDraft
} from "./bigie.js";

export {
  TRIP_TRANSPORT_METHODS,
  bigieTripBookingSchema,
  bigieTripCancelSchema,
  bigieTripCounterSchema,
  bigieTripDraftSchema,
  bigieTripPatchSchema,
  bigieTripStopSchema,
  tripAskingPriceCents,
  type BigieTripBookingInput,
  type BigieTripDraftInput,
  type TripTransportMethod
} from "./bigie-trip.js";

export {
  addMinor,
  bigieAuthorizationCreateSchema,
  bigiePurchaseApproveSchema,
  bigiePurchaseAvailabilitySchema,
  bigiePurchaseCreateSchema,
  bigiePurchaseReceiptSchema,
  bigieStripeChargePermitted,
  classifyStripeKey,
  currencyMinorExponent,
  formatMinorUnits,
  type BigieAuthorizationCreateInput,
  type BigiePurchaseAvailabilityInput,
  type BigiePurchaseCreateInput
} from "./bigie-purchase.js";

export {
  PARCEL_POLICY_CLASSIFICATIONS,
  SAFETY_INCIDENT_KINDS,
  TRAVELLER_REVIEW_STATUSES,
  VERIFICATION_DOCUMENT_KINDS,
  bigieCustomsAcknowledgementSchema,
  bigieParcelDeclarationSchema,
  bigieParcelPolicySchema,
  bigieRouteReadinessSchema,
  bigieRouteRequirementSchema,
  bigieSafetyIncidentSchema,
  bigieSafetyRefusalSchema,
  bigieVerificationDocumentSchema,
  bigieVerificationReviewSchema,
  bigieVerificationSubmitSchema
} from "./bigie-readiness.js";

export {
  BIGIE_COMMISSION_BASES,
  BIGIE_COMMISSION_SERVICES,
  bigieCommissionPolicySchema,
  bigieCommissionQuoteSchema,
  bigiePayoutProviderSchema,
  calculateCommission,
  divideMinorHalfUp,
  percentageMinor,
  type BigieCommissionPolicyInput,
  type BigieCommissionQuoteInput,
  type CommissionCalculation
} from "./bigie-finance.js";

export {
  INTERNATIONAL_COMMISSION_BPS,
  INTERNATIONAL_COMMISSION_MINIMUM_USD_MINOR,
  INTERNATIONAL_PLATFORM_FEE_BPS,
  INTERNATIONAL_PLATFORM_FEE_FIXED_USD_MINOR,
  INTERNATIONAL_MIN_WITHDRAWAL_USD_MINOR,
  INTERNATIONAL_QUOTE_TTL_MS,
  INTERNATIONAL_FX_CACHE_TTL_MS,
  STRIPE_PRESENTMENT_CURRENCIES,
  stripePresentmentSupported,
  formatCurrencyAmount,
  convertMinorAmount,
  quoteInternationalCustomerOffer,
  quoteInternationalProviderEarnings,
  quoteWithdrawal,
  dutsManagedCustomerTotal,
  type InternationalFinanceQuote
} from "./bigie-international-finance.js";

export {
  CART_IDENTITY_NULL,
  canonicalCartPayload,
  cartItemIdentityKey,
  hashCartPayload,
  isDurableGuestCartId,
  newDurableGuestCartId,
  parseAuthenticatedCartEnabled,
  type CartIdentityInput,
  type CartPayloadLine
} from "./authenticated-cart.js";

export * from "./nationwide-access.js";
export * from "./delivery.js";
export * from "./delivery-guidance.js";
export * from "./pilot-delivery-pricing.js";
export * from "./courier-arrival.js";
export * from "./delivery-estimate.js";
export * from "./listing-delivery.js";
export * from "./source-delivery.js";
export * from "./notifications.js";
export * from "./checkout-wallets.js";
export * from "./zimbabwe-address.js";
export * from "./bigie-customs.js";
