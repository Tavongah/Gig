import { Prisma } from "@prisma/client";
import {
  INTERNATIONAL_BOOKING_AVAILABLE,
  classifyBigieCountries,
  internationalCountryPair,
  normalizeCountryCode,
  normalizeCurrencyCode,
  zimbabweLinkedRoute
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

type Db = Prisma.TransactionClient | typeof prisma;

export type CountryMarketInput = {
  name?: string;
  marketplaceEnabled?: boolean;
  localBigieEnabled?: boolean;
  internationalParticipation?: boolean;
  currencies?: string[];
  defaultCurrency?: string;
  operational?: boolean;
};

export type InternationalRouteInput = {
  originCountry: string;
  destinationCountry: string;
  activated: boolean;
  operational: boolean;
  currencies: string[];
};

const UNAVAILABLE = "Local delivery is not available in this country yet.";

function presentMarket(row: {
  code: string;
  name: string;
  marketplaceEnabled: boolean;
  localBigieEnabled: boolean;
  internationalParticipation: boolean;
  currencies: string[];
  defaultCurrency: string;
  operational: boolean;
}) {
  return {
    ...row,
    bookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE
  };
}

function currencyList(values: string[]): string[] {
  const codes = values.map((value) => {
    const code = normalizeCurrencyCode(value);
    if (!code) throw new AppError("Enter a valid currency code.", 422, "VALIDATION_ERROR");
    return code;
  });
  return [...new Set(codes)];
}

/**
 * Browsing country wins for the Bigie board. When it is unset, the board stays Zimbabwe while Zimbabwe local delivery is on.
 * Profile country and coordinates are not used for the board, and an unset browsing country does not authorize shopping.
 */
function pointInsideZimbabwe(lat: number, lng: number): boolean {
  return lat <= -15.6 && lat >= -22.42 && lng >= 25.2 && lng <= 33.08;
}

export async function shoppingAccessFor(userId: string, db: Db = prisma) {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { browsingCountry: true, latitude: true, longitude: true }
  });
  const explicit = normalizeCountryCode(user?.browsingCountry);
  const lat = user?.latitude == null ? null : Number(user.latitude);
  const lng = user?.longitude == null ? null : Number(user.longitude);
  const gpsOutside =
    explicit == null &&
    lat != null &&
    lng != null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    !pointInsideZimbabwe(lat, lng);
  if (explicit === "ZW") {
    const market = await db.countryMarket.findUnique({ where: { code: "ZW" } });
    const available = Boolean(market?.operational && market.marketplaceEnabled);
    return {
      available,
      reason: available ? null : "MARKETPLACE_UNAVAILABLE",
      countryConfirmed: true,
      identifiedOutside: false,
      bigiePrimary: false,
      browsingCountry: "ZW",
      message: available ? null : "The marketplace is not available in this country."
    };
  }
  if (explicit) {
    return {
      available: false,
      reason: "MARKETPLACE_UNAVAILABLE",
      countryConfirmed: true,
      identifiedOutside: true,
      bigiePrimary: true,
      browsingCountry: explicit,
      message: "Shopping is not available outside Zimbabwe. You can still send a Zimbabwe delivery request."
    };
  }
  return {
    available: false,
    reason: "SHOPPING_COUNTRY_REQUIRED",
    countryConfirmed: false,
    identifiedOutside: gpsOutside,
    bigiePrimary: gpsOutside,
    browsingCountry: null,
    message: gpsOutside
      ? "Your saved location is outside Zimbabwe. Shopping stays closed. You can still send a Zimbabwe delivery request."
      : "Confirm Zimbabwe before shopping. An unset country does not open the marketplace."
  };
}

export async function assertAppShoppingAllowed(userId: string, db: Db = prisma): Promise<void> {
  const access = await shoppingAccessFor(userId, db);
  if (access.available) return;
  throw new AppError(access.message ?? "Shopping is not available.", 409, access.reason ?? "MARKETPLACE_UNAVAILABLE");
}
export async function boardCountryFor(userId: string, db: Db = prisma): Promise<string | null> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { browsingCountry: true }
  });
  const selected = normalizeCountryCode(user?.browsingCountry);
  if (selected) return selected;
  const home = await db.countryMarket.findUnique({ where: { code: "ZW" } });
  if (home?.operational && home.localBigieEnabled) return "ZW";
  return null;
}

