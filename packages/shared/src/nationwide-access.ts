/**
 * Permanent DUTS customer-access and coverage rules.
 * Roles add powers. They do not remove the ability to shop or request help.
 * A city name is not an allowlist. See docs/duts-nationwide-access.md.
 */
import { distanceKmBetween } from "./delivery.js";
import { resolveSupportedPackagePricingCity } from "./pilot-delivery-pricing.js";

export const NO_BIGIE_AVAILABLE_COPY =
  "No Bigie is available near you right now. Please try again later.";

/** Default search radius. BIGIE_SERVICE_RADIUS_KM overrides it. Adding a town does not. */
export const DEFAULT_BIGIE_SERVICE_RADIUS_KM = 15;

export function parseBigieServiceRadiusKm(raw?: string | null): number {
  const parsed = Number(String(raw ?? "").trim());
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 200) return DEFAULT_BIGIE_SERVICE_RADIUS_KM;
  return parsed;
}

/** Any live account can act as a customer. Suspension and deletion cannot. */
export function customerAccessAllowed(input: {
  authenticated: boolean;
  accountStatus?: string | null;
  deleted?: boolean;
}): boolean {
  if (!input.authenticated || input.deleted) return false;
  const status = String(input.accountStatus ?? "ACTIVE").trim().toUpperCase();
  if (status === "SUSPENDED" || status === "DELETED") return false;
  return true;
}

/** Customer shop and Bigie customer calls are not CLIENT-only. */
export function customerActionsNeedClientRole(): false {
  return false;
}

export type CoverageStop = { latitude: number; longitude: number } | null | undefined;

export type CoverageBigie = {
  userId: string;
  latitude: number | null;
  longitude: number | null;
  approved: boolean;
  /** False when this Bigie already has an active job. */
  free: boolean;
};

export function bigieCoversStops(bigie: CoverageBigie, stops: CoverageStop[], radiusKm: number): boolean {
  if (!bigie.approved || !bigie.free) return false;
  if (!Number.isFinite(bigie.latitude) || !Number.isFinite(bigie.longitude)) return false;
  const points = stops.filter(
    (stop): stop is { latitude: number; longitude: number } =>
      Boolean(stop && Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude))
  );
  if (!points.length) return false;
  const origin = { latitude: bigie.latitude as number, longitude: bigie.longitude as number };
  return points.every((stop) => distanceKmBetween(origin, stop) <= radiusKm + 1e-6);
}

/** One approved, free Bigie inside the radius is enough. There is no headcount minimum. */
export function oneEligibleBigieIsEnough(count: number): boolean {
  return count >= 1;
}

export function countEligibleBigies(bigies: readonly CoverageBigie[], stops: CoverageStop[], radiusKm: number): number {
  const ids = new Set<string>();
  for (const bigie of bigies) {
    if (bigieCoversStops(bigie, stops, radiusKm)) ids.add(bigie.userId);
  }
  return ids.size;
}

/**
 * Harare and Gweru keep the order path they already have.
 * Every other place is open when one eligible Bigie covers the stops.
 * A miss is temporary availability, not a permanent city ban.
 */
export function fulfillmentAllowed(input: {
  deliveryLabel?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  nearbyFreeBigies: number;
}): { ok: true; via: "existing_area" | "bigie" } | { ok: false; message: typeof NO_BIGIE_AVAILABLE_COPY } {
  const legacy =
    input.latitude != null &&
    input.longitude != null &&
    Number.isFinite(input.latitude) &&
    Number.isFinite(input.longitude) &&
    resolveSupportedPackagePricingCity({
      deliveryLabel: input.deliveryLabel,
      typedAddress: input.deliveryLabel,
      customerLatitude: input.latitude,
      customerLongitude: input.longitude
    }) != null;
  if (legacy) return { ok: true, via: "existing_area" };
  if (oneEligibleBigieIsEnough(input.nearbyFreeBigies)) return { ok: true, via: "bigie" };
  return { ok: false, message: NO_BIGIE_AVAILABLE_COPY };
}

export type AcceptedFlexibleAddress = {
  formattedAddress: string;
  addressLine1: string;
  city: string;
  region: string;
  country: string;
  latitude: number | null;
  longitude: number | null;
  /** True only when the caller supplied real coordinates. Never invented here. */
  coordinatesConfirmed: boolean;
};

/** Saving this address does not mean a Bigie can deliver there. */
export function acceptFlexibleAddress(input: {
  text: string;
  latitude?: number | null;
  longitude?: number | null;
  country?: string | null;
}): { ok: true; address: AcceptedFlexibleAddress } | { ok: false; message: string } {
  const text = String(input.text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length < 3 || text.length > 240) {
    return { ok: false, message: "Enter the place, landmark, or village." };
  }
  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const city = (parts.length >= 2 ? parts[parts.length - 1] : parts[0]) ?? text;
  const line = parts.length >= 2 ? parts.slice(0, -1).join(", ") : text;
  const latitude = input.latitude;
  const longitude = input.longitude;
  const hasPoint =
    latitude != null &&
    longitude != null &&
    Number.isFinite(latitude) &&
    Number.isFinite(longitude) &&
    latitude >= -90 &&
    latitude <= 90 &&
    longitude >= -180 &&
    longitude <= 180;
  const country = String(input.country ?? "ZW")
    .trim()
    .toUpperCase();
  return {
    ok: true,
    address: {
      formattedAddress: text,
      addressLine1: line.slice(0, 150),
      city: city.slice(0, 80),
      region: "Zimbabwe",
      country: country.length === 2 ? country : "ZW",
      latitude: hasPoint ? (latitude as number) : null,
      longitude: hasPoint ? (longitude as number) : null,
      coordinatesConfirmed: hasPoint
    }
  };
}
