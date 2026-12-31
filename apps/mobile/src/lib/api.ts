import Constants from "expo-constants";
import {
  isApiHostRejectedError,
  performGuardedSend,
  resolveAppEnvForApiGuard,
  type ApiHostGuardInput
} from "./api-host-guard";
import { notifySessionInvalidated } from "./session-invalidation";
import type {
  BigieTransportMethod,
  CreateGigInput,
  CreateReviewInput,
  GigEstimateInput,
  OnboardingInput,
  WorkerAvailabilityInput,
  WorkerPreferencesInput
} from "@gigflow/shared";

const extra = Constants.expoConfig?.extra as { apiUrl?: string; appEnv?: string } | undefined;
export const apiUrl = extra?.apiUrl ?? "http://localhost:4000/v1";
export const socketUrl = apiUrl.replace("/v1", "");

function currentApiHostInput(): ApiHostGuardInput {
  const liveExtra = Constants.expoConfig?.extra as { appEnv?: string } | undefined;
  return {
    apiUrl,
    appEnv: resolveAppEnvForApiGuard({
      extraAppEnv: liveExtra?.appEnv ?? extra?.appEnv,
      processAppEnv: process.env.EXPO_PUBLIC_APP_ENV
    }),
    allowRemoteApi: process.env.EXPO_PUBLIC_ALLOW_REMOTE_API
  };
}

/** Host check for the URL `request` and the socket will actually use. */
export function guardedApiSend<T>(send: () => T): T {
  return performGuardedSend(currentApiHostInput(), send);
}

export interface ApiUser {
  id: string;
  email: string;
  fullName: string;
  roles: string[];
  defaultRole?: string;
  authProvider?: "EMAIL" | "GOOGLE" | "APPLE";
  accountStatus?: "ACTIVE" | "SUSPENDED" | "DELETED" | "PENDING_APPROVAL" | "APPROVED" | "REJECTED";
  emailVerified?: boolean;
  phoneVerified?: boolean;
  profileCompleted?: boolean;
  isVerified?: boolean;
  phoneNumber?: string | null;
  avatarUrl?: string | null;
  formattedAddress?: string | null;
  city?: string | null;
  region?: string | null;
  workerProfile?: {
    bio: string;
    availabilityStatus: string;
    travelDistanceMiles?: number | string;
    hourlyRateCents?: number | null;
    minJobAmountCents?: number;
    currentLatitude?: number | string | null;
    currentLongitude?: number | string | null;
    backgroundCheckCompleted?: boolean;
    backgroundCheckConsent?: boolean;
    governmentIdAcknowledged?: boolean;
    deliveryEligible?: boolean;
    transportMode?: string | null;
    courierApprovalStatus?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
    serviceCategories: Array<{ id: string; name: string; slug?: string }>;
  } | null;
}

export interface ApiSession {
  token: string;
  user: ApiUser;
}

export type AuthenticatedCartItemInput = {
  catalogProductId: string;
  productId?: string | null;
  variantId?: string | null;
  sellerId?: string | null;
  merchantId?: string | null;
  shopId: string;
  quantity: number;
  name?: string | null;
  imageUrl?: string | null;
  sizeLabel?: string | null;
  unitPriceCents?: number | null;
};

export type AuthenticatedCart = {
  id: string;
  userId: string;
  shopId: string | null;
  revision: number;
  items: Array<
    AuthenticatedCartItemInput & {
      id: string;
      identityKey: string;
    }
  >;
};

export interface ServiceCategory {
  id: string;
  name: string;
  description: string;
  iconName: string;
  slug?: string;
  baseRateCents?: number;
  hourlyRateCents?: number;
}

export interface AvailableWorker {
  id: string;
  userId: string;
  fullName: string;
  ratingAverage: number;
  completedGigCount: number;
  distanceMiles: number;
  estimatedResponseMinutes: number;
  hourlyRateCents: number | null;
  minJobAmountCents: number;
  services: Array<{ id: string; name: string; slug: string }>;
}

export interface WorkerProfileSummary {
  ratingAverage?: number | string;
  completedGigCount?: number;
  currentLatitude?: number | string | null;
  currentLongitude?: number | string | null;
  transportMode?: string | null;
  deliveryEligible?: boolean;
}

export interface GigPerson {
  id: string;
  fullName: string;
  email?: string;
  phoneNumber?: string | null;
  workerProfile?: WorkerProfileSummary | null;
}

export interface GigAssignment {
  id: string;
  workerId: string;
  worker?: GigPerson;
  acceptedAt?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  endedAt?: string | null;
  billableMinutes?: number | null;
}

export interface GigWorkerInterest {
  id: string;
  status: string;
  offeredWorkerPayoutCents: number;
  estimatedHours: number;
  estimatedArrivalMinutes?: number | null;
  message?: string | null;
  distanceMiles?: number | null;
  worker: {
    id: string;
    fullName: string;
    avatarUrl?: string | null;
    emailVerified?: boolean;
    phoneVerified?: boolean;
    ratingAverage: number;
    completedGigCount: number;
    hourlyRateCents?: number | null;
  };
}

export interface GigSelectionSummary {
  gig: {
    id: string;
    title: string;
    serviceCategoryName: string;
    pricingType: string;
    estimatedHours: number;
    paymentStatus: string;
    status: string;
    billingIncrementMinutes?: number;
  };
  worker: GigWorkerInterest["worker"];
  pricing: {
    serviceAmountCents?: number;
    taxAmountCents?: number;
    taxCents?: number;
    taxRateBps?: number;
    customerFeeCents?: number;
    totalChargedCents?: number;
    workerChargeCents?: number;
    platformFeeCents?: number;
    estimatedTotalCents: number;
    hourlyRateCents?: number;
    authorizationBufferCents?: number;
    maximumAuthorizedAmountCents?: number;
    billingIncrementMinutes?: number;
    isTimeBased?: boolean;
  };
}

export interface GigDetail {
  id: string;
  title: string;
  description: string;
  status: string;
  fulfillmentType?: "LOCAL_HELP" | "DELIVERY" | string;
  urgency: string;
  totalCents: number;
  taxCents?: number;
  workerPayoutCents?: number;
  pricing?: {
    serviceAmountCents: number;
    taxAmountCents: number;
    taxRateBps: number;
    customerFeeCents: number;
    totalChargedCents: number;
    currency: string;
  };
  earnings?: {
    grossEarningsCents: number;
    platformDeductionCents: number;
    netEarningsCents: number;
    tipsCents: number;
    payoutStatus: string;
    currency: string;
  };
  addressLine1: string;
  city: string;
  region: string;
  formattedAddress?: string | null;
  locationSummary?: string;
  distanceLabel?: string;
  addressHidden?: boolean;
  latitude: string | number;
  longitude: string | number;
  startsAt: string;
  customerDeliveryEstimateStart?: string | null;
  customerDeliveryEstimateEnd?: string | null;
  createdAt: string;
  estimatedHours?: number | string;
  distanceMiles?: number;
  estimatedDistanceKm?: number | string | null;
  estimatedResponseMinutes?: number;
  assignedWorkerId?: string | null;
  serviceCategory?: { id: string; name: string; slug?: string };
  client?: GigPerson;
  assignments?: GigAssignment[];
  paymentStatus?: string;
  pricingType?: string;
  finalTotalCents?: number | null;
  payment?: { status: string; amountCents: number };
  chatThread?: { id: string };
  travelStartedAt?: string | null;
  cancellationGraceEndsAt?: string | null;
  cancelledAt?: string | null;
  cancellationFeeCents?: number;
  cancellationFeePaid?: boolean;
  cancellationReason?: string | null;
  cancelledBy?: string | null;
  travelDurationSeconds?: number | null;
  /** Delivery fields (courier-safe payloads omit sensitive contacts pre-accept). */
  pickupContactName?: string | null;
  pickupContactPhone?: string | null;
  pickupInstructions?: string | null;
  dropoffCity?: string | null;
  dropoffRegion?: string | null;
  dropoffFormattedAddress?: string | null;
  dropoffAddressLine1?: string | null;
  dropoffLatitude?: string | number | null;
  dropoffLongitude?: string | number | null;
  dropoffContactName?: string | null;
  dropoffContactPhone?: string | null;
  dropoffInstructions?: string | null;
  packageCategory?: string | null;
  packageDescription?: string | null;
  packageSize?: string | null;
  deliveryJobKind?: "PICKUP_AND_DELIVER" | "SOURCE_AND_DELIVER" | string;
  sourceDelivery?: {
    jobKind: "SOURCE_AND_DELIVER";
    label: "SOURCE & DELIVER";
    products: Array<{ name: string; quantity: number }>;
    sourceAround: string;
    deliverTo: string;
    merchandisePriceStatus: "TO_BE_CONFIRMED" | "PROPOSED" | "CONFIRMED";
    merchandisePriceLabel: string;
    merchandiseSubtotalCents: number | null;
    confirmedMerchandiseCents?: number | null;
    confirmedMerchandiseLabel?: string | null;
    customerConfirmed?: boolean;
    paymentLabel?: string | null;
    deliveryFeeCents: number;
  };
  commercePickup?: {
    shopName: string;
    items: Array<{ name: string; quantity: number; flavorLine?: string | null; variationLine?: string | null }>;
    merchantConfirmed: boolean;
    confirmationRequired: boolean;
    itemsConfirmed: boolean;
    problemReported: boolean;
    pickupIndex?: number;
    pickupCount?: number;
    headline?: string;
    currentLabel?: string;
    stops?: Array<{ shopName: string; sequence: number; status: string; current: boolean }>;
    warning?: string | null;
    paid?: boolean;
    collectCash?: boolean;
    collectCents?: number;
    paymentLabel?: string;
  };
  offer?: {
    id: string;
    fulfillmentType?: string;
    title?: string;
    pickupArea?: string;
    dropoffArea?: string | null;
    packageCategory?: string | null;
    packageDescription?: string | null;
    estimatedDistanceKm?: number | null;
    distanceToPickupMiles?: number | null;
    estimatedEarningsCents?: number;
    commerce?: {
      shopName: string;
      itemCount: number;
      pickupCount: number;
      paymentLabel: string;
      collectCash: boolean;
      paid: boolean;
    };
  };
}

export interface ChatMessage {
  id: string;
  gigId?: string;
  senderId: string;
  body: string;
  createdAt: string;
  sender?: { id: string; fullName: string };
}

export interface PriceEstimate {
  baseRateCents: number;
  hourlyRateCents: number;
  laborCents: number;
  urgencyFeeCents: number;
  estimatedHours: number;
  totalCents: number;
  platformFeeCents: number;
  workerPayoutCents: number;
  commissionRate: number;
  urgencyMultiplier: number;
  taxRateBps?: number;
  taxAmountCents?: number;
  customerTotalCents?: number;
}

export interface WorkerEarnings {
  totalEarningsCents: number;
  availableBalanceCents: number;
  withdrawnBalanceCents: number;
  pendingEarningsCents: number;
  completedGigCount: number;
  platformFeesCents: number;
  payoutStatus: string;
  stripeConnect?: {
    connected: boolean;
    accountId: string | null;
    payoutsEnabled: boolean;
    detailsSubmitted: boolean;
  };
  transactions: Array<{
    id: string;
    type: string;
    label: string;
    status: string;
    amountCents: number;
    gigId: string | null;
    gigTitle: string | null;
    failureReason: string | null;
    createdAt: string;
  }>;
  recentPayouts: Array<{
    gigId: string;
    title: string;
    workerPayoutCents: number;
    completedAt: string;
  }>;
}

export interface PaymentStatusResponse {
  id: string;
  paymentStatus: string;
  lifecycleStatus: string;
  status?: string;
  amountCents: number;
  platformFeeCents: number;
  workerPayoutCents: number;
  estimatedPrice?: number;
  platformFee?: number;
  workerPayout?: number;
  isPaid: boolean;
  isAuthorized?: boolean;
  checkoutUrl?: string | null;
}

export interface GigReview {
  id: string;
  rating: number;
  comment: string | null;
  createdAt: string;
  reviewer?: { id: string; fullName: string };
  reviewee?: { id: string; fullName: string };
}

export class ApiValidationError extends Error {
  readonly fieldErrors: Record<string, string>;

  constructor(fieldErrors: Record<string, string>) {
    super(Object.values(fieldErrors).join(". "));
    this.name = "ApiValidationError";
    this.fieldErrors = fieldErrors;
  }
}

export class ApiRequestError extends Error {
  readonly code?: string;
  readonly errors?: Record<string, string>;

  constructor(message: string, code?: string, errors?: Record<string, string>) {
    super(message);
    this.name = "ApiRequestError";
    this.code = code;
    this.errors = errors;
  }
}

