/**
 * Merchant-stated delivery window for one listing.
 * A missing window stays unknown. Category defaults are suggestions for the seller form only.
 */

export const deliveryEstimateUnits = ["MINUTES", "HOURS", "DAYS"] as const;
export type DeliveryEstimateUnit = (typeof deliveryEstimateUnits)[number];

export const listingFulfillmentTypes = ["LOCAL_STOCK", "IMPORTED", "PREORDER"] as const;
export type ListingFulfillmentType = (typeof listingFulfillmentTypes)[number];

export type ListingDeliveryFields = {
  min: number | null;
  max: number | null;
  unit: DeliveryEstimateUnit | null;
  fulfillmentType: ListingFulfillmentType | null;
};

const UNIT_LABEL: Record<DeliveryEstimateUnit, { one: string; many: string }> = {
  MINUTES: { one: "minute", many: "minutes" },
  HOURS: { one: "hour", many: "hours" },
  DAYS: { one: "day", many: "days" }
};

function asUnit(value: string | null | undefined): DeliveryEstimateUnit | null {
  return deliveryEstimateUnits.includes(value as DeliveryEstimateUnit) ? (value as DeliveryEstimateUnit) : null;
}

function asFulfillment(value: string | null | undefined): ListingFulfillmentType | null {
  return listingFulfillmentTypes.includes(value as ListingFulfillmentType)
    ? (value as ListingFulfillmentType)
    : null;
}

export function listingDeliveryFromRow(row: {
  deliveryEstimateMin?: number | null;
  deliveryEstimateMax?: number | null;
  deliveryEstimateUnit?: string | null;
  fulfillmentType?: string | null;
}): ListingDeliveryFields & { label: string | null } {
  const fields: ListingDeliveryFields = {
    min: row.deliveryEstimateMin ?? null,
    max: row.deliveryEstimateMax ?? null,
    unit: asUnit(row.deliveryEstimateUnit),
    fulfillmentType: asFulfillment(row.fulfillmentType)
  };
  return { ...fields, label: formatListingDeliveryEstimate(fields) };
}

export function formatListingDeliveryEstimate(input: ListingDeliveryFields): string | null {
  const kind =
    input.fulfillmentType === "IMPORTED"
      ? "Imported"
      : input.fulfillmentType === "PREORDER"
        ? "Preorder"
        : input.fulfillmentType === "LOCAL_STOCK"
          ? "Local stock"
          : null;
  const names = input.unit ? UNIT_LABEL[input.unit] : null;
  const hasWindow =
    input.min != null && input.max != null && names != null && input.min > 0 && input.max >= input.min;
  if (!hasWindow) return kind;
  const window =
    input.min === input.max
      ? `${input.min} ${input.min === 1 ? names.one : names.many}`
      : `${input.min}–${input.max} ${names.many}`;
  return kind ? `${kind} · ${window}` : window;
}

export function isGroceryListingCategory(category: string | null | undefined): boolean {
  return /grocer|tuck/.test((category ?? "").trim().toLowerCase());
}

/**
 * New grocery listings must state minutes or hours.
 * Imported listings may use days instead. Existing products are not passed here.
 */
export function newGroceryListingEstimateError(input: {
  category?: string | null;
  fulfillmentType?: string | null;
  min?: number | null;
  max?: number | null;
  unit?: string | null;
}): string | null {
  if (!isGroceryListingCategory(input.category)) return null;
  if (input.fulfillmentType === "IMPORTED") return null;
  const min = input.min ?? null;
  const max = input.max ?? null;
  const unit = input.unit ?? null;
  if ((unit === "MINUTES" || unit === "HOURS") && min != null && max != null && min >= 1 && max >= min) {
    return null;
  }
  return "New grocery listings need a delivery estimate in minutes or hours.";
}

/** Seller-form suggestion. Never write this onto a product the merchant has not saved. */
export function suggestListingDelivery(category: string | null | undefined): ListingDeliveryFields | null {
  const text = (category ?? "").trim().toLowerCase();
  if (!text) return null;
  if (/import/.test(text)) return { min: null, max: null, unit: null, fulfillmentType: "IMPORTED" };
  if (/grocer|tuck/.test(text)) return { min: 1, max: 3, unit: "HOURS", fulfillmentType: "LOCAL_STOCK" };
  if (/restaurant|takeaway|fast food/.test(text)) {
    return { min: 30, max: 60, unit: "MINUTES", fulfillmentType: "LOCAL_STOCK" };
  }
  if (text === "food" || /\bfood\b/.test(text)) {
    return { min: 30, max: 60, unit: "MINUTES", fulfillmentType: "LOCAL_STOCK" };
  }
  if (/fashion|clothing|apparel/.test(text)) return { min: 1, max: 2, unit: "DAYS", fulfillmentType: "LOCAL_STOCK" };
  if (/electronic/.test(text)) return { min: 1, max: 3, unit: "DAYS", fulfillmentType: "LOCAL_STOCK" };
  return null;
}
