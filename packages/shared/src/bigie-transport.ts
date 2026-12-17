/**
 * Stage F transport suitability.
 * Rules are deterministic constants. They are not legal weight limits and they do not estimate a price or an ETA.
 * Unknown size fails closed: only a method that can carry every parcel size stays suitable.
 * Walker also requires a known light weight. Unknown weight does not offer Walker.
 * Approving a vehicle method does not mean documents were verified.
 * Capacity rules are approximate. Unknown-size and bulky handling need stronger production safeguards.
 */

export const BIGIE_TRANSPORT_METHODS = [
  "WALKER",
  "MOTORBIKE",
  "CAR",
  "TRICYCLE",
  "BAKKIE",
  "BICYCLE",
  "BUS",
  "VAN",
  "TRUCK"
] as const;
export type BigieTransportMethod = (typeof BIGIE_TRANSPORT_METHODS)[number];

export const BIGIE_PARCEL_SIZES = ["SMALL", "MEDIUM", "LARGE", "BULKY"] as const;
export type BigieParcelSize = (typeof BIGIE_PARCEL_SIZES)[number];

export const BIGIE_WEIGHT_BANDS = ["LIGHT", "MEDIUM", "HEAVY", "UNKNOWN"] as const;
export type BigieWeightBand = (typeof BIGIE_WEIGHT_BANDS)[number];

/** Parcel contents. This is not the errand category (ERRAND, PICKUP, DROPOFF, TASK, OTHER). */
export const BIGIE_ITEM_CATEGORIES = ["PACKAGE", "CLOTHING", "ELECTRONICS", "FOOD", "KEYS", "FURNITURE", "APPLIANCE", "OTHER"] as const;
export type BigieItemCategory = (typeof BIGIE_ITEM_CATEGORIES)[number];

export const BIGIE_ITEM_CATEGORY_OPTIONS = [
  { key: "PACKAGE", label: "A package" },
  { key: "CLOTHING", label: "Clothing" },
  { key: "ELECTRONICS", label: "Electronics" },
  { key: "FOOD", label: "Food" },
  { key: "KEYS", label: "Keys" },
  { key: "FURNITURE", label: "Furniture" },
  { key: "APPLIANCE", label: "An appliance" },
  { key: "OTHER", label: "Something else small" }
] as const;

export const BIGIE_PARCEL_SIZE_OPTIONS = [
  { key: "SMALL", label: "Small" },
  { key: "MEDIUM", label: "Medium" },
  { key: "LARGE", label: "Large" },
  { key: "BULKY", label: "Bulky" },
  { key: "UNKNOWN", label: "I'm not sure" }
] as const;

export const BIGIE_WEIGHT_OPTIONS = [
  { key: "LIGHT", label: "Light" },
  { key: "MEDIUM", label: "Medium" },
  { key: "HEAVY", label: "Heavy" },
  { key: "UNKNOWN", label: "I don't know" }
] as const;

export const BIGIE_TRANSPORT_CUSTOMER_OPTIONS = [
  { key: "WALKER", label: "Walker", detail: "On foot. Small and light parcels only.", icon: "🚶" },
  { key: "MOTORBIKE", label: "Motorbike rider", detail: "Small or medium parcels. Not bulky.", icon: "🏍️" },
  { key: "CAR", label: "Car driver", detail: "Small, medium, or large parcels. Not bulky.", icon: "🚗" },
  { key: "TRICYCLE", label: "Tricycle rider", detail: "Small, medium, or large parcels. Not bulky furniture or appliances.", icon: "🛺" },
  { key: "BAKKIE", label: "Bakkie driver", detail: "Any parcel size, including bulky. Parcel logistics only.", icon: "🛻" },
  { key: "BICYCLE", label: "Bicycle", detail: "Small or medium parcels. No vehicle record is required.", icon: "🚲" },
  {
    key: "BUS",
    label: "Bus or kombi",
    detail: "Small, medium, or large parcels on public transport. No vehicle record is required.",
    icon: "🚌"
  },
  { key: "VAN", label: "Van driver", detail: "Any parcel size, including bulky. An approved vehicle is required.", icon: "🚐" },
  { key: "TRUCK", label: "Truck driver", detail: "Any parcel size, including bulky. An approved vehicle is required.", icon: "🚚" },
  {
    key: "CHOOSE",
    label: "Choose for me",
    detail: "Match an approved method that fits. This does not skip approval or suitability.",
    icon: "✨"
  }
] as const;