export function localTaskMatchesBoard(
  task: { deliveryScope: string | null; locationCountry: string | null; destinationCountry: string | null },
  board: string
): boolean {
  if (task.deliveryScope === "INTERNATIONAL") return false;
  const pickup = normalizeCountryCode(task.locationCountry);
  if (!pickup || pickup !== board) return false;
  if (task.destinationCountry == null || task.destinationCountry === "") return true;
  const destination = normalizeCountryCode(task.destinationCountry);
  return destination === pickup;
}

export async function assertLocalDeliveryAvailable(country: string, db: Db = prisma): Promise<void> {
  const code = normalizeCountryCode(country);
  const market = code ? await db.countryMarket.findUnique({ where: { code } }) : null;
  if (!market?.operational || !market.localBigieEnabled) {
    throw new AppError(UNAVAILABLE, 409, "LOCAL_DELIVERY_UNAVAILABLE");
  }
}

/** Marketplace orders are Zimbabwe-scoped. There is no foreign marketplace create path. */
export async function assertMarketplaceAvailable(country: string, db: Db = prisma): Promise<void> {
  const code = normalizeCountryCode(country);
  const market = code ? await db.countryMarket.findUnique({ where: { code } }) : null;
  if (!market?.operational || !market.marketplaceEnabled) {
    throw new AppError("The marketplace is not available in this country.", 409, "MARKETPLACE_UNAVAILABLE");
  }
}

export async function bigieMarketView(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { browsingCountry: true, country: true, roles: true, defaultRole: true }
  });
  const boardCountry = await boardCountryFor(userId);
  const shopping = await shoppingAccessFor(userId);
  const markets = await prisma.countryMarket.findMany({ orderBy: { code: "asc" } });
  const market = boardCountry ? markets.find((row) => row.code === boardCountry) ?? null : null;
  const available = Boolean(market?.operational && market.localBigieEnabled);
  const profileCountry = normalizeCountryCode(user?.country);
  return {
    browsingCountry: normalizeCountryCode(user?.browsingCountry),
    boardCountry,
    profileCountry,
    suggestedCountry: profileCountry,
    suggestionOnly: true,
    gpsRequired: false,
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    shopping,
    roles: user?.roles ?? [],
    defaultRole: user?.defaultRole ?? null,
    markets: markets.map(presentMarket),
    local: {
      country: boardCountry,
      available,
      message: available ? null : UNAVAILABLE
    },
    serviceAvailability: {
      localSendAndDeliver: available,
      cashToAssignedBigie: available,
      buyAndDeliverRequests: await (await import("../bigie/commercial-activation.service.js")).buyAndDeliverIntakeOpen(),
      publishedTripPayment: false,
      internationalSendAndDeliver: INTERNATIONAL_BOOKING_AVAILABLE,
      internationalBuyAndDeliver: INTERNATIONAL_BOOKING_AVAILABLE,
      internationalPublishedTrips: INTERNATIONAL_BOOKING_AVAILABLE,
      electronicBigiePayment: true
    }
  };
}

export async function setBrowsingCountry(userId: string, country: string) {
  const code = normalizeCountryCode(country);
  if (!code) throw new AppError("Enter a valid two-letter country code.", 422, "VALIDATION_ERROR");
  await prisma.user.update({ where: { id: userId }, data: { browsingCountry: code } });
  return bigieMarketView(userId);
}

type RouteReadyRow = {
  activated: boolean;
  operational: boolean;
  currencies: string[];
  customsReady?: boolean;
  fundingProviderReady?: boolean;
  payoutProviderReady?: boolean;
  parcelPolicyReady?: boolean;
  supportReady?: boolean;
} | null;

function corridorUsdReady(origin: string, destination: string, route: RouteReadyRow): boolean {
  if (!internationalCountryPair(origin, destination)) return false;
  if (!route) return false;
  return Boolean(route.activated && route.operational && route.currencies.some((item) => item.toUpperCase() === "USD"));
}

export function paidInternationalRouteReady(route: RouteReadyRow): boolean {
  if (!route) return false;
  return Boolean(
    route.activated &&
      route.operational &&
      route.customsReady &&
      route.fundingProviderReady &&
      route.payoutProviderReady &&
      route.parcelPolicyReady &&
      route.supportReady
  );
}

