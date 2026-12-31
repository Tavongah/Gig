/**
 * DUTS Bigie.
 * Stage A is the customer script and refusal rules.
 * Stage C adds one price offer per helper and a single customer acceptance.
 * Stage D moves an accepted task from start through customer confirmation.
 * A disagreement stays on the task and does not finish it. No settlement.
 * Stage E2 states the current payment disclosure for cash, EcoCash, and international card checkout.
 */
import { z } from "zod";
import { isIsoCountryCode, normalizeCountryCode } from "./country.js";
import { customsCurrencySchema } from "./bigie-customs.js";
import {
  BIGIE_HANDLING_PROMPT,
  BIGIE_HANDLING_UNSAFE,
  BIGIE_ITEM_CATEGORY_OPTIONS,
  BIGIE_ITEM_CATEGORIES,
  BIGIE_PARCEL_SIZE_OPTIONS,
  BIGIE_PARCEL_SIZES,
  BIGIE_TRANSPORT_CUSTOMER_OPTIONS,
  BIGIE_TRANSPORT_METHODS,
  BIGIE_TRANSPORT_PROMPT,
  BIGIE_TRANSPORT_UNSUITABLE,
  BIGIE_WEIGHT_BANDS,
  BIGIE_WEIGHT_OPTIONS,
  bigieSuitableTransportMethods,
  bigieTransportFits,
  bigieTransportLabel,
  bigieTransportSelectionReady,
  isBigieItemCategory,
  isBigieParcelSize,
  isBigieTransportMethod,
  isBigieWeightBand,
  type BigieItemCategory,
  type BigieParcelSize,
  type BigieTransportMethod,
  type BigieWeightBand
} from "./bigie-transport.js";

export {
  BIGIE_HANDLING_PROMPT,
  BIGIE_HANDLING_UNSAFE,
  BIGIE_ITEM_CATEGORY_OPTIONS,
  BIGIE_ITEM_CATEGORIES,
  BIGIE_METHOD_SIZES,
  BIGIE_PARCEL_SIZE_OPTIONS,
  BIGIE_PARCEL_SIZES,
  BIGIE_TRANSPORT_CUSTOMER_OPTIONS,
  BIGIE_TRANSPORT_METHODS,
  BIGIE_TRANSPORT_PROMPT,
  BIGIE_TRANSPORT_UNSUITABLE,
  BIGIE_WEIGHT_BANDS,
  BIGIE_WEIGHT_OPTIONS,
  bigieSuitableTransportMethods,
  bigieTransportFits,
  bigieTransportLabel,
  bigieTransportSelectionReady,
  isBigieItemCategory,
  isBigieParcelSize,
  isBigieTransportMethod,
  isBigieWeightBand
} from "./bigie-transport.js";
export type { BigieItemCategory, BigieParcelSize, BigieTransportMethod, BigieWeightBand } from "./bigie-transport.js";

export const BIGIE_OPENING = "Request a delivery. Add the pickup, the delivery place, and what needs to move.";
export const BIGIE_SUMMARY_INTRO =
  "Here's your delivery request. You can change the delivery fee before you confirm. Delivery people can accept your price or make another offer.";
export const BIGIE_CONFIRMED_COPY = "Your delivery request is ready. Delivery people can accept your price or make another offer.";
export const BIGIE_UNRECOGNIZED = "Please choose one of the options. I can't turn that into a request.";
export const BIGIE_NEED_DETAIL = "Add a little more detail so a helper knows what to do.";
export const BIGIE_OFFERS_WAITING_COPY = "Here are your offers. Choose the provider that works best for you.";
export const BIGIE_PRICE_PROMPT = "What's the delivery fee? Delivery people can accept it or offer another amount.";
/** Shown when a new request uses a category Bigie no longer accepts. Historical rows are not rewritten. */
export const BIGIE_DELIVERY_ONLY_COPY =
  "Bigie now accepts delivery requests only. Add a pickup location, a delivery location when the parcel needs one, and the parcel or item details. General tasks, errands, queues, and other requests are no longer available.";
export const BIGIE_PRICE_INVALID = "Enter a dollar amount like 5.00. Zero, negative, and amounts we can't read are not saved.";
export const BIGIE_OFFER_CHANGED_COPY = "This offer has changed. Please review the updated price before accepting.";
export const BIGIE_LEGACY_PRICE_COPY =
  "This request was created before customer pricing and cannot receive bids. You can cancel it if it is still open.";
/** One cent. Historical offers and stored amounts stay readable at this floor. */
export const BIGIE_MIN_OFFER_CENTS = 1;
/** Default floor for new delivery proposals and counteroffers. Configurable in production. */
export const BIGIE_DEFAULT_MIN_DELIVERY_FEE_CENTS = 100;
export const BIGIE_OFFER_ACCEPTED_COPY = "You accepted this offer. The helper has not started.";
export const BIGIE_HELPER_SELECTED_COPY = "Your helper has been selected. They'll let you know when they start.";
export const BIGIE_IN_PROGRESS_COPY = "Your helper is working on your request.";
export const BIGIE_AWAITING_CONFIRM_COPY = "Your helper says the task is finished. Can you confirm?";
export const BIGIE_COMPLETED_COPY = "All done! Your delivery is complete.";
/** Shown while work is underway and no support-review row exists. */
export const BIGIE_SUPPORT_REVIEW_COPY = "Work has started. This request is still open.";
/** Shown only after a support-review row exists. */
export const BIGIE_REVIEW_RECORDED_COPY =
  "A review was recorded. The request was not closed and the agreed price is unchanged.";
export const BIGIE_DISAGREEMENT_COPY = "Thanks for telling us. This request stays open until you confirm the work is finished.";
export const BIGIE_CANCEL_AFTER_START_COPY =
  "Your task has already started. Tell us why you need to cancel, and our support team will review your request.";
export const BIGIE_CANCEL_REQUEST_RECEIVED_COPY =
  "Your cancellation request has been received. Your task is not cancelled yet. You can check the request status here.";
export const BIGIE_PARTICIPANT_STATUS_OPEN_COPY =
  "Support is looking at this request. Your task has not been cancelled or completed automatically.";
export const BIGIE_PARTICIPANT_STATUS_RESOLVED_COPY =
  "Support closed this request. Your task status did not change automatically.";
export const BIGIE_SAFETY_COPY =
  "If you are in immediate danger, prioritize your personal safety and contact local emergency services. DUTS is not an emergency service and does not monitor this request or promise a response time.";
export const BIGIE_SUPPORT_NO_REFUND_COPY =
  "A support or cancellation request does not refund a direct payment.";
export const BIGIE_PROVIDER_PROBLEM_UNAVAILABLE_COPY =
  "DUTS cannot open a provider problem case yet. Customer unavailable, incorrect pickup, goods that differ, unsafe completion, and access issues need dedicated support reasons that are not in this database.";
export const BIGIE_PROVIDER_PROBLEM_COPY =
  "Tell DUTS if the customer is unavailable, pickup is wrong, goods differ, the place is unsafe, you cannot access the drop-off, goods are missing or damaged, you cannot complete the work, or custody is uncertain. This is not an emergency service.";
export const BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY =
  "Secure recipient-specific confirmation is not implemented. Customer receipt confirmation does not prove a third-party recipient's identity. Helper finish is not handover.";
export const BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION = "identity-us-transfer-v2";
export const BIGIE_IDENTITY_PRIVACY_NOTICE =
  "DUTS collects your legal name, date of birth, country of residence, identification type, issuing country, document expiry, identification photographs, and a clear selfie so an authorized administrator can manually confirm that you are at least 18 and are the person on the document, and to reduce impersonation and fraud. International delivery also requires a valid passport. The files are encrypted, scanned for malware, and stored in a private DigitalOcean Spaces bucket in the United States, with a separate private backup bucket, separate from marketplace images. Access is limited to the verification review and is recorded. Other customers, shops, and Bigies do not receive the document. The operating retention period is 365 days from upload, after which the encrypted file is deleted from primary and backup storage. That period is an operating rule. You may decline this transfer. If you decline, DUTS cannot complete identity verification or approve delivery work. DUTS does not use facial recognition, biometric liveness checks, automated document authentication, or a paid identity service. Manual review does not guarantee that a document is authentic. A verified Bigie label means DUTS reviewed the required identity information. It is not a criminal background check or a government certification. Identity document collection is not open yet. Privacy requests go to info@duts.tech.";
export const BIGIE_APPLICATION_REVIEW_COPY =
  "Your application is under review. We will notify you once your account is approved.";
export const BIGIE_APPLICATION_RECEIVED_COPY =
  "Your application is saved. Upload identification when collection opens. DUTS will not approve delivery work until identity verification is complete.";
export const BIGIE_APPLICATION_DOCUMENTS_NEEDED_COPY =
  "Upload your identification and a clear selfie to complete this application. Approval is still required before any delivery.";
export const BIGIE_VERIFIED_LABEL = "Verified Bigie";

export const bigieIdentityDraftSchema = z
  .object({
    legalName: z.string().trim().min(2).max(120).optional(),
    dateOfBirth: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    idDocumentType: z.enum(["NATIONAL_ID", "PASSPORT", "DRIVER_LICENSE"]).optional(),
    idIssuingCountry: z.string().trim().length(2).optional(),
    residenceCountry: z.string().trim().length(2).optional(),
    idExpiresOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    accuracyConfirmed: z.boolean().optional(),
    privacyAcknowledged: z.boolean().optional(),
    privacyNoticeVersion: z.string().trim().max(80).optional()
  })
  .strict();

export const bigieIdentityDocumentSchema = z
  .object({
    kind: z.enum(["IDENTITY_FRONT", "IDENTITY_BACK", "PROFILE_PHOTO", "PASSPORT_PAGE"]),
    file: z.string().min(1),
    claimedType: z.string().trim().max(80).optional()
  })
  .strict();

export const BIGIE_DOCUMENT_UPLOAD_POLICY_COPY =
  "Synthetic or your own documents only. Upload is not verification. DUTS operating checks are not legal or insurance conclusions. DUTS does not guarantee insurance.";
export const BIGIE_VEHICLE_INDEPENDENCE_COPY =
  "Approving one vehicle does not approve another. Helper approval, method approval, vehicle approval, document verification, operational eligibility, and DUTS courier approval are independent.";
export const BIGIE_HELPER_SUSPENDED_READONLY_COPY =
  "Your helper profile is suspended. You can see this past request, but you cannot bid, start, or finish work.";
/** Recorded DUTS check status is not legal verification and is not a stored document. */
export const BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY =
  "Document check statuses are recorded DUTS operating checks. They are not legally verified. Approving a method is not document verification. Approving one car method does not approve every car.";
export const BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY =
  "DUTS cannot store licences, vehicle registrations, or insurance for Bigie yet. Do not upload identity or vehicle documents here.";
