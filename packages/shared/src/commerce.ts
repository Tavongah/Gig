import { z } from "zod";
import {
  formatCustomerDeliveryEstimateLabel,
  type CustomerDeliveryEstimate
} from "./delivery-estimate.js";
import { deliveryEstimateUnits, listingFulfillmentTypes } from "./listing-delivery.js";

export const merchantCategories = [
  "TUCK_SHOP",
  "GROCERY",
  "BAKERY",
  "FOOD",
  "HOUSEHOLD",
  "OTHER"
] as const;
export type MerchantCategory = (typeof merchantCategories)[number];

export const merchantCategoryLabels: Record<MerchantCategory, string> = {
  TUCK_SHOP: "Tuck Shop",
  GROCERY: "Grocery",
  BAKERY: "Bakery",
  FOOD: "Food",
  HOUSEHOLD: "Household",
  OTHER: "Other"
};

export const commerceOrderStatuses = [
  "DRAFT",
  "CUSTOMER_CONFIRMED",
  "MERCHANT_PENDING",
  "MERCHANT_ACCEPTED",
  "READY_FOR_PICKUP",
  "COURIER_ASSIGNED",
  "PICKED_UP",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "MERCHANT_REJECTED",
  "CANCELLED",
  "PAYMENT_FAILED"
] as const;
export type CommerceOrderStatus = (typeof commerceOrderStatuses)[number];

export const commercePaymentStatuses = [
  "PENDING",
  "PAYMENT_PENDING",
  "PAID",
  "PAYMENT_FAILED",
  "AUTHORIZED",
  "CAPTURED",
  "FAILED",
  "REFUNDED",
  "NOT_REQUIRED",
  "DUE_ON_DELIVERY"
] as const;
export type CommercePaymentStatus = (typeof commercePaymentStatuses)[number];

export const commercePaymentAttemptStatuses = [
  "CREATED",
  "PENDING",
  "PAID",
  "FAILED",
  "EXPIRED",
  "CANCELLED"
] as const;
export type CommercePaymentAttemptStatus = (typeof commercePaymentAttemptStatuses)[number];

export const commercePaymentMethods = [
  "TEST_BYPASS",
  "CASH",
  "STRIPE",
  "ECOCASH",
  "ONEMONEY"
] as const;
export type CommercePaymentMethod = (typeof commercePaymentMethods)[number];

export const whatsappParties = ["CUSTOMER", "MERCHANT"] as const;
export type WhatsAppParty = (typeof whatsappParties)[number];

export const whatsappConversationStates = [
  "IDLE",
  "AWAITING_LOCATION",
  "BUILDING_CART",
  "AWAITING_PRODUCT_CHOICE",
  "AWAITING_ORDER_CONFIRMATION",
  "AWAITING_PAYMENT",
  "ORDER_ACTIVE",
  "MERCHANT_ONBOARDING",
  "MERCHANT_MENU"
] as const;
export type WhatsAppConversationState = (typeof whatsappConversationStates)[number];

/** Human-readable commerce + delivery status for WhatsApp customers. */
export function commerceCustomerStatusCopy(
  status: CommerceOrderStatus,
  estimate?: CustomerDeliveryEstimate | null
): string {
  if (status === "OUT_FOR_DELIVERY" || status === "PICKED_UP") return "Your order is out for delivery.";
  if (status === "DELIVERED") return "Your order has been delivered.";
  const estimateLabel = formatCustomerDeliveryEstimateLabel(estimate);
  if (
    estimateLabel &&
    (status === "MERCHANT_ACCEPTED" || status === "READY_FOR_PICKUP" || status === "COURIER_ASSIGNED")
  ) {
    return estimateLabel;
  }
  switch (status) {
    case "DRAFT":
      return "We're preparing your order summary.";
    case "CUSTOMER_CONFIRMED":
    case "MERCHANT_PENDING":
      return "Your order is confirmed.";
    case "MERCHANT_ACCEPTED":
    case "READY_FOR_PICKUP":
    case "COURIER_ASSIGNED":
      return "Preparing your order.";
    case "MERCHANT_REJECTED":
      return "There's a problem fulfilling your order. DUTS is checking it now.";
    case "CANCELLED":
      return "Your order was cancelled.";
    case "PAYMENT_FAILED":
      return "Payment failed.";
    default:
      return "Order update.";
  }
}