async function request<T>(path: string, options: RequestInit = {}, token?: string): Promise<T> {
  let response: Response;
  try {
    response = await guardedApiSend(() =>
      fetch(`${apiUrl}${path}`, {
        ...options,
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...options.headers
        }
      })
    );
  } catch (error) {
    if (isApiHostRejectedError(error)) throw error;
    throw new Error("Unable to reach DUTS right now. Check your internet connection and try again.");
  }

  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as {
      success?: boolean;
      error?: string;
      code?: string;
      errors?: Record<string, string>;
      details?: { fieldErrors?: Record<string, string[]>; formErrors?: string[] };
    } | null;

    const authCode = body?.code ?? body?.error;
    if (
      token &&
      response.status === 401 &&
      (authCode === "AUTH_REQUIRED" || authCode === "INVALID_TOKEN")
    ) {
      notifySessionInvalidated(token);
    }

    if (body?.code && body.code !== "VALIDATION_ERROR") {
      throw new ApiRequestError(body.error || `Request failed with status ${response.status}`, body.code, body.errors);
    }

    if (body?.errors && Object.keys(body.errors).length > 0) {
      throw new ApiValidationError(body.errors);
    }

    const fieldMessages = body?.details?.fieldErrors
      ? Object.values(body.details.fieldErrors).flat().filter(Boolean)
      : [];
    const apiErrorMessages: Record<string, string> = {
      FORBIDDEN: "You don't have permission to do that.",
      AUTH_REQUIRED: "Your session expired. Please log in again.",
      INVALID_TOKEN: "Your session expired. Please log in again.",
      STRIPE_CONNECT_REQUIRED: "Connect Stripe in Earnings before withdrawing.",
      WORKER_NOT_APPROVED: "Your worker account must be approved before you can accept gigs.",
      PAYMENT_REQUIRED: "This gig is not paid yet. The customer must complete payment first.",
      EMAIL_NOT_VERIFIED: "Please verify your email before continuing. Check your inbox for the link.",
      EMAIL_NOT_CONFIGURED: "Email delivery is not configured on the server yet. Contact DUTS Support.",
      EMAIL_SEND_FAILED: "We couldn’t send that email right now. Please try again in a few minutes.",
      EMAIL_RESEND_RATE_LIMITED: "Too many verification emails sent. Please try again later.",
      INVALID_RESET_TOKEN: "That password reset link is invalid or expired. Request a new one.",
      INVALID_VERIFICATION_TOKEN: "That verification link is invalid or expired. Request a new one.",
      PHONE_NOT_VERIFIED: "Phone verification is not required right now. Continue with email verification.",
      PROFILE_INCOMPLETE: "Complete your profile before continuing.",
      PROFILE_PHOTO_REQUIRED: "Upload a profile photo before continuing.",
      UPLOAD_FAILED: "Photo upload failed. Please try a smaller photo or try again.",
      INVALID_AVATAR: "That photo could not be used. Try a JPEG or PNG under a few megabytes.",
      EMAIL_IN_USE: "That email is already registered.",
      PHONE_IN_USE: "That phone number is already linked to another account.",
      OTP_RATE_LIMITED: "Too many code requests. Try again later.",
      OTP_INVALID: "Invalid verification code.",
      OTP_EXPIRED: "Verification code expired. Request a new one.",
      OTP_LOCKED: "Too many failed attempts. Request a new code.",
      USE_SOCIAL_LOGIN: "This account uses social sign-in instead of a password.",
      FIREBASE_NOT_CONFIGURED: "Social sign-in is not configured on the server yet.",
      DEV_PAYMENT_DISABLED: "Payment bypass is disabled in production. Configure Stripe on the server.",
      GPS_REQUIRED: "We couldn't confirm your location. Make sure location is enabled and try again.",
      GPS_VERIFICATION_FAILED: "You're still too far from the pickup location. Move closer and try again.",
      GPS_TOO_FAR: "You're still too far from the pickup location. Move closer and try again.",
      GPS_ARRIVAL_UNCERTAIN: "We couldn't confirm you're at the location. If you are there, tap I'm at the shop.",
      DELIVERY_DISTANCE_EXCEEDED:
        "That delivery is outside our current service area. Try a closer drop-off.",
      INVALID_PICKUP_PIN: "That pickup code is incorrect. Ask the sender for the current code.",
      INVALID_DELIVERY_PIN: "That delivery code is incorrect. Ask the recipient for the current code.",
      PICKUP_PIN_LOCKED:
        "Too many incorrect attempts. Pickup verification is temporarily locked. Ask the customer to regenerate the codes.",
      DELIVERY_PIN_LOCKED:
        "Too many incorrect attempts. Delivery verification is temporarily locked. Ask the customer to regenerate the codes.",
      DELIVERY_CANCEL_AFTER_PICKUP:
        "This delivery can’t be cancelled after the package was collected. Contact support if you need help.",
      NOT_A_DELIVERY: "This action is only for deliveries.",
      COURIER_NOT_ASSIGNED: "Only the assigned courier can continue this delivery.",
      INVALID_TRANSPORT_MODE: "Choose Walking, Bicycle, or Public Transport / Kombi.",
      PIN_REGEN_NOT_ALLOWED: "Codes can’t be regenerated for this delivery anymore.",
      ALCOHOL_DISABLED: "Alcohol ordering isn't available yet.",
      MERCHANT_CLOSED: "This shop is not available right now.",
      MULTI_STORE_BASKET: "Your basket has items from more than one shop. Keep one shop per order.",
      SHOP_LIMIT_REACHED: "Your delivery already includes 3 shops. Remove a shop before adding this item.",
      ROUTE_NOT_ELIGIBLE:
        "This shop is too far from the shops already in your delivery. You can place it as a separate order.",
      EMPTY_BASKET: "Your cart is empty.",
      AUTHENTICATED_CART_DISABLED: "Your basket is saved on this device.",
      CART_REVISION_MISMATCH: "Your basket changed. Refresh and try again.",
      CART_REVISION_REQUIRED: "Your basket changed. Refresh and try again.",
      CART_REVISION_INVALID: "Your basket changed. Refresh and try again.",
      CLAIM_PAYLOAD_CONFLICT: "This guest basket was already claimed with different items.",
      CLAIM_REQUIRES_PAYLOAD: "Update the app to keep this basket after login.",
      CART_ITEM_NOT_FOUND: "That item is no longer in your basket.",
      CART_SHOP_CONFLICT: "This item is from another shop. Choose which basket to keep.",
      LOCATION_REQUIRED: "Tell us where to deliver.",
      PRODUCT_UNAVAILABLE: "Some items are no longer available.",
      SHOP_NOT_NEARBY: "We can't deliver this order to this location yet.",
      NO_BIGIE_AVAILABLE: "No Bigie is available near you right now. Please try again later.",
      LOCATION_CONFIRM_REQUIRED: "Confirm this place on the map before we assign a Bigie.",
      TOO_MANY_ITEMS: "That's too many items for one order.",
      FEATURE_DISABLED: "This shopping option isn't available right now.",
      BASKET_NO_MATCH: "This shop can't fulfill these items right now."
    };
    const message =
      fieldMessages.length > 0
        ? fieldMessages.join(". ")
        : (apiErrorMessages[body?.code ?? body?.error ?? ""] ??
            apiErrorMessages[body?.error ?? ""] ??
            body?.errors?.stripe ??
            body?.errors?.worker ??
            body?.errors?.payment ??
            body?.error ??
            `Request failed with status ${response.status}`);
    const error = new Error(message) as Error & { code?: string };
    error.code = body?.code ?? (authCode === "AUTH_REQUIRED" || authCode === "INVALID_TOKEN" ? authCode : undefined);
    throw error;
  }

  return response.json() as Promise<T>;
}

export type CapabilityState =
  | "NOT_APPLIED"
  | "NEEDS_REVIEW"
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "SUSPENDED"
  | "UNAVAILABLE";

export interface AccountCapabilities {
  shopping: { state: CapabilityState };
  seller: { state: CapabilityState; selfService: false };
  bigie: {
    available: boolean;
    customer: { state: CapabilityState };
    provider: { state: CapabilityState };
    transports: Array<{ method: BigieTransportMethod; state: CapabilityState }>;
  };
  courier: { state: CapabilityState; deliveryEligible: boolean };
  affiliate: { state: "UNAVAILABLE"; implemented: false };
  earnings: { state: "UNAVAILABLE"; implemented: false };
  accountStatus: string;
  globallyRestricted: boolean;
  admin: false;
}

