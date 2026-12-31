import { calculateDeliveryPrice, distanceKmBetween } from "./delivery.js";
import { citiesMatch } from "./zimbabwe-address.js";

export type DeliveryReach = "LOCAL" | "CITY_TO_CITY";

/** Same confirmed city is local. Two different confirmed cities are city-to-city. */
export function classifyDeliveryReach(pickupCity?: string | null, destinationCity?: string | null): DeliveryReach | null {
  const pickup = pickupCity?.trim().toLowerCase() ?? "";
  const destination = destinationCity?.trim().toLowerCase() ?? "";
  if (!pickup || !destination) return null;
  return pickup === destination || citiesMatch(pickup, destination) ? "LOCAL" : "CITY_TO_CITY";
}

export type PriceGuidance = {
  reach: DeliveryReach | null;
  suggestionCents: number | null;
  rangeLowCents: number | null;
  rangeHighCents: number | null;
  distanceKm: number | null;
  source: "distance" | "configured" | "unavailable";
  quantityApplied: false;
  note: string;
};

type Point = { lat?: number | null; lng?: number | null };

function point(value: Point | null | undefined): { latitude: number; longitude: number } | null {
  const lat = value?.lat;
  const lng = value?.lng;
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { latitude: lat, longitude: lng };
}

/**
 * Suggests a delivery fee from a measured distance or from an explicit configured amount.
 * A missing configuration produces no amount. Quantity is not used as a hidden multiplier.
 */
export function deliveryPriceGuidance(input: {
  reach: DeliveryReach | null;
  pickup?: Point | null;
  destination?: Point | null;
  distance?: {
    baseFeeCents: number;
    pricePerKmCents: number;
    minimumFeeCents: number;
    maxDistanceKm: number;
  } | null;
  localGuidanceCents?: number | null;
  cityGuidanceCents?: number | null;
}): PriceGuidance {
  const note = "Light, medium, and heavy are capacity limits, not a measured weight. Delivery people can accept this amount or offer another one.";
  const origin = point(input.pickup);
  const destination = point(input.destination);
  if (origin && destination && input.distance) {
    const distanceKm = distanceKmBetween(origin, destination);
    const priced = calculateDeliveryPrice(distanceKm, {
      baseFeeCents: input.distance.baseFeeCents,
      pricePerKmCents: input.distance.pricePerKmCents,
      minimumFeeCents: input.distance.minimumFeeCents,
      maxDistanceKm: input.distance.maxDistanceKm,
      commissionRate: 0
    });
    if (!priced.withinMaxDistance || !Number.isSafeInteger(priced.totalCents) || priced.totalCents < 1) {
      return {
        reach: input.reach,
        suggestionCents: null,
        rangeLowCents: null,
        rangeHighCents: null,
        distanceKm: priced.distanceKm,
        source: "unavailable",
        quantityApplied: false,
        note: "A distance-based suggestion is not available for this journey. Enter the delivery fee you want to offer."
      };
    }
    const low = Math.min(priced.minimumFeeCents, priced.totalCents);
    const high = Math.max(priced.minimumFeeCents, priced.totalCents);
    return {
      reach: input.reach,
      suggestionCents: priced.totalCents,
      rangeLowCents: low === high ? null : low,
      rangeHighCents: low === high ? null : high,
      distanceKm: priced.distanceKm,
      source: "distance",
      quantityApplied: false,
      note
    };
  }
  const configured = input.reach === "CITY_TO_CITY" ? input.cityGuidanceCents : input.reach === "LOCAL" ? input.localGuidanceCents : null;
  if (configured != null && Number.isSafeInteger(configured) && configured > 0) {
    return {
      reach: input.reach,
      suggestionCents: configured,
      rangeLowCents: null,
      rangeHighCents: null,
      distanceKm: null,
      source: "configured",
      quantityApplied: false,
      note
    };
  }
  return {
    reach: input.reach,
    suggestionCents: null,
    rangeLowCents: null,
    rangeHighCents: null,
    distanceKm: null,
    source: "unavailable",
    quantityApplied: false,
    note: "A suggested price is not available for this journey yet. Enter the delivery fee you want to offer. Delivery people can accept it or offer another amount."
  };
}

export function guidanceChoices(guidance: PriceGuidance): Array<{ cents: number; label: string }> {
  const amounts = [guidance.rangeLowCents, guidance.suggestionCents, guidance.rangeHighCents].filter(
    (cents): cents is number => cents != null && cents > 0
  );
  const unique = [...new Set(amounts)].sort((left, right) => left - right);
  return unique.map((cents) => ({
    cents,
    label:
      guidance.suggestionCents === cents
        ? "Suggested"
        : guidance.rangeLowCents === cents
          ? "Lower suggestion"
          : "Higher suggestion"
  }));
}