/** Sizes each method may carry. Bakkie, van, and truck cover every size. */
export const BIGIE_METHOD_SIZES: Record<BigieTransportMethod, readonly BigieParcelSize[]> = {
  WALKER: ["SMALL"],
  MOTORBIKE: ["SMALL", "MEDIUM"],
  CAR: ["SMALL", "MEDIUM", "LARGE"],
  TRICYCLE: ["SMALL", "MEDIUM", "LARGE"],
  BAKKIE: ["SMALL", "MEDIUM", "LARGE", "BULKY"],
  BICYCLE: ["SMALL", "MEDIUM"],
  BUS: ["SMALL", "MEDIUM", "LARGE"],
  VAN: ["SMALL", "MEDIUM", "LARGE", "BULKY"],
  TRUCK: ["SMALL", "MEDIUM", "LARGE", "BULKY"]
};

export const BIGIE_TRANSPORT_UNSUITABLE =
  "That way of carrying it doesn't fit the size. Change the method or the size. Nothing has been published.";

export const BIGIE_HANDLING_PROMPT =
  "Any public handling note? Say fragile or keep upright. Leave out the street, gate code, and phone number.";

export const BIGIE_HANDLING_UNSAFE =
  "That handling note includes a street, gate, or contact detail. Keep those in the private note.";

export const BIGIE_TRANSPORT_PROMPT =
  "How should this be carried? You can change this before you confirm. No prices or arrival times.";

export type BigieTransportFitInput = {
  method: BigieTransportMethod;
  parcelSize: BigieParcelSize | null;
  sizeDeclared: boolean;
  weightBand: BigieWeightBand | null;
  itemCategory: string | null;
};

export function isBigieTransportMethod(value: string | null | undefined): value is BigieTransportMethod {
  return BIGIE_TRANSPORT_METHODS.includes(value as BigieTransportMethod);
}

export function isBigieParcelSize(value: string | null | undefined): value is BigieParcelSize {
  return BIGIE_PARCEL_SIZES.includes(value as BigieParcelSize);
}

export function isBigieWeightBand(value: string | null | undefined): value is BigieWeightBand {
  return BIGIE_WEIGHT_BANDS.includes(value as BigieWeightBand);
}

export function isBigieItemCategory(value: string | null | undefined): value is BigieItemCategory {
  return BIGIE_ITEM_CATEGORIES.includes(value as BigieItemCategory);
}

export function bigieTransportLabel(method: BigieTransportMethod | null | undefined): string {
  return BIGIE_TRANSPORT_CUSTOMER_OPTIONS.find((option) => option.key === method)?.label ?? "Transport";
}

/** Fail closed. A missing size is treated as unknown, so only a method that can carry every size fits. */
export function bigieTransportFits(input: BigieTransportFitInput): boolean {
  const allowance = BIGIE_METHOD_SIZES[input.method];
  const sizeKnown = input.sizeDeclared && input.parcelSize != null;
  if (!sizeKnown) {
    const coversEverySize = BIGIE_PARCEL_SIZES.every((size) => allowance.includes(size));
    if (!coversEverySize) return false;
  } else if (!allowance.includes(input.parcelSize as BigieParcelSize)) {
    return false;
  }
  if (input.method === "WALKER" && input.weightBand !== "LIGHT") return false;
  if (
    input.method === "TRICYCLE" &&
    (input.itemCategory === "FURNITURE" || input.itemCategory === "APPLIANCE") &&
    input.parcelSize === "BULKY"
  ) {
    return false;
  }
  return true;
}

export function bigieSuitableTransportMethods(input: Omit<BigieTransportFitInput, "method">): BigieTransportMethod[] {
  return BIGIE_TRANSPORT_METHODS.filter((method) => bigieTransportFits({ ...input, method }));
}

export function bigieTransportSelectionReady(input: {
  preferredMethod: BigieTransportMethod | null;
  recommendTransport: boolean | null;
  parcelSize: BigieParcelSize | null;
  sizeDeclared: boolean;
  weightBand: BigieWeightBand | null;
  itemCategory: string | null;
}): boolean {
  const fit = {
    parcelSize: input.parcelSize,
    sizeDeclared: input.sizeDeclared,
    weightBand: input.weightBand,
    itemCategory: input.itemCategory
  };
  if (input.recommendTransport === true && !input.preferredMethod) {
    return bigieSuitableTransportMethods(fit).length > 0;
  }
  if (input.preferredMethod && input.recommendTransport === false) {
    return bigieTransportFits({ ...fit, method: input.preferredMethod });
  }
  return false;
}