export const api = {
  login: (payload: { email: string; password: string }) =>
    request<ApiSession>("/auth/login", { method: "POST", body: JSON.stringify(payload) }),
  registerCustomer: (payload: {
    fullName: string;
    email: string;
    phoneNumber?: string;
    password: string;
    confirmPassword: string;
    acceptTerms: true;
  }) => request<ApiSession>("/auth/register/customer", { method: "POST", body: JSON.stringify(payload) }),
  registerWorker: (payload: Record<string, unknown>) =>
    request<ApiSession>("/auth/register/worker", { method: "POST", body: JSON.stringify(payload) }),
  forgotPassword: (email: string) =>
    request<{ ok: boolean; message: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email })
    }),
  resetPassword: (payload: { token: string; password: string; confirmPassword: string }) =>
    request<ApiSession>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  requestEmailVerification: (email: string) =>
    request<{ ok: boolean; message: string }>("/auth/verify-email/request", {
      method: "POST",
      body: JSON.stringify({ email })
    }),
  logout: (token: string) => request<{ ok: boolean }>("/auth/logout", { method: "POST" }, token),
  registerPushToken: (payload: { token: string; platform: "ios" | "android" | "web" }, token: string) =>
    request<{ ok: boolean; deviceId: string }>(
      "/push/register",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),
  unregisterPushToken: (token: string, pushToken?: string) =>
    request<{ ok: boolean }>(
      "/push/unregister",
      { method: "POST", body: JSON.stringify(pushToken ? { token: pushToken } : {}) },
      token
    ),
  listNotifications: (token: string) =>
    request<{
      notifications: Array<{
        id: string;
        title: string;
        body: string;
        type: string;
        gigId: string | null;
        taskId: string | null;
        screen: string | null;
        createdAt: string;
        readAt: string | null;
        unread: boolean;
      }>;
      unreadCount: number;
    }>("/notifications", {}, token),
  markNotificationRead: (token: string, id: string) =>
    request<{ notification: { id: string; readAt: string | null } }>(
      `/notifications/${id}/read`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),
  createSession: (payload: { email: string; fullName: string; role: "CLIENT" | "WORKER" }) =>
    request<ApiSession>("/auth/session", { method: "POST", body: JSON.stringify(payload) }),
  getMe: (token: string) => request<{ user: ApiUser }>("/auth/me", {}, token),
  claimGuestCart: (guestCartId: string, token: string) =>
    request<{ applied: boolean; alreadyClaimed: boolean }>(
      "/commerce/cart/claim",
      { method: "POST", body: JSON.stringify({ guestCartId }) },
      token
    ),
  getAuthenticatedCart: (token: string) =>
    request<{ cart: AuthenticatedCart; revision: number }>("/commerce/cart", {}, token),
  addAuthenticatedCartItem: (
    payload: AuthenticatedCartItemInput & { operationId: string },
    token: string
  ) =>
    request<{ cart: AuthenticatedCart; revision: number }>(
      "/commerce/cart/items",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),
  patchAuthenticatedCartItem: (itemId: string, quantity: number, revision: number, token: string) =>
    request<{ cart: AuthenticatedCart; revision: number }>(
      `/commerce/cart/items/${itemId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ quantity }),
        headers: { "If-Match": String(revision) }
      },
      token
    ),
  removeAuthenticatedCartItem: (itemId: string, revision: number, token: string) =>
    request<{ cart: AuthenticatedCart; revision: number }>(
      `/commerce/cart/items/${itemId}`,
      { method: "DELETE", headers: { "If-Match": String(revision) } },
      token
    ),
  clearAuthenticatedCart: (revision: number, token: string) =>
    request<{ cart: AuthenticatedCart; revision: number }>(
      "/commerce/cart",
      { method: "DELETE", headers: { "If-Match": String(revision) } },
      token
    ),
  claimGuestCartDurable: (
    payload: {
      guestCartId: string;
      payloadHash: string;
      lines: AuthenticatedCartItemInput[];
      idempotencyKey?: string;
    },
    token: string
  ) =>
    request<{ applied: boolean; alreadyClaimed: boolean; cart?: AuthenticatedCart; revision?: number }>(
      "/commerce/cart/claim",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),
  accountCapabilities: (token: string) => request<AccountCapabilities>("/account/capabilities", {}, token),
  applyCourier: (token: string, payload: Record<string, unknown>) =>
    request<{
      outcome: "PENDING" | "NEEDS_REVIEW" | "ALREADY_APPROVED" | "REJECTED" | "SUSPENDED";
      created: boolean;
      courierApprovalStatus: string | null;
      deliveryEligible: boolean;
      workerRoleAdded: false;
    }>("/account/courier/apply", { method: "POST", body: JSON.stringify(payload) }, token),
  updateProfile: (
    payload: { fullName?: string; phoneNumber?: string | null; avatarUrl?: string | null },
    token: string
  ) =>
    request<{ user: ApiUser }>("/auth/me", { method: "PATCH", body: JSON.stringify(payload) }, token),
  uploadAvatar: (imageDataUrl: string | null, token: string) =>
    request<{ user: ApiUser }>(
      "/auth/me/avatar",
      { method: "POST", body: JSON.stringify({ imageDataUrl }) },
      token
    ),
  getAvatarUploadUrl: (token: string) =>
    request<{ uploadUrl: string; objectKey: string; publicUrl: string }>(
      "/auth/me/avatar/upload-url",
      {},
      token
    ),
  confirmAvatarUpload: (objectKey: string, token: string) =>
    request<{ user: ApiUser }>(
      "/auth/me/avatar/confirm",
      { method: "POST", body: JSON.stringify({ objectKey }) },
      token
    ),
  /** Prefer signed Spaces PUT; fall back to JSON data-URL upload. */
  uploadProfilePhoto: async (
    photo: { dataUrl: string; base64: string },
    token: string
  ): Promise<{ user: ApiUser }> => {
    try {
      const signed = await api.getAvatarUploadUrl(token);
      const { base64ToUint8Array } = await import("./pick-profile-photo");
      const bytes = base64ToUint8Array(photo.base64);
      const body =
        typeof Blob !== "undefined"
          ? new Blob([bytes as BlobPart], { type: "image/jpeg" })
          : (bytes as BodyInit);
      const put = await fetch(signed.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "image/jpeg" },
        body
      });
      if (!put.ok) {
        const detail = await put.text().catch(() => "");
        throw new Error(`Direct upload failed (${put.status}). ${detail.slice(0, 120)}`.trim());
      }
      return api.confirmAvatarUpload(signed.objectKey, token);
    } catch {
      return api.uploadAvatar(photo.dataUrl, token);
    }
  },
  changePassword: (
    payload: { currentPassword: string; password: string; confirmPassword: string },
    token: string
  ) =>
    request<{ ok: boolean }>("/auth/change-password", { method: "POST", body: JSON.stringify(payload) }, token),
  deleteAccount: (token: string) => request<{ ok: boolean }>("/auth/me", { method: "DELETE" }, token),
  listPaymentMethods: (token: string) =>
    request<{
      stripeConfigured: boolean;
      methods: Array<{
        id: string;
        brand: string;
        last4: string;
        expMonth: number;
        expYear: number;
        isDefault: boolean;
      }>;
    }>("/payments/methods", {}, token),
  removePaymentMethod: (paymentMethodId: string, token: string) =>
    request<{ ok: boolean }>(`/payments/methods/${paymentMethodId}`, { method: "DELETE" }, token),
  setDefaultPaymentMethod: (paymentMethodId: string, token: string) =>
    request<{ ok: boolean }>(
      "/payments/methods/default",
      { method: "POST", body: JSON.stringify({ paymentMethodId }) },
      token
    ),
  createPaymentMethodsPortal: (token: string) =>
    request<{ url: string }>("/payments/methods/portal", { method: "POST" }, token),
  getAuthConfig: () =>
    request<{ firebaseConfigured: boolean; socialProviders: { google: boolean; apple: boolean } }>("/auth/config"),
  socialLogin: (payload: { provider: "google" | "apple"; idToken: string; intendedRole: "CLIENT" | "WORKER" }) =>
    request<ApiSession & { needsProfileCompletion?: boolean }>("/auth/social", {
      method: "POST",
      body: JSON.stringify(payload)
    }),
  resendEmailVerification: (token: string) =>
    request<{ ok: boolean }>("/auth/verify-email/resend", { method: "POST" }, token),
  requestPhoneOtp: (phoneNumber: string, token: string) =>
    request<{ ok: boolean; devCode?: string }>(
      "/auth/verify-phone/request",
      { method: "POST", body: JSON.stringify({ phoneNumber }) },
      token
    ),
  verifyPhoneOtp: (payload: { phoneNumber: string; code: string }, token: string) =>
    request<{ ok: boolean; user: ApiUser }>(
      "/auth/verify-phone/confirm",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),
  completeProfile: (payload: Record<string, unknown>, token: string) =>
    request<{ user: ApiUser }>("/auth/complete-profile", { method: "POST", body: JSON.stringify(payload) }, token),
  completeOnboarding: (payload: OnboardingInput, token: string) =>
    request<{ user: ApiUser }>("/onboarding/complete", { method: "POST", body: JSON.stringify(payload) }, token),
  listCategories: () =>
    request<{ categories: ServiceCategory[]; mvp: ServiceCategory[]; comingSoon: ServiceCategory[] }>("/gigs/categories"),
  estimateGig: (payload: GigEstimateInput, token: string) =>
    request<{ estimate: PriceEstimate }>("/gigs/estimate", { method: "POST", body: JSON.stringify(payload) }, token),
  createGig: (payload: CreateGigInput, token: string, options?: { idempotencyKey?: string }) =>
    request<{ success?: boolean; gigId?: string; status?: string; gig: GigDetail }>(
      "/gigs",
      {
        method: "POST",
        body: JSON.stringify(payload),
        headers: options?.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : undefined
      },
      token
    ),
  getStripeConfig: (platform: "ios" | "android" | "web" = "web") =>
    request<{
      stripeConfigured: boolean;
      publishableKey: string | null;
      wallets?: Array<{ id: "card" | "apple_pay" | "google_pay" | "payment_sheet"; available: boolean; reason: string }>;
    }>(`/payments/config?platform=${platform}`),
  createCheckoutSession: (gigId: string, token: string) =>
    request<{ checkoutUrl: string | null; alreadyPaid: boolean; payment: PaymentStatusResponse }>(
      "/payments/checkout-session",
      { method: "POST", body: JSON.stringify({ gigId }) },
      token
    ),
  createPaymentIntent: (gigId: string, token: string) =>
    request<{ clientSecret: string | null; alreadyPaid: boolean; payment: PaymentStatusResponse }>(
      "/payments/payment-intent",
      { method: "POST", body: JSON.stringify({ gigId }) },
      token
    ),
  getPaymentStatus: (gigId: string, token: string) =>
    request<{ payment: PaymentStatusResponse }>(`/payments/gigs/${gigId}/status`, {}, token),
  getConnectStatus: (token: string) =>
    request<{ connect: { connected: boolean; accountId: string | null; payoutsEnabled: boolean; detailsSubmitted: boolean } }>(
      "/payments/connect/status",
      {},
      token
    ),
  createConnectAccountLink: (token: string) =>
    request<{ url: string; accountId: string }>("/payments/connect/account-link", { method: "POST" }, token),
  publishGigWithoutPayment: (gigId: string, token: string) =>
    request<{ gig: GigDetail }>(`/gigs/${gigId}/publish`, { method: "POST" }, token),
  nearbyGigs: (token: string) => request<{ gigs: GigDetail[] }>("/gigs/nearby", {}, token),
  availableWorkersNearby: (latitude: number, longitude: number, token: string, radiusMiles = 20) =>
    request<{ workers: AvailableWorker[] }>(
      `/workers/available-nearby?latitude=${latitude}&longitude=${longitude}&radiusMiles=${radiusMiles}`,
      {},
      token
    ),
  updateWorkerAvailability: (payload: WorkerAvailabilityInput, token: string) =>
    request<{ profile: ApiUser["workerProfile"] }>(
      "/workers/availability",
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),
  updateWorkerPreferences: (payload: WorkerPreferencesInput, token: string) =>
    request<{ profile: ApiUser["workerProfile"] }>(
      "/workers/preferences",
      { method: "PATCH", body: JSON.stringify(payload) },
      token
    ),
  setWorkerOffline: (token: string) => request<{ ok: boolean }>("/workers/offline", { method: "POST" }, token),
  myGigs: (token: string, as: "CLIENT" | "WORKER") =>
    request<{ gigs: GigDetail[] }>(`/gigs/mine?as=${as}`, {}, token),
  getGig: (gigId: string, token: string) => request<{ gig: GigDetail }>(`/gigs/${gigId}`, {}, token),
  getChatMessages: (gigId: string, token: string) =>
    request<{ messages: ChatMessage[] }>(`/gigs/${gigId}/chat`, {}, token),
  submitContentReport: (
    token: string,
    payload: { targetType: "LISTING" | "MESSAGE" | "USER"; targetId: string; category: string; details?: string }
  ) =>
    request<{ report: { id: string; status: string }; message: string }>(
      "/safety/reports",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),
  blockUser: (token: string, userId: string) =>
    request<{ blocked: boolean; userId: string }>("/safety/blocks", { method: "POST", body: JSON.stringify({ userId }) }, token),
  sendChatMessage: (gigId: string, body: string, token: string) =>
    request<{ message: ChatMessage }>(
      `/gigs/${gigId}/chat`,
      { method: "POST", body: JSON.stringify({ body }) },
      token
    ),
  acceptGig: (gigId: string, token: string) =>
    request<{ gig: GigDetail & { gigId?: string }; interest?: { gigId: string } }>(
      `/gigs/${gigId}/accept`,
      { method: "POST" },
      token
    ),
  getWorkerMatchingInterest: (gigId: string, token: string) =>
    request<{
      interest: {
        id: string;
        status: string;
        offeredWorkerPayoutCents: number;
        estimatedArrivalMinutes: number | null;
        estimatedHours: number;
        createdAt: string;
      };
      gig: {
        id: string;
        title: string;
        status: string;
        paymentStatus: string;
        city: string;
        region: string;
        startsAt: string;
        estimatedHours: number;
        workerPayoutCents: number;
        totalCents: number;
        urgency: string;
        size: string;
        serviceCategory: { id: string; name: string };
        assignedWorkerId: string | null;
      };
    }>(`/gigs/${gigId}/my-interest`, {}, token),
  listWorkerMatchingInterests: (token: string) =>
    request<{
      interests: Array<{
        id: string;
        status: string;
        offeredWorkerPayoutCents: number;
        gig: {
          id: string;
          title: string;
          status: string;
          city: string;
          region: string;
          startsAt: string;
          estimatedHours: number;
          workerPayoutCents: number;
          serviceCategory: { id: string; name: string };
          assignedWorkerId: string | null;
        };
      }>;
    }>("/gigs/worker/matching", {}, token),
  withdrawGigInterest: (gigId: string, token: string) =>
    request<{ withdrawn: boolean; gigId: string }>(`/gigs/${gigId}/withdraw-interest`, { method: "POST" }, token),
  cancelGigByWorker: (gigId: string, reason: string, token: string) =>
    request<{ rematching: boolean; status: string }>(
      `/gigs/${gigId}/cancel-by-worker`,
      { method: "POST", body: JSON.stringify({ reason }) },
      token
    ),
  releaseDelivery: (
    gigId: string,
    payload: { reason: string; note?: string },
    token: string
  ) =>
    request<{ success?: boolean; released?: boolean; rematching?: boolean; needsAttention?: boolean; status?: string }>(
      `/gigs/${gigId}/delivery/release`,
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),
  reportDeliveryProblem: (
    gigId: string,
    payload: { reason: string; note?: string },
    token: string
  ) =>
    request<{ success?: boolean; reported?: boolean; needsAttention?: boolean }>(
      `/gigs/${gigId}/delivery/report-problem`,
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),
  updateGigStatus: (
    gigId: string,
    status: string,
    token: string,
    location?: { latitude: number; longitude: number }
  ) =>
    request<{ gig: GigDetail }>(
      `/gigs/${gigId}/status`,
      { method: "PATCH", body: JSON.stringify({ status, ...location }) },
      token
    ),
  listGigInterests: (gigId: string, token: string) =>
    request<{ interests: GigWorkerInterest[] }>(`/gigs/${gigId}/interests`, {}, token),
  getWorkerSelectionSummary: (gigId: string, workerId: string, token: string) =>
    request<GigSelectionSummary>(`/gigs/${gigId}/selection/${workerId}`, {}, token),
  selectWorker: (gigId: string, workerId: string, token: string) =>
    request<GigSelectionSummary>(`/gigs/${gigId}/select-worker`, {
      method: "POST",
      body: JSON.stringify({ workerId })
    }, token),
  authorizeGigWithoutStripe: (gigId: string, token: string) =>
    request<GigSelectionSummary>(`/gigs/${gigId}/authorize-without-stripe`, { method: "POST" }, token),
  approveGigCompletion: (gigId: string, token: string) =>
    request<{ ok: boolean }>(`/gigs/${gigId}/approve-completion`, { method: "POST" }, token),
  approveExtraTime: (gigId: string, extraMinutes: number, token: string) =>
    request<{ ok: boolean }>(`/gigs/${gigId}/approve-extra-time`, {
      method: "POST",
      body: JSON.stringify({ extraMinutes })
    }, token),
  cancelGig: (gigId: string, token: string) =>
    request<{ gig: GigDetail }>(`/gigs/${gigId}/status`, { method: "PATCH", body: JSON.stringify({ status: "CANCELLED" }) }, token),
  getWorkerEarnings: (token: string) => request<{ earnings: WorkerEarnings }>("/workers/earnings", {}, token),
  withdrawWorkerEarnings: (token: string, amountCents?: number) =>
    request<{ ok: boolean; amountCents: number; transferId: string; transactionId: string }>(
      "/workers/withdraw",
      { method: "POST", body: JSON.stringify(amountCents ? { amountCents } : {}) },
      token
    ),
  getWorkerWithdrawOnboardingLink: (token: string) =>
    request<{ url: string; accountId: string }>("/workers/withdraw/onboarding-link", { method: "POST" }, token),
  autocompleteAddress: (query: string, token?: string) =>
    request<{ suggestions: Array<{ placeId: string; label: string; formattedAddress: string }> }>(
      `/location/autocomplete?q=${encodeURIComponent(query)}`,
      {},
      token
    ),
  geocodeAddress: (
    payload: { query?: string; placeId?: string; latitude?: number; longitude?: number; allowIncomplete?: boolean },
    token?: string
  ) =>
    request<{
      location: import("@gigflow/shared").GeoPointInput;
      precision?: "exact" | "landmark" | "area";
      deliveryInstructions?: string;
      areaLabel?: string;
    }>("/location/geocode", { method: "POST", body: JSON.stringify(payload) }, token),
  flexibleAddress: (query: string, token?: string) =>
    request<{ address: import("@gigflow/shared").FlexibleAddressView }>("/location/flexible", { method: "POST", body: JSON.stringify({ query }) }, token),
  reverseGeocode: (latitude: number, longitude: number, token?: string) =>
    request<{ location: import("@gigflow/shared").GeoPointInput }>(
      "/location/reverse-geocode",
      { method: "POST", body: JSON.stringify({ latitude, longitude }) },
      token
    ),
  updateWorkerLocation: (
    payload: { latitude: number; longitude: number; formattedAddress?: string; query?: string; placeId?: string },
    token: string
  ) => request<{ profile: ApiUser["workerProfile"] }>("/workers/location", { method: "PATCH", body: JSON.stringify(payload) }, token),
  createReview: (gigId: string, payload: CreateReviewInput, token: string) =>
    request<{ review: GigReview }>(`/gigs/${gigId}/reviews`, { method: "POST", body: JSON.stringify(payload) }, token),
  getGigReviews: (gigId: string, token: string) =>
    request<{ reviews: GigReview[] }>(`/gigs/${gigId}/reviews`, {}, token),

  quoteDelivery: (payload: Record<string, unknown>, token: string) =>
    request<{ success?: boolean; quote: DeliveryQuote }>("/gigs/deliveries/quote", {
      method: "POST",
      body: JSON.stringify(payload)
    }, token),

  createDelivery: (
    payload: Record<string, unknown>,
    token: string,
    options?: { idempotencyKey?: string; orderSource?: "APP" | "WEB" }
  ) =>
    request<{
      success?: boolean;
      gigId: string;
      status: string;
      delivery: GigDetail;
      secrets: { pickupPin: string; deliveryPin: string } | null;
      idempotentReplay?: boolean;
    }>(
      "/gigs/deliveries",
      {
        method: "POST",
        body: JSON.stringify(payload),
        headers: {
          ...(options?.idempotencyKey ? { "Idempotency-Key": options.idempotencyKey } : {}),
          ...(options?.orderSource ? { "x-order-source": options.orderSource } : { "x-order-source": "APP" })
        }
      },
      token
    ),

  regenerateDeliveryPins: (gigId: string, token: string) =>
    request<{ success?: boolean; secrets: { pickupPin: string; deliveryPin: string } }>(
      `/gigs/${gigId}/delivery/regenerate-pins`,
      { method: "POST" },
      token
    ),

  proposeSourcePrice: (gigId: string, token: string, merchandiseCents: number) =>
    request<{ success?: boolean }>(
      `/gigs/${gigId}/delivery/source-price`,
      { method: "POST", body: JSON.stringify({ merchandiseCents }) },
      token
    ),

  reportSourceProductsNotFound: (gigId: string, token: string) =>
    request<{ success?: boolean }>(`/gigs/${gigId}/delivery/source-not-found`, { method: "POST" }, token),

  markSourceOutForDelivery: (gigId: string, token: string) =>
    request<{ success?: boolean; status: string }>(
      `/gigs/${gigId}/delivery/source-out-for-delivery`,
      { method: "POST" },
      token
    ),

  setDeliveryEstimate: (
    gigId: string,
    token: string,
    estimate: { start: string; end?: string | null }
  ) =>
    request<{ success?: boolean; estimate: { customerDeliveryEstimateStart: string; customerDeliveryEstimateEnd: string | null } }>(
      `/gigs/${gigId}/delivery/estimate`,
      { method: "POST", body: JSON.stringify(estimate) },
      token
    ),

  startTravelToPickup: (gigId: string, token: string) =>
    request<{ success?: boolean; gig: GigDetail }>(
      `/gigs/${gigId}/delivery/start-travel-to-pickup`,
      { method: "POST" },
      token
    ),

  arriveAtPickup: (
    gigId: string,
    token: string,
    location: { latitude: number; longitude: number; accuracyMeters?: number | null; confirmNearby?: boolean }
  ) =>
    request<{ success?: boolean; gig: GigDetail }>(
      `/gigs/${gigId}/delivery/arrive-at-pickup`,
      { method: "POST", body: JSON.stringify(location) },
      token
    ),

  verifyPickupPin: (gigId: string, token: string, pin: string) =>
    request<{ success?: boolean; gig: GigDetail }>(
      `/gigs/${gigId}/delivery/verify-pickup`,
      { method: "POST", body: JSON.stringify({ pin }) },
      token
    ),

  confirmAssistedPickup: (gigId: string, token: string, outcome: "AVAILABLE" | "PROBLEM") =>
    request<{ success?: boolean; confirmed?: boolean; reported?: boolean }>(
      `/gigs/${gigId}/delivery/assisted-pickup`,
      { method: "POST", body: JSON.stringify({ outcome }) },
      token
    ),

  startTravelToDropoff: (gigId: string, token: string) =>
    request<{ success?: boolean; gig: GigDetail }>(
      `/gigs/${gigId}/delivery/start-travel-to-dropoff`,
      { method: "POST" },
      token
    ),

  arriveAtDropoff: (
    gigId: string,
    token: string,
    location: { latitude: number; longitude: number; accuracyMeters?: number | null; confirmNearby?: boolean }
  ) =>
    request<{ success?: boolean; gig: GigDetail }>(
      `/gigs/${gigId}/delivery/arrive-at-dropoff`,
      { method: "POST", body: JSON.stringify(location) },
      token
    ),

  verifyDeliveryPin: (
    gigId: string,
    token: string,
    pin: string,
    location?: { latitude: number; longitude: number }
  ) =>
    request<{ success?: boolean; ok?: boolean; delivery: GigDetail }>(
      `/gigs/${gigId}/delivery/verify-delivery`,
      { method: "POST", body: JSON.stringify({ pin, ...location }) },
      token
    ),

  setDeliveryEligibility: (
    payload: { transportMode: "WALKING" | "BICYCLE" | "PUBLIC_TRANSPORT"; enabled?: boolean },
    token: string
  ) =>
    request<{
      profile: ApiUser["workerProfile"];
      deliveryEligible: boolean;
      transportMode: string | null;
    }>("/workers/delivery-eligibility", { method: "POST", body: JSON.stringify(payload) }, token),

  commerceShoppingAreas: () =>
    request<{ areas: Array<{ id: string; name: string; shopCount: number }> }>("/commerce/shopping-areas"),

  commercePublicConfig: () =>
    request<{
      whatsappE164: string | null;
      whatsappDigits: string | null;
      smartBasketEnabled: boolean;
      multiShopCheckoutEnabled: boolean;
      maxShopsPerCheckout: number;
      unlistedItemRequestEnabled?: boolean;
      unlistedItemCodEnabled?: boolean;
      bigieEnabled?: boolean;
      bigieAccess?: "pilot" | "public";
      bigiePublicCustomers?: boolean;
      bigieMotorizedEnabled?: boolean;
      bigieDocumentUploadsEnabled?: boolean;
      authenticatedCartEnabled?: boolean;
      androidDownload?: {
        available: boolean;
        url: string | null;
        sha256: string | null;
        version: string;
        comingSoon: boolean;
      };
    }>("/commerce/public-config"),

  commerceCartCanJoin: (
    payload: {
      lat: number;
      lng: number;
      currentMerchantIds: string[];
      newMerchantId: string;
    },
    token?: string
  ) =>
    request<{ ok: true; shopCount: number; message: string | null }>(
      "/commerce/cart/can-join",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  commerceNearbyShops: (geo: CommerceBrowseGeo, token?: string) =>
    request<{
      shops: Array<{
        id: string;
        name: string;
        category: string;
        locationLabel: string;
        distanceKm: number;
        logoUrl: string | null;
        openingHours: string | null;
      }>;
    }>(`/commerce/shops/nearby?${commerceGeoQs(geo).toString()}`, {}, token),

  commerceNearbyProducts: (
    params: Partial<CommerceBrowseGeo> & { q?: string; category?: string; limit?: number; offset?: number },
    token?: string
  ) => {
    const qs = commerceGeoQs(params, {
      limit: String(params.limit ?? 24),
      offset: params.offset != null ? String(params.offset) : undefined,
      q: params.q,
      category: params.category
    });
    return request<{
      products: Array<{
        catalogProductId: string | null;
        productId: string | null;
        name: string;
        brand: string | null;
        sizeLabel: string | null;
        category: string | null;
        description: string | null;
        imageUrl: string | null;
        merchantId?: string | null;
        merchantName?: string | null;
        purchasable: boolean;
        fromPriceCents: number | null;
        currency: string | null;
        merchantOfferCount: number;
        offerCount: number;
      }>;
      shopsNearby: number;
      total: number;
      offset: number;
      limit: number;
      hasMore: boolean;
    }>(`/commerce/products?${qs.toString()}`, {}, token);
  },

  commerceCategories: (geo?: CommerceBrowseGeo | null, token?: string) =>
    request<{ categories: Array<{ name: string; count: number }> }>(
      `/commerce/categories?${commerceGeoQs(geo ?? undefined).toString()}`,
      {},
      token
    ),

  commerceProductDetail: (
    params: Partial<CommerceBrowseGeo> & { catalogProductId?: string; productId?: string },
    token?: string
  ) => {
    const qs = commerceGeoQs(params, {
      catalogProductId: params.catalogProductId,
      productId: params.productId
    });
    return request<{
      product: {
        catalogProductId: string | null;
        productId?: string | null;
        merchantId?: string | null;
        merchantName?: string | null;
        name: string;
        brand: string | null;
        sizeLabel: string | null;
        category: string | null;
        description: string | null;
        imageUrl: string | null;
        images?: Array<{ url: string; sortOrder: number; isPrimary: boolean }>;
        priceCents?: number | null;
        currency?: string | null;
        available?: boolean;
        quantityApprox?: number | null;
        deliveryEstimateLabel?: string | null;
        fulfillmentType?: "LOCAL_STOCK" | "IMPORTED" | "PREORDER" | null;
        flavors?: Array<{ id: string; name: string; sortOrder: number }>;
        variations?: Array<{
          id: string;
          color: string | null;
          size: string | null;
          label: string;
          priceCents: number | null;
          quantity: number | null;
          available: boolean;
          imageUrl: string | null;
        }>;
      };
      offers: Array<{
        productId: string;
        merchantId: string;
        merchantName: string;
        distanceKm: number;
        priceCents: number;
        currency: string;
        available: boolean;
      }>;
      purchasable: boolean;
      fromPriceCents: number | null;
      listingScoped?: boolean;
      similarProducts?: Array<{
        catalogProductId: string | null;
        productId: string | null;
        merchantId?: string | null;
        merchantName?: string | null;
        name: string;
        brand: string | null;
        sizeLabel: string | null;
        category: string | null;
        imageUrl: string | null;
        purchasable: boolean;
        fromPriceCents: number | null;
        merchantOfferCount: number;
        offerCount: number;
      }>;
      relatedProducts?: Array<{
        catalogProductId: string | null;
        productId: string | null;
        merchantId?: string | null;
        merchantName?: string | null;
        name: string;
        brand: string | null;
        sizeLabel: string | null;
        category: string | null;
        imageUrl: string | null;
        purchasable: boolean;
        fromPriceCents: number | null;
        merchantOfferCount: number;
        offerCount: number;
      }>;
    }>(`/commerce/products/detail?${qs.toString()}`, {}, token);
  },

  commerceShop: (merchantId: string, geo: CommerceBrowseGeo, token?: string, q?: string) => {
    const qs = commerceGeoQs(geo, { q });
    return request<{
      shop: {
        id: string;
        name: string;
        category: string;
        locationLabel: string;
        distanceKm: number;
        openingHours: string | null;
        logoUrl: string | null;
      };
      products: Array<{
        catalogProductId: string | null;
        productId: string | null;
        name: string;
        brand: string | null;
        sizeLabel: string | null;
        category: string | null;
        description: string | null;
        imageUrl: string | null;
        purchasable: boolean;
        fromPriceCents: number | null;
        currency: string | null;
        merchantOfferCount: number;
        offerCount: number;
      }>;
    }>(`/commerce/shops/${merchantId}?${qs.toString()}`, {}, token);
  },

  commerceCartQuote: (
    payload: {
      lat?: number;
      lng?: number;
      deferDelivery?: boolean;
      lines: Array<{
        productId: string;
        quantity: number;
        flavorOptionId?: string | null;
        flavorPreference?: "ANY" | "SPECIFIC" | null;
        variationId?: string | null;
      }>;
    },
    token?: string
  ) =>
    request<{
      merchant: { id: string; name: string; distanceKm: number | null };
      lines: Array<{
        productId: string;
        productName: string;
        quantity: number;
        unitPriceCents: number;
        lineTotalCents: number;
        merchantId: string;
        flavorOptionId?: string | null;
        flavorName?: string | null;
        flavorPreference?: string | null;
        variationId?: string | null;
        variationLabel?: string | null;
        deliveryEstimateLabel?: string | null;
      }>;
      subtotalCents: number;
      deliveryFeeCents: number;
      serviceFeeCents: number;
      totalCents: number;
      currency: string;
      deliveryQuoteStatus: "final" | "deferred";
      shopCount?: number;
      merchants?: Array<{
        id: string;
        name: string;
        distanceKm: number | null;
        itemsSubtotalCents: number;
        itemCount: number;
      }>;
    }>("/commerce/cart/quote", { method: "POST", body: JSON.stringify(payload) }, token),

  commerceCheckoutPrepare: (
    payload: {
      lat: number;
      lng: number;
      deliveryLabel?: string;
      locationMode?: "GPS" | "TYPED_PILOT";
      lines: Array<{
        productId: string;
        quantity: number;
        flavorOptionId?: string | null;
        flavorPreference?: "ANY" | "SPECIFIC" | null;
        variationId?: string | null;
      }>;
    },
    token?: string
  ) =>
    request<{
      merchant: { id: string; name: string; distanceKm: number | null };
      lines: Array<{
        productId: string;
        productName: string;
        quantity: number;
        unitPriceCents: number;
        lineTotalCents: number;
        merchantId: string;
        flavorOptionId?: string | null;
        flavorPreference?: string | null;
        flavorName?: string | null;
        variationId?: string | null;
        variationLabel?: string | null;
        deliveryEstimateLabel?: string | null;
      }>;
      subtotalCents: number;
      deliveryFeeCents: number;
      serviceFeeCents: number;
      totalCents: number;
      currency: string;
      deliveryQuoteStatus: "final" | "deferred";
      shopCount?: number;
      marketplaceDelivery?: {
        enabled: true;
        productSubtotalCents: number;
        guidance: import("@gigflow/shared").PriceGuidance;
      } | null;
      merchants?: Array<{
        id: string;
        name: string;
        distanceKm: number | null;
        itemsSubtotalCents: number;
        itemCount: number;
      }>;
    }>("/commerce/cart/prepare", { method: "POST", body: JSON.stringify(payload) }, token),

  commercePilotOffer: (offerId: string, token?: string) =>
    request<{
      offer: {
        offerId: string;
        catalogProductId: string;
        productName: string;
        brand: string | null;
        sizeLabel: string | null;
        imageUrl: string | null;
        unitPriceCents: number;
        currency: string;
        sellableQuantity: number;
        available: boolean;
      };
    }>(`/commerce/pilot-offers/${offerId}`, {}, token),

  commercePilotPurchase: (
    payload: {
      offerId: string;
      quantity: number;
      expectedUnitPriceCents: number;
      dropoffLabel: string;
      dropoffLatitude: number;
      dropoffLongitude: number;
      dropoffContactName: string;
      dropoffContactPhone: string;
      paymentMethod: "CASH" | "ECOCASH";
      payerPhone?: string;
    },
    token: string
  ) =>
    request<{
      purchase: {
        purchaseId: string;
        productName: string;
        quantity: number;
        unitPriceCents: number;
        merchandiseCents: number;
        deliveryFeeCents: number;
        totalCents: number;
        currency: string;
        statusLabel: string;
        paymentLabel: string;
      };
    }>("/commerce/pilot-purchases", { method: "POST", body: JSON.stringify(payload) }, token),

  commercePilotPurchaseStatus: (purchaseId: string, token: string) =>
    request<{
      purchase: {
        purchaseId: string;
        productName: string;
        quantity: number;
        statusLabel: string;
        paymentLabel: string;
        totalCents: number;
        deliveryFeeCents: number;
      };
    }>(`/commerce/pilot-purchases/${purchaseId}`, {}, token),

  commerceCheckout: (
    payload: {
      lat: number;
      lng: number;
      deliveryLabel: string;
      locationMode?: "GPS" | "TYPED_PILOT";
      lines: Array<{
        productId: string;
        quantity: number;
        flavorOptionId?: string | null;
        flavorPreference?: "ANY" | "SPECIFIC" | null;
        variationId?: string | null;
      }>;
      paymentMethod?: "CASH" | "ECOCASH" | "ONEMONEY";
      customerPhone?: string;
      confirmFeeCents?: number;
      confirmTotalCents?: number;
      proposedDeliveryFeeCents?: number;
      idempotencyKey?: string;
    },
    token: string
  ) =>
    request<{
      demonstration?: boolean;
      message?: string;
      proposedDeliveryCents?: number | null;
      payable?: boolean;
      financialObligation?: boolean;
      dispatched?: boolean;
      order: {
        id: string;
        orderNumber: number;
        status: string;
        statusLabel: string;
        totalCents: number;
        currency: string;
        merchantName: string;
        paymentStatus: string;
        paymentMethod: string;
      } | null;
    }>("/commerce/cart/checkout", { method: "POST", body: JSON.stringify(payload) }, token),

  commerceReviewSession: (token: string) => request<{ reviewer: boolean }>("/commerce/review/session", {}, token),

  commerceReviewCatalog: (token: string) =>
    request<{
      demonstration: boolean;
      products: Array<{ productId: string; name: string; priceCents: number; merchantId: string; merchantName: string }>;
    }>("/commerce/review/catalog", {}, token),

  commerceCatalogDemand: (
    payload: {
      lat: number;
      lng: number;
      deliveryLabel: string;
      locationMode?: "GPS" | "TYPED_PILOT";
      items: Array<{
        catalogProductId: string;
        quantity: number;
        flavorOptionId?: string | null;
        flavorPreference?: "ANY" | "SPECIFIC" | null;
        flavorName?: string | null;
      }>;
    },
    token: string
  ) =>
    request<
      | {
          fulfillment: "MERCHANT";
          cartLines: Array<{
            productId: string;
            catalogProductId: string;
            name: string;
            sizeLabel: string | null;
            quantity: number;
            unitPriceCents: number;
            merchantId: string;
            merchantName: string;
            flavorOptionId?: string | null;
            flavorPreference?: "ANY" | "SPECIFIC" | null;
            flavorName?: string | null;
          }>;
          quote: {
            merchant: { id: string; name: string };
          };
        }
      | {
          fulfillment: "UNRESOLVED";
          checkoutId: string;
          status: string;
          payable: false;
          message: string;
        }
    >("/commerce/cart/catalog-demand", { method: "POST", body: JSON.stringify(payload) }, token),

  commerceOrders: (token: string) =>
    request<{
      orders: Array<{
        id: string;
        orderNumber: number;
        status: string;
        statusLabel: string;
        totalCents: number;
        hideMerchandiseTotal?: boolean;
        currency: string;
        merchantName: string;
        itemCount: number;
        productSummary?: string | null;
        fulfillmentHint?: string | null;
        createdAt: string;
        paymentStatus: string;
      }>;
    }>("/commerce/orders", {}, token),

  requestManualDelivery: (payload: import("@gigflow/shared").ManualCheckoutInput, token: string) =>
    request<{ acceptedRequest: true; payable: false; checkoutId: string; checkoutNumber: number; status: string; message: string }>(
      "/commerce/cart/manual-delivery",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  cancelManualDelivery: (orderId: string, token: string) =>
    request<{ ok: true }>(`/commerce/orders/${orderId}/cancel-request`, { method: "POST", body: "{}" }, token),

  approveCommerceQuote: (
    orderId: string,
    body: { approvalId: string; quoteVersion: number },
    token: string
  ) =>
    request<{ status: string; payable: false }>(
      `/commerce/orders/${orderId}/approve`,
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  handoffCommerceQuote: (
    orderId: string,
    body: { approvalId: string; quoteVersion: number; paymentMethod: "CASH" | "ECOCASH"; payerPhone?: string },
    token: string
  ) =>
    request<{ orderId: string; orderNumber: number; paymentStatus: string }>(
      `/commerce/orders/${orderId}/handoff`,
      { method: "POST", body: JSON.stringify(body) },
      token
    ),

  commerceOrder: (orderId: string, token: string) =>
    request<{
      payable?: false;
      manualDelivery?: boolean;
      canCancel?: boolean;
      deliveryLabel?: string;
      serviceFeeCents?: number;
      message?: string;
      priceProposed?: boolean;
      customerApproved?: boolean;
      sourceDelivery?: boolean;
      gigId?: string | null;
      approvalId?: string | null;
      quoteVersion?: number;
      deliveryFeeCents?: number;
      itemsSubtotalCents?: number;
      totalCents?: number;
      lines?: Array<{ name: string; quantity: number; lineTotalCents: number | null }>;
      order: {
        id: string;
        orderNumber: number;
        status: string;
        statusLabel: string;
        fulfillmentHint?: string | null;
        totalCents: number;
        subtotalCents: number;
        deliveryFeeCents: number;
        serviceFeeCents: number;
        currency: string;
        paymentStatus: string;
        paymentMethod: string;
        merchant: { id: string; name: string; locationLabel: string };
        deliveryLabel: string;
        items: Array<{
          name: string;
          quantity: number;
          unitPriceCents: number;
          lineTotalCents: number;
          shopName?: string;
          flavorLine?: string | null;
          variationLine?: string | null;
          deliveryEstimateLabel?: string | null;
        }>;
        deliveryStatus: string | null;
        shopCount?: number;
        pickupProgress?: Array<{ shopName: string; collected: boolean }>;
      } | null;
    }>(`/commerce/orders/${orderId}`, {}, token),

  commerceGuestHandoff: (payload: {
    shoppingAreaId?: string;
    lines: Array<{
      productId: string;
      quantity: number;
      flavorOptionId?: string | null;
      flavorPreference?: "ANY" | "SPECIFIC" | null;
      variationId?: string | null;
    }>;
  }) =>
    request<{
      token: string;
      expiresAt: string;
      whatsappUrl: string | null;
      merchantName: string;
      subtotalCents: number;
      currency: string;
    }>("/commerce/guest/handoff", { method: "POST", body: JSON.stringify(payload) }),

  commerceBasketMatch: (payload: {
    location?: { latitude: number; longitude: number };
    areaId?: string;
    items: Array<{
      catalogProductId: string;
      quantity: number;
      flavorOptionId?: string | null;
      flavorPreference?: "ANY" | "SPECIFIC" | null;
    }>;
  }) =>
    request<{
      requestedLines: number;
      locationMode: "exact" | "discovery";
      matches: SmartBasketMatchDto[];
    }>("/commerce/basket/match", { method: "POST", body: JSON.stringify(payload) }),

  commerceBasketSelect: (payload: {
    merchantId: string;
    location?: { latitude: number; longitude: number };
    areaId?: string;
    deferDelivery?: boolean;
    acceptPartial?: boolean;
    expectedFulfilledLines?: number;
    items: Array<{
      catalogProductId: string;
      quantity: number;
      flavorOptionId?: string | null;
      flavorPreference?: "ANY" | "SPECIFIC" | null;
    }>;
  }) =>
    request<{
      changed: boolean;
      requestedLines: number;
      locationMode: "exact" | "discovery";
      match: SmartBasketMatchDto | null;
      quote: {
        merchant: { id: string; name: string; distanceKm: number | null };
        lines: Array<{
          productId: string;
          productName: string;
          quantity: number;
          unitPriceCents: number;
          lineTotalCents: number;
          merchantId: string;
        }>;
        subtotalCents: number;
        deliveryFeeCents: number;
        serviceFeeCents: number;
        totalCents: number;
        currency: string;
        deliveryQuoteStatus: "final" | "deferred";
      } | null;
      cartLines: Array<{
        productId: string;
        catalogProductId: string;
        name: string;
        sizeLabel: string | null;
        quantity: number;
        unitPriceCents: number;
        merchantId: string;
        merchantName: string;
        flavorOptionId?: string | null;
        flavorPreference?: "ANY" | "SPECIFIC" | null;
        flavorName?: string | null;
      }>;
    }>("/commerce/basket/select", { method: "POST", body: JSON.stringify(payload) }),

  unlistedSearches: (token: string) =>
    request<{ searches: UnlistedItemRequestDto[] }>("/workers/unlisted-searches", {}, token),

  acceptUnlistedSearch: (id: string, token: string) =>
    request<{ search: UnlistedItemRequestDto }>(
      `/workers/unlisted-searches/${id}/accept`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  submitUnlistedQuote: (
    id: string,
    payload: {
      foundProductName: string;
      foundPriceCents: number;
      foundMerchantName: string;
      foundNote?: string;
      foundPhotoBase64?: string;
    },
    token: string
  ) =>
    request<{ search: UnlistedItemRequestDto }>(
      `/workers/unlisted-searches/${id}/quote`,
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  reportUnlistedNotFound: (id: string, token: string) =>
    request<{ search: UnlistedItemRequestDto }>(
      `/workers/unlisted-searches/${id}/not-found`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  releaseUnlistedSearch: (id: string, token: string) =>
    request<{ search: UnlistedItemRequestDto }>(
      `/workers/unlisted-searches/${id}/release`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  markUnlistedPurchased: (id: string, token: string) =>
    request<{ search: UnlistedItemRequestDto }>(
      `/workers/unlisted-searches/${id}/purchased`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  reportUnlistedPriceChange: (id: string, payload: { foundPriceCents: number; foundNote?: string }, token: string) =>
    request<{ search: UnlistedItemRequestDto }>(
      `/workers/unlisted-searches/${id}/price-change`,
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  createUnlistedRequest: (
    payload: {
      originalRequestText: string;
      quantity?: number;
      optionalMaxBudgetCents?: number | null;
      lat?: number;
      lng?: number;
      areaId?: string;
      deliveryLabel?: string;
    },
    token?: string
  ) =>
    request<{ request: UnlistedItemRequestDto }>(
      "/commerce/unlisted-requests",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  getUnlistedRequest: (id: string, token?: string) =>
    request<{ request: UnlistedItemRequestDto }>(`/commerce/unlisted-requests/${id}`, {}, token),

  approveUnlistedQuote: (id: string, approvalId: string, token?: string) =>
    request<{ request: UnlistedItemRequestDto }>(
      `/commerce/unlisted-requests/${id}/approve`,
      { method: "POST", body: JSON.stringify({ approvalId }) },
      token
    ),

  declineUnlistedQuote: (id: string, approvalId: string, token?: string) =>
    request<{ request: UnlistedItemRequestDto }>(
      `/commerce/unlisted-requests/${id}/decline`,
      { method: "POST", body: JSON.stringify({ approvalId }) },
      token
    ),

  payUnlistedEcoCash: (id: string, payerPhone: string, token?: string) =>
    request<{ attemptId: string; displayLocal: string; expiresAt: string | null }>(
      `/commerce/unlisted-requests/${id}/pay-ecocash`,
      { method: "POST", body: JSON.stringify({ payerPhone }) },
      token
    ),

  crossBorderStatus: () =>
    request<{ enabled: boolean; cardPayments: boolean; ecocash: boolean }>("/cross-border/status"),

  submitCrossBorderRequest: (payload: Record<string, unknown>) =>
    request<{ reference: string; requestId: string; trackingToken: string | null; message: string }>(
      "/cross-border/requests",
      { method: "POST", body: JSON.stringify(payload) }
    ),

  crossBorderPayment: (token: string) => request<Record<string, unknown>>(`/cross-border/pay/${token}`),

  payCrossBorderEcoCash: (token: string, payerPhone: string) =>
    request<{ paymentId: string; status: string }>(`/cross-border/pay/${token}`, {
      method: "POST",
      body: JSON.stringify({ accept: true, method: "ECOCASH", payerPhone })
    }),

  crossBorderTracking: (token: string) => request<Record<string, unknown>>(`/cross-border/track/${token}`),

  commerceShoppingAccess: (token: string) =>
    request<{
      available: boolean;
      reason: string | null;
      countryConfirmed: boolean;
      identifiedOutside: boolean;
      bigiePrimary: boolean;
      browsingCountry: string | null;
      message: string | null;
    }>("/commerce/shopping-access", {}, token),
  commerceSetBrowsingCountry: (token: string, country: string) =>
    request<{ shopping: { available: boolean; message: string | null } }>(
      "/commerce/browsing-country",
      { method: "PUT", body: JSON.stringify({ country }) },
      token
    ),
  bigieMarkets: (token: string) =>
    request<{
      boardCountry: string | null;
      browsingCountry: string | null;
      profileCountry: string | null;
      gpsRequired: boolean;
      internationalBookingAvailable: boolean;
      local: { country: string | null; available: boolean; message: string | null };
      serviceAvailability?: {
        localSendAndDeliver: boolean;
        cashToAssignedBigie: boolean;
        buyAndDeliverRequests: boolean;
        publishedTripPayment: boolean;
        internationalSendAndDeliver: boolean;
        internationalBuyAndDeliver: boolean;
        internationalPublishedTrips: boolean;
        electronicBigiePayment: boolean;
      };
    }>("/bigie/markets", {}, token),

  bigieSetBrowsingCountry: (token: string, country: string) =>
    request<{
      boardCountry: string | null;
      local: { country: string | null; available: boolean; message: string | null };
      roles: string[];
    }>("/bigie/browsing-country", { method: "PUT", body: JSON.stringify({ country }) }, token),

  bigieRoute: (token: string, origin: string, destination: string) =>
    request<{
      bookingAvailable: boolean;
      requestAvailable: boolean;
      requestIntakeAvailable: boolean;
      awaitingAvailability: boolean;
      activated: boolean;
      operational: boolean;
      message: string;
      trips: unknown[];
    }>(
      `/bigie/routes?origin=${encodeURIComponent(origin)}&destination=${encodeURIComponent(destination)}`,
      {},
      token
    ),

  bigieCreateDraft: (token: string, idempotencyKey: string) =>
    request<{ task: BigieTaskDto }>("/bigie/drafts", { method: "POST", body: JSON.stringify({ idempotencyKey }) }, token),

  bigiePatchTask: (token: string, taskId: string, patch: Record<string, unknown>) =>
    request<{ task: BigieTaskDto }>(`/bigie/tasks/${taskId}`, { method: "PATCH", body: JSON.stringify(patch) }, token),

  bigiePriceGuidance: (token: string, taskId: string) =>
    request<{ guidance: import("@gigflow/shared").PriceGuidance }>(`/bigie/tasks/${taskId}/price-guidance`, {}, token),

  bigieConfirmTask: (token: string, taskId: string) =>
    request<{ task: BigieTaskDto; secrets: { pickupPin: string; deliveryPin: string } | null }>(
      `/bigie/tasks/${taskId}/confirm`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  bigieCreateTrip: (token: string, body: Record<string, unknown>) =>
    request<{ trip: BigieTripDto }>("/bigie/trips", { method: "POST", body: JSON.stringify(body) }, token),

  bigiePublishTrip: (token: string, tripId: string) =>
    request<{ trip: BigieTripDto }>(`/bigie/trips/${tripId}/publish`, { method: "POST", body: JSON.stringify({}) }, token),

  bigieMyTrips: (token: string) => request<{ trips: BigieTripDto[] }>("/bigie/trips/mine", {}, token),

  bigieCreatePurchase: (token: string, body: Record<string, unknown>) =>
    request<{ purchase: BigiePurchaseDto }>("/bigie/purchases", { method: "POST", body: JSON.stringify(body) }, token),

  bigieListPurchases: (token: string) => request<{ purchases: BigiePurchaseDto[] }>("/bigie/purchases", {}, token),

  bigieSearchTrips: (token: string, query: { originCountry: string; originCity: string; destinationCountry: string; destinationCity: string; weightGrams?: number }) => {
    const params = new URLSearchParams({
      originCountry: query.originCountry,
      originCity: query.originCity,
      destinationCountry: query.destinationCountry,
      destinationCity: query.destinationCity
    });
    if (query.weightGrams) params.set("weightGrams", String(query.weightGrams));
    return request<{ scope: string; bookingAvailable: boolean; trips: BigieTripDto[] }>(`/bigie/trips/search?${params.toString()}`, {}, token);
  },

  bigieListTasks: (token: string) => request<{ tasks: BigieTaskDto[] }>("/bigie/tasks", {}, token),

  bigieGetTask: (token: string, taskId: string) => request<{ task: BigieTaskDto }>(`/bigie/tasks/${taskId}`, {}, token),
  bigieInternationalCheckout: (token: string, taskId: string, purpose: "DELIVERY_FEE" | "PRODUCT_BUDGET", currency?: string) =>
    request<{ checkoutUrl: string | null; status: string; amountMinor: number; alreadyPaid: boolean; awaitingWebhook: boolean }>(
      `/bigie/tasks/${taskId}/checkout`,
      { method: "POST", body: JSON.stringify({ purpose, ...(currency ? { currency } : {}) }) },
      token
    ),
  bigieInternationalQuote: (token: string, body: { customerTotalMinor: number; customerCurrency: string; providerCurrency: string }) =>
    request<{ providerEarningsMinor: number; providerEarningsCurrency: string; customerTotalMinor: number }>(
      "/bigie/launch/finance/international-quote",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),
  bigieInternationalCounteroffer: (token: string, body: { providerEarningsMinor: number; providerCurrency: string; customerCurrency: string }) =>
    request<{ customerTotalMinor: number; customerCurrency: string }>(
      "/bigie/launch/finance/international-counteroffer",
      { method: "POST", body: JSON.stringify(body) },
      token
    ),
  bigieListWithdrawals: (token: string) =>
    request<{ withdrawals: Array<{ id: string; status: string; amountMinor: number; netMinor: number; currency: string }>; withdrawalsRestricted?: boolean }>(
      "/bigie/launch/withdrawals",
      {},
      token
    ),

  bigieCustomerPayments: (token: string) =>
    request<{ payments: Array<{ id: string; taskId: string; purpose: string; status: string; amountMinor: number; currency: string; refundedMinor: number }> }>(
      "/bigie/launch/payments",
      {},
      token
    ),

  bigieEarningsSummary: (token: string) =>
    request<{ pending: Array<{ id: string; netMinor: number; currency: string }>; available: Array<{ id: string; netMinor: number; currency: string }>; withdrawalsRestricted?: boolean }>(
      "/bigie/launch/earnings/summary",
      {},
      token
    ),
  bigiePayoutMethods: (token: string) =>
    request<{ methods: Array<{ id: string; kind: string; accountName: string; accountLast4?: string | null }> }>("/bigie/launch/payout-methods", {}, token),
  bigieSavePayoutMethod: (token: string, body: Record<string, unknown>) =>
    request<{ method: { id: string } }>("/bigie/launch/payout-methods", { method: "POST", body: JSON.stringify(body) }, token),
  bigiePreviewWithdrawal: (token: string, body: { amountMinor: number; currency: string }) =>
    request<{ feeMinor: number; netMinor: number; currency?: string }>("/bigie/launch/withdrawals/preview", { method: "POST", body: JSON.stringify(body) }, token),
  bigieRequestWithdrawal: (token: string, body: { payoutMethodId: string; amountMinor: number; currency: string }) =>
    request<{ withdrawal: { id: string; status: string } }>("/bigie/launch/withdrawals", { method: "POST", body: JSON.stringify(body) }, token),
  bigieDeliveryMessages: (token: string, taskId: string) =>
    request<{ locked: boolean; copy?: string; messages: Array<{ id: string; body: string }> }>(`/bigie/launch/tasks/${taskId}/messages`, {}, token),
  bigieSendDeliveryMessage: (token: string, taskId: string, body: string) =>
    request<{ message: { id: string } }>(`/bigie/launch/tasks/${taskId}/messages`, { method: "POST", body: JSON.stringify({ body }) }, token),
  bigieCustomerOps: (token: string, taskId: string) =>
    request<{ message: string | null; proposedCustomerTotalMinor: number | null; proposedCurrency?: string | null; customerApproved: boolean }>(`/bigie/launch/tasks/${taskId}/ops`, {}, token),
  bigieApproveOpsPrice: (token: string, taskId: string) =>
    request<{ case: { id: string } }>(`/bigie/launch/tasks/${taskId}/ops/approve-price`, { method: "POST", body: JSON.stringify({}) }, token),

  bigieApplyHelper: (token: string) =>
    request<{ profile: HelperProfileDto }>("/bigie/helpers/apply", { method: "POST", body: JSON.stringify({}) }, token),

  bigieSaveIdentity: (
    token: string,
    body: {
      legalName?: string;
      dateOfBirth?: string;
      idDocumentType?: "NATIONAL_ID" | "PASSPORT" | "DRIVER_LICENSE";
      idIssuingCountry?: string;
      residenceCountry?: string;
      idExpiresOn?: string;
      accuracyConfirmed?: boolean;
      privacyAcknowledged?: boolean;
      privacyNoticeVersion?: string;
    }
  ) => request<{ profile: HelperProfileDto }>("/bigie/helpers/application", { method: "PATCH", body: JSON.stringify(body) }, token),

  bigieUploadIdentity: (token: string, body: { kind: "IDENTITY_FRONT" | "IDENTITY_BACK" | "PROFILE_PHOTO" | "PASSPORT_PAGE"; file: string; claimedType?: string }) =>
    request<{ document: { id: string; kind: string; reviewStatus: string } }>("/bigie/helpers/identity-documents", { method: "POST", body: JSON.stringify(body) }, token),

  bigieSubmitIdentity: (token: string) =>
    request<{ profile: HelperProfileDto }>("/bigie/helpers/application/submit", { method: "POST", body: JSON.stringify({}) }, token),

  bigieHelperMe: (token: string) => request<{ profile: HelperProfileDto | null; documentUploadsEnabled?: boolean }>("/bigie/helpers/me", {}, token),

  bigieHelperJobs: (token: string, cursor?: string | null, coverage?: "manual", tripId?: string | null) => {
    const params = new URLSearchParams();
    if (cursor) params.set("cursor", cursor);
    if (coverage) params.set("coverage", coverage);
    if (tripId) params.set("tripId", tripId);
    const query = params.toString();
    return request<{ jobs: BigieJobDto[]; nextCursor: string | null }>(
      `/bigie/helpers/jobs${query ? `?${query}` : ""}`,
      {},
      token
    );
  },

  bigieHelperJob: (token: string, taskId: string) =>
    request<{ job: BigieJobDto }>(`/bigie/helpers/jobs/${taskId}`, {}, token),

  bigieSubmitOffer: (
    token: string,
    taskId: string,
    amountCents: number,
    transportMethod?: string,
    extra?: { kind?: "MATCH" | "COUNTER"; expectedRevision?: number; selectedVehicleId?: string; coverageConfirmed?: boolean; tripId?: string; arrangementsAccepted?: true; carrierAcknowledged?: true; earningsMinor?: number; earningsCurrency?: string; currency?: string }
  ) =>
    request<{ offer: BigieOfferDto; created: boolean }>(
      `/bigie/tasks/${taskId}/offers`,
      {
        method: "POST",
        body: JSON.stringify({
          amountCents,
          currency: extra?.currency ?? "usd",
          ...(transportMethod ? { transportMethod } : {}),
          ...(extra?.kind ? { kind: extra.kind } : {}),
          ...(extra?.expectedRevision != null ? { expectedRevision: extra.expectedRevision } : {}),
          ...(extra?.selectedVehicleId ? { selectedVehicleId: extra.selectedVehicleId } : {}),
          ...(extra?.coverageConfirmed ? { coverageConfirmed: true } : {}),
          ...(extra?.tripId ? { tripId: extra.tripId } : {}),
          ...(extra?.arrangementsAccepted ? { arrangementsAccepted: true } : {}),
          ...(extra?.carrierAcknowledged ? { carrierAcknowledged: true } : {}),
          ...(extra?.earningsMinor ? { earningsMinor: extra.earningsMinor } : {}),
          ...(extra?.earningsCurrency ? { earningsCurrency: extra.earningsCurrency } : {})
        })
      },
      token
    ),

  bigieApplyTransport: (token: string, method: string) =>
    request<{ profile: BigieTransportDto; created: boolean }>(
      "/bigie/helpers/transport",
      { method: "POST", body: JSON.stringify({ method }) },
      token
    ),

  bigieRegisterVehicle: (token: string, payload: { method: string; plate: string; makeModelNote?: string }) =>
    request<{ vehicle: BigieVehicleDto; created: boolean }>(
      "/bigie/helpers/vehicles",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  bigieMyVehicles: (token: string) => request<{ vehicles: BigieVehicleDto[] }>("/bigie/helpers/vehicles", {}, token),

  bigieUploadDocument: (
    token: string,
    payload: { method: string; kind: string; vehicleId?: string; file: string; claimedType?: string }
  ) =>
    request<{ document: BigieDocumentDto }>(
      "/bigie/helpers/documents",
      { method: "POST", body: JSON.stringify(payload) },
      token
    ),

  bigieReportCustody: (token: string, taskId: string, kind: string, publicNote?: string) =>
    request<Record<string, unknown>>(
      `/bigie/tasks/${taskId}/custody`,
      { method: "POST", body: JSON.stringify({ kind, publicNote }) },
      token
    ),

  bigieConfirmLocation: (token: string, taskId: string, body: import("@gigflow/shared").BigieLocationConfirmInput) =>
    request<{ locationConfirmation: import("@gigflow/shared").LocationConfirmation; pickup: string | null; delivery: string | null }>(
      `/bigie/customs/tasks/${taskId}/location`,
      { method: "POST", body: JSON.stringify(body) },
      token
    ),
  bigieCustoms: (token: string, taskId: string) =>
    request<{ role: "CUSTOMER" | "HELPER"; canReport: boolean; uploadsAvailable: boolean; requests: CustomsRequestDto[]; supportMessages?: Array<{ id: string; body: string; createdAt: string }> }>(`/bigie/customs/tasks/${taskId}`, {}, token),
  bigieReportCustoms: (token: string, taskId: string, body: import("@gigflow/shared").CustomsRequestCreateInput) =>
    request<{ request: CustomsRequestDto }>(`/bigie/customs/tasks/${taskId}`, { method: "POST", body: JSON.stringify(body) }, token),
  bigieAddCustomsDocument: (token: string, id: string, body: CustomsFileDto & { kind: "ASSESSMENT" | "RECEIPT" | "SUPPORTING" }) =>
    request<{ request: CustomsRequestDto }>(`/bigie/customs/requests/${id}/documents`, { method: "POST", body: JSON.stringify(body) }, token),
  bigieReplyCustoms: (token: string, id: string, message: string) =>
    request<{ request: CustomsRequestDto }>(`/bigie/customs/requests/${id}/reply`, { method: "POST", body: JSON.stringify({ message }) }, token),
  bigieRespondCustoms: (token: string, id: string, decision: "CONFIRM" | "DECLINE") =>
    request<{ request: CustomsRequestDto }>(`/bigie/customs/requests/${id}/response`, { method: "POST", body: JSON.stringify({ decision }) }, token),
  bigieCustomsDocument: (token: string, id: string) =>
    request<{ contentType: string; dataUrl: string }>(`/bigie/customs/documents/${id}?format=data`, {}, token),
  bigieCustomsPdfPage: (token: string, id: string, page: number) =>
    request<{ page: number; pages: number; width: number; height: number; dataUrl: string }>(`/bigie/customs/documents/${id}?format=page&page=${page}`, {}, token),
  bigiePackageDocuments: (token: string, taskId: string) =>
    request<{ documents: import("@gigflow/shared").CustomsDocumentView[] }>(`/bigie/customs/tasks/${taskId}/package`, {}, token),
  bigieAddPackageDocument: (token: string, taskId: string, body: CustomsFileDto & { kind: "PACKAGE_PHOTO" | "PACKAGE_DOCUMENT" }) =>
    request<{ document: import("@gigflow/shared").CustomsDocumentView }>(`/bigie/customs/tasks/${taskId}/package`, { method: "POST", body: JSON.stringify(body) }, token),

  bigieConfirmReceipt: (token: string, taskId: string) =>
    request<Record<string, unknown>>(`/bigie/tasks/${taskId}/confirm-receipt`, { method: "POST", body: JSON.stringify({}) }, token),

  bigieProviderSupport: (token: string, taskId: string, reason: string, note: string) =>
    request<BigieSupportLifecycleDto>(
      `/bigie/tasks/${taskId}/provider-support`,
      { method: "POST", body: JSON.stringify({ reason, note }) },
      token
    ),

  bigieMyOffers: (token: string) =>
    request<{ offers: BigieMyOfferDto[]; nextCursor: string | null }>("/bigie/offers/mine", {}, token),

  bigieAcceptOffer: (
    token: string,
    taskId: string,
    offerId: string,
    amountCents: number,
    expectedRevision: number,
    transportMethod: string,
    arrangementsAccepted?: true,
    currency?: string
  ) =>
    request<{ task: BigieTaskDto }>(
      `/bigie/tasks/${taskId}/offers/${offerId}/accept`,
      {
        method: "POST",
        body: JSON.stringify({
          offerId,
          amountCents,
          currency: currency ?? "usd",
          expectedRevision,
          transportMethod,
          ...(arrangementsAccepted ? { arrangementsAccepted: true } : {})
        })
      },
      token
    ),

  bigieStartTask: (token: string, taskId: string) =>
    request<{ task: BigieJobDto }>(`/bigie/tasks/${taskId}/start`, { method: "POST", body: JSON.stringify({}) }, token),

  bigieFinishTask: (token: string, taskId: string) =>
    request<{ task: BigieJobDto }>(`/bigie/tasks/${taskId}/finish`, { method: "POST", body: JSON.stringify({}) }, token),

  bigieConfirmPickup: (token: string, taskId: string, pin: string) =>
    request<{ task: BigieJobDto }>(`/bigie/tasks/${taskId}/pickup-pin`, { method: "POST", body: JSON.stringify({ pin }) }, token),

  bigieConfirmDelivery: (token: string, taskId: string, pin: string) =>
    request<{ task: BigieJobDto }>(`/bigie/tasks/${taskId}/delivery-pin`, { method: "POST", body: JSON.stringify({ pin }) }, token),

  bigieCash: (token: string, taskId: string) => request<{ cash: Record<string, unknown> }>(`/bigie/tasks/${taskId}/cash`, {}, token),

  bigieStartLocalEcoCash: (token: string, taskId: string, payerPhone: string, purpose: "DELIVERY_FEE" | "PRODUCT_BUDGET" = "DELIVERY_FEE") =>
    request<{ status: string; amountMinor: number; awaitingConfirmation: boolean }>(`/bigie/tasks/${taskId}/local-payment`, {
      method: "POST",
      body: JSON.stringify({ purpose, payerPhone })
    }, token),

  bigieConfirmLocalEcoCash: (token: string, taskId: string, purpose: "DELIVERY_FEE" | "PRODUCT_BUDGET" = "DELIVERY_FEE") =>
    request<{ status: string }>(`/bigie/tasks/${taskId}/local-payment/confirm`, {
      method: "POST",
      body: JSON.stringify({ purpose })
    }, token),

  bigieDeclareCash: (token: string, taskId: string) =>
    request<{ cash: Record<string, unknown> }>(`/bigie/tasks/${taskId}/cash-declaration`, { method: "POST", body: JSON.stringify({}) }, token),

  bigieConfirmCash: (token: string, taskId: string) =>
    request<{ cash: Record<string, unknown> }>(`/bigie/tasks/${taskId}/cash-receipt`, { method: "POST", body: JSON.stringify({}) }, token),

  bigieDisputeCash: (token: string, taskId: string, note?: string) =>
    request<{ cash: Record<string, unknown> }>(
      `/bigie/tasks/${taskId}/cash-dispute`,
      { method: "POST", body: JSON.stringify(note ? { note } : {}) },
      token
    ),

  bigieCashEarnings: (token: string) =>
    request<{ summary: Record<string, unknown>; earnings: Array<Record<string, unknown>> }>("/bigie/finance/earnings", {}, token),

  bigieConfirmCompletion: (token: string, taskId: string) =>
    request<{ task: BigieTaskDto }>(
      `/bigie/tasks/${taskId}/confirm-completion`,
      { method: "POST", body: JSON.stringify({}) },
      token
    ),

  bigieDisagreeCompletion: (token: string, taskId: string, note?: string) =>
    request<BigieSupportLifecycleDto>(
      `/bigie/tasks/${taskId}/completion-disagreement`,
      { method: "POST", body: JSON.stringify(note ? { note } : {}) },
      token
    ),

  bigieCancelTask: (token: string, taskId: string, reason: string) =>
    request<BigieSupportLifecycleDto>(
      `/bigie/tasks/${taskId}/cancel`,
      { method: "POST", body: JSON.stringify({ reason }) },
      token
    ),

  bigieAcceptedTasks: (token: string) => request<{ tasks: BigieJobDto[] }>("/bigie/helpers/accepted", {}, token)
};

export type HelperStatus = "DRAFT" | "PENDING" | "APPROVED" | "CORRECTIONS_REQUIRED" | "REJECTED" | "SUSPENDED";

export interface BigieTransportDto {
  id: string;
  method: BigieTransportMethod;
  status: HelperStatus;
  statusReason: string | null;
  capacityNote: string | null;
  licenceStatus: string;
  registrationStatus: string;
  insuranceStatus: string;
  suitabilityStatus: string;
  createdAt: string;
  reviewedAt: string | null;
  vehicles?: BigieVehicleDto[];
}

export interface BigieVehicleDto {
  id: string;
  transportProfileId: string;
  method: string;
  plateLast4: string | null;
  makeModelNote: string | null;
  status: string;
  statusReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
  expectedUpdatedAt?: string;
}

export interface BigieDocumentDto {
  id: string;
  kind: string;
  reviewStatus: string;
  contentType: string;
  byteSize: number;
  vehicleId: string | null;
}

export interface HelperProfileDto {
  id: string;
  status: HelperStatus;
  createdAt: string;
  reviewedAt: string | null;
  rejectionReason: string | null;
  workEligible?: boolean;
  documentUploadsEnabled?: boolean;
  identityDocumentsComplete?: boolean;
  identityDocuments?: Array<{ id: string; kind: string; reviewStatus: string }>;
  privacyAcknowledgedAt?: string | null;
  legalName?: string | null;
  dateOfBirth?: string | null;
  idDocumentType?: "NATIONAL_ID" | "PASSPORT" | "DRIVER_LICENSE" | null;
  idIssuingCountry?: string | null;
  residenceCountry?: string | null;
  idExpiresOn?: string | null;
  internationalEligibleAt?: string | null;
  transports?: BigieTransportDto[];
}

export interface BigieCustomerOfferDto {
  id: string;
  amountCents: number;
  currency: string;
  status: "PROPOSED" | "REJECTED" | "CONFIRMED" | "SUPERSEDED" | "WITHDRAWN";
  transportMethod?: string | null;
  kind?: "MATCH" | "COUNTER" | null;
  revision?: number;
  pricePosition?: "MATCH" | "ABOVE" | "BELOW" | null;
  submittedAt: string;
  helperName: string;
  helperVerified?: boolean;
  publicPhotoPath?: string | null;
  pricing?: {
    available: boolean;
    commissionMinor?: number;
    earningsMinor?: number;
    customerTotalMinor?: number;
    payoutAvailable: boolean;
    estimate: boolean;
    withdrawable?: boolean;
  } | null;
}

export interface BigieOfferDto {
  id: string;
  taskId: string;
  amountCents: number;
  currency: string;
  status: BigieCustomerOfferDto["status"];
  transportMethod?: string | null;
  kind?: "MATCH" | "COUNTER" | null;
  revision?: number;
  submittedAt: string;
  updatedAt?: string;
}

type CustomsRequestDto = import("@gigflow/shared").CustomsRequestView;
type CustomsFileDto = import("@gigflow/shared").CustomsFileInput;

interface BigieAssistDto {
  customsDeclaration?: import("@gigflow/shared").CustomsDeclaration | null;
  customsAssistance?: import("@gigflow/shared").CustomsAssistance | null;
  locationConfirmation?: import("@gigflow/shared").LocationConfirmation | null;
}

export interface BigieJobDto extends BigieAssistDto {
  id: string;
  status?: BigieTaskDto["status"];
  availability: "open" | "accepted" | "cancelled" | "unavailable";
  disclosure: "redacted" | "fulfillment" | "closed" | "unavailable";
  category?: string | null;
  otherKind?: string | null;
  description?: string | null;
  publicDescription?: string | null;
  area?: string | null;
  city?: string | null;
  destinationArea?: string | null;
  destinationCity?: string | null;
  preferredTime?: string | null;
  instructions?: string | null;
  privateInstructions?: string | null;
  contactNumber?: string | null;
  ageSeconds?: number;
  message?: string;
  confirmedPriceCents?: number | null;
  deliveryScope?: string | null;
  paymentCurrency?: string | null;
  earningsCurrency?: string | null;
  currency?: string | null;
  myOffer?: BigieOfferDto | null;
  eligibleTransportMethods?: Array<BigieTransportDto["method"]>;
  preferredMethod?: string | null;
  recommendTransport?: boolean | null;
  customerOfferCents?: number | null;
  deliveryReach?: string | null;
  requestKind?: string | null;
  requestLabel?: string | null;
  pickupArrangement?: string | null;
  deliveryArrangement?: string | null;
  hasCollectionNote?: boolean;
  marketplace?: boolean;
  marketplaceLabel?: string | null;
  merchantName?: string | null;
  collectionNote?: string | null;
  items?: Array<{ name: string; quantity: number }>;
  parcelSize?: string | null;
  weightBand?: string | null;
  itemCategory?: string | null;
  acceptedTransportMethod?: string | null;
  location?: BigieTaskDto["location"];
  destination?: BigieTaskDto["location"];
  startedAt?: string | null;
  helperFinishedAt?: string | null;
  customerConfirmedAt?: string | null;
  cancelledAt?: string | null;
  packageCustody?: string;
  packageCustodyNote?: string;
  handoverConfirmationMethod?: string;
  acceptedVehicleNote?: string;
  supportReviews?: Array<{ id: string; reason: string; status: "OPEN" | "RESOLVED" }>;
  serviceability?: string | null;
  timingMode?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  parcelQuantity?: number | null;
  fragile?: boolean | null;
  pickupConfirmation?: "not_required" | "required" | "confirmed";
  deliveryConfirmation?: "not_required" | "required" | "confirmed";
}

export type BigieSupportLifecycleDto = {
  task: BigieTaskDto;
  supportReview?: { id: string; reason: string; status: "OPEN" | "RESOLVED" };
  reviewRecorded?: boolean;
  message?: string;
};

export interface BigieMyOfferDto extends BigieOfferDto {
  task: BigieJobDto;
}

export interface BigiePurchaseDto {
  id: string;
  taskId: string;
  productDescription: string;
  estimatedProductAmountMinor: number;
  approvedProductAmountMinor: number | null;
  agreedDeliveryAmountMinor: number;
  customerApprovedTotalMinor: number | null;
  currency: string;
  currencyExponent: number;
  status: string;
  execution: string;
  fundingDisposition: string;
  task?: { status: string };
}

export interface BigieTripDto {
  id: string;
  status: string;
  scope: string;
  originCity: string;
  originCountryCode: string;
  destinationCity: string;
  destinationCountryCode: string;
  departureAt: string;
  arrivalAt: string;
  transportMethod: string;
  pricingModel: string;
  askingPriceCents: number;
  currency: string;
  remainingWeightGrams: number;
  remainingParcels: number | null;
  bookingAvailable?: boolean;
  description?: string | null;
  collectionConditions?: string | null;
  traveller?: { displayName: string };
  bookings?: Array<{ id: string; status: string; settlementStatus: string; dispatchReady?: boolean; agreedPriceCents: number | null; currency: string }>;
}

export interface BigieTaskDto extends BigieAssistDto {
  id: string;
  status: "DRAFT" | "OPEN_FOR_OFFERS" | "OFFER_ACCEPTED" | "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION" | "COMPLETED" | "CANCELLED";
  listing: "draft" | "open" | "closed";
  category: string | null;
  otherKind: string | null;
  description: string | null;
  publicDescription?: string | null;
  instructions: string | null;
  privateInstructions?: string | null;
  contactShareConsent?: boolean | null;
  contactShareConsentAt?: string | null;
  contactNumber?: string | null;
  preferredTime: string | null;
  handoff: boolean | null;
  itemCategory?: string | null;
  parcelSize?: string | null;
  sizeDeclared?: boolean | null;
  weightBand?: string | null;
  handlingNotes?: string | null;
  preferredMethod?: string | null;
  recommendTransport?: boolean | null;
  acceptedTransportMethod?: string | null;
  location: {
    label: string;
    area?: string | null;
    line?: string | null;
    city?: string | null;
    region?: string | null;
    country?: string | null;
    lat?: number | null;
    lng?: number | null;
  } | null;
  destination: BigieTaskDto["location"];
  serviceability?: string | null;
  timingMode?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  parcelQuantity?: number | null;
  declaredValueCents?: number | null;
  fragile?: boolean | null;
  pickupConfirmedAt?: string | null;
  deliveryConfirmedAt?: string | null;
  idempotencyKey: string;
  deliveryScope?: string | null;
  paymentCurrency?: string | null;
  earningsCurrency?: string | null;
  deliveryReach?: string | null;
  awaitingAvailability?: boolean;
  pickupArrangement?: string | null;
  deliveryArrangement?: string | null;
  confirmedPriceCents: number | null;
  internationalPayment?: {
    electronicPaymentsAvailable: boolean;
    walletsGuaranteed: boolean;
    deliveryFee: { amountMinor: number | null; currency: string; status: string; payable: boolean };
    productBudget: { amountMinor: number | null; currency: string; status: string; payable: boolean } | null;
  };
  localPayment?: {
    provider: string;
    method: string;
    cardPayments: boolean;
    deliveryFee: { amountMinor: number; status: string; paid: boolean } | null;
    productBudget: { amountMinor: number; status: string; paid: boolean } | null;
  } | null;
  customerOfferCents?: number | null;
  legacyPricingMessage?: string | null;
  acceptedOfferId: string | null;
  offerCount: number;
  offers?: BigieCustomerOfferDto[];
  confirmedAt: string | null;
  startedAt?: string | null;
  helperFinishedAt?: string | null;
  customerConfirmedAt?: string | null;
  cancelledAt?: string | null;
  cancellationReason?: string | null;
  completionDisagreementAt?: string | null;
  completionDisagreementNote?: string | null;
  packageCustody?: string;
  packageCustodyNote?: string;
  supportReviews?: Array<{ id: string; reason: string; status: "OPEN" | "RESOLVED" }>;
  createdAt: string;
  updatedAt: string;
  transcript?: Array<{
    id?: string;
    step: string;
    speaker: "SCRIPT" | "CUSTOMER";
    body: string;
    optionKey: string | null;
    createdAt?: string;
  }>;
}

export type UnlistedItemRequestDto = {
  id: string;
  requestNumber: number;
  status: string;
  originalRequestText: string;
  parsedItemName: string;
  quantity: number;
  optionalNotes: string | null;
  optionalMaxBudgetCents: number | null;
  foundProductName: string | null;
  foundPriceCents: number | null;
  foundPhotoUrl: string | null;
  foundMerchantName: string | null;
  foundNote: string | null;
  customerDecision: string;
  approvalId: string | null;
  quoteVersion: number;
  deliveryFeeCents: number | null;
  totalCents: number | null;
  deliveryLabel: string | null;
  assignedCourierId: string | null;
  linkedDeliveryGigId: string | null;
  expiresAt: string;
};

export type SmartBasketMatchDto = {
  merchantId: string;
  merchantName: string;
  requestedLineCount: number;
  fulfilledLineCount: number;
  missingLineCount: number;
  coverageRatio: number;
  itemSubtotalCents: number;
  distanceKm: number | null;
  complete: boolean;
  available: Array<{
    catalogProductId: string;
    productId: string;
    name: string;
    sizeLabel: string | null;
    quantity: number;
    unitPriceCents: number;
  }>;
  missing: Array<{
    catalogProductId: string;
    name: string;
    sizeLabel: string | null;
    quantity: number;
    reason: string;
  }>;
};

export type CommerceBrowseGeo = { areaId: string } | { lat: number; lng: number };

function commerceGeoQs(
  geo?: Partial<CommerceBrowseGeo> | null,
  extra?: Record<string, string | undefined>
) {
  const qs = new URLSearchParams();
  if (geo && "areaId" in geo && geo.areaId) qs.set("areaId", geo.areaId);
  else if (geo && "lat" in geo && geo.lat != null && "lng" in geo && geo.lng != null) {
    qs.set("lat", String(geo.lat));
    qs.set("lng", String(geo.lng));
  }
  for (const [key, value] of Object.entries(extra ?? {})) {
    if (value) qs.set(key, value);
  }
  return qs;
}

export interface DeliveryQuote {
  currency: string;
  distanceKm: number;
  maxDistanceKm: number;
  withinMaxDistance: boolean;
  baseFeeCents: number;
  distanceFeeCents: number;
  subtotalCents: number;
  minimumFeeCents: number;
  totalCents: number;
  platformFeeCents: number;
  workerPayoutCents: number;
  pricingNote: string;
}