async function countryApprovedForInternational(code: string, db: Db): Promise<boolean> {
  const market = await db.countryMarket.findUnique({ where: { code } });
  if (market) return true;
  const route = await db.internationalRoute.findFirst({
    where: { OR: [{ originCountry: code }, { destinationCountry: code }] },
    select: { id: true }
  });
  return Boolean(route);
}

export async function internationalRegistrationAllowed(origin: string, destination: string, db: Db = prisma): Promise<boolean> {
  const pickup = normalizeCountryCode(origin);
  const dropoff = normalizeCountryCode(destination);
  if (!pickup || !dropoff || !internationalCountryPair(pickup, dropoff)) return false;
  if (zimbabweLinkedRoute(pickup, dropoff)) return true;
  const [originOk, destinationOk] = await Promise.all([
    countryApprovedForInternational(pickup, db),
    countryApprovedForInternational(dropoff, db)
  ]);
  return originOk && destinationOk;
}

export async function assertInternationalRegistrationAllowed(origin: string, destination: string, db: Db = prisma): Promise<void> {
  if (!(await internationalRegistrationAllowed(origin, destination, db))) {
    throw new AppError("This country pair is not approved for trip registration or delivery requests yet.", 409, "INTERNATIONAL_BOOKING_UNAVAILABLE");
  }
}

/** Matching and fulfilment stay closed until the corridor is operational. Paid checkout needs the readiness flags as well. */
export async function assertApprovedInternationalCorridor(origin: string, destination: string, db: Db = prisma): Promise<void> {
  const pickup = normalizeCountryCode(origin);
  const dropoff = normalizeCountryCode(destination);
  if (!pickup || !dropoff || !internationalCountryPair(pickup, dropoff)) {
    throw new AppError("This country pair is not available yet. This route cannot be booked.", 409, "INTERNATIONAL_BOOKING_UNAVAILABLE");
  }
  const route = await db.internationalRoute.findUnique({
    where: { originCountry_destinationCountry: { originCountry: pickup, destinationCountry: dropoff } }
  });
  if (!corridorUsdReady(pickup, dropoff, route)) {
    throw new AppError("This route is not approved for booking yet.", 409, "CORRIDOR_NOT_APPROVED");
  }
}

export async function assertPaidInternationalFulfillmentReady(origin: string, destination: string, db: Db = prisma): Promise<void> {
  const pickup = normalizeCountryCode(origin);
  const dropoff = normalizeCountryCode(destination);
  if (!pickup || !dropoff || !internationalCountryPair(pickup, dropoff)) {
    throw new AppError("This country pair is not available yet. This route cannot be booked.", 409, "INTERNATIONAL_BOOKING_UNAVAILABLE");
  }
  const route = await db.internationalRoute.findUnique({
    where: { originCountry_destinationCountry: { originCountry: pickup, destinationCountry: dropoff } }
  });
  if (!paidInternationalRouteReady(route)) {
    throw new AppError(
      "This international delivery cannot be charged until customs, payment, payout, parcel, and support readiness are confirmed.",
      409,
      "PAID_FULFILLMENT_NOT_READY"
    );
  }
}

export async function internationalCorridorOperational(origin: string, destination: string, db: Db = prisma): Promise<boolean> {
  const pickup = normalizeCountryCode(origin);
  const dropoff = normalizeCountryCode(destination);
  if (!pickup || !dropoff || !internationalCountryPair(pickup, dropoff)) return false;
  const route = await db.internationalRoute.findUnique({
    where: { originCountry_destinationCountry: { originCountry: pickup, destinationCountry: dropoff } }
  });
  return corridorUsdReady(pickup, dropoff, route);
}

export async function assertZimbabweLinkedInternational(origin: string, destination: string): Promise<void> {
  await assertInternationalRegistrationAllowed(origin, destination);
}

/** Fulfilment stays closed until the corridor is operational and the customer is allowed to proceed. */
export async function internationalFulfilmentOpen(
  customerId: string,
  origin: string,
  destination: string,
  db: Db = prisma
): Promise<boolean> {
  if (!(await internationalCorridorOperational(origin, destination, db))) return false;
  const { internationalRequestAllowedFor } = await import("../bigie/international-checkout.service.js");
  return internationalRequestAllowedFor(customerId);
}

