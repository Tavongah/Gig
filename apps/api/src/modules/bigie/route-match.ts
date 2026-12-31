/**
 * City-stop matching for one Bigie's own journey.
 * Pickup must occur before delivery on the registered stops.
 * This is not a road corridor and it does not estimate distance or travel time.
 * Weight ceilings reserve capacity for a band. They are not a measured weight.
 * UNKNOWN weight reserves nothing and does not match.
 * Trip description text is not an eligibility rule.
 */

import { citiesMatch } from "@gigflow/shared";
import { walkingUnsuitable } from "./serviceability.js";

export const ROUTE_RESERVED = "ROUTE_RESERVED";

export const ROUTE_WEIGHT_RESERVE_GRAMS = {
  LIGHT: 5_000,
  MEDIUM: 15_000,
  HEAVY: 30_000
} as const;

const SIZE_RANK: Record<string, number> = { SMALL: 1, MEDIUM: 2, LARGE: 3, BULKY: 4 };
const RESERVED = new Set(["ACCEPTED", "COLLECTED", "COMPLETED"]);
const HOUR_MS = 60 * 60 * 1000;

/** How far ahead an unscheduled request may match a departure. This is not a travel time. */
export function urgentDepartureLimitMs(preferredTime?: string | null): number {
  const time = preferredTime?.trim().toLowerCase() ?? "";
  if (time === "later today") return 18 * HOUR_MS;
  if (time === "tomorrow") return 48 * HOUR_MS;
  if (time === "this weekend") return 7 * 24 * HOUR_MS;
  return 6 * HOUR_MS;
}

const INTERNATIONAL_DEPARTURE_MS = 21 * 24 * HOUR_MS;

export type RouteStop = { id?: string; sequence: number; countryCode: string; city: string };

export type RouteTripShape = {
  status: string;
  scope: string;
  originCountryCode: string;
  destinationCountryCode: string;
  departureAt: Date;
  arrivalAt: Date;
  transportMethod: string;
  maxParcelSize: string;
  acceptedCategories: string[];
  weightCapacityGrams: number;
  parcelCapacity: number | null;
  stops: RouteStop[];
};

export type RouteTaskShape = {
  locationCountry: string | null;
  locationCity: string | null;
  destinationCountry: string | null;
  destinationCity: string | null;
  deliveryScope: string | null;
  timingMode: string | null;
  preferredTime?: string | null;
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  parcelSize: string | null;
  weightBand: string | null;
  parcelQuantity: number | null;
  itemCategory: string | null;
};

export function sameCity(left: string, right: string): boolean {
  return left.trim().toLowerCase() === right.trim().toLowerCase() || citiesMatch(left, right);
}

export function countryCode(value: string | null | undefined): string {
  return value?.trim().toUpperCase() ?? "";
}

/** True when destination appears on a later stop than pickup. */
export function covers(
  stops: RouteStop[],
  originCountry: string,
  originCity: string,
  destinationCountry: string,
  destinationCity: string
): boolean {
  const ordered = [...stops].sort((left, right) => left.sequence - right.sequence);
  const pickup = ordered.findIndex((stop) => stop.countryCode === originCountry && sameCity(stop.city, originCity));
  if (pickup < 0) return false;
  return ordered.slice(pickup + 1).some((stop) => stop.countryCode === destinationCountry && sameCity(stop.city, destinationCity));
}

export function matchingStops(
  stops: RouteStop[],
  originCountry: string,
  originCity: string,
  destinationCountry: string,
  destinationCity: string
): { pickup: RouteStop; dropoff: RouteStop } | null {
  const ordered = [...stops].sort((left, right) => left.sequence - right.sequence);
  const pickupIndex = ordered.findIndex((stop) => stop.countryCode === originCountry && sameCity(stop.city, originCity));
  if (pickupIndex < 0) return null;
  const dropoff = ordered.slice(pickupIndex + 1).find((stop) => stop.countryCode === destinationCountry && sameCity(stop.city, destinationCity));
  const pickup = ordered[pickupIndex];
  if (!pickup || !dropoff) return null;
  return { pickup, dropoff };
}

export function reservedGrams(weightBand: string | null, quantity: number): number | null {
  if (!Number.isInteger(quantity) || quantity < 1) return null;
  if (weightBand !== "LIGHT" && weightBand !== "MEDIUM" && weightBand !== "HEAVY") return null;
  const total = ROUTE_WEIGHT_RESERVE_GRAMS[weightBand] * quantity;
  return Number.isSafeInteger(total) ? total : null;
}