/** Customer marketplace status. Internal courier states stay off this label. */
export function commerceShopUiStatusLabel(
  status: CommerceOrderStatus,
  deliveryGigStatus?: string | null,
  estimate?: CustomerDeliveryEstimate | null
): string {
  const gig = (deliveryGigStatus ?? "").toUpperCase();
  if (gig === "COMPLETED" || gig === "DELIVERED" || status === "DELIVERED") return "Delivered";
  if (
    status === "OUT_FOR_DELIVERY" ||
    status === "PICKED_UP" ||
    gig === "EN_ROUTE_TO_DROPOFF" ||
    gig === "ARRIVED_AT_DROPOFF" ||
    gig === "PACKAGE_COLLECTED"
  ) {
    return "Out for delivery";
  }
  if (status === "CANCELLED") return "Cancelled";
  if (status === "PAYMENT_FAILED") return "Payment failed";
  if (status === "MERCHANT_REJECTED") return "DUTS is checking your order";
  const estimateLabel = formatCustomerDeliveryEstimateLabel(estimate);
  if (estimateLabel) return estimateLabel;
  if (status === "DRAFT") return "Order confirmed";

  switch (status) {
    case "CUSTOMER_CONFIRMED":
    case "MERCHANT_PENDING":
      return "Order confirmed";
    case "MERCHANT_ACCEPTED":
    case "READY_FOR_PICKUP":
    case "COURIER_ASSIGNED":
      return "Preparing your order";
    default:
      return "Order update";
  }
}