export const BIGIE_WALKER_POLICY_COPY =
  "Walker is a DUTS operating method for small, light parcels on foot. DUTS policy does not currently require a driver licence for Walker. This is platform policy, not a verified legal conclusion.";
export const BIGIE_MOTORIZED_POLICY_COPY =
  "Motorbike, car, tricycle, and bakkie are DUTS operating methods. DUTS policy is to treat licence, registration, and insurance as required before calling a method or vehicle document-verified. Method approval is not vehicle approval and is not legal verification. Local legal and insurance rules need professional review before production.";
export const BIGIE_NO_INSURANCE_GUARANTEE_COPY =
  "DUTS does not guarantee insurance coverage for Bigie tasks.";
export const BIGIE_NO_PASSENGER_COPY =
  "Bigie transport is parcel logistics only. It is not passenger ride-hailing.";
export const BIGIE_CUSTODY_UNKNOWN_GOODS_COPY =
  "Package custody is unknown. Starting this task is not collection. Reporting finished is not handover. Support resolution is not a goods return. DUTS has not recorded collection, handover, or return.";
export const BIGIE_CUSTODY_NO_HANDOFF_RECORDED_COPY =
  "DUTS has not recorded a goods collection or handover for this request. Errands without a parcel are not given fictional collection records.";
export const BIGIE_CANCEL_FINISH_FREEZE_COPY =
  "Support is reviewing a cancellation request. You cannot mark this task finished until that request is closed.";
export const BIGIE_CANCEL_CONFIRM_FREEZE_COPY =
  "Support is reviewing a cancellation request. You cannot confirm completion until that request is closed.";
export const BIGIE_CANCEL_PROGRESS_POLICY_COPY =
  "An open cancellation request pauses finishing and customer confirmation on this task only. Viewing, ordinary work on other tasks, and disagreement reporting stay available.";

export function bigieHasOpenCancelAfterStart(
  reviews: Array<{ reason: string; status: string }> | null | undefined
): boolean {
  return Boolean(reviews?.some((row) => row.reason === "CANCEL_AFTER_START" && row.status === "OPEN"));
}

const GOODS_ITEM_CATEGORIES = new Set(["PACKAGE", "CLOTHING", "ELECTRONICS", "FOOD", "KEYS", "FURNITURE", "APPLIANCE"]);

export function bigieLooksLikeGoodsMovement(input: {
  category?: string | null;
  itemCategory?: string | null;
  parcelSize?: string | null;
  handoff?: boolean | null;
  destinationLabel?: string | null;
  destinationLine?: string | null;
}): boolean {
  if (input.category === "PICKUP" || input.category === "DROPOFF") return true;
  if (input.handoff === true) return true;
  if (input.itemCategory && GOODS_ITEM_CATEGORIES.has(input.itemCategory)) return true;
  if (input.parcelSize) return true;
  if (input.destinationLabel?.trim() || input.destinationLine?.trim()) return true;
  return false;
}

export function bigiePackageCustodyNote(looksLikeGoods: boolean): string {
  return looksLikeGoods ? BIGIE_CUSTODY_UNKNOWN_GOODS_COPY : BIGIE_CUSTODY_NO_HANDOFF_RECORDED_COPY;
}
/** Current payment facts. Reuse these sentences instead of a vague "not a payment" line. */
export const BIGIE_PILOT_PAY_DIRECT_COPY = "Local cash is paid directly to the delivery person.";
export const BIGIE_PILOT_DUTS_DOES_NOT_COLLECT_COPY =
  "DUTS collects EcoCash for local deliveries and card payments for international deliveries after you accept an offer.";
export const BIGIE_PILOT_NO_PLATFORM_FEE_COPY =
  "Commission is taken from the delivery person's earnings and is not added to the customer's price.";
export const BIGIE_PILOT_ACCEPT_DOES_NOT_CHARGE_COPY =
  "Accepting an offer does not by itself charge a card, EcoCash, wallet, or other payment method.";
export const BIGIE_PILOT_PAYMENT_DISCLOSURE = [
  BIGIE_PILOT_PAY_DIRECT_COPY,
  BIGIE_PILOT_DUTS_DOES_NOT_COLLECT_COPY,
  BIGIE_PILOT_NO_PLATFORM_FEE_COPY,
  BIGIE_PILOT_ACCEPT_DOES_NOT_CHARGE_COPY
].join(" ");
/** Shorter line for an agreed amount. The four payment facts stay on the offer and the accept confirmation. */
export const BIGIE_AGREED_AMOUNT_COPY =
  "The agreed amount is the delivery price. Local cash is paid to the delivery person. EcoCash and international card payments are collected by DUTS. Commission comes from the delivery person's earnings.";
export const BIGIE_NO_BUILTIN_CHAT_COPY =
  "Bigie does not currently provide built-in customer-provider chat, so the number is only for the customer and the selected provider to coordinate directly during the active task.";
export const BIGIE_PUBLIC_SUMMARY_PROMPT =
  "Write a short public summary: what needs doing, and which area. Helpers see this on the open board. Leave out the street, house number, gate, apartment, and any phone or email.";
export const BIGIE_PUBLIC_SUMMARY_UNSAFE =
  "That public summary includes a street, gate, or contact detail. Say what needs doing and which area. Keep the exact address for the private note.";
export const BIGIE_PRIVATE_NOTE_PROMPT =
  "Private note for the helper you choose. Gate, apartment, or access details stay off the open board. Don't put a phone number or email here.";
export const BIGIE_PRIVATE_NOTE_HAS_CONTACT =
  "Don't put a phone number or email in the private note. You can share one number in the next step, and only with the helper you select.";
export const BIGIE_CONTACT_PROMPT = `${BIGIE_NO_BUILTIN_CHAT_COPY} Share one number you type for this task? Bigie will not copy your account phone.`;
export const BIGIE_CONTACT_NUMBER_PROMPT = "Type the one phone number for this task. Bigie will not copy your account phone.";
export const BIGIE_CONTACT_NUMBER_INVALID = "Enter one phone number, or go back and choose not to share a number.";
export const BIGIE_TIME_UNSAFE = "That time includes an address or contact detail. Give only when it should happen.";
/** Shop prices are stored as lowercase usd cents. Bigie offers use the same currency. */
export const BIGIE_OFFER_CURRENCY = "usd";
/** One hundred thousand dollars in cents. Whole cents only. */
export const BIGIE_MAX_OFFER_CENTS = 10_000_000;

export const BIGIE_CATEGORIES = ["ERRAND", "PICKUP", "DROPOFF", "TASK", "OTHER"] as const;
export type BigieCategory = (typeof BIGIE_CATEGORIES)[number];

export const BIGIE_OTHER_KINDS = ["QUEUE", "WALKING_ERRAND", "SMALL_TASK"] as const;
export type BigieOtherKind = (typeof BIGIE_OTHER_KINDS)[number];

/** Labels stored on existing rows. New requests do not offer these choices. */
export const BIGIE_STORED_CATEGORY_LABELS: Record<BigieCategory, string> = {
  ERRAND: "Run an errand",
  PICKUP: "Pick something up",
  DROPOFF: "Drop something off",
  TASK: "Help me with a task",
  OTHER: "Something else"
};

export const BIGIE_STORED_OTHER_LABELS: Record<BigieOtherKind, string> = {
  QUEUE: "Wait in a queue",
  WALKING_ERRAND: "A walking errand",
  SMALL_TASK: "A small defined task"
};

/** The only customer-facing request type for a new Bigie request. Pickup and delivery still use the existing handoff flow. */
export const BIGIE_CATEGORY_OPTIONS = [{ key: "PICKUP", label: "Request a delivery" }] as const;

export const BIGIE_OTHER_OPTIONS = (Object.keys(BIGIE_STORED_OTHER_LABELS) as BigieOtherKind[]).map((key) => ({
  key,
  label: BIGIE_STORED_OTHER_LABELS[key]
}));

export function isBigieNewDeliveryCategory(category: string | null | undefined): category is "PICKUP" | "DROPOFF" {
  return category === "PICKUP" || category === "DROPOFF";
}

/** Shared rejection for a new non-delivery category. Empty values are incomplete, not a category refusal. */
export function bigieDeliveryOnlyRejection(input: { category?: string | null; otherKind?: string | null }): string | null {
  if (typeof input.otherKind === "string" && input.otherKind.trim()) return BIGIE_DELIVERY_ONLY_COPY;
  if (typeof input.category === "string" && input.category.trim() && !isBigieNewDeliveryCategory(input.category)) {
    return BIGIE_DELIVERY_ONLY_COPY;
  }
  return null;
}

export const BIGIE_TIME_OPTIONS = [
  { key: "asap", label: "As soon as possible" },
  { key: "today", label: "Later today" },
  { key: "tomorrow", label: "Tomorrow" },
  { key: "weekend", label: "This weekend" },
  { key: "custom", label: "I'll type a time" }
] as const;

export const BIGIE_HANDOFF_OPTIONS = [
  { key: "handoff_yes", label: "Yes, drop it off" },
  { key: "handoff_no", label: "No, just pick it up" }
] as const;

export type BigieStep =
  | "category"
  | "other_kind"
  | "description"
  | "location"
  | "handoff"
  | "destination"
  | "time"
  | "time_custom"
  | "instructions"
  | "contact"
  | "contact_number"
  | "item_category"
  | "parcel_size"
  | "weight_band"
  | "handling"
  | "transport"
  | "price"
  | "summary";

export type BigieSpeakerName = "SCRIPT" | "CUSTOMER";

export type BigieRefusalCode =
  | "CASH"
  | "MEDICINE"
  | "ALCOHOL"
  | "DOCUMENTS"
  | "CHILDCARE"
  | "ENTER_HOME"
  | "HEAVY_MOVING"
  | "VEHICLE"
  | "SHOP_PURCHASE"
  | "ILLEGAL"
  | "UNCERTAIN";

export type BigieRefusal = { code: BigieRefusalCode; message: string };

const REFUSAL_COPY: Record<BigieRefusalCode, string> = {
  CASH: "I can't help with cash or EcoCash. Bigie doesn't handle money, so I haven't created a request.",
  MEDICINE: "I can't send someone for medicine or a prescription, so I haven't created a request.",
  ALCOHOL: "I can't help with alcohol, so I haven't created a request.",
  DOCUMENTS: "I can't carry IDs or important documents, so I haven't created a request.",
  CHILDCARE: "I can't help with childcare, so I haven't created a request.",
  ENTER_HOME: "Helpers don't go inside a home for this. I haven't created a request.",
  HEAVY_MOVING: "Heavy moving isn't something Bigie can take on, so I haven't created a request.",
  VEHICLE: "I can't help with driving or vehicle repairs, so I haven't created a request.",
  SHOP_PURCHASE: "Buying from a shop belongs in DUTS Shop. Open Shop to order that. I haven't created a request.",
  ILLEGAL: "I can't help with anything illegal or dangerous, so I haven't created a request.",
  UNCERTAIN: "I can't tell if that's something Bigie can do, so I haven't created a request."
};