/** Corridor approval is not enough. Ordinary customers stay closed until public checkout is authorized. */
export async function assertInternationalDeliveryOpen(
  customerId: string,
  origin: string,
  destination: string,
  db: Db = prisma
): Promise<void> {
  await assertApprovedInternationalCorridor(origin, destination, db);
  const { internationalRequestAllowedFor } = await import("../bigie/international-checkout.service.js");
  if (!(await internationalRequestAllowedFor(customerId))) {
    throw new AppError("This international route is not available yet.", 409, "INTERNATIONAL_REQUEST_CLOSED");
  }
}

export async function describeInternationalRoute(origin: string, destination: string, customerId?: string) {
  const originCountry = normalizeCountryCode(origin);
  const destinationCountry = normalizeCountryCode(destination);
  if (!originCountry || !destinationCountry) {
    throw new AppError("Enter a valid origin and destination country.", 422, "VALIDATION_ERROR");
  }
  if (originCountry === destinationCountry) {
    throw new AppError("Same-country delivery is local, not an international route.", 400, "LOCAL_NOT_A_ROUTE");
  }
  const [forward, reverse] = await Promise.all([
    prisma.internationalRoute.findUnique({
      where: { originCountry_destinationCountry: { originCountry, destinationCountry } }
    }),
    prisma.internationalRoute.findUnique({
      where: { originCountry_destinationCountry: { originCountry: destinationCountry, destinationCountry: originCountry } }
    })
  ]);
  const corridorOpen = corridorUsdReady(originCountry, destinationCountry, forward);
  const intakeOpen = await internationalRegistrationAllowed(originCountry, destinationCountry);
  const paidReady = paidInternationalRouteReady(forward);
  const customerAllowed = Boolean(customerId && (await internationalRequestAllowedForCustomer(customerId)));
  return {
    originCountry,
    destinationCountry,
    directional: true,
    activated: forward?.activated ?? false,
    operational: forward?.operational ?? false,
    currencies: forward?.currencies ?? [],
    reverseActivated: reverse?.activated ?? false,
    reverseOperational: reverse?.operational ?? false,
    requestIntakeAvailable: intakeOpen,
    requestAvailable: Boolean(customerAllowed && corridorOpen && intakeOpen),
    awaitingAvailability: Boolean(intakeOpen && !(customerAllowed && corridorOpen)),
    bookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    liveBookingEnabled: INTERNATIONAL_BOOKING_AVAILABLE,
    paidBookingAvailable: paidReady,
    configured: Boolean(forward),
    readiness: {
      transportMethods: forward?.transportMethods ?? [],
      verificationRequired: forward?.verificationRequired ?? true,
      parcelPolicyReady: forward?.parcelPolicyReady ?? false,
      customsReady: forward?.customsReady ?? false,
      paymentProviderReady: forward?.fundingProviderReady ?? false,
      payoutProviderReady: forward?.payoutProviderReady ?? false,
      supportReady: forward?.supportReady ?? false
    },
    trips: [],
    message: intakeOpen
      ? paidReady
        ? "You can send this request now. Eligible Bigies can offer, and payment opens after you accept an offer and the final price is confirmed."
        : "You can send this request now. DUTS will help find a delivery option. You will not be charged until a delivery arrangement and final price are confirmed."
      : "This country pair is not approved for delivery requests yet."
  };
}

async function internationalRequestAllowedForCustomer(customerId: string): Promise<boolean> {
  const { internationalRequestAllowedFor } = await import("../bigie/international-checkout.service.js");
  return internationalRequestAllowedFor(customerId);
}

export function classifyStoredBigieTask(task: {
  locationCountry: string | null;
  destinationCountry: string | null;
  destinationLabel: string | null;
}) {
  return classifyBigieCountries({
    pickupCountry: task.locationCountry,
    destinationCountry: task.destinationCountry,
    hasDestination: Boolean(task.destinationLabel)
  });
}

export async function listCountryMarkets() {
  const rows = await prisma.countryMarket.findMany({ orderBy: { code: "asc" } });
  return {
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    countries: rows.map(presentMarket)
  };
}