export function normalizeProductSearchName(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Alias map for common Zimbabwe / brand shorthand (deterministic, not invented products). */
export const PRODUCT_ALIAS_MAP: Record<string, string[]> = {
  coke: ["coca-cola", "coca cola", "coke", "coka", "coka cola"],
  "coca cola": ["coca-cola", "coke"],
  mazoe: ["mazoe", "mazoe orange", "mazoe orange crush", "mazo"],
  bread: ["bread", "loaf", "loaves", "lobels", "bred"],
  eggs: ["egg", "eggs"],
  milk: ["milk", "mlk"],
  sugar: ["sugar", "suger", "sugr"],
  oil: ["cooking oil", "oil", "cookin oil"],
  rice: ["rice"],
  kapenta: ["kapenta", "matemba"],
  matemba: ["matemba", "kapenta"],
  pepsi: ["pepsi"],
  soap: ["soap", "barra"],
  water: ["water", "bottled water"],
  flour: ["flour", "mealie meal", "mealie"]
};

export function expandSearchTerms(query: string): string[] {
  const n = normalizeProductSearchName(query);
  const terms = new Set<string>([n]);
  for (const [key, aliases] of Object.entries(PRODUCT_ALIAS_MAP)) {
    if (n.includes(key) || aliases.some((a) => n.includes(a))) {
      terms.add(key);
      for (const a of aliases) terms.add(a);
    }
  }
  return [...terms];
}

export type RequestedShoppingItem = {
  query: string;
  quantity: number;
};

export const createMerchantSchema = z.object({
  name: z.string().min(2).max(120),
  contactName: z.string().min(2).max(100).optional(),
  phone: z.string().min(7).max(24).optional(),
  whatsappPhone: z.string().min(7).max(24),
  locationLabel: z.string().min(2).max(160),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  category: z.enum(merchantCategories).default("TUCK_SHOP"),
  logoUrl: z.string().url().max(2048).optional(),
  openingHours: z.string().max(200).optional(),
  ownerUserId: z.string().uuid().optional(),
  pilotArea: z.string().max(120).optional(),
  notes: z.string().max(2000).optional(),
  isActive: z.boolean().optional(),
  acceptsOrders: z.boolean().optional()
});

export const updateMerchantSchema = z.object({
  name: z.string().min(2).max(120).optional(),
  contactName: z.string().min(2).max(100).optional(),
  phone: z.string().min(7).max(24).optional(),
  whatsappPhone: z.string().min(7).max(24).optional(),
  locationLabel: z.string().min(2).max(160).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional(),
  category: z.enum(merchantCategories).optional(),
  logoUrl: z.string().url().max(2048).nullable().optional(),
  openingHours: z.string().max(200).nullable().optional(),
  pilotArea: z.string().max(120).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
  isActive: z.boolean().optional(),
  acceptsOrders: z.boolean().optional()
});

/** Seller gallery cap. Existing products with only imageUrl do not need a re-upload. */
export const LISTING_IMAGE_LIMIT = 10;

export const listingImageInputSchema = z.object({
  url: z.string().url().max(2048),
  sortOrder: z.number().int().min(0).max(LISTING_IMAGE_LIMIT - 1).optional(),
  isPrimary: z.boolean().optional()
});

/** Omitted variationId on quote/checkout keeps the listing price. */
export const listingVariationInputSchema = z
  .object({
    color: z.string().max(40).optional().nullable(),
    size: z.string().max(40).optional().nullable(),
    priceCents: z.number().int().min(1).max(10_000_000).optional().nullable(),
    quantity: z.number().int().min(0).max(100_000).optional().nullable(),
    available: z.boolean().optional(),
    imageUrl: z.string().url().max(2048).optional().nullable(),
    sortOrder: z.number().int().min(0).max(100).optional()
  })
  .refine((row) => Boolean(row.color?.trim() || row.size?.trim()), {
    message: "Add a color or a size."
  });

export const upsertProductSchema = z.object({
  name: z.string().min(1).max(160),
  description: z.string().max(500).optional(),
  category: z.string().max(80).optional(),
  priceCents: z.number().int().min(1).max(10_000_000),
  currency: z.string().length(3).default("usd"),
  available: z.boolean().default(true),
  quantityApprox: z.number().int().min(0).max(100_000).optional(),
  unit: z.string().max(40).optional(),
  imageUrl: z.string().url().max(2048).optional(),
  /** Omitted leaves the current gallery alone. An empty array clears it. */
  images: z.array(listingImageInputSchema).max(LISTING_IMAGE_LIMIT).optional(),
  /** Omitted leaves current options alone. An empty array clears them. */
  variations: z.array(listingVariationInputSchema).max(40).optional(),
  /** Omitted leaves the saved window alone. Null clears it. Never inferred from category. */
  deliveryEstimateMin: z.number().int().min(1).max(3650).optional().nullable(),
  deliveryEstimateMax: z.number().int().min(1).max(3650).optional().nullable(),
  deliveryEstimateUnit: z.enum(deliveryEstimateUnits).optional().nullable(),
  fulfillmentType: z.enum(listingFulfillmentTypes).optional().nullable(),
  searchAliases: z.array(z.string().max(80)).max(20).default([])
}).superRefine((value, ctx) => {
  const anyWindow =
    value.deliveryEstimateMin != null || value.deliveryEstimateMax != null || value.deliveryEstimateUnit != null;
  if (!anyWindow) return;
  if (
    value.deliveryEstimateMin == null ||
    value.deliveryEstimateMax == null ||
    value.deliveryEstimateUnit == null ||
    value.deliveryEstimateMax < value.deliveryEstimateMin
  ) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "Enter a minimum, a maximum, and a unit.",
      path: ["deliveryEstimateMin"]
    });
  }
});

export const DEFAULT_MARKETPLACE_MERCHANT_RADIUS_KM = 5;
export const PILOT_READY_MIN_PRODUCTS = 10;