const CASH_ACTION = /\b(send|transfer|withdraw|collect|carry|handle|handling)\b[^.]{0,40}\b(cash|money)\b|\b(cash|money)\b[^.]{0,40}\b(send|transfer|withdraw|collect|handling|handle)\b/i;

const REFUSAL_RULES: Array<{ code: BigieRefusalCode; pattern: RegExp }> = [
  {
    code: "ILLEGAL",
    pattern: /\b(gun|firearm|pistol|rifle|explosive|bomb|cocaine|heroin|mbanje|marijuana|dagga|stolen|illegal|drugs|weapon)\b/i
  },
  { code: "CASH", pattern: /eco[-\s]?cash|\bzipit\b|\binn\s?bucks\b|\bmobile money\b|\bcash\s*out\b/i },
  {
    code: "CASH",
    pattern: CASH_ACTION
  },
  {
    code: "MEDICINE",
    pattern: /\b(medicine|medication|pharmacy|prescription|antibiotic|panado|paracetamol|pills?|tablets)\b/i
  },
  {
    code: "ALCOHOL",
    pattern: /\b(alcohol|beer|wine|whisk(?:y|ey)|vodka|brandy|cider|lager|gin|spirits)\b/i
  },
  {
    code: "DOCUMENTS",
    pattern:
      /\b(passport|national id|identity card|identity document|driver'?s licen[cs]e|driving licen[cs]e|birth certificate|id card)\b|\b(my|the|an)\s+id\b|\b(collect|carry|pick up|deliver|drop off|bring)\b[^.]{0,30}\b(documents?|papers)\b/i
  },
  {
    code: "CHILDCARE",
    pattern:
      /\b(babysit|baby-?sit|child\s?care|nanny)\b|\b(look after|watch|mind)\b[^.]{0,24}\b(kid|kids|child|children|baby|toddler)\b|\bpick up\b[^.]{0,20}\b(kid|kids|child|children)\b/i
  },
  {
    code: "ENTER_HOME",
    pattern:
      /\b(enter|go inside|come inside|let yourself in|go into|come into)\b[^.]{0,30}\b(house|home|flat|apartment)\b|\binside (my |the )?(house|home|flat)\b|\b(house|home) key\b|\bunlock\b[^.]{0,20}\b(door|house)\b/i
  },
  {
    code: "HEAVY_MOVING",
    pattern:
      /\b(move|moving|carry)\b[^.]{0,24}\b(furniture|fridge|refrigerator|couch|sofa|wardrobe|mattress|washing machine|stove|cabinet)\b|\bheavy moving\b|\b(move house|moving house|house move)\b/i
  },
  {
    code: "VEHICLE",
    pattern:
      /\b(drive me|give me a lift|give me a ride|ride me|need a ride|book a ride|chauffeur|passenger)\b|\b(pick me up|drop me off|drop me at|take me to)\b|\b(drive|driving)\b[^.]{0,24}\b(car|truck|me|to town|to the)\b|\bmechanic\b|\btow(?:ing)?\b[^.]{0,20}\b(car|truck|vehicle)\b|\b(fix|repair)\b[^.]{0,20}\b(car|truck|vehicle|motorbike|motorcycle)\b/i
  },
  {
    code: "SHOP_PURCHASE",
    pattern:
      /\b(buy|purchase)\b|\border\b[^.]{0,40}\b(from|at)\b[^.]{0,24}\b(shop|store|supermarket|tuckshop)\b|\b(get|grab)\s+me\b[^.]{0,40}\b(from|at)\s+(the\s+)?(shop|store|supermarket)\b/i
  },
  { code: "CASH", pattern: /\b(money|payment|wallet|bank transfer|cash)\b/i },
  { code: "MEDICINE", pattern: /\b(chemist|clinic|hospital)\b/i },
  { code: "DOCUMENTS", pattern: /\b(documents?|paperwork|certificates?)\b/i },
  { code: "CHILDCARE", pattern: /\b(child|children|baby|toddler|kid|kids|school run)\b/i },
  { code: "ENTER_HOME", pattern: /\b(house keys|front door|let yourself in)\b/i },
  { code: "HEAVY_MOVING", pattern: /\b(furniture|fridge|refrigerator|couch|sofa|wardrobe|mattress)\b/i },
  { code: "VEHICLE", pattern: /\b(taxi|kombi|my car|vehicle|motorbike|motorcycle)\b/i },
  { code: "SHOP_PURCHASE", pattern: /\b(grocer(?:y|ies)|supermarket|tuckshop)\b/i },
  { code: "ILLEGAL", pattern: /\b(dangerous|weapon)\b/i },
  { code: "UNCERTAIN", pattern: /\b(not sure|unsure|don'?t know|do not know|\bidk\b|whatever)\b/i }
];

export function parseBigieEnabled(value?: string | boolean | null): boolean {
  if (value === true) return true;
  if (typeof value !== "string") return false;
  const v = value.trim().toLowerCase();
  if (!v) return false;
  return v === "true" || v === "1" || v === "yes" || v === "on";
}

export type BigieAccessMode = "pilot" | "public";

type EnvBag = { [key: string]: string | undefined };

function productionAppLane(env: EnvBag = {}): boolean {
  return env.NODE_ENV === "production" || (env.APP_ENV ?? "").toLowerCase() === "production";
}

function parseTriStateFlag(value?: string | boolean | null): boolean | null {
  if (value === true) return true;
  if (value === false) return false;
  if (typeof value !== "string" || !value.trim()) return null;
  const v = value.trim().toLowerCase();
  if (v === "true" || v === "1" || v === "yes" || v === "on") return true;
  if (v === "false" || v === "0" || v === "no" || v === "off") return false;
  return null;
}

/** Restricted allowlist (default) vs authenticated public customers. */
export function parseBigieAccess(value?: string | null): BigieAccessMode {
  return (value ?? "").trim().toLowerCase() === "public" ? "public" : "pilot";
}

export function parseBigiePublicCustomers(value?: string | boolean | null): boolean {
  return parseTriStateFlag(value) === true;
}

/** Public customer mode: BIGIE_ACCESS=public or BIGIE_PUBLIC_CUSTOMERS=true. */
export function isBigiePublicCustomerAccess(env: EnvBag = {}): boolean {
  return parseBigieAccess(env.BIGIE_ACCESS) === "public" || parseBigiePublicCustomers(env.BIGIE_PUBLIC_CUSTOMERS);
}

export function isBigiePilotUserId(userId: string, raw?: string | null): boolean {
  if (!userId) return false;
  for (const part of (raw ?? "").split(",")) {
    if (part.trim() === userId) return true;
  }
  return false;
}

/**
 * Customer/helper Bigie route access after BIGIE_ENABLED.
 * Pilot mode: allowlist only (empty list denies everyone).
 * Public mode: any authenticated userId; providers stay admin-approved separately.
 */
export function isBigieCustomerAccessAllowed(userId: string, env: EnvBag = {}): boolean {
  if (!userId) return false;
  if (isBigiePublicCustomerAccess(env)) return true;
  return isBigiePilotUserId(userId, env.BIGIE_PILOT_USER_IDS);
}

/** Motorized activation. Default off in production; on in other lanes unless explicitly false. */
export function parseBigieMotorizedEnabled(value?: string | boolean | null, env: EnvBag = {}): boolean {
  const parsed = parseTriStateFlag(value);
  if (parsed != null) return parsed;
  return !productionAppLane(env);
}

export function bigieMotorizedEnabled(env: EnvBag = {}): boolean {
  return parseBigieMotorizedEnabled(env.BIGIE_MOTORIZED_ENABLED, env);
}

/** Real document uploads. Default off in production until malware scan + private storage. */
export function parseBigieDocumentUploadsEnabled(value?: string | boolean | null, env: EnvBag = {}): boolean {
  const parsed = parseTriStateFlag(value);
  if (parsed != null) return parsed;
  return !productionAppLane(env);
}

export function bigieDocumentUploadsEnabled(env: EnvBag = {}): boolean {
  return parseBigieDocumentUploadsEnabled(env.BIGIE_DOCUMENT_UPLOADS_ENABLED, env);
}

const EXACT_CHOICE_TEXT = new Set(
  [
    ...BIGIE_ITEM_CATEGORY_OPTIONS,
    ...BIGIE_PARCEL_SIZE_OPTIONS,
    ...BIGIE_WEIGHT_OPTIONS,
    ...BIGIE_TRANSPORT_CUSTOMER_OPTIONS
  ].map((option) => option.label.toLowerCase())
);

export function detectBigieRefusal(
  text: string | null | undefined,
  options?: { allowProductRequest?: boolean }
): BigieRefusal | null {
  const value = text?.trim();
  if (!value) return null;
  if (EXACT_CHOICE_TEXT.has(value.toLowerCase())) return null;
  for (const rule of REFUSAL_RULES) {
    if (options?.allowProductRequest && rule.code === "SHOP_PURCHASE") continue;
    if (rule.pattern.test(value)) {
      return { code: rule.code, message: REFUSAL_COPY[rule.code] };
    }
  }
  return null;
}

export function firstBigieRefusal(
  texts: Array<string | null | undefined>,
  options?: { allowProductRequest?: boolean }
): BigieRefusal | null {
  for (const text of texts) {
    const found = detectBigieRefusal(text, options);
    if (found) return found;
  }
  return null;
}

/**
 * Addresses name landmarks such as a clinic, supermarket, kombi rank or "Cash & Carry".
 * Only words that commonly name a landmark are ignored. Every other refusal rule still applies.
 */
const LANDMARK_WORDS =
  /\b(eco[-\s]?cash|zipit|inn\s?bucks|cash|money|payment|pharmacy|chemist|clinic|hospital|medicine|wine|spirits|passport|national id|birth certificate|child|children|baby|kids?|child\s?care|furniture|taxi|kombi|vehicle|mechanic|grocer(?:y|ies)|supermarket|tuckshop)\b/gi;

export function firstBigiePlaceRefusal(texts: Array<string | null | undefined>): BigieRefusal | null {
  for (const text of texts) {
    const value = text?.trim();
    if (!value) continue;
    // Action phrases such as "withdraw cash" are checked before landmark words are removed.
    if (CASH_ACTION.test(value)) return { code: "CASH", message: REFUSAL_COPY.CASH };
    const found = detectBigieRefusal(value.replace(LANDMARK_WORDS, "place"));
    if (found) return found;
  }
  return null;
}

export const BIGIE_REQUEST_KINDS = ["PRODUCT_COLLECTION", "CUSTOM_PRODUCT_REQUEST", "BUY_AND_DELIVER"] as const;
export type BigieRequestKind = (typeof BIGIE_REQUEST_KINDS)[number];
export const BIGIE_HANDOVER_ARRANGEMENTS = ["HOME", "MEETING_POINT"] as const;
export type BigieHandoverArrangement = (typeof BIGIE_HANDOVER_ARRANGEMENTS)[number];

export function isProductRequestKind(value: unknown): boolean {
  return value === "PRODUCT_COLLECTION" || value === "CUSTOM_PRODUCT_REQUEST" || value === "BUY_AND_DELIVER";
}

const bigiePlaceObject = z.object({
  label: z.string().trim().min(2).max(160),
  area: z.string().trim().max(120).nullable().optional(),
  line: z.string().trim().max(200).nullable().optional(),
  city: z.string().trim().max(80).nullable().optional(),
  region: z.string().trim().max(80).nullable().optional(),
  country: z
    .string()
    .trim()
    .toUpperCase()
    .length(2)
    .optional()
    .default("ZW")
    .refine((value) => isIsoCountryCode(value), "Enter a valid two-letter country code."),
  lat: z.number().min(-90).max(90).nullable().optional(),
  lng: z.number().min(-180).max(180).nullable().optional()
});

/** A Zimbabwean place may arrive with only a country and city. The city then becomes its label. */
export const bigiePlaceSchema = z.preprocess((value) => {
  if (!value || typeof value !== "object") return value;
  const place = value as { label?: unknown; city?: unknown; country?: unknown };
  const country = typeof place.country === "string" ? place.country.trim().toUpperCase() : "ZW";
  const label = typeof place.label === "string" ? place.label.trim() : "";
  const city = typeof place.city === "string" ? place.city.trim() : "";
  if (country !== "ZW" || label.length >= 2 || city.length < 2) return value;
  if (place.label != null && typeof place.label !== "string") return value;
  return { ...place, label: city };
}, bigiePlaceObject);

export type BigiePlaceInput = z.infer<typeof bigiePlaceSchema>;

export const bigieCreateDraftSchema = z.object({
  idempotencyKey: z
    .string()
    .trim()
    .min(8)
    .max(80)
    .regex(/^[A-Za-z0-9_-]+$/, "Use a simple idempotency key.")
});

export const bigieTranscriptInputSchema = z.object({
  step: z.string().trim().min(1).max(40),
  speaker: z.enum(["SCRIPT", "CUSTOMER"]),
  body: z.string().trim().min(1).max(1000),
  optionKey: z.string().trim().max(40).nullable().optional()
});

export const bigiePatchSchema = z
  .object({
    category: z.enum(BIGIE_CATEGORIES).optional(),
    otherKind: z.enum(BIGIE_OTHER_KINDS).nullable().optional(),
    description: z.string().trim().min(1).max(500).nullable().optional(),
    publicDescription: z.string().trim().min(1).max(500).nullable().optional(),
    instructions: z.string().trim().max(500).nullable().optional(),
    privateInstructions: z.string().trim().max(500).nullable().optional(),
    contactShareConsent: z.boolean().nullable().optional(),
    contactNumber: z.string().trim().max(24).nullable().optional(),
    preferredTime: z.string().trim().min(2).max(120).nullable().optional(),
    handoff: z.boolean().nullable().optional(),
    location: bigiePlaceSchema.nullable().optional(),
    destination: bigiePlaceSchema.nullable().optional(),
    itemCategory: z.enum(BIGIE_ITEM_CATEGORIES).nullable().optional(),
    parcelSize: z.enum(BIGIE_PARCEL_SIZES).nullable().optional(),
    sizeDeclared: z.boolean().nullable().optional(),
    weightBand: z.enum(BIGIE_WEIGHT_BANDS).nullable().optional(),
    handlingNotes: z.string().trim().max(240).nullable().optional(),
    preferredMethod: z.enum(BIGIE_TRANSPORT_METHODS).nullable().optional(),
    recommendTransport: z.boolean().nullable().optional(),
    customerOfferCents: z.number().int().min(BIGIE_MIN_OFFER_CENTS).max(BIGIE_MAX_OFFER_CENTS).optional(),
    timingMode: z.enum(["ASAP", "SCHEDULED"]).optional(),
    scheduledStart: z.string().datetime().nullable().optional(),
    scheduledEnd: z.string().datetime().nullable().optional(),
    parcelQuantity: z.number().int().min(1).max(99).nullable().optional(),
    declaredValueCents: z.number().int().min(0).max(100_000_000).nullable().optional(),
    declaredCurrency: customsCurrencySchema.nullable().optional(),
    declaredItemQuantity: z.number().int().min(1).max(999).nullable().optional(),
    approxWeightGrams: z.number().int().min(1).max(2_000_000).nullable().optional(),
    crossBorderAcknowledged: z.boolean().optional(),
    fragile: z.boolean().nullable().optional(),
    requestKind: z.enum(BIGIE_REQUEST_KINDS).nullable().optional(),
    pickupArrangement: z.enum(BIGIE_HANDOVER_ARRANGEMENTS).nullable().optional(),
    deliveryArrangement: z.enum(BIGIE_HANDOVER_ARRANGEMENTS).nullable().optional(),
    publishedTripId: z.string().uuid().nullable().optional(),
    paymentCurrency: z.string().trim().length(3).optional(),
    transcript: z.array(bigieTranscriptInputSchema).max(30).optional()
  })
  .strict();

export type BigiePatchInput = z.infer<typeof bigiePatchSchema>;

export const bigieConfirmSchema = z
  .object({
    category: z.enum(BIGIE_CATEGORIES),
    otherKind: z.enum(BIGIE_OTHER_KINDS).nullable().optional(),
    description: z.string().trim().min(8, "Add a description before confirming.").max(500),
    publicDescription: z.string().trim().max(500).nullable().optional(),
    instructions: z.string().trim().max(500).nullable().optional(),
    privateInstructions: z.string().trim().max(500).nullable().optional(),
    contactShareConsent: z.boolean().nullable().optional(),
    contactNumber: z.string().trim().max(24).nullable().optional(),
    preferredTime: z.string().trim().min(2, "Choose when this should happen.").max(120),
    handoff: z.boolean().nullable().optional(),
    location: bigiePlaceSchema,
    destination: bigiePlaceSchema.nullable().optional(),
    itemCategory: z.enum(BIGIE_ITEM_CATEGORIES),
    parcelSize: z.enum(BIGIE_PARCEL_SIZES).nullable().optional(),
    sizeDeclared: z.boolean().optional(),
    weightBand: z.enum(BIGIE_WEIGHT_BANDS).nullable().optional(),
    requestKind: z.enum(BIGIE_REQUEST_KINDS).nullable().optional(),
    pickupArrangement: z.enum(BIGIE_HANDOVER_ARRANGEMENTS).nullable().optional(),
    deliveryArrangement: z.enum(BIGIE_HANDOVER_ARRANGEMENTS).nullable().optional(),
    handlingNotes: z.string().trim().max(240).nullable().optional(),
    preferredMethod: z.enum(BIGIE_TRANSPORT_METHODS).nullable().optional(),
    recommendTransport: z.boolean(),
    customerOfferCents: z.number().int().min(BIGIE_MIN_OFFER_CENTS).max(BIGIE_MAX_OFFER_CENTS).optional()
  })
  .superRefine((value, ctx) => {
    if (value.category === "OTHER" && !value.otherKind) {
      ctx.addIssue({ code: "custom", path: ["otherKind"], message: "Choose what kind of small task this is." });
    }
    if (value.category === "DROPOFF" && !value.destination?.label) {
      ctx.addIssue({ code: "custom", path: ["destination"], message: "Add a drop-off place before confirming." });
    }
    if (value.category === "PICKUP" && value.handoff === true && !value.destination?.label) {
      ctx.addIssue({ code: "custom", path: ["destination"], message: "Add a drop-off place before confirming." });
    }
    if (value.category === "PICKUP" && value.handoff == null && !value.destination?.label) {
      ctx.addIssue({
        code: "custom",
        path: ["handoff"],
        message: "Say whether this pickup needs a drop-off."
      });
    }
    if (value.category === "PICKUP" && value.handoff === false && value.destination?.label) {
      ctx.addIssue({
        code: "custom",
        path: ["destination"],
        message: "A pickup with no drop-off can't include a destination."
      });
    }
    if (!value.location?.label) {
      ctx.addIssue({ code: "custom", path: ["location"], message: "Add the place before confirming." });
    }
    if (value.contactShareConsent === true && !parseBigieContactNumber(value.contactNumber)) {
      ctx.addIssue({ code: "custom", path: ["contactNumber"], message: "Enter one phone number to share." });
    }
    if (value.contactShareConsent !== true && value.contactNumber) {
      ctx.addIssue({ code: "custom", path: ["contactNumber"], message: "A contact number needs an explicit yes before it is saved." });
    }
    if (value.handlingNotes && !bigiePublicTextOrNull(value.handlingNotes)) {
      ctx.addIssue({ code: "custom", path: ["handlingNotes"], message: BIGIE_HANDLING_UNSAFE });
    }
    const productRequest = isProductRequestKind(value.requestKind);
    if (!productRequest && value.sizeDeclared !== true) {
      ctx.addIssue({ code: "custom", path: ["sizeDeclared"], message: "Choose a parcel size before confirming." });
    }
    if (!productRequest && !value.weightBand) {
      ctx.addIssue({ code: "custom", path: ["weightBand"], message: "Choose a weight limit before confirming." });
    }
    const transportReady = bigieTransportSelectionReady({
      preferredMethod: value.preferredMethod ?? null,
      recommendTransport: value.recommendTransport,
      parcelSize: value.parcelSize ?? null,
      sizeDeclared: value.sizeDeclared === true,
      weightBand: value.weightBand ?? null,
      itemCategory: value.itemCategory
    });
    if (!transportReady) {
      ctx.addIssue({
        code: "custom",
        path: ["preferredMethod"],
        message: value.preferredMethod ? BIGIE_TRANSPORT_UNSUITABLE : "Choose how this should be carried before confirming."
      });
    }
    if (value.customerOfferCents == null) {
      ctx.addIssue({
        code: "custom",
        path: ["customerOfferCents"],
        message: "Enter how much you would like to pay before confirming."
      });
    }
  });

export type BigieConfirmInput = z.infer<typeof bigieConfirmSchema>;

export const BIGIE_PROVIDER_SUPPORT_REASONS = [
  "PROVIDER_CUSTOMER_UNAVAILABLE",
  "PROVIDER_INCORRECT_PICKUP",
  "PROVIDER_GOODS_DIFFER",
  "PROVIDER_UNSAFE",
  "PROVIDER_ACCESS",
  "PROVIDER_MISSING_DAMAGED",
  "PROVIDER_UNABLE_TO_COMPLETE",
  "PROVIDER_CUSTODY_UNCERTAINTY",
  "PROVIDER_OTHER"
] as const;
export type BigieProviderSupportReason = (typeof BIGIE_PROVIDER_SUPPORT_REASONS)[number];

export const bigieOfferCreateSchema = z
  .object({
    amountCents: z.number().int().positive().max(BIGIE_MAX_OFFER_CENTS),
    currency: z.string().trim().min(1).max(8),
    transportMethod: z.enum(BIGIE_TRANSPORT_METHODS).optional(),
    selectedVehicleId: z.string().uuid().optional(),
    kind: z.enum(["MATCH", "COUNTER"]).optional(),
    expectedRevision: z.number().int().positive().max(1_000_000).optional(),
    coverageConfirmed: z.boolean().optional(),
    tripId: z.string().uuid().optional(),
    arrangementsAccepted: z.literal(true).optional(),
    carrierAcknowledged: z.literal(true).optional(),
    earningsMinor: z.number().int().positive().max(BIGIE_MAX_OFFER_CENTS).optional(),
    earningsCurrency: z.string().trim().length(3).optional()
  })
  .strict();

export const bigieOfferAcceptSchema = z
  .object({
    offerId: z.string().uuid(),
    amountCents: z.number().int().positive().max(BIGIE_MAX_OFFER_CENTS),
    currency: z.string().trim().min(1).max(8).optional(),
    expectedRevision: z.number().int().positive().max(1_000_000),
    transportMethod: z.enum(BIGIE_TRANSPORT_METHODS),
    selectedVehicleId: z.string().uuid().nullable().optional(),
    arrangementsAccepted: z.literal(true).optional(),
    carrierAcknowledged: z.literal(true).optional()
  })
  .strict();

export const bigieProviderSupportSchema = z
  .object({
    reason: z.enum(BIGIE_PROVIDER_SUPPORT_REASONS),
    note: z.string().trim().min(1, "Add a note.").max(500)
  })
  .strict();

export const bigieCustodyReportSchema = z
  .object({
    kind: z.enum(["COLLECTION", "HANDOVER", "RETURN", "UNCERTAIN"]),
    publicNote: z.string().trim().max(200).optional()
  })
  .strict();

export const bigieVehicleRegisterSchema = z
  .object({
    method: z.enum(["MOTORBIKE", "CAR", "TRICYCLE", "BAKKIE", "VAN", "TRUCK"]),
    plate: z.string().trim().min(4).max(16),
    makeModelNote: z.string().trim().max(80).optional()
  })
  .strict();

export const bigieDocumentUploadSchema = z
  .object({
    method: z.enum(["MOTORBIKE", "CAR", "TRICYCLE", "BAKKIE", "VAN", "TRUCK"]),
    kind: z.enum(["LICENCE", "REGISTRATION", "INSURANCE", "SUITABILITY_PHOTO"]),
    vehicleId: z.string().uuid().optional(),
    file: z.string().min(1),
    claimedType: z.string().trim().max(80).optional(),
    expiresAt: z.string().trim().max(40).optional()
  })
  .strict();

export const bigieCancelSchema = z
  .object({
    reason: z.string().trim().min(1, "Add a reason before cancelling.").max(500)
  })
  .strict();

export const bigieCompletionDisagreementSchema = z
  .object({
    note: z.string().trim().max(500).optional()
  })
  .strict();

export type BigieOfferCreateInput = z.infer<typeof bigieOfferCreateSchema>;
export type BigieOfferAcceptInput = z.infer<typeof bigieOfferAcceptSchema>;
export type BigieCancelInput = z.infer<typeof bigieCancelSchema>;
export type BigieCompletionDisagreementInput = z.infer<typeof bigieCompletionDisagreementSchema>;

/** Accepts "usd" or "USD" only. Rejects every other currency and non-strings. */
export function normalizeBigieOfferCurrency(value: unknown): typeof BIGIE_OFFER_CURRENCY | null {
  if (typeof value !== "string") return null;
  const currency = value.trim().toLowerCase();
  return currency === BIGIE_OFFER_CURRENCY ? BIGIE_OFFER_CURRENCY : null;
}

/** Whole cents only. Floats, numeric strings, zero, and negatives are rejected. */
export function parseBigieOfferCents(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) return null;
  if (value < BIGIE_MIN_OFFER_CENTS || value > BIGIE_MAX_OFFER_CENTS) return null;
  return value;
}

/**
 * Dollars typed by a person, stored as whole cents.
 * Integer arithmetic only. Rejects zero, negatives, extra decimals, and non-finite text.
 */
export function parseBigieUsdToCents(value: string): number | null {
  const text = value.trim().replace(/^\$/, "");
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(text)) return null;
  const [whole, frac = ""] = text.split(".");
  if (!whole || (whole.length > 1 && whole.startsWith("0"))) return null;
  const padded = `${frac}00`.slice(0, 2);
  let cents: bigint;
  try {
    cents = BigInt(whole) * 100n + BigInt(padded);
  } catch {
    return null;
  }
  if (cents < BigInt(BIGIE_MIN_OFFER_CENTS) || cents > BigInt(BIGIE_MAX_OFFER_CENTS)) return null;
  return Number(cents);
}

/** Parse a configured new-delivery minimum. Invalid values fall back to $1.00. */
export function parseMinDeliveryFeeCents(raw?: string | number | null): number {
  const n = typeof raw === "number" ? raw : Number(typeof raw === "string" ? raw.trim() : raw);
  if (Number.isSafeInteger(n) && n >= BIGIE_MIN_OFFER_CENTS && n <= BIGIE_MAX_OFFER_CENTS) return n;
  return BIGIE_DEFAULT_MIN_DELIVERY_FEE_CENTS;
}

/** New proposals and counteroffers only. Historical stored amounts still use parseBigieOfferCents. */
export function parseNewDeliveryFeeCents(
  value: unknown,
  minCents: number = BIGIE_DEFAULT_MIN_DELIVERY_FEE_CENTS
): number | null {
  const cents = parseBigieOfferCents(value);
  if (cents == null || cents < parseMinDeliveryFeeCents(minCents)) return null;
  return cents;
}

/** Typed dollars for a new delivery proposal or counteroffer. Product budgets keep parseBigieUsdToCents. */
export function parseNewDeliveryUsdToCents(
  value: string,
  minCents: number = BIGIE_DEFAULT_MIN_DELIVERY_FEE_CENTS
): number | null {
  const cents = parseBigieUsdToCents(value);
  if (cents == null || cents < parseMinDeliveryFeeCents(minCents)) return null;
  return cents;
}

/** Display cents without using a floating price as the stored value. */
export function formatBigieUsd(cents: number): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.trunc(cents));
  const dollars = Math.trunc(abs / 100);
  const frac = abs % 100;
  return `${negative ? "-" : ""}$${dollars}.${String(frac).padStart(2, "0")}`;
}

