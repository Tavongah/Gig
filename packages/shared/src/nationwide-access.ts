/**
 * Permanent DUTS customer-access and coverage rules.
 * Roles add powers. They do not remove the ability to shop or request help.
 * A city name is not an allowlist. See docs/duts-nationwide-access.md.
 */
import { distanceKmBetween } from "./delivery.js";

export const NO_BIGIE_AVAILABLE_COPY =
  "No Bigie is available near you right now. Please try again later.";

/** Default search radius for non-walking transport. BIGIE_SERVICE_RADIUS_KM overrides it. Adding a town does not. */
export const DEFAULT_BIGIE_SERVICE_RADIUS_KM = 15;

/**
 * Walking delivery cap. This is not the service radius.
 * BIGIE_WALKING_MAX_KM overrides it. 15 km must not become the walking distance.
 */
export const DEFAULT_WALKING_DELIVERY_MAX_KM = 3;

/** A live ping older than this is not "current". BIGIE_LOCATION_MAX_AGE_MINUTES overrides it. */
export const DEFAULT_BIGIE_LOCATION_MAX_AGE_MINUTES = 90;

export function parseBigieServiceRadiusKm(raw?: string | null): number {
  const parsed = Number(String(raw ?? "").trim());
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 200) return DEFAULT_BIGIE_SERVICE_RADIUS_KM;
  return parsed;
}

export function parseWalkingDeliveryMaxKm(raw?: string | null): number {
  const parsed = Number(String(raw ?? "").trim());
  if (!Number.isFinite(parsed) || parsed <= 0 || parsed > 50) return DEFAULT_WALKING_DELIVERY_MAX_KM;
  return parsed;
}

export function parseBigieLocationMaxAgeMinutes(raw?: string | null): number {
  const parsed = Number(String(raw ?? "").trim());
  if (!Number.isFinite(parsed) || parsed < 5 || parsed > 24 * 60) return DEFAULT_BIGIE_LOCATION_MAX_AGE_MINUTES;
  return parsed;
}

/** Walker and courier walking share one cap. Other methods use the service radius for pickup discovery. */
export function isWalkingTransport(method: string | null | undefined): boolean {
  const key = String(method ?? "")
    .trim()
    .toUpperCase();
  return key === "WALKING" || key === "WALKER";
}

