import { cleanPlaceText, realCoordinates, splitZimbabweAddress } from "@gigflow/shared";
import type { FlexibleLookupHit } from "./geocoding.service.js";

export type FlexibleAddressResult = {
  accepted: true;
  matched: boolean;
  country: "ZW";
  formattedAddress: string;
  place: string;
  city: string;
  latitude: number | null;
  longitude: number | null;
};

/**
 * Optional lookup for delivery requests. The typed address is always accepted.
 * Coordinates are returned only for a house-level or landmark match, never for a street, suburb or city centre.
 */
export async function resolveFlexibleAddress(
  query: string,
  lookup: (query: string) => Promise<FlexibleLookupHit | null>
): Promise<FlexibleAddressResult> {
  const typed = cleanPlaceText(query, 240);
  const fallback = splitZimbabweAddress(typed);
  let hit: FlexibleLookupHit | null = null;
  try {
    hit = await lookup(typed);
  } catch {
    hit = null;
  }
  if (!hit || hit.precision === "coarse") {
    return { accepted: true, matched: false, country: "ZW", formattedAddress: typed, ...fallback, latitude: null, longitude: null };
  }
  const point = hit.precision === "exact" || hit.precision === "landmark" ? realCoordinates(hit.latitude, hit.longitude) : null;
  return {
    accepted: true,
    matched: true,
    country: "ZW",
    formattedAddress: cleanPlaceText(hit.formattedAddress, 240) || typed,
    place: cleanPlaceText(hit.place),
    city: cleanPlaceText(hit.city, 80) || fallback.city,
    latitude: point?.lat ?? null,
    longitude: point?.lng ?? null
  };
}