/** How a helper price compares with the customer's offer. No ranking and no suggested price. */
export function bigieOfferPricePosition(amountCents: number, customerOfferCents: number | null | undefined): "MATCH" | "ABOVE" | "BELOW" | null {
  if (customerOfferCents == null) return null;
  if (amountCents === customerOfferCents) return "MATCH";
  return amountCents > customerOfferCents ? "ABOVE" : "BELOW";
}

const PUBLIC_EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const PUBLIC_PHONE = /(?:\+\d{1,3}[\s.-]?)?(?:\(?\d[\d\s().-]{6,}\d)/;
const PUBLIC_ADDRESS =
  /\b(?:street|st\.|road|rd\.|avenue|ave\.|lane|close|drive|dr\.|crescent|gate|apartment|flat)\b|\bapt\b|\b(?:plot|stand)\s*\d|\b\d{1,5}\s+[A-Z]/;

/** Returns the original text only when it has no email, phone, or street. Otherwise the caller must withhold it. */
export function bigiePublicTextOrNull(value: string | null | undefined): string | null {
  const text = value?.trim() ?? "";
  if (!text) return null;
  if (PUBLIC_EMAIL.test(text) || PUBLIC_PHONE.test(text) || PUBLIC_ADDRESS.test(text)) return null;
  return text;
}

export function bigieContainsContact(value: string | null | undefined): boolean {
  const text = value?.trim() ?? "";
  if (!text) return false;
  return PUBLIC_EMAIL.test(text) || PUBLIC_PHONE.test(text);
}

/** One typed phone number. Letters, emails, and a second number are rejected. This never reads an account phone. */
export function parseBigieContactNumber(value: string | null | undefined): string | null {
  const text = value?.trim().replace(/\s+/g, " ") ?? "";
  if (!text || text.length > 24) return null;
  if (/[A-Za-z@]/.test(text)) return null;
  if (!/^\+?[0-9][0-9\s().-]{6,22}$/.test(text)) return null;
  const digits = text.replace(/\D/g, "");
  if (digits.length < 7 || digits.length > 15) return null;
  return text;
}

/** First name only. Emails, phone-like tokens, and empty names become a safe label. */
export function bigieHelperPublicName(fullName: string | null | undefined): string {
  const first = fullName?.trim().split(/\s+/)[0] ?? "";
  if (!first || first.includes("@") || /\d/.test(first) || first.length > 40) return "Helper";
  return first;
}

export type BigieConfirmResult =
  | { ok: true; value: BigieConfirmInput }
  | { ok: false; code: "BIGIE_NOT_ALLOWED" | "BIGIE_INCOMPLETE" | "BIGIE_DELIVERY_ONLY"; message: string };

function stringsFromUnknown(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const texts: string[] = [];
  for (const key of ["description", "publicDescription", "instructions", "privateInstructions", "contactNumber", "preferredTime", "category", "otherKind", "handlingNotes"]) {
    if (typeof record[key] === "string") texts.push(record[key]);
  }
  if (Array.isArray(record.transcript)) {
    for (const entry of record.transcript) {
      if (entry && typeof entry === "object" && typeof (entry as { body?: unknown }).body === "string" && !isPlaceStep(entry)) {
        texts.push((entry as { body: string }).body);
      }
    }
  }
  return texts;
}

function isPlaceStep(entry: object): boolean {
  const step = (entry as { step?: unknown }).step;
  return step === "location" || step === "destination";
}

function placeStringsFromUnknown(value: unknown): string[] {
  if (!value || typeof value !== "object") return [];
  const record = value as Record<string, unknown>;
  const texts: string[] = [];
  for (const key of ["location", "destination"]) {
    const place = record[key];
    if (!place || typeof place !== "object") continue;
    const fields = place as Record<string, unknown>;
    for (const placeKey of ["label", "area", "line", "city", "region"]) {
      if (typeof fields[placeKey] === "string") texts.push(fields[placeKey]);
    }
  }
  if (Array.isArray(record.transcript)) {
    for (const entry of record.transcript) {
      if (entry && typeof entry === "object" && typeof (entry as { body?: unknown }).body === "string" && isPlaceStep(entry)) {
        texts.push((entry as { body: string }).body);
      }
    }
  }
  return texts;
}

export function validateBigieConfirm(input: unknown): BigieConfirmResult {
  const refusal = refusalInBigiePatch(input);
  if (refusal) return { ok: false, code: "BIGIE_NOT_ALLOWED", message: refusal.message };
  if (input && typeof input === "object") {
    const record = input as { category?: unknown; otherKind?: unknown };
    const blocked = bigieDeliveryOnlyRejection({
      category: typeof record.category === "string" ? record.category : null,
      otherKind: typeof record.otherKind === "string" ? record.otherKind : null
    });
    if (blocked) return { ok: false, code: "BIGIE_DELIVERY_ONLY", message: blocked };
  }
  const parsed = bigieConfirmSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      code: "BIGIE_INCOMPLETE",
      message: parsed.error.issues[0]?.message ?? "This request is incomplete."
    };
  }
  return { ok: true, value: parsed.data };
}