export function transportCoverageRadiusKm(
  method: string | null | undefined,
  serviceRadiusKm: number,
  walkingMaxKm: number
): number {
  return isWalkingTransport(method) ? walkingMaxKm : serviceRadiusKm;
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
  /**
   * Approved ways this person can travel.
   * Walking stays on the walking cap for the whole path.
   * Other methods use the service radius only to reach the pickup.
   */
  methods?: readonly string[];
  /** When set, the ping must be recent. A missing clock still counts as a current pin. */
  locationUpdatedAt?: Date | string | null;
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

export function bigieLocationIsUsable(
  bigie: Pick<CoverageBigie, "latitude" | "longitude" | "locationUpdatedAt">,
  nowMs: number,
  maxAgeMs: number
): boolean {
  if (bigie.latitude == null || bigie.longitude == null) return false;
  if (!Number.isFinite(bigie.latitude) || !Number.isFinite(bigie.longitude)) return false;
  if (bigie.locationUpdatedAt == null || bigie.locationUpdatedAt === "") return true;
  const at =
    bigie.locationUpdatedAt instanceof Date
      ? bigie.locationUpdatedAt.getTime()
      : Date.parse(String(bigie.locationUpdatedAt));
  if (!Number.isFinite(at)) return false;
  return nowMs - at <= maxAgeMs && nowMs >= at;
}

/**
 * The same person must be able to reach every stop, and the path from the first
 * stop to the last must fit their cap. The cap is a radius, not an out-and-back budget.
 */
export function journeyWithinRadius(
  origin: { latitude: number; longitude: number },
  stops: Array<{ latitude: number; longitude: number }>,
  radiusKm: number
): boolean {
  if (!stops.length || !Number.isFinite(radiusKm) || radiusKm <= 0) return false;
  let legTotal = 0;
  for (let index = 0; index < stops.length; index += 1) {
    const stop = stops[index]!;
    if (distanceKmBetween(origin, stop) > radiusKm + 1e-6) return false;
    if (index > 0) legTotal += distanceKmBetween(stops[index - 1]!, stop);
  }
  return legTotal <= radiusKm + 1e-6;
}

function finiteStops(stops: CoverageStop[]): Array<{ latitude: number; longitude: number }> {
  return stops.filter(
    (stop): stop is { latitude: number; longitude: number } =>
      Boolean(stop && Number.isFinite(stop.latitude) && Number.isFinite(stop.longitude))
  );
}

/**
 * One approved, free person, with a usable location, who can carry the whole path.
 * Stops are in journey order (shop or pickup, then the customer).
 * When `method` is set, only that method counts.
 * `pickupDiscovery` keeps non-walking coverage to the first stop. Walking still uses the full walking cap.
 * Leave it off when every stop must sit inside the service radius, as shop checkout does.
 */
export function bigieCoversJourney(
  bigie: CoverageBigie,
  stops: CoverageStop[],
  serviceRadiusKm: number,
  walkingMaxKm: number,
  options?: { method?: string | null; nowMs?: number; locationMaxAgeMs?: number; pickupDiscovery?: boolean }
): boolean {
  if (!bigie.approved || !bigie.free) return false;
  const nowMs = options?.nowMs ?? Date.now();
  const maxAgeMs = options?.locationMaxAgeMs ?? DEFAULT_BIGIE_LOCATION_MAX_AGE_MINUTES * 60_000;
  if (!bigieLocationIsUsable(bigie, nowMs, maxAgeMs)) return false;
  const points = finiteStops(stops);
  if (!points.length) return false;
  const origin = { latitude: bigie.latitude as number, longitude: bigie.longitude as number };
  const requested = String(options?.method ?? "")
    .trim()
    .toUpperCase();
  const methods = (bigie.methods ?? []).map((method) => method.trim().toUpperCase()).filter(Boolean);
  const usable = requested ? (methods.length === 0 || methods.includes(requested) ? [requested] : []) : methods;
  if (!usable.length) return false;
  return usable.some((method) => {
    const radius = transportCoverageRadiusKm(method, serviceRadiusKm, walkingMaxKm);
    if (options?.pickupDiscovery && !isWalkingTransport(method)) {
      return distanceKmBetween(origin, points[0]!) <= radius + 1e-6;
    }
    return journeyWithinRadius(origin, points, radius);
  });
}

/** Counts distinct people who can complete the journey. One is enough. */
export function countEligibleJourneys(
  bigies: readonly CoverageBigie[],
  stops: CoverageStop[],
  serviceRadiusKm: number,
  walkingMaxKm: number,
  options?: { method?: string | null; nowMs?: number; locationMaxAgeMs?: number; pickupDiscovery?: boolean }
): number {
  const ids = new Set<string>();
  for (const bigie of bigies) {
    if (bigieCoversJourney(bigie, stops, serviceRadiusKm, walkingMaxKm, options)) ids.add(bigie.userId);
  }
  return ids.size;
}

export function countEligibleBigies(bigies: readonly CoverageBigie[], stops: CoverageStop[], radiusKm: number): number {
  const ids = new Set<string>();
  for (const bigie of bigies) {
    if (bigieCoversStops(bigie, stops, radiusKm)) ids.add(bigie.userId);
  }
  return ids.size;
}

/**
 * New delivery orders use one rule everywhere.
 * A city name is not a bypass. Customer pickup does not need a Bigie.
 * A miss is temporary availability, not a permanent city ban.
 */
export function fulfillmentAllowed(input: {
  deliveryLabel?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  nearbyFreeBigies: number;
  /** Customer is collecting from the merchant. Do not require a Bigie. */
  pickup?: boolean;
}): { ok: true; via: "bigie" | "pickup" } | { ok: false; message: typeof NO_BIGIE_AVAILABLE_COPY } {
  if (input.pickup) return { ok: true, via: "pickup" };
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
  /** City, town or village typed by the customer. Enough on its own. */
  city?: string | null;
}): { ok: true; address: AcceptedFlexibleAddress } | { ok: false; message: string } {
  const typedCity = String(input.city ?? "").replace(/\s+/g, " ").trim();
  const typed = String(input.text ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const text =
    typedCity.length >= 2 && !typed.toLowerCase().includes(typedCity.toLowerCase())
      ? [typed, typedCity].filter(Boolean).join(", ")
      : typed;
  if (text.length < (typedCity.length >= 2 ? 2 : 3) || text.length > 240) {
    return { ok: false, message: "Enter the place, landmark, or village." };
  }
  const parts = text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length > 1 && /^(zimbabwe|zw)$/i.test(parts[parts.length - 1]!)) parts.pop();
  const city = typedCity || ((parts.length >= 2 ? parts[parts.length - 1] : parts[0]) ?? text);
  const line = typedCity ? typed || typedCity : parts.length >= 2 ? parts.slice(0, -1).join(", ") : text;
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