export async function saveCountryMarket(codeInput: string, input: CountryMarketInput, actorId: string) {
  const code = normalizeCountryCode(codeInput);
  if (!code) throw new AppError("Enter a valid two-letter country code.", 422, "VALIDATION_ERROR");
  const existing = await prisma.countryMarket.findUnique({ where: { code } });
  const name = input.name?.trim() || existing?.name;
  if (!name) throw new AppError("Enter the country name.", 422, "VALIDATION_ERROR");
  const currencies = input.currencies ? currencyList(input.currencies) : existing?.currencies;
  const defaultCurrency = input.defaultCurrency
    ? normalizeCurrencyCode(input.defaultCurrency)
    : existing?.defaultCurrency ?? null;
  if (!currencies?.length || !defaultCurrency || !currencies.includes(defaultCurrency)) {
    throw new AppError("Choose a default currency from the supported list.", 422, "VALIDATION_ERROR");
  }
  const saved = await prisma.countryMarket.upsert({
    where: { code },
    create: {
      code,
      name,
      marketplaceEnabled: input.marketplaceEnabled ?? false,
      localBigieEnabled: input.localBigieEnabled ?? false,
      internationalParticipation: input.internationalParticipation ?? false,
      currencies,
      defaultCurrency,
      operational: input.operational ?? false
    },
    update: {
      name,
      ...(input.marketplaceEnabled !== undefined ? { marketplaceEnabled: input.marketplaceEnabled } : {}),
      ...(input.localBigieEnabled !== undefined ? { localBigieEnabled: input.localBigieEnabled } : {}),
      ...(input.internationalParticipation !== undefined
        ? { internationalParticipation: input.internationalParticipation }
        : {}),
      currencies,
      defaultCurrency,
      ...(input.operational !== undefined ? { operational: input.operational } : {})
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId,
      action: "COUNTRY_MARKET_UPSERT",
      entity: "CountryMarket",
      entityId: saved.code,
      metadata: {
        code: saved.code,
        marketplaceEnabled: saved.marketplaceEnabled,
        localBigieEnabled: saved.localBigieEnabled,
        internationalParticipation: saved.internationalParticipation,
        currencies: saved.currencies,
        defaultCurrency: saved.defaultCurrency,
        operational: saved.operational,
        bookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE
      }
    }
  });
  return { country: presentMarket(saved), internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE };
}

export async function listInternationalRoutes() {
  const rows = await prisma.internationalRoute.findMany({
    orderBy: [{ originCountry: "asc" }, { destinationCountry: "asc" }]
  });
  return {
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    routes: rows.map((row) => ({
      ...row,
      requestAvailable: Boolean(
        corridorUsdReady(row.originCountry, row.destinationCountry, row) &&
          internationalCountryPair(row.originCountry, row.destinationCountry)
      ),
      bookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE
    }))
  };
}

export async function saveInternationalRoute(input: InternationalRouteInput, actorId: string) {
  const originCountry = normalizeCountryCode(input.originCountry);
  const destinationCountry = normalizeCountryCode(input.destinationCountry);
  if (!originCountry || !destinationCountry) {
    throw new AppError("Enter a valid origin and destination country.", 422, "VALIDATION_ERROR");
  }
  if (originCountry === destinationCountry) {
    throw new AppError("An international route needs two different countries.", 422, "VALIDATION_ERROR");
  }
  if (!internationalCountryPair(originCountry, destinationCountry)) {
    throw new AppError("An international route needs two different countries.", 422, "INTERNATIONAL_BOOKING_UNAVAILABLE");
  }
  if (input.operational && !input.activated) {
    throw new AppError("A route cannot be operational before it is activated.", 422, "VALIDATION_ERROR");
  }
  const currencies = currencyList(input.currencies);
  if (input.operational && currencies.length === 0) {
    throw new AppError("An operational route needs at least one currency.", 422, "VALIDATION_ERROR");
  }
  const saved = await prisma.internationalRoute.upsert({
    where: { originCountry_destinationCountry: { originCountry, destinationCountry } },
    create: { originCountry, destinationCountry, activated: input.activated, operational: input.operational, currencies },
    update: { activated: input.activated, operational: input.operational, currencies }
  });
  await prisma.auditLog.create({
    data: {
      actorId,
      action: "INTERNATIONAL_ROUTE_UPSERT",
      entity: "InternationalRoute",
      entityId: saved.id,
      metadata: {
        originCountry,
        destinationCountry,
        activated: saved.activated,
        operational: saved.operational,
        currencies: saved.currencies,
        bookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE
      }
    }
  });
  return { route: { ...saved, bookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE } };
}