export function refusalInBigiePatch(input: unknown): BigieRefusal | null {
  const kind = input && typeof input === "object" ? (input as { requestKind?: unknown }).requestKind : null;
  return (
    firstBigieRefusal(stringsFromUnknown(input), { allowProductRequest: isProductRequestKind(kind) }) ??
    firstBigiePlaceRefusal(placeStringsFromUnknown(input))
  );
}

export type BigieCollected = {
  category: BigieCategory | null;
  otherKind: BigieOtherKind | null;
  description: string | null;
  publicDescription: string | null;
  instructions: string | null;
  privateInstructions: string | null;
  contactShareConsent: boolean | null;
  contactNumber: string | null;
  preferredTime: string | null;
  handoff: boolean | null;
  location: BigiePlaceInput | null;
  destination: BigiePlaceInput | null;
  itemCategory: BigieItemCategory | null;
  parcelSize: BigieParcelSize | null;
  sizeDeclared: boolean | null;
  weightBand: BigieWeightBand | null;
  handlingNotes: string | null;
  preferredMethod: BigieTransportMethod | null;
  recommendTransport: boolean | null;
  customerOfferCents: number | null;
};

export type BigieTranscriptDraft = {
  step: string;
  speaker: BigieSpeakerName;
  body: string;
  optionKey: string | null;
};

