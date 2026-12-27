/**
 * ISO country and currency checks, plus Bigie local/international classification.
 * Market availability lives in CountryMarket rows, not in this list.
 * Local, city-to-city, and international use this one task, offer, matching,
 * commission, and delivery lifecycle. Pickup and handover may each be a home
 * or a meeting point once both parties confirm it. A price or location change
 * needs the same mutual agreement. Any two different ISO countries can be
 * represented. Registration and demand intake stay separate from paid booking.
 * A paid route opens only when an administrator has approved that directional
 * corridor and its readiness flags. Other country pairs stay closed until then.
 * INTERNATIONAL_BOOKING_AVAILABLE stays false and controls card booking of a
 * published trip, not manual delivery requests.
 */

export const INTERNATIONAL_BOOKING_AVAILABLE = false;

/** One end is Zimbabwe. The other end is any different ISO country. */
export function zimbabweLinkedRoute(pickup: string, destination: string): boolean {
  return pickup !== destination && (pickup === "ZW" || destination === "ZW");
}

/** Any two different ISO countries. Approval lives in market and route settings. */
export function internationalCountryPair(pickup: string, destination: string): boolean {
  return Boolean(pickup && destination && pickup !== destination);
}

const ISO_COUNTRIES = new Set(
  `AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW`.split(
    " "
  )
);

const ISO_CURRENCIES = new Set(
  `AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BOV BRL BSD BTN BWP BYN BZD CAD CDF CHE CHF CHW CLF CLP CNY COP COU CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MXV MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SLL SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD USN UYI UYU UYW UZS VED VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG ZWL`.split(
    " "
  )
);

export const BIGIE_COUNTRY_NAMES: Record<string, string> = {
  ZW: "Zimbabwe",
  ZA: "South Africa",
  BW: "Botswana",
  ZM: "Zambia",
  MZ: "Mozambique",
  MW: "Malawi",
  GB: "United Kingdom",
  US: "United States",
  AU: "Australia",
  CA: "Canada",
  AE: "United Arab Emirates",
  CN: "China",
  NG: "Nigeria",
  KE: "Kenya",
  IN: "India",
  DE: "Germany",
  FR: "France",
  NL: "Netherlands",
  IE: "Ireland",
  NZ: "New Zealand",
  QA: "Qatar",
  SA: "Saudi Arabia"
};

export function countryDisplayName(code: string): string {
  const normalized = code.trim().toUpperCase();
  if (BIGIE_COUNTRY_NAMES[normalized]) return BIGIE_COUNTRY_NAMES[normalized];
  try {
    const named = new Intl.DisplayNames(["en"], { type: "region" }).of(normalized);
    if (named && named !== normalized) return named;
  } catch {
    // Older runtimes keep the ISO code when region names are unavailable.
  }
  return normalized;
}

export function listSearchableCountries(): Array<{ code: string; name: string }> {
  return [...ISO_COUNTRIES]
    .map((code) => ({ code, name: countryDisplayName(code) }))
    .sort((left, right) => left.name.localeCompare(right.name) || left.code.localeCompare(right.code));
}

export function normalizeCountryCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return ISO_COUNTRIES.has(code) ? code : null;
}

export function isIsoCountryCode(value: string): boolean {
  return ISO_COUNTRIES.has(value.trim().toUpperCase());
}

export function normalizeCurrencyCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return ISO_CURRENCIES.has(code) ? code : null;
}

export type BigieDeliveryScope = "LOCAL" | "INTERNATIONAL";

export type BigieScopeDecision =
  | { ok: true; scope: "LOCAL"; country: string }
  | { ok: true; scope: "INTERNATIONAL"; country: string; destinationCountry: string }
  | { ok: false; code: "COUNTRY_REQUIRED" | "INTERNATIONAL_BOOKING_UNAVAILABLE"; message: string; scope?: "INTERNATIONAL" };

/** Same country is local. Different countries are international. A client mode is not an input. */
export function classifyBigieCountries(input: {
  pickupCountry: unknown;
  destinationCountry?: unknown;
  hasDestination: boolean;
}): BigieScopeDecision {
  const pickup = normalizeCountryCode(input.pickupCountry);
  if (!pickup) {
    return {
      ok: false,
      code: "COUNTRY_REQUIRED",
      message: "Choose the pickup country before sending this delivery request."
    };
  }
  if (!input.hasDestination) return { ok: true, scope: "LOCAL", country: pickup };
  const destination = normalizeCountryCode(input.destinationCountry);
  if (!destination) {
    return {
      ok: false,
      code: "COUNTRY_REQUIRED",
      message: "Choose the delivery country. A missing country is not treated as Zimbabwe or the United States."
    };
  }
  if (pickup !== destination) {
    return { ok: true, scope: "INTERNATIONAL", country: pickup, destinationCountry: destination };
  }
  return { ok: true, scope: "LOCAL", country: pickup };
}
