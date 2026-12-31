/**
 * Zimbabwean address rules for delivery requests.
 * Country and city or town are enough. Any written place name is accepted.
 * Coordinates are kept only when the caller supplies a real pair. Nothing here invents them.
 * A valid address says nothing about whether a Bigie is available.
 */
import { z } from "zod";
import { listSearchableCountries, normalizeCountryCode } from "./country.js";

export const PRIMARY_MARKET_COUNTRY = "ZW";

export const MANUAL_ADDRESS_COPY =
  "A city, town or village is enough. You and your Bigie can confirm the exact meeting place before collection.";

export function cleanPlaceText(value: unknown, max = 200): string {
  return typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max).trim() : "";
}

export function isZimbabwe(country: unknown): boolean {
  return typeof country === "string" && ["ZW", "ZIMBABWE"].includes(country.trim().toUpperCase());
}

/** Comparable city key. Ignores case, spacing, punctuation, and a trailing ", Zimbabwe". */
export function cityKey(value: unknown): string {
  return cleanPlaceText(value, 120)
    .toLowerCase()
    .replace(/[,\s]+(zimbabwe|zw)$/, "")
    .replace(/[.'’]/g, "")
    .replace(/[-_,]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function citiesMatch(left: unknown, right: unknown): boolean {
  const key = cityKey(left);
  return Boolean(key) && key === cityKey(right);
}

export function realCoordinates(lat: unknown, lng: unknown): { lat: number; lng: number } | null {
  if (typeof lat !== "number" || typeof lng !== "number") return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

const PROVINCE = /^(mashonaland|matabeleland|manicaland|midlands)\b|\b(province|district)$/i;

/**
 * Splits free text into a place and a city without a list of allowed towns.
 * "Near the clinic, Mvuma, Zimbabwe" gives place "Near the clinic" and city "Mvuma".
 * A single name is treated as the city, town or village.
 */
export function splitZimbabweAddress(text: unknown): { place: string; city: string } {
  const parts = cleanPlaceText(text, 240)
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part && !isZimbabwe(part) && !/^\d+$/.test(part));
  while (parts.length > 1 && PROVINCE.test(parts[parts.length - 1]!)) parts.pop();
  if (!parts.length) return { place: "", city: "" };
  const city = cleanPlaceText(parts[parts.length - 1]!.replace(/\s+zimbabwe$/i, ""), 80);
  return { place: cleanPlaceText(parts.slice(0, -1).join(", "), 200), city };
}

export type FlexiblePlace = {
  label: string;
  area: string | null;
  line: string | null;
  city: string;
  country: string;
  lat: number | null;
  lng: number | null;
};

/** Builds a request place from whatever the customer typed. Only country and city are required. */
export function flexiblePlace(input: {
  country?: string | null;
  city?: string | null;
  area?: string | null;
  line?: string | null;
  lat?: number | null;
  lng?: number | null;
}): { ok: true; place: FlexiblePlace } | { ok: false; message: string } {
  const country = normalizeCountryCode(input.country ?? PRIMARY_MARKET_COUNTRY);
  if (!country) return { ok: false, message: "Choose a country." };
  const city = cleanPlaceText(input.city, 80);
  if (city.length < 2) return { ok: false, message: "Enter the city, town or village." };
  const area = cleanPlaceText(input.area, 120);
  const line = cleanPlaceText(input.line, 200);
  const point = realCoordinates(input.lat, input.lng);
  return {
    ok: true,
    place: {
      label: area.length >= 2 ? area : city,
      area: area || null,
      line: line || null,
      city,
      country,
      lat: point?.lat ?? null,
      lng: point?.lng ?? null
    }
  };
}

const PRIORITY_COUNTRIES = ["ZW", "ZA", "GB", "BW", "ZM", "MZ", "US", "AE"];

/** Zimbabwe first, then common corridors. Every country stays searchable. */
export function searchCountriesZimbabweFirst(query: string, limit = 8): Array<{ code: string; name: string }> {
  const needle = query.trim().toLowerCase();
  const rank = (code: string) => {
    const index = PRIORITY_COUNTRIES.indexOf(code);
    return index < 0 ? PRIORITY_COUNTRIES.length : index;
  };
  const all = listSearchableCountries().sort((a, b) => rank(a.code) - rank(b.code));
  if (!needle) return all.slice(0, limit);
  const score = (item: { code: string; name: string }) => {
    const name = item.name.toLowerCase();
    if (item.code.toLowerCase() === needle || name === needle) return 0;
    return name.startsWith(needle) ? 1 : 2;
  };
  return all
    .filter((item) => item.name.toLowerCase().includes(needle) || item.code.toLowerCase().includes(needle))
    .sort((a, b) => score(a) - score(b))
    .slice(0, limit);
}

/** Exact country for typed text. Partial names such as "Zi" do not pick a country. */
export function countryFromTypedText(text: string): string | null {
  const needle = text.trim().toLowerCase();
  if (needle.length < 2) return null;
  const match = listSearchableCountries().find(
    (item) => item.name.toLowerCase() === needle || item.code.toLowerCase() === needle
  );
  return match?.code ?? null;
}

export const bigieLocationConfirmSchema = z
  .object({
    pickup: z.string().trim().min(2).max(200).optional(),
    delivery: z.string().trim().min(2).max(200).optional()
  })
  .strict();

export type BigieLocationConfirmInput = z.infer<typeof bigieLocationConfirmSchema>;

export const MANUAL_CHECKOUT_COPY =
  "We couldn't measure the distance to this address. DUTS will arrange your delivery and send you the delivery fee. You pay only after you confirm it.";

export const MANUAL_CHECKOUT_WAITING_COPY =
  "DUTS is arranging your delivery. We'll send you the delivery fee to confirm before you pay.";

const manualLine = z.object({
  productId: z.string().uuid(),
  quantity: z.number().int().min(1).max(99),
  flavorOptionId: z.string().uuid().nullable().optional(),
  flavorPreference: z.enum(["ANY", "SPECIFIC"]).nullable().optional(),
  variationId: z.string().uuid().nullable().optional()
});

/** Marketplace request for an address without reliable coordinates. Carries no fee and no payment. */
export const manualCheckoutSchema = z
  .object({
    address: z.string().trim().max(160).optional(),
    city: z.string().trim().min(2).max(80),
    country: z.literal("ZW"),
    contactPhone: z.string().trim().min(7).max(24).optional(),
    idempotencyKey: z.string().trim().min(8).max(80),
    lines: z.array(manualLine).min(1).max(40).optional(),
    items: z.array(z.object({ catalogProductId: z.string().uuid(), quantity: z.number().int().min(1).max(99) })).min(1).max(40).optional()
  })
  .strict()
  .refine((value) => Boolean(value.lines) !== Boolean(value.items), { message: "Send cart lines or catalog items." });
export type ManualCheckoutInput = z.infer<typeof manualCheckoutSchema>;

export const manualDeliveryActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("QUOTE"), deliveryFeeCents: z.number().int().min(1).max(100_000), merchantId: z.string().uuid().optional(), arrangement: z.string().trim().min(3).max(500) }).strict(),
  z.object({ action: z.literal("DISPATCH"), arrangement: z.string().trim().min(3).max(500) }).strict(),
  z.object({ action: z.literal("DELIVERED") }).strict(),
  z.object({ action: z.literal("CANCEL"), reason: z.string().trim().min(3).max(300) }).strict()
]);
export type ManualDeliveryAction = z.infer<typeof manualDeliveryActionSchema>;

export function manualAddressLabel(address: unknown, city: unknown): string {
  const place = cleanPlaceText(address, 160);
  const town = cleanPlaceText(city, 80);
  if (!place || cityKey(place) === cityKey(town)) return town;
  return cityKey(splitZimbabweAddress(place).city) === cityKey(town) ? place : `${place}, ${town}`;
}