export type BigieConversation = {
  step: BigieStep;
  fields: BigieCollected;
  entries: BigieTranscriptDraft[];
  trail: BigieStep[];
};

export type BigieOption = { key: string; label: string; detail?: string; icon?: string };

export type BigiePrompt = {
  step: BigieStep;
  message: string;
  options: BigieOption[];
  input: "none" | "text" | "place" | "summary";
  placeholder: string;
  allowBack: boolean;
};

export type BigieApplyResult = {
  conversation: BigieConversation;
  accepted: boolean;
  refusal: BigieRefusal | null;
  unrecognized: boolean;
  prompt: BigiePrompt;
  persist: Partial<BigieCollected> | null;
  appended: BigieTranscriptDraft[];
};

export function emptyBigieFields(): BigieCollected {
  return {
    category: null,
    otherKind: null,
    description: null,
    publicDescription: null,
    instructions: null,
    privateInstructions: null,
    contactShareConsent: null,
    contactNumber: null,
    preferredTime: null,
    handoff: null,
    location: null,
    destination: null,
    itemCategory: null,
    parcelSize: null,
    sizeDeclared: null,
    weightBand: null,
    handlingNotes: null,
    preferredMethod: null,
    recommendTransport: null,
    customerOfferCents: null
  };
}

export function createBigieConversation(): BigieConversation {
  return {
    step: "category",
    fields: emptyBigieFields(),
    entries: [{ step: "category", speaker: "SCRIPT", body: BIGIE_OPENING, optionKey: null }],
    trail: []
  };
}

export function bigieNeedsDestination(fields: Pick<BigieCollected, "category" | "handoff">): boolean {
  return fields.category === "DROPOFF" || (fields.category === "PICKUP" && fields.handoff === true);
}

export function bigieCategoryLabel(category: BigieCategory | null, otherKind: BigieOtherKind | null): string {
  if (category === "OTHER") {
    return (otherKind ? BIGIE_STORED_OTHER_LABELS[otherKind] : null) ?? "Something else";
  }
  return (category ? BIGIE_STORED_CATEGORY_LABELS[category] : null) ?? "Request";
}

export function bigieSummaryRows(fields: BigieCollected): Array<{ key: string; label: string; value: string }> {
  const rows = [
    {
      key: "category",
      label: "Delivery request",
      value: isBigieNewDeliveryCategory(fields.category) ? "Delivery request" : bigieCategoryLabel(fields.category, fields.otherKind)
    },
    { key: "description", label: "Public summary", value: fields.publicDescription?.trim() ? fields.publicDescription : fields.description ?? "" },
    { key: "location", label: "Pickup location", value: fields.location?.label ?? "" },
    {
      key: "destination",
      label: "Delivery location",
      value: bigieNeedsDestination(fields) ? fields.destination?.label ?? "" : "Not needed"
    },
    { key: "time", label: "Time", value: fields.preferredTime ?? "" },
    {
      key: "instructions",
      label: "Private note",
      value: (fields.privateInstructions ?? fields.instructions)?.trim() ? (fields.privateInstructions ?? fields.instructions)! : "None"
    },
    {
      key: "contact",
      label: "Contact number",
      value: fields.contactShareConsent === true && fields.contactNumber ? fields.contactNumber : "Not shared"
    },
    { key: "item", label: "Parcel or item details", value: BIGIE_ITEM_CATEGORY_OPTIONS.find((option) => option.key === fields.itemCategory)?.label ?? "" },
    {
      key: "size",
      label: "Size",
      value: fields.sizeDeclared ? (fields.parcelSize ? (BIGIE_PARCEL_SIZE_OPTIONS.find((option) => option.key === fields.parcelSize)?.label ?? "") : "Not sure") : ""
    },
    { key: "weight", label: "Weight", value: BIGIE_WEIGHT_OPTIONS.find((option) => option.key === fields.weightBand)?.label ?? "" },
    { key: "handling", label: "Handling", value: fields.handlingNotes?.trim() ? fields.handlingNotes : fields.handlingNotes === "" ? "None" : "" },
    {
      key: "pickup_area",
      label: "Pickup area",
      value: fields.location?.area?.trim() || fields.location?.label || ""
    },
    {
      key: "destination_area",
      label: "Destination area",
      value: bigieNeedsDestination(fields) ? fields.destination?.area?.trim() || fields.destination?.label || "" : "Not needed"
    },
    {
      key: "transport",
      label: "Transport",
      value: fields.recommendTransport ? "Choose for me" : bigieTransportLabel(fields.preferredMethod)
    },
    {
      key: "price",
      label: "Proposed delivery price",
      value: fields.customerOfferCents != null ? formatBigieUsd(fields.customerOfferCents) : ""
    }
  ];
  return rows;
}

function scriptLine(step: BigieStep, body: string): BigieTranscriptDraft {
  return { step, speaker: "SCRIPT", body, optionKey: null };
}

function customerLine(step: BigieStep, body: string, optionKey: string | null): BigieTranscriptDraft {
  return { step, speaker: "CUSTOMER", body, optionKey };
}

function questionFor(step: BigieStep, fields: BigieCollected): string {
  switch (step) {
    case "category":
      return BIGIE_OPENING;
    case "other_kind":
      return "Something else can be a queue, a walking errand, or a small defined task. Which one?";
    case "description":
      return BIGIE_PUBLIC_SUMMARY_PROMPT;
    case "location":
      if (fields.category === "PICKUP" || fields.category === "DROPOFF") return "What's the pickup location?";
      return "Where should this happen?";
    case "handoff":
      return "Does this parcel need a delivery location?";
    case "destination":
      return "What's the delivery location?";
    case "time":
      return "When should this happen?";
    case "time_custom":
      return "Type the time that works.";
    case "instructions":
      return BIGIE_PRIVATE_NOTE_PROMPT;
    case "contact":
      return BIGIE_CONTACT_PROMPT;
    case "contact_number":
      return BIGIE_CONTACT_NUMBER_PROMPT;
    case "item_category":
      return "What are they carrying?";
    case "parcel_size":
      return "About how big is it? Bulky means a large parcel. It is not lifting or going inside a home.";
    case "weight_band":
      return "About how heavy is it, if you know? Light, medium, and heavy are capacity limits, not a weight from a scale.";
    case "handling":
      return BIGIE_HANDLING_PROMPT;
    case "transport":
      return BIGIE_TRANSPORT_PROMPT;
    case "price":
      return BIGIE_PRICE_PROMPT;
    case "summary":
      return BIGIE_SUMMARY_INTRO;
    default:
      return BIGIE_OPENING;
  }
}

function optionsFor(step: BigieStep, fields: BigieCollected): BigieOption[] {
  switch (step) {
    case "category":
      return [...BIGIE_CATEGORY_OPTIONS];
    case "other_kind":
      return [];
    case "handoff":
      return [...BIGIE_HANDOFF_OPTIONS];
    case "time":
      return [...BIGIE_TIME_OPTIONS];
    case "instructions":
      return [{ key: "instructions_none", label: "No private note" }];
    case "contact":
      return [
        { key: "contact_yes", label: "Share one number" },
        { key: "contact_no", label: "Don't share a number" }
      ];
    case "item_category":
      return [...BIGIE_ITEM_CATEGORY_OPTIONS];
    case "parcel_size":
      return [...BIGIE_PARCEL_SIZE_OPTIONS];
    case "weight_band":
      return [...BIGIE_WEIGHT_OPTIONS];
    case "handling":
      return [{ key: "handling_none", label: "No handling note" }];
    case "transport":
      return transportOptions(fields);
    case "summary": {
      const edits: BigieOption[] = [
        { key: "edit:category", label: "Edit category" },
        { key: "edit:description", label: "Edit description" },
        { key: "edit:location", label: "Edit place" }
      ];
      if (bigieNeedsDestination(fields) || fields.category === "PICKUP") {
        edits.push({ key: "edit:destination", label: "Edit drop-off" });
      }
      edits.push(
        { key: "edit:time", label: "Edit time" },
        { key: "edit:instructions", label: "Edit private note" },
        { key: "edit:contact", label: "Edit contact" },
        { key: "edit:item_category", label: "Edit item" },
        { key: "edit:parcel_size", label: "Edit size" },
        { key: "edit:weight_band", label: "Edit weight" },
        { key: "edit:handling", label: "Edit handling" },
        { key: "edit:transport", label: "Edit transport" },
        { key: "edit:price", label: "Edit price" }
      );
      return edits;
    }
    default:
      return [];
  }
}

function inputMode(step: BigieStep): BigiePrompt["input"] {
  if (step === "description" || step === "time_custom" || step === "instructions" || step === "contact_number" || step === "handling" || step === "price") return "text";
  if (step === "location" || step === "destination") return "place";
  if (step === "summary") return "summary";
  return "none";
}