export function remainingCapacity(
  trip: { weightCapacityGrams: number; parcelCapacity: number | null },
  bookings: Array<{ status: string; reservedWeightGrams: number; reservedParcels: number }>
) {
  const held = bookings.filter((booking) => RESERVED.has(booking.status));
  const usedWeight = held.reduce((sum, booking) => sum + booking.reservedWeightGrams, 0);
  const usedParcels = held.reduce((sum, booking) => sum + booking.reservedParcels, 0);
  return {
    remainingWeightGrams: trip.weightCapacityGrams - usedWeight,
    remainingParcels: trip.parcelCapacity == null ? null : trip.parcelCapacity - usedParcels
  };
}

/**
 * Null means the request fits the journey, the approved method, and the parcel rules.
 * Capacity is checked separately so a full trip can report CAPACITY_EXCEEDED.
 */
export function routeMismatch(
  trip: RouteTripShape,
  task: RouteTaskShape,
  allowedMethods: string[],
  now = Date.now()
): string | null {
  const internationalTrip = trip.scope === "INTERNATIONAL" && trip.originCountryCode !== trip.destinationCountryCode;
  const localTrip = trip.scope === "LOCAL" && trip.originCountryCode === trip.destinationCountryCode;
  if (trip.status !== "PUBLISHED" || (!internationalTrip && !localTrip)) return "TRIP_NOT_BOOKABLE";
  if (trip.departureAt.getTime() <= now || trip.arrivalAt.getTime() <= trip.departureAt.getTime()) {
    return "TRIP_DEPARTED";
  }
  if (internationalTrip !== (task.deliveryScope === "INTERNATIONAL")) return "COUNTRY_MISMATCH";
  const origin = countryCode(task.locationCountry);
  const destination = countryCode(task.destinationCountry);
  const originCity = task.locationCity?.trim() ?? "";
  const destinationCity = task.destinationCity?.trim() ?? "";
  if (!origin || !destination || !originCity || !destinationCity) return "CITY_UNCONFIRMED";
  if (origin !== trip.originCountryCode || destination !== trip.destinationCountryCode) return "COUNTRY_MISMATCH";
  if (!covers(trip.stops, origin, originCity, destination, destinationCity)) return "ROUTE_ORDER";
  if (task.timingMode === "SCHEDULED") {
    if (!task.scheduledStart || !task.scheduledEnd) return "TIMING";
    if (task.scheduledStart.getTime() < trip.departureAt.getTime() || task.scheduledEnd.getTime() > trip.arrivalAt.getTime()) {
      return "TIMING";
    }
  } else if (
    trip.departureAt.getTime() >
    now + (task.deliveryScope === "INTERNATIONAL" ? INTERNATIONAL_DEPARTURE_MS : urgentDepartureLimitMs(task.preferredTime))
  ) {
    return "TIMING";
  }
  const longHaul = trip.transportMethod === "AIR" || trip.transportMethod === "TRAIN";
  if (longHaul ? allowedMethods.length === 0 : !allowedMethods.includes(trip.transportMethod)) return "TRANSPORT_UNSUITABLE";
  if (
    walkingUnsuitable({
      method: trip.transportMethod,
      weightBand: task.weightBand,
      pickupCity: originCity,
      destinationCity
    })
  ) {
    return "WALKING_NOT_SUITABLE";
  }
  if (!task.itemCategory || !trip.acceptedCategories.includes(task.itemCategory)) return "PARCEL_NOT_ELIGIBLE";
  const size = task.parcelSize ? SIZE_RANK[task.parcelSize] : undefined;
  const max = SIZE_RANK[trip.maxParcelSize];
  if (!size || !max || size > max) return "PARCEL_NOT_ELIGIBLE";
  const quantity = task.parcelQuantity ?? 1;
  if (reservedGrams(task.weightBand, quantity) == null) return "PARCEL_NOT_ELIGIBLE";
  return null;
}

export function capacityMismatch(
  remaining: { remainingWeightGrams: number; remainingParcels: number | null },
  grams: number,
  quantity: number
): string | null {
  if (remaining.remainingWeightGrams < grams) return "CAPACITY_EXCEEDED";
  if (remaining.remainingParcels != null && remaining.remainingParcels < quantity) return "CAPACITY_EXCEEDED";
  return null;
}