export function bigiePrompt(conversation: BigieConversation): BigiePrompt {
  return {
    step: conversation.step,
    message: questionFor(conversation.step, conversation.fields),
    options: optionsFor(conversation.step, conversation.fields),
    input: inputMode(conversation.step),
    placeholder:
      conversation.step === "description"
        ? "What and which area"
        : conversation.step === "instructions"
          ? "Gate, apartment, or access"
          : conversation.step === "contact_number"
            ? "07…"
            : conversation.step === "time_custom"
              ? "Tomorrow at 10:00"
              : conversation.step === "handling"
                ? "Fragile, keep upright"
                : conversation.step === "price"
                  ? "5.00"
                  : "Place name",
    allowBack: conversation.trail.length > 0 && conversation.step !== "category"
  };
}

function firstGap(fields: BigieCollected): BigieStep | null {
  if (!fields.category) return "category";
  if (fields.category === "OTHER" && !fields.otherKind) return "other_kind";
  if (!fields.publicDescription || fields.publicDescription.trim().length < 8) return "description";
  if (!fields.location?.label) return "location";
  if (fields.category === "PICKUP" && fields.handoff == null) return "handoff";
  if (bigieNeedsDestination(fields) && !fields.destination?.label) return "destination";
  if (!fields.preferredTime) return "time";
  if (fields.privateInstructions == null && fields.instructions == null) return "instructions";
  if (fields.contactShareConsent == null) return "contact";
  if (!fields.itemCategory) return "item_category";
  if (fields.sizeDeclared !== true) return "parcel_size";
  if (!fields.weightBand) return "weight_band";
  if (fields.handlingNotes == null) return "handling";
  if (
    !bigieTransportSelectionReady({
      preferredMethod: fields.preferredMethod,
      recommendTransport: fields.recommendTransport,
      parcelSize: fields.parcelSize,
      sizeDeclared: fields.sizeDeclared === true,
      weightBand: fields.weightBand,
      itemCategory: fields.itemCategory
    })
  ) {
    return "transport";
  }
  if (fields.customerOfferCents == null) return "price";
  return null;
}

function transportOptions(fields: BigieCollected): BigieOption[] {
  const suitable = new Set(
    bigieSuitableTransportMethods({
      parcelSize: fields.parcelSize,
      sizeDeclared: fields.sizeDeclared === true,
      weightBand: fields.weightBand,
      itemCategory: fields.itemCategory
    })
  );
  return BIGIE_TRANSPORT_CUSTOMER_OPTIONS.filter((option) => option.key === "CHOOSE" || suitable.has(option.key as BigieTransportMethod)).map(
    (option) => ({ key: option.key, label: option.label, detail: option.detail, icon: option.icon })
  );
}

const CHOICE_STEPS: BigieStep[] = ["category", "other_kind", "handoff", "time", "contact", "item_category", "parcel_size", "weight_band", "transport"];

function matchOption(text: string, options: readonly BigieOption[]): BigieOption | null {
  const norm = text.trim().toLowerCase().replace(/\s+/g, " ");
  return options.find((option) => option.label.toLowerCase() === norm || option.key.toLowerCase() === norm) ?? null;
}

function moveTo(state: BigieConversation, fields: BigieCollected, step: BigieStep, customer: BigieTranscriptDraft): BigieConversation {
  return {
    step,
    fields,
    trail: [...state.trail, state.step],
    entries: [...state.entries, customer, scriptLine(step, questionFor(step, fields))]
  };
}

function stay(state: BigieConversation, extra: BigieTranscriptDraft[]): BigieConversation {
  return { ...state, entries: [...state.entries, ...extra] };
}

function rejected(state: BigieConversation, appended: BigieTranscriptDraft[], refusal: BigieRefusal | null, unrecognized: boolean): BigieApplyResult {
  const conversation = stay(state, appended);
  return {
    conversation,
    accepted: false,
    refusal,
    unrecognized,
    prompt: bigiePrompt(conversation),
    persist: null,
    appended
  };
}

function accepted(conversation: BigieConversation, appended: BigieTranscriptDraft[], persist: Partial<BigieCollected> | null): BigieApplyResult {
  return {
    conversation,
    accepted: true,
    refusal: null,
    unrecognized: false,
    prompt: bigiePrompt(conversation),
    persist,
    appended
  };
}

const EDIT_STEPS: Record<string, BigieStep> = {
  "edit:category": "category",
  "edit:description": "description",
  "edit:location": "location",
  "edit:destination": "destination",
  "edit:time": "time",
  "edit:instructions": "instructions",
  "edit:contact": "contact",
  "edit:item_category": "item_category",
  "edit:parcel_size": "parcel_size",
  "edit:weight_band": "weight_band",
  "edit:handling": "handling",
  "edit:transport": "transport",
  "edit:price": "price"
};

function placeFromText(text: string): BigiePlaceInput {
  return { label: text.trim(), country: "ZW" };
}

export function applyBigieInput(
  state: BigieConversation,
  input: { optionKey?: string | null; text?: string | null; place?: BigiePlaceInput | null }
): BigieApplyResult {
  const optionKey = input.optionKey?.trim() || null;
  const text = input.text?.trim() || "";

  if (optionKey === "back") {
    if (state.trail.length === 0) return accepted(state, [], null);
    const previous = state.trail[state.trail.length - 1] ?? "category";
    const conversation: BigieConversation = {
      ...state,
      step: previous,
      trail: state.trail.slice(0, -1),
      entries: [...state.entries, scriptLine(previous, questionFor(previous, state.fields))]
    };
    return accepted(conversation, [scriptLine(previous, questionFor(previous, state.fields))], null);
  }

  if (optionKey === "cancel") {
    const conversation = createBigieConversation();
    return accepted(conversation, conversation.entries, null);
  }

  if (optionKey && EDIT_STEPS[optionKey] && state.step === "summary") {
    let step = EDIT_STEPS[optionKey]!;
    if (optionKey === "edit:destination" && state.fields.category === "PICKUP" && state.fields.handoff !== true) {
      step = "handoff";
    }
    const line = scriptLine(step, questionFor(step, state.fields));
    const conversation: BigieConversation = {
      ...state,
      step,
      trail: [...state.trail, state.step],
      entries: [...state.entries, line]
    };
    return accepted(conversation, [line], null);
  }

  if (text) {
    const choiceOptions = CHOICE_STEPS.includes(state.step) ? optionsFor(state.step, state.fields) : [];
    const exactChoice =
      (optionKey ? choiceOptions.find((option) => option.key === optionKey) : null) ?? (text ? matchOption(text, choiceOptions) : null);
    if (!exactChoice) {
      const refusal =
        state.step === "location" || state.step === "destination"
          ? firstBigiePlaceRefusal([text, input.place?.label])
          : detectBigieRefusal(text) ?? (input.place ? firstBigiePlaceRefusal([input.place.label]) : null);
      if (refusal) {
        const customer = customerLine(state.step, text, optionKey);
        const reply = scriptLine(state.step, refusal.message);
        return rejected(state, [customer, reply], refusal, false);
      }
    }
  }

  if (CHOICE_STEPS.includes(state.step)) {
    const options = optionsFor(state.step, state.fields);
    const chosen = (optionKey ? options.find((option) => option.key === optionKey) : null) ?? (text ? matchOption(text, options) : null);
    if (!chosen) {
      const blocked = blockedNewRequestChoice(state.step, optionKey, text);
      if (blocked) {
        const customer = customerLine(state.step, text || optionKey || "…", optionKey);
        const reply = scriptLine(state.step, blocked);
        return rejected(state, [customer, reply], null, false);
      }
      if (state.step === "category") {
        const deliveryKey = legacyDeliveryChoice(optionKey, text);
        if (deliveryKey) {
          return applyChoice(state, { key: deliveryKey, label: deliveryKey === "DROPOFF" ? "Drop something off" : "Request a delivery" });
        }
      }
      const customer = customerLine(state.step, text || optionKey || "…", optionKey);
      const reply = scriptLine(state.step, BIGIE_UNRECOGNIZED);
      return rejected(state, [customer, reply], null, true);
    }
    return applyChoice(state, chosen);
  }

  if (state.step === "handling" && (optionKey === "handling_none" || text.toLowerCase() === "no handling note")) {
    const fields = { ...state.fields, handlingNotes: "" };
    const customer = customerLine("handling", "No handling note", "handling_none");
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { handlingNotes: "" });
  }

  if (
    state.step === "instructions" &&
    (optionKey === "instructions_none" || text.toLowerCase() === "no extra instructions" || text.toLowerCase() === "no private note")
  ) {
    const fields = { ...state.fields, instructions: "", privateInstructions: "" };
    const customer = customerLine("instructions", "No private note", "instructions_none");
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { instructions: "", privateInstructions: "" });
  }

  if (state.step === "handling") {
    if (!text || text.length < 2) {
      const customer = customerLine(state.step, text || "…", null);
      const reply = scriptLine(state.step, "Add a short handling note, or choose no handling note.");
      return rejected(state, [customer, reply], null, false);
    }
    if (!bigiePublicTextOrNull(text)) {
      const customer = customerLine(state.step, text, null);
      const reply = scriptLine(state.step, BIGIE_HANDLING_UNSAFE);
      return rejected(state, [customer, reply], null, false);
    }
    const fields = { ...state.fields, handlingNotes: text };
    const customer = customerLine(state.step, text, null);
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { handlingNotes: text });
  }

  if (state.step === "price") {
    const cents = parseNewDeliveryUsdToCents(text);
    if (cents == null) {
      const customer = customerLine(state.step, text || "…", null);
      const reply = scriptLine(state.step, BIGIE_PRICE_INVALID);
      return rejected(state, [customer, reply], null, false);
    }
    const fields = { ...state.fields, customerOfferCents: cents };
    const customer = customerLine(state.step, formatBigieUsd(cents), null);
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { customerOfferCents: cents });
  }

  if (state.step === "description" || state.step === "time_custom" || state.step === "instructions" || state.step === "contact_number") {
    const minimum = state.step === "description" ? 8 : 2;
    if (text.length < minimum) {
      const customer = customerLine(state.step, text || "…", null);
      const reply = scriptLine(
        state.step,
        state.step === "description" ? BIGIE_NEED_DETAIL : state.step === "contact_number" ? BIGIE_CONTACT_NUMBER_INVALID : "Add a bit more so the time is clear."
      );
      return rejected(state, [customer, reply], null, false);
    }
    if (state.step === "description" && !bigiePublicTextOrNull(text)) {
      const customer = customerLine(state.step, text, null);
      const reply = scriptLine(state.step, BIGIE_PUBLIC_SUMMARY_UNSAFE);
      return rejected(state, [customer, reply], null, false);
    }
    if (state.step === "time_custom" && !bigiePublicTextOrNull(text)) {
      const customer = customerLine(state.step, text, null);
      const reply = scriptLine(state.step, BIGIE_TIME_UNSAFE);
      return rejected(state, [customer, reply], null, false);
    }
    if (state.step === "instructions" && bigieContainsContact(text)) {
      const customer = customerLine(state.step, text, null);
      const reply = scriptLine(state.step, BIGIE_PRIVATE_NOTE_HAS_CONTACT);
      return rejected(state, [customer, reply], null, false);
    }
    if (state.step === "contact_number") {
      const number = parseBigieContactNumber(text);
      if (!number) {
        const customer = customerLine(state.step, text, null);
        const reply = scriptLine(state.step, BIGIE_CONTACT_NUMBER_INVALID);
        return rejected(state, [customer, reply], null, false);
      }
      const fields = { ...state.fields, contactShareConsent: true, contactNumber: number };
      const customer = customerLine(state.step, number, null);
      const next = firstGap(fields) ?? "summary";
      const conversation = moveTo(state, fields, next, customer);
      return accepted(conversation, conversation.entries.slice(-2), { contactShareConsent: true, contactNumber: number });
    }
    const fields = { ...state.fields };
    if (state.step === "description") {
      fields.description = text;
      fields.publicDescription = text;
    }
    if (state.step === "time_custom") fields.preferredTime = text;
    if (state.step === "instructions") {
      fields.instructions = text;
      fields.privateInstructions = text;
    }
    const customer = customerLine(state.step, text, null);
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    const persist =
      state.step === "description"
        ? { description: text, publicDescription: text }
        : state.step === "time_custom"
          ? { preferredTime: text }
          : { instructions: text, privateInstructions: text };
    return accepted(conversation, conversation.entries.slice(-2), persist);
  }

  if (state.step === "location" || state.step === "destination") {
    const place = input.place?.label ? { ...input.place, label: input.place.label.trim(), country: input.place.country || "ZW" } : text.length >= 2 ? placeFromText(text) : null;
    if (!place) {
      const customer = customerLine(state.step, text || "…", null);
      const reply = scriptLine(state.step, "Add the place name, like a suburb and a nearby landmark.");
      return rejected(state, [customer, reply], null, false);
    }
    const placeRefusal = firstBigiePlaceRefusal([place.label, place.area, place.line, place.city, place.region]);
    if (placeRefusal) {
      const customer = customerLine(state.step, place.label, null);
      const reply = scriptLine(state.step, placeRefusal.message);
      return rejected(state, [customer, reply], placeRefusal, false);
    }
    const fields = { ...state.fields };
    if (state.step === "location") fields.location = place;
    else fields.destination = place;
    const customer = customerLine(state.step, place.label, null);
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), state.step === "location" ? { location: place } : { destination: place });
  }

  const customer = customerLine(state.step, text || optionKey || "…", optionKey);
  const reply = scriptLine(state.step, BIGIE_UNRECOGNIZED);
  return rejected(state, [customer, reply], null, true);
}

const BLOCKED_REQUEST_LABELS: Record<string, string> = {
  "run an errand": "ERRAND",
  "help me with a task": "TASK",
  "something else": "OTHER",
  "wait in a queue": "QUEUE",
  "a walking errand": "WALKING_ERRAND",
  "a small defined task": "SMALL_TASK"
};

function blockedNewRequestChoice(step: BigieStep, optionKey: string | null, text: string): string | null {
  if (step !== "category" && step !== "other_kind") return null;
  if (step === "other_kind") return BIGIE_DELIVERY_ONLY_COPY;
  const labelKey = BLOCKED_REQUEST_LABELS[text.trim().toLowerCase()];
  const candidate = optionKey || labelKey || "";
  if (!candidate) return null;
  return bigieDeliveryOnlyRejection({ category: candidate, otherKind: labelKey && labelKey !== "ERRAND" && labelKey !== "TASK" && labelKey !== "OTHER" ? labelKey : null });
}

function legacyDeliveryChoice(optionKey: string | null, text: string): "PICKUP" | "DROPOFF" | null {
  const norm = text.trim().toLowerCase();
  if (optionKey === "DROPOFF" || norm === "drop something off") return "DROPOFF";
  if (optionKey === "PICKUP" || norm === "pick something up") return "PICKUP";
  return null;
}

function applyChoice(state: BigieConversation, chosen: BigieOption): BigieApplyResult {
  const customer = customerLine(state.step, chosen.label, chosen.key);
  if (state.step === "category") {
    const category = chosen.key as BigieCategory;
    const fields: BigieCollected = {
      ...state.fields,
      category,
      otherKind: category === "OTHER" ? state.fields.otherKind : null,
      handoff: category === "PICKUP" ? state.fields.handoff : null,
      destination: category === "DROPOFF" || category === "PICKUP" ? state.fields.destination : null
    };
    if (category !== "PICKUP") fields.handoff = null;
    if (category !== "DROPOFF" && category !== "PICKUP") fields.destination = null;
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), {
      category,
      otherKind: fields.otherKind,
      handoff: fields.handoff,
      destination: fields.destination
    });
  }
  if (state.step === "other_kind") {
    const otherKind = chosen.key as BigieOtherKind;
    const fields = { ...state.fields, otherKind };
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { otherKind });
  }
  if (state.step === "handoff") {
    const handoff = chosen.key === "handoff_yes";
    const fields = { ...state.fields, handoff, destination: handoff ? state.fields.destination : null };
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { handoff, destination: fields.destination });
  }
  if (chosen.key === "custom") {
    const conversation = moveTo(state, state.fields, "time_custom", customer);
    return accepted(conversation, conversation.entries.slice(-2), null);
  }
  if (state.step === "contact") {
    if (chosen.key === "contact_yes") {
      const conversation = moveTo(state, state.fields, "contact_number", customer);
      return accepted(conversation, conversation.entries.slice(-2), null);
    }
    const fields = { ...state.fields, contactShareConsent: false, contactNumber: null };
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { contactShareConsent: false, contactNumber: null });
  }
  if (state.step === "item_category" && isBigieItemCategory(chosen.key)) {
    const fields = { ...state.fields, itemCategory: chosen.key };
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { itemCategory: chosen.key });
  }
  if (state.step === "parcel_size") {
    const unknown = chosen.key === "UNKNOWN";
    const parcelSize = !unknown && isBigieParcelSize(chosen.key) ? chosen.key : null;
    const fields = { ...state.fields, sizeDeclared: true, parcelSize };
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { sizeDeclared: true, parcelSize });
  }
  if (state.step === "weight_band" && isBigieWeightBand(chosen.key)) {
    const fields = { ...state.fields, weightBand: chosen.key };
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { weightBand: chosen.key });
  }
  if (state.step === "transport") {
    if (chosen.key === "CHOOSE") {
      const fields = { ...state.fields, recommendTransport: true, preferredMethod: null };
      const next = firstGap(fields) ?? "summary";
      const conversation = moveTo(state, fields, next, customer);
      return accepted(conversation, conversation.entries.slice(-2), { recommendTransport: true, preferredMethod: null });
    }
    if (!isBigieTransportMethod(chosen.key) || !bigieTransportFits({
      method: chosen.key,
      parcelSize: state.fields.parcelSize,
      sizeDeclared: state.fields.sizeDeclared === true,
      weightBand: state.fields.weightBand,
      itemCategory: state.fields.itemCategory
    })) {
      const reply = scriptLine(state.step, BIGIE_TRANSPORT_UNSUITABLE);
      return rejected(state, [customer, reply], null, false);
    }
    const fields = { ...state.fields, recommendTransport: false, preferredMethod: chosen.key };
    const next = firstGap(fields) ?? "summary";
    const conversation = moveTo(state, fields, next, customer);
    return accepted(conversation, conversation.entries.slice(-2), { recommendTransport: false, preferredMethod: chosen.key });
  }
  const fields = { ...state.fields, preferredTime: chosen.label };
  const next = firstGap(fields) ?? "summary";
  const conversation = moveTo(state, fields, next, customer);
  return accepted(conversation, conversation.entries.slice(-2), { preferredTime: chosen.label });
}

export function bigieConversationFromTask(task: {
  category?: string | null;
  otherKind?: string | null;
  description?: string | null;
  publicDescription?: string | null;
  instructions?: string | null;
  privateInstructions?: string | null;
  contactShareConsent?: boolean | null;
  contactNumber?: string | null;
  preferredTime?: string | null;
  handoff?: boolean | null;
  location?: BigiePlaceInput | null;
  destination?: BigiePlaceInput | null;
  itemCategory?: string | null;
  parcelSize?: string | null;
  sizeDeclared?: boolean | null;
  weightBand?: string | null;
  handlingNotes?: string | null;
  preferredMethod?: string | null;
  recommendTransport?: boolean | null;
  customerOfferCents?: number | null;
  transcript?: BigieTranscriptDraft[];
}): BigieConversation {
  const category = BIGIE_CATEGORIES.includes(task.category as BigieCategory) ? (task.category as BigieCategory) : null;
  const otherKind = BIGIE_OTHER_KINDS.includes(task.otherKind as BigieOtherKind) ? (task.otherKind as BigieOtherKind) : null;
  const fields: BigieCollected = {
    category,
    otherKind,
    description: task.description ?? null,
    publicDescription: task.publicDescription ?? null,
    instructions: task.instructions ?? null,
    privateInstructions: task.privateInstructions ?? task.instructions ?? null,
    contactShareConsent: task.contactShareConsent ?? null,
    contactNumber: task.contactShareConsent === true ? task.contactNumber ?? null : null,
    preferredTime: task.preferredTime ?? null,
    handoff: task.handoff ?? null,
    location: task.location ?? null,
    destination: task.destination ?? null,
    itemCategory: isBigieItemCategory(task.itemCategory) ? task.itemCategory : null,
    parcelSize: isBigieParcelSize(task.parcelSize) ? task.parcelSize : null,
    sizeDeclared: task.sizeDeclared ?? null,
    weightBand: isBigieWeightBand(task.weightBand) ? task.weightBand : null,
    handlingNotes: task.handlingNotes ?? null,
    preferredMethod: isBigieTransportMethod(task.preferredMethod) ? task.preferredMethod : null,
    recommendTransport: task.recommendTransport ?? null,
    customerOfferCents: parseBigieOfferCents(task.customerOfferCents) ?? null
  };
  const stored =
    task.transcript && task.transcript.length > 0
      ? task.transcript.map((entry) => ({
          step: entry.step,
          speaker: entry.speaker,
          body: entry.body,
          optionKey: entry.optionKey ?? null
        }))
      : [];
  const entries = stored.some((entry) => entry.body === BIGIE_OPENING)
    ? stored
    : [scriptLine("category", BIGIE_OPENING), ...stored];
  const step = firstGap(fields) ?? "summary";
  const last = entries[entries.length - 1];
  const question = questionFor(step, fields);
  const withQuestion = last?.speaker === "SCRIPT" && last.body === question ? entries : [...entries, scriptLine(step, question)];
  return { step, fields, entries: withQuestion, trail: step === "category" ? [] : ["category"] };
}
