/**
 * Published trips on the existing BigieTask lifecycle.
 *
 * Capacity is whole-trip, not per road segment. Weight and parcel count are
 * reserved only when a booking becomes ACCEPTED. PROPOSED and COUNTERED hold
 * nothing. ACCEPTED, COLLECTED, and COMPLETED keep the reservation, so a
 * delivered parcel cannot be sold again on the same trip. Cancellation,
 * rejection, or expiry before collection sets the reservation back to zero.
 * A collected parcel is not cancelled and its reservation stays.
 * Accept locks the trip row, then sums reservations, so two concurrent accepts
 * cannot oversell.
 *
 * settlementStatus UNPAID cannot be dispatched. PROVIDER_AUTHORIZED is set
 * only by a signed provider webhook whose amount and currency match the
 * agreed delivery amount. FIXTURE_AUTHORIZED remains a test marker and does
 * not make a parcel dispatchable. Completing a delivery does not mark the
 * booking financially settled. Delivery earnings are not paid out here.
 * A future payout uses an approved provider transfer after delivery, not an
 * internal balance. Unpaid accepted bookings expire at the earlier of
 * departure and 30 minutes after acceptance, and that expiry releases
 * capacity. A collected parcel is never expired.
 *
 * A Zimbabwe-linked journey can be registered and published. Customers still
 * cannot book a journey ID. They post a request, and the traveller offers
 * along that journey. Other country pairs stay closed. Card payment stays off.
 */
import { randomUUID } from "node:crypto";
import type { BigieParcelSize, BigieTransportMethod, Prisma } from "@prisma/client";
import {
  BIGIE_TRANSPORT_METHODS,
  INTERNATIONAL_BOOKING_AVAILABLE,
  classifyBigieCountries,
  zimbabweLinkedRoute,
  normalizeCountryCode,
  normalizeCurrencyCode,
  tripAskingPriceCents,
  type BigieTripBookingInput,
  type BigieTripDraftInput
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { assertApprovedInternationalCorridor, assertLocalDeliveryAvailable, assertZimbabweLinkedInternational } from "../country/country.service.js";
import {
  ROUTE_RESERVED,
  capacityMismatch,
  countryCode,
  covers,
  matchingStops,
  remainingCapacity,
  reservedGrams,
  routeMismatch,
  sameCity,
  type RouteTaskShape
} from "./route-match.js";
import { enqueueOutboxEvent, afterOutboxCommit } from "../notifications/outbox.service.js";
import { issueBigiePins } from "./bigie-pins.js";
import { confirmBigieDeliveryPin, confirmBigiePickupPin } from "./task-lifecycle.service.js";

const DEPARTURE_SKEW_MS = 2 * 60 * 1000;
const UNPAID_HOLD_MS = 30 * 60 * 1000;
const RESERVED = new Set(["ACCEPTED", "COLLECTED", "COMPLETED"]);
const SIZE_RANK: Record<BigieParcelSize, number> = { SMALL: 1, MEDIUM: 2, LARGE: 3, BULKY: 4 };
const ON_DEMAND_METHODS = new Set<string>(BIGIE_TRANSPORT_METHODS);
const UNAVAILABLE = "International Bigie booking is not available yet. This route cannot be booked.";

type DraftStop = {
  sequence: number;
  countryCode: string;
  city: string;
  arriveAt: Date | null;
  departAt: Date | null;
};

type Journey = {
  origin: string;
  destination: string;
  departure: Date;
  arrival: Date;
  currency: string;
  stops: DraftStop[];
};

type StopRow = { id: string; sequence: number; countryCode: string; city: string; arriveAt: Date | null; departAt: Date | null };

type CapacityTrip = {
  id: string;
  weightCapacityGrams: number;
  parcelCapacity: number | null;
};

const tripInclude = {
  stops: { orderBy: { sequence: "asc" as const } },
  traveller: { select: { id: true, fullName: true } },
  bookings: {
    select: {
      id: true,
      customerId: true,
      status: true,
      parcelDescription: true,
      parcelQuantity: true,
      weightGrams: true,
      parcelSize: true,
      category: true,
      fragile: true,
      reservedWeightGrams: true,
      reservedParcels: true,
      askingPriceCents: true,
      proposedPriceCents: true,
      counterPriceCents: true,
      agreedPriceCents: true,
      currency: true,
      settlementStatus: true,
      pickupStopId: true,
      dropoffStopId: true,
      taskId: true,
      customer: { select: { fullName: true } }
    }
  }
} satisfies Prisma.BigiePublishedTripInclude;

type TripRow = Prisma.BigiePublishedTripGetPayload<{ include: typeof tripInclude }>;

function parseInstant(value: string, label: string): Date {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new AppError(`${label} is not a valid time.`, 422, "INVALID_TIME");
  return parsed;
}

function publicHandover(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.replace(/\+?\d[\d\s\-()]{7,}\d/g, "[contact hidden]").slice(0, 280);
}

function weightBand(grams: number): "LIGHT" | "MEDIUM" | "HEAVY" {
  if (grams <= 5_000) return "LIGHT";
  if (grams <= 20_000) return "MEDIUM";
  return "HEAVY";
}

function isUnique(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002";
}

async function assertApprovedTraveller(tx: Prisma.TransactionClient, travellerId: string) {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT "status"::text AS "status"
    FROM "HelperProfile"
    WHERE "userId" = ${travellerId}
    FOR UPDATE
  `;
  const status = rows[0]?.status;
  if (status === "SUSPENDED") throw new AppError("This helper profile is suspended.", 403, "HELPER_SUSPENDED");
  if (status !== "APPROVED") {
    throw new AppError(
      "Helper approval is required before a traveller can accept a parcel. Apply through the existing helper application.",
      403,
      "HELPER_NOT_APPROVED"
    );
  }
  const { assertBigieWorkEligible } = await import("./identity.service.js");
  await assertBigieWorkEligible(travellerId);
}

async function expireUnpaidBookings(tx: Prisma.TransactionClient, tripId: string, departureAt: Date) {
  const now = Date.now();
  const rows = await tx.bigieTripBooking.findMany({
    where: { tripId, status: "ACCEPTED", settlementStatus: { notIn: ["PROVIDER_AUTHORIZED", ROUTE_RESERVED] } }
  });
  for (const row of rows) {
    const acceptedAt = row.acceptedAt ?? row.createdAt;
    const deadline = Math.min(acceptedAt.getTime() + UNPAID_HOLD_MS, departureAt.getTime());
    if (now < deadline) continue;
    if (row.taskId) {
      const task = await tx.bigieTask.findUnique({ where: { id: row.taskId }, select: { pickupConfirmedAt: true, status: true } });
      if (task?.pickupConfirmedAt || task?.status === "IN_PROGRESS") continue;
      await tx.bigieTask.updateMany({
        where: { id: row.taskId, status: "OFFER_ACCEPTED", pickupConfirmedAt: null },
        data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: "Unpaid booking expired" }
      });
    }
    await tx.bigieTripBooking.updateMany({
      where: { id: row.id, status: "ACCEPTED" },
      data: { status: "EXPIRED", reservedWeightGrams: 0, reservedParcels: 0 }
    });
  }
}

function validateJourney(input: BigieTripDraftInput): Journey {
  const origin = normalizeCountryCode(input.originCountryCode);
  const destination = normalizeCountryCode(input.destinationCountryCode);
  if (!origin || !destination) throw new AppError("Choose a valid origin and destination country.", 422, "COUNTRY_REQUIRED");
  const decision = classifyBigieCountries({
    pickupCountry: origin,
    destinationCountry: destination,
    hasDestination: true
  });
  if (!decision.ok) throw new AppError(decision.message, 409, decision.code);
  const departure = parseInstant(input.departureAt, "Departure");
  const arrival = parseInstant(input.arrivalAt, "Arrival");
  if (arrival.getTime() <= departure.getTime()) throw new AppError("Arrival must be after departure.", 422, "INVALID_TIME");
  if (departure.getTime() <= Date.now() - DEPARTURE_SKEW_MS) {
    throw new AppError("Departure must be in the future.", 422, "TRIP_DEPARTED");
  }
  const currency = normalizeCurrencyCode(input.currency);
  if (!currency) throw new AppError("Choose a valid currency.", 422, "CURRENCY_UNAVAILABLE");
  if (!ON_DEMAND_METHODS.has(input.transportMethod) && !["TRAIN", "AIR"].includes(input.transportMethod)) {
    throw new AppError("Choose a transport method.", 422, "TRANSPORT_UNAVAILABLE");
  }
  const stops = input.stops.map((stop, sequence) => {
    const country = normalizeCountryCode(stop.countryCode);
    if (!country) throw new AppError("Each stop needs a valid country.", 422, "STOP_COUNTRY");
    if (origin === destination && country !== origin) {
      throw new AppError("Each stop must stay in the trip country.", 422, "STOP_COUNTRY");
    }
    const arriveAt = stop.arriveAt ? parseInstant(stop.arriveAt, "Stop arrival") : null;
    const departAt = stop.departAt ? parseInstant(stop.departAt, "Stop departure") : null;
    if (arriveAt && departAt && departAt.getTime() < arriveAt.getTime()) {
      throw new AppError("A stop cannot depart before it arrives.", 422, "INVALID_TIME");
    }
    for (const instant of [arriveAt, departAt]) {
      if (instant && (instant.getTime() < departure.getTime() || instant.getTime() > arrival.getTime())) {
        throw new AppError("Stop times must sit between departure and arrival.", 422, "INVALID_TIME");
      }
    }
    return { sequence, countryCode: country, city: stop.city.trim(), arriveAt, departAt };
  });
  const first = stops[0];
  const last = stops[stops.length - 1];
  if (!first || !last || !sameCity(first.city, input.originCity) || first.countryCode !== origin) {
    throw new AppError("The first stop is the origin.", 422, "STOP_ORDER");
  }
  if (!sameCity(last.city, input.destinationCity) || last.countryCode !== destination) {
    throw new AppError("The last stop is the destination.", 422, "STOP_ORDER");
  }
  for (let index = 1; index < stops.length; index += 1) {
    const previous = stops[index - 1]!;
    const current = stops[index]!;
    const previousTime = previous.departAt ?? previous.arriveAt;
    const currentTime = current.arriveAt ?? current.departAt;
    if (previousTime && currentTime && currentTime.getTime() < previousTime.getTime()) {
      throw new AppError("Stops must be in travel order.", 422, "STOP_ORDER");
    }
  }
  return { origin, destination, departure, arrival, currency, stops };
}

async function assertCurrency(country: string, currency: string, destination = country) {
  if (country !== destination) {
    const market = await prisma.countryMarket.findUnique({ where: { code: country } });
    const allowed = new Set(["USD", ...(market?.currencies ?? []).map((item) => item.toUpperCase())]);
    if (!allowed.has(currency.toUpperCase())) {
      throw new AppError("That currency is not available for this country.", 422, "CURRENCY_UNAVAILABLE");
    }
    return;
  }
  await assertLocalDeliveryAvailable(country);
  const market = await prisma.countryMarket.findUnique({ where: { code: country } });
  const allowed = market?.currencies.some((item) => item.toUpperCase() === currency) ?? false;
  if (!allowed) throw new AppError("That currency is not available for this country.", 422, "CURRENCY_UNAVAILABLE");
}

function assertInternationalClosed(trip: { scope: string; originCountryCode: string; destinationCountryCode: string }) {
  if (trip.scope === "LOCAL" && trip.originCountryCode === trip.destinationCountryCode) return;
  if (!INTERNATIONAL_BOOKING_AVAILABLE || trip.scope !== "LOCAL") {
    throw new AppError(UNAVAILABLE, 409, "INTERNATIONAL_BOOKING_UNAVAILABLE");
  }
}

async function lockTrip(tx: Prisma.TransactionClient, tripId: string): Promise<void> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "BigiePublishedTrip" WHERE "id" = ${tripId} FOR UPDATE
  `;
  if (!rows[0]) throw new AppError("Trip not found.", 404, "NOT_FOUND");
}

async function reservedTotals(tx: Prisma.TransactionClient, tripId: string) {
  const rows = await tx.bigieTripBooking.aggregate({
    where: { tripId, status: { in: ["ACCEPTED", "COLLECTED", "COMPLETED"] } },
    _sum: { reservedWeightGrams: true, reservedParcels: true }
  });
  return {
    weight: rows._sum.reservedWeightGrams ?? 0,
    parcels: rows._sum.reservedParcels ?? 0
  };
}

async function assertCapacity(tx: Prisma.TransactionClient, trip: CapacityTrip, weightGrams: number, parcelQuantity: number) {
  const used = await reservedTotals(tx, trip.id);
  if (used.weight + weightGrams > trip.weightCapacityGrams || used.weight + weightGrams < 0) {
    throw new AppError("This trip does not have enough weight left.", 409, "CAPACITY_EXCEEDED");
  }
  if (trip.parcelCapacity != null && (used.parcels + parcelQuantity > trip.parcelCapacity || used.parcels + parcelQuantity < 0)) {
    throw new AppError("This trip does not have enough parcel space left.", 409, "CAPACITY_EXCEEDED");
  }
}

function remainingOf(trip: TripRow) {
  const usedWeight = trip.bookings.filter((booking) => RESERVED.has(booking.status)).reduce((sum, booking) => sum + booking.reservedWeightGrams, 0);
  const usedParcels = trip.bookings.filter((booking) => RESERVED.has(booking.status)).reduce((sum, booking) => sum + booking.reservedParcels, 0);
  return {
    remainingWeightGrams: Math.max(0, trip.weightCapacityGrams - usedWeight),
    remainingParcels: trip.parcelCapacity == null ? null : Math.max(0, trip.parcelCapacity - usedParcels)
  };
}

function presentStop(stop: StopRow) {
  return {
    id: stop.id,
    sequence: stop.sequence,
    countryCode: stop.countryCode,
    city: stop.city,
    arriveAt: stop.arriveAt,
    departAt: stop.departAt
  };
}

function presentPublic(trip: TripRow) {
  return {
    id: trip.id,
    scope: trip.scope,
    status: trip.status,
    originCountryCode: trip.originCountryCode,
    originCity: trip.originCity,
    destinationCountryCode: trip.destinationCountryCode,
    destinationCity: trip.destinationCity,
    originTimezone: trip.originTimezone,
    destinationTimezone: trip.destinationTimezone,
    departureAt: trip.departureAt,
    arrivalAt: trip.arrivalAt,
    transportMethod: trip.transportMethod,
    weightCapacityGrams: trip.weightCapacityGrams,
    parcelCapacity: trip.parcelCapacity,
    maxParcelSize: trip.maxParcelSize,
    acceptedCategories: trip.acceptedCategories,
    pricingModel: trip.pricingModel,
    askingPriceCents: trip.askingPriceCents,
    currency: trip.currency,
    handoverNotes: publicHandover(trip.handoverNotes),
    ...remainingOf(trip),
    stops: trip.stops.map(presentStop),
    traveller: { displayName: trip.traveller.fullName },
    bookingAvailable: trip.scope === "LOCAL" && trip.status === "PUBLISHED" && trip.originCountryCode === trip.destinationCountryCode
  };
}

function presentOwner(trip: TripRow) {
  return {
    ...presentPublic(trip),
    handoverNotes: trip.handoverNotes,
    description: trip.description,
    collectionConditions: trip.collectionConditions,
    cancellationNote: trip.cancellationNote,
    travellerId: trip.travellerId,
    bookings: trip.bookings.map((booking) => ({
      id: booking.id,
      status: booking.status,
      parcelDescription: booking.parcelDescription,
      parcelQuantity: booking.parcelQuantity,
      weightGrams: booking.weightGrams,
      parcelSize: booking.parcelSize,
      category: booking.category,
      reservedWeightGrams: booking.reservedWeightGrams,
      reservedParcels: booking.reservedParcels,
      askingPriceCents: booking.askingPriceCents,
      proposedPriceCents: booking.proposedPriceCents,
      counterPriceCents: booking.counterPriceCents,
      agreedPriceCents: booking.agreedPriceCents,
      currency: booking.currency,
      settlementStatus: booking.settlementStatus,
      dispatchReady: booking.settlementStatus === "PROVIDER_AUTHORIZED",
      pickupStopId: booking.pickupStopId,
      dropoffStopId: booking.dropoffStopId,
      taskId: booking.taskId,
      customer: { displayName: booking.customer.fullName }
    }))
  };
}

async function loadTrip(tripId: string): Promise<TripRow | null> {
  return prisma.bigiePublishedTrip.findUnique({ where: { id: tripId }, include: tripInclude });
}

async function presentBooking(bookingId: string, viewerId: string) {
  const booking = await prisma.bigieTripBooking.findUnique({
    where: { id: bookingId },
    include: {
      trip: { select: { id: true, travellerId: true, originCity: true, destinationCity: true, currency: true, status: true, scope: true } },
      pickupStop: { select: { id: true, city: true, countryCode: true, sequence: true } },
      dropoffStop: { select: { id: true, city: true, countryCode: true, sequence: true } }
    }
  });
  if (!booking || (booking.customerId !== viewerId && booking.trip.travellerId !== viewerId)) {
    throw new AppError("Booking not found.", 404, "NOT_FOUND");
  }
  if (booking.settlementStatus === ROUTE_RESERVED && booking.customerId === viewerId && booking.trip.travellerId !== viewerId) {
    throw new AppError("Booking not found.", 404, "NOT_FOUND");
  }
  const task = booking.taskId
    ? await prisma.bigieTask.findUnique({
        where: { id: booking.taskId },
        select: { id: true, status: true, pickupConfirmedAt: true, deliveryConfirmedAt: true, confirmedPriceCents: true, serviceability: true }
      })
    : null;
  const authorization = await prisma.bigieProviderAuthorization.findFirst({
    where: { bookingId, component: "DELIVERY", status: "AUTHORIZED", livemode: false }
  });
  const dispatchReady =
    process.env.NODE_ENV === "test" &&
    booking.settlementStatus === "PROVIDER_AUTHORIZED" &&
    authorization != null &&
    authorization.amountMinor === booking.agreedPriceCents &&
    authorization.currency.toLowerCase() === booking.currency.toLowerCase();
  return {
    id: booking.id,
    tripId: booking.tripId,
    status: booking.status,
    parcelDescription: booking.parcelDescription,
    parcelQuantity: booking.parcelQuantity,
    weightGrams: booking.weightGrams,
    parcelSize: booking.parcelSize,
    category: booking.category,
    fragile: booking.fragile,
    reservedWeightGrams: booking.reservedWeightGrams,
    reservedParcels: booking.reservedParcels,
    askingPriceCents: booking.askingPriceCents,
    proposedPriceCents: booking.proposedPriceCents,
    counterPriceCents: booking.counterPriceCents,
    agreedPriceCents: booking.agreedPriceCents,
    currency: booking.currency,
    settlementStatus: booking.settlementStatus,
    pickup: booking.pickupStop,
    dropoff: booking.dropoffStop,
    task,
    financiallySettled: false as const,
    dispatchReady
  };
}

function tripData(travellerId: string, input: BigieTripDraftInput, journey: Journey) {
  return {
    travellerId,
    status: "DRAFT" as const,
    scope: (journey.origin === journey.destination ? "LOCAL" : "INTERNATIONAL") as "LOCAL" | "INTERNATIONAL",
    originCountryCode: journey.origin,
    originCity: input.originCity.trim(),
    destinationCountryCode: journey.destination,
    destinationCity: input.destinationCity.trim(),
    originTimezone: input.originTimezone.trim(),
    destinationTimezone: input.destinationTimezone.trim(),
    departureAt: journey.departure,
    arrivalAt: journey.arrival,
    transportMethod: input.transportMethod,
    weightCapacityGrams: input.weightCapacityGrams,
    parcelCapacity: input.parcelCapacity ?? null,
    maxParcelSize: input.maxParcelSize,
    acceptedCategories: input.acceptedCategories,
    pricingModel: input.pricingModel,
    askingPriceCents: input.askingPriceCents,
    currency: journey.currency,
    handoverNotes: input.handoverNotes?.trim() || null,
    description: input.description?.trim() || null,
    collectionConditions: input.collectionConditions?.trim() || null
  };
}

async function createParcelTask(
  tx: Prisma.TransactionClient,
  input: {
    trip: { id: string; travellerId: string; transportMethod: string; currency: string; departureAt: Date; arrivalAt: Date; handoverNotes: string | null };
    bookingId: string;
    customerId: string;
    agreed: number;
    weightGrams: number;
    parcelQuantity: number;
    parcelSize: BigieParcelSize;
    category: string;
    fragile: boolean;
    description: string;
    pickup: StopRow;
    dropoff: StopRow;
  }
) {
  const taskId = randomUUID();
  const pins = issueBigiePins(taskId);
  const method = ON_DEMAND_METHODS.has(input.trip.transportMethod) ? (input.trip.transportMethod as BigieTransportMethod) : null;
  await tx.bigieTask.create({
    data: {
      id: taskId,
      customerId: input.customerId,
      status: "OFFER_ACCEPTED",
      category: "PICKUP",
      description: input.description,
      publicDescription: `${input.pickup.city} to ${input.dropoff.city}`,
      handoff: true,
      locationLabel: input.pickup.city,
      locationLine: input.pickup.city,
      locationCity: input.pickup.city,
      locationCountry: input.pickup.countryCode,
      destinationLabel: input.dropoff.city,
      destinationLine: input.dropoff.city,
      destinationCity: input.dropoff.city,
      destinationCountry: input.dropoff.countryCode,
      idempotencyKey: `trip-booking-${input.bookingId}`,
      customerOfferCents: input.agreed,
      confirmedPriceCents: input.agreed,
      acceptedHelperId: input.trip.travellerId,
      confirmedAt: new Date(),
      itemCategory: input.category,
      parcelSize: input.parcelSize,
      sizeDeclared: true,
      weightBand: weightBand(input.weightGrams),
      handlingNotes: publicHandover(input.trip.handoverNotes),
      preferredMethod: method,
      recommendTransport: false,
      acceptedTransportMethod: method,
      acceptedVehicleNote: `Published trip ${input.trip.transportMethod}`,
      goodsMovement: true,
      deliveryScope: "LOCAL",
      serviceability: "MANUAL",
      timingMode: "SCHEDULED",
      scheduledStart: input.trip.departureAt,
      scheduledEnd: input.trip.arrivalAt,
      parcelQuantity: input.parcelQuantity,
      fragile: input.fragile,
      pickupPin: pins.pickupHash,
      deliveryPin: pins.deliveryHash
    }
  });
  await tx.auditLog.create({
    data: {
      actorId: input.customerId,
      action: "bigie.trip.booking.accept",
      entity: "BigieTask",
      entityId: taskId,
      metadata: { taskId, tripId: input.trip.id, bookingId: input.bookingId, status: "OFFER_ACCEPTED" }
    }
  });
  return { taskId, secrets: { pickupPin: pins.pickupPin, deliveryPin: pins.deliveryPin } };
}

export async function createTrip(travellerId: string, input: BigieTripDraftInput) {
  const journey = validateJourney(input);
  await assertCurrency(journey.origin, journey.currency, journey.destination);
  if (journey.origin !== journey.destination) await assertZimbabweLinkedInternational(journey.origin, journey.destination);
  const trip = await prisma.bigiePublishedTrip.create({
    data: {
      ...tripData(travellerId, input, journey),
      stops: { create: journey.stops }
    },
    include: tripInclude
  });
  return { trip: presentOwner(trip) };
}

export async function updateTrip(travellerId: string, tripId: string, input: Partial<BigieTripDraftInput>) {
  const existing = await loadTrip(tripId);
  if (!existing || existing.travellerId !== travellerId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
  const noteKeys = new Set(["handoverNotes", "description", "collectionConditions"]);
  const material = Object.keys(input).filter((key) => !noteKeys.has(key));
  const commitments = existing.bookings.filter((booking) => !["REJECTED", "CANCELLED", "EXPIRED"].includes(booking.status));
  if (material.length > 0) {
    if (commitments.length > 0) throw new AppError("Accepted bookings require a cancellation. The trip was not changed.", 409, "TRIP_HAS_COMMITMENTS");
    if (existing.status !== "DRAFT") throw new AppError("Published trip details stay fixed. Cancel the trip to replace them.", 409, "TRIP_PUBLISHED");
  }
  if (existing.status === "CANCELLED" || existing.status === "COMPLETED") {
    throw new AppError("This trip can no longer be changed.", 409, "TRIP_NOT_BOOKABLE");
  }
  if (material.length === 0) {
    const trip = await prisma.bigiePublishedTrip.update({
      where: { id: tripId },
      data: {
        ...(input.handoverNotes !== undefined ? { handoverNotes: input.handoverNotes?.trim() || null } : {}),
        ...(input.description !== undefined ? { description: input.description?.trim() || null } : {}),
        ...(input.collectionConditions !== undefined ? { collectionConditions: input.collectionConditions?.trim() || null } : {})
      },
      include: tripInclude
    });
    return { trip: presentOwner(trip) };
  }
  const merged: BigieTripDraftInput = {
    originCountryCode: input.originCountryCode ?? existing.originCountryCode,
    originCity: input.originCity ?? existing.originCity,
    destinationCountryCode: input.destinationCountryCode ?? existing.destinationCountryCode,
    destinationCity: input.destinationCity ?? existing.destinationCity,
    originTimezone: input.originTimezone ?? existing.originTimezone,
    destinationTimezone: input.destinationTimezone ?? existing.destinationTimezone,
    departureAt: input.departureAt ?? existing.departureAt.toISOString(),
    arrivalAt: input.arrivalAt ?? existing.arrivalAt.toISOString(),
    transportMethod: (input.transportMethod ?? existing.transportMethod) as BigieTripDraftInput["transportMethod"],
    weightCapacityGrams: input.weightCapacityGrams ?? existing.weightCapacityGrams,
    parcelCapacity: input.parcelCapacity === undefined ? existing.parcelCapacity : input.parcelCapacity,
    maxParcelSize: input.maxParcelSize ?? existing.maxParcelSize,
    acceptedCategories: input.acceptedCategories ?? (existing.acceptedCategories as BigieTripDraftInput["acceptedCategories"]),
    pricingModel: input.pricingModel ?? existing.pricingModel,
    askingPriceCents: input.askingPriceCents ?? existing.askingPriceCents,
    currency: input.currency ?? existing.currency,
    handoverNotes: input.handoverNotes ?? existing.handoverNotes ?? undefined,
    description: input.description ?? existing.description ?? undefined,
    collectionConditions: input.collectionConditions ?? existing.collectionConditions ?? undefined,
    stops:
      input.stops ??
      existing.stops.map((stop) => ({
        countryCode: stop.countryCode,
        city: stop.city,
        ...(stop.arriveAt ? { arriveAt: stop.arriveAt.toISOString() } : {}),
        ...(stop.departAt ? { departAt: stop.departAt.toISOString() } : {})
      }))
  };
  const journey = validateJourney(merged);
  await assertCurrency(journey.origin, journey.currency, journey.destination);
  if (journey.origin !== journey.destination) await assertZimbabweLinkedInternational(journey.origin, journey.destination);
  const trip = await prisma.$transaction(async (tx) => {
    await tx.bigieTripStop.deleteMany({ where: { tripId } });
    return tx.bigiePublishedTrip.update({
      where: { id: tripId },
      data: { ...tripData(travellerId, merged, journey), stops: { create: journey.stops } },
      include: tripInclude
    });
  });
  return { trip: presentOwner(trip) };
}

export async function publishTrip(travellerId: string, tripId: string) {
  const existing = await loadTrip(tripId);
  if (!existing || existing.travellerId !== travellerId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
  if (existing.scope !== "INTERNATIONAL") assertInternationalClosed(existing);
  if (existing.originCountryCode !== existing.destinationCountryCode) {
    const { assertInternationalRegistrationAllowed } = await import("../country/country.service.js");
    await assertInternationalRegistrationAllowed(existing.originCountryCode, existing.destinationCountryCode);
    const { assertInternationalWork } = await import("./identity.service.js");
    await assertInternationalWork(travellerId, existing);
  }
  const { assertBigieWorkEligible } = await import("./identity.service.js");
  await assertBigieWorkEligible(travellerId);
  if (existing.status === "PUBLISHED") return { trip: presentOwner(existing) };
  if (existing.status !== "DRAFT") throw new AppError("This trip cannot be published.", 409, "TRIP_NOT_BOOKABLE");
  if (existing.departureAt.getTime() <= Date.now() - DEPARTURE_SKEW_MS) {
    throw new AppError("Departure must be in the future.", 422, "TRIP_DEPARTED");
  }
  if (existing.arrivalAt.getTime() <= existing.departureAt.getTime()) {
    throw new AppError("Arrival must be after departure.", 422, "INVALID_TIME");
  }
  await assertCurrency(existing.originCountryCode, existing.currency, existing.destinationCountryCode);
  const trip = await prisma.bigiePublishedTrip.update({
    where: { id: tripId },
    data: { status: "PUBLISHED", publishedAt: new Date() },
    include: tripInclude
  });
  await prisma.auditLog.create({
    data: { actorId: travellerId, action: "bigie.trip.publish", entity: "BigiePublishedTrip", entityId: tripId, metadata: { status: "PUBLISHED" } }
  });
  return { trip: presentOwner(trip) };
}

export async function getTrip(viewerId: string, tripId: string) {
  const trip = await loadTrip(tripId);
  if (!trip || trip.travellerId !== viewerId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
  return { trip: presentOwner(trip) };
}

export async function listOwnTrips(travellerId: string) {
  const trips = await prisma.bigiePublishedTrip.findMany({
    where: { travellerId },
    include: tripInclude,
    orderBy: { departureAt: "desc" }
  });
  return { trips: trips.map(presentOwner) };
}

export async function listOwnBookings(customerId: string) {
  const rows = await prisma.bigieTripBooking.findMany({
    where: { customerId, settlementStatus: { not: ROUTE_RESERVED } },
    orderBy: { createdAt: "desc" },
    select: { id: true }
  });
  const bookings = [];
  for (const row of rows) bookings.push(await presentBooking(row.id, customerId));
  return { bookings };
}

/** Returns an existing booking for this customer. Never creates one and never describes the trip. */
export async function replayOwnTripBooking(customerId: string, tripId: string, idempotencyKey: string) {
  if (!idempotencyKey.trim()) return null;
  const booking = await prisma.bigieTripBooking.findUnique({
    where: { tripId_idempotencyKey: { tripId, idempotencyKey } }
  });
  if (!booking || booking.customerId !== customerId || booking.settlementStatus === ROUTE_RESERVED) return null;
  return { booking: await presentBooking(booking.id, customerId), secrets: null, created: false as const };
}

function taskForRoute(task: RouteTaskShape): RouteTaskShape {
  return {
    ...task,
    locationCountry: countryCode(task.locationCountry) || null,
    destinationCountry: countryCode(task.destinationCountry) || null
  };
}

/** Holds journey capacity for an accepted cash delivery. Does not create a second price snapshot. */
export async function reserveAcceptedRoute(
  tx: Prisma.TransactionClient,
  input: {
    tripId: string;
    helperId: string;
    customerId: string;
    taskId: string;
    offerId: string;
    agreedCents: number;
    currency: string;
    transportMethod: string;
    task: RouteTaskShape & { fragile: boolean | null; publicDescription: string | null; description: string | null };
  }
) {
  await lockTrip(tx, input.tripId);
  const trip = await tx.bigiePublishedTrip.findUnique({
    where: { id: input.tripId },
    include: { stops: true, bookings: { select: { status: true, reservedWeightGrams: true, reservedParcels: true } } }
  });
  if (!trip || trip.travellerId !== input.helperId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
  const activeTasks = await tx.bigieTask.findMany({
    where: {
      acceptedHelperId: input.helperId,
      id: { not: input.taskId },
      status: { in: ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"] }
    },
    select: { id: true }
  });
  const other = activeTasks.length
    ? await tx.bigieTripBooking.findFirst({
        where: {
          taskId: { in: activeTasks.map((task) => task.id) },
          status: { in: ["ACCEPTED", "COLLECTED"] },
          settlementStatus: ROUTE_RESERVED,
          tripId: { not: input.tripId }
        },
        select: { id: true }
      })
    : null;
  if (other) throw new AppError("That Bigie already has a delivery on another journey.", 409, "SCHEDULE_CONFLICT");
  const reason = routeMismatch(trip, taskForRoute(input.task), [input.transportMethod]);
  if (reason) throw new AppError("This request is not on that journey.", 409, reason);
  const quantity = input.task.parcelQuantity ?? 1;
  const grams = reservedGrams(input.task.weightBand, quantity);
  if (grams == null) throw new AppError("This request is not on that journey.", 409, "PARCEL_NOT_ELIGIBLE");
  const left = remainingCapacity(trip, trip.bookings);
  const full = capacityMismatch(left, grams, quantity);
  if (full) throw new AppError("This trip does not have enough capacity left.", 409, full);
  const stops = matchingStops(
    trip.stops,
    countryCode(input.task.locationCountry),
    input.task.locationCity?.trim() ?? "",
    countryCode(input.task.destinationCountry),
    input.task.destinationCity?.trim() ?? ""
  );
  if (!stops?.pickup.id || !stops.dropoff.id) throw new AppError("This request is not on that journey.", 409, "ROUTE_ORDER");
  if (trip.currency.toLowerCase() !== input.currency.toLowerCase()) {
    throw new AppError("This request is not on that journey.", 409, "CURRENCY_UNAVAILABLE");
  }
  const description = (input.task.publicDescription ?? input.task.description ?? "Delivery request").trim().slice(0, 280);
  await tx.bigieTripBooking.create({
    data: {
      tripId: trip.id,
      customerId: input.customerId,
      pickupStopId: stops.pickup.id,
      dropoffStopId: stops.dropoff.id,
      taskId: input.taskId,
      status: "ACCEPTED",
      parcelDescription: description || "Delivery request",
      parcelQuantity: quantity,
      weightGrams: grams,
      parcelSize: input.task.parcelSize as BigieParcelSize,
      category: input.task.itemCategory ?? "PACKAGE",
      fragile: input.task.fragile ?? false,
      reservedWeightGrams: grams,
      reservedParcels: quantity,
      askingPriceCents: input.agreedCents,
      proposedPriceCents: input.agreedCents,
      agreedPriceCents: input.agreedCents,
      currency: trip.currency,
      idempotencyKey: `route-offer-${input.offerId}`,
      settlementStatus: ROUTE_RESERVED,
      acceptedAt: new Date()
    }
  });
}

export type TripSearchInput = {
  originCountry: string;
  originCity: string;
  destinationCountry: string;
  destinationCity: string;
  from?: Date | null;
  to?: Date | null;
  weightGrams?: number | null;
  parcelQuantity?: number | null;
  parcelSize?: BigieParcelSize | null;
  transportMethod?: string | null;
};

/** Kept for a later private matcher. The customer search route does not call this. */
export async function searchTrips(input: TripSearchInput) {
  const origin = normalizeCountryCode(input.originCountry);
  const destination = normalizeCountryCode(input.destinationCountry);
  if (!origin || !destination || !input.originCity.trim() || !input.destinationCity.trim()) {
    throw new AppError("Choose an origin and destination.", 422, "COUNTRY_REQUIRED");
  }
  if (origin !== destination) {
    const { internationalRegistrationAllowed } = await import("../country/country.service.js");
    if (!(await internationalRegistrationAllowed(origin, destination))) {
      return { scope: "INTERNATIONAL" as const, bookingAvailable: false, internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE, trips: [] };
    }
    const trips = await prisma.bigiePublishedTrip.findMany({
      where: {
        status: "PUBLISHED",
        scope: "INTERNATIONAL",
        originCountryCode: origin,
        destinationCountryCode: destination,
        departureAt: {
          gt: new Date(),
          ...(input.from ? { gte: input.from } : {}),
          ...(input.to ? { lte: input.to } : {})
        }
      },
      include: tripInclude,
      orderBy: { departureAt: "asc" },
      take: 50
    });
    const quantity = input.parcelQuantity ?? 1;
    const visible = trips.filter((trip) => {
      if (!covers(trip.stops, origin, input.originCity, destination, input.destinationCity)) return false;
      if (input.transportMethod && trip.transportMethod !== input.transportMethod) return false;
      if (input.parcelSize && SIZE_RANK[input.parcelSize] > SIZE_RANK[trip.maxParcelSize]) return false;
      const left = remainingOf(trip);
      if (input.weightGrams != null && left.remainingWeightGrams < input.weightGrams) return false;
      if (left.remainingParcels != null && left.remainingParcels < quantity) return false;
      return true;
    });
    return {
      scope: "INTERNATIONAL" as const,
      bookingAvailable: false,
      internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
      trips: visible.map(presentPublic)
    };
  }
  const market = await prisma.countryMarket.findUnique({ where: { code: origin } });
  if (!market?.operational || !market.localBigieEnabled) {
    return { scope: "LOCAL" as const, bookingAvailable: false, internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE, trips: [] };
  }
  const trips = await prisma.bigiePublishedTrip.findMany({
    where: {
      status: "PUBLISHED",
      scope: "LOCAL",
      originCountryCode: origin,
      destinationCountryCode: destination,
      departureAt: {
        gt: new Date(),
        ...(input.from ? { gte: input.from } : {}),
        ...(input.to ? { lte: input.to } : {})
      }
    },
    include: tripInclude,
    orderBy: { departureAt: "asc" },
    take: 50
  });
  const quantity = input.parcelQuantity ?? 1;
  const visible = trips.filter((trip) => {
    if (!covers(trip.stops, origin, input.originCity, destination, input.destinationCity)) return false;
    if (input.transportMethod && trip.transportMethod !== input.transportMethod) return false;
    if (input.parcelSize && SIZE_RANK[input.parcelSize] > SIZE_RANK[trip.maxParcelSize]) return false;
    const left = remainingOf(trip);
    if (input.weightGrams != null && left.remainingWeightGrams < input.weightGrams) return false;
    if (left.remainingParcels != null && left.remainingParcels < quantity) return false;
    return true;
  });
  return {
    scope: "LOCAL" as const,
    bookingAvailable: true,
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    trips: visible.map(presentPublic)
  };
}

async function releaseBooking(tx: Prisma.TransactionClient, bookingId: string, actorId: string) {
  const booking = await tx.bigieTripBooking.findUnique({ where: { id: bookingId } });
  if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");
  const task = booking.taskId
    ? await tx.bigieTask.findUnique({ where: { id: booking.taskId }, select: { pickupConfirmedAt: true, status: true } })
    : null;
  if (booking.status === "COLLECTED" || booking.status === "COMPLETED" || task?.pickupConfirmedAt) {
    throw new AppError("A collected parcel stays on this trip.", 409, "PARCEL_ALREADY_COLLECTED");
  }
  if (booking.status === "CANCELLED" || booking.status === "REJECTED" || booking.status === "EXPIRED") return booking;
  if (booking.taskId) {
    await tx.bigieTask.updateMany({
      where: { id: booking.taskId, status: "OFFER_ACCEPTED", pickupConfirmedAt: null },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: "Trip booking cancelled", cancelledByUserId: actorId }
    });
  }
  await tx.bigieTripBooking.update({
    where: { id: bookingId },
    data: { status: "CANCELLED", reservedWeightGrams: 0, reservedParcels: 0 }
  });
  return booking;
}

export async function bookTrip(customerId: string, tripId: string, input: BigieTripBookingInput) {
  try {
    const created = await prisma.$transaction(
      async (tx) => {
        await lockTrip(tx, tripId);
        const trip = await tx.bigiePublishedTrip.findUnique({ where: { id: tripId }, include: tripInclude });
        if (!trip) throw new AppError("Trip not found.", 404, "NOT_FOUND");
        await expireUnpaidBookings(tx, tripId, trip.departureAt);
        assertInternationalClosed(trip);
        if (trip.status !== "PUBLISHED" || trip.departureAt.getTime() <= Date.now()) {
          await tx.bigieTripBooking.updateMany({
            where: { tripId, status: { in: ["PROPOSED", "COUNTERED"] } },
            data: { status: "EXPIRED" }
          });
          throw new AppError("This trip is not accepting bookings.", 409, trip.departureAt.getTime() <= Date.now() ? "TRIP_DEPARTED" : "TRIP_NOT_BOOKABLE");
        }
        if (trip.travellerId === customerId) throw new AppError("You cannot book your own trip.", 409, "TRIP_SELF_BOOKING");
        const replay = await tx.bigieTripBooking.findUnique({
          where: { tripId_idempotencyKey: { tripId, idempotencyKey: input.idempotencyKey } }
        });
        if (replay) {
          if (replay.customerId !== customerId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
          return { bookingId: replay.id, secrets: null as { pickupPin: string; deliveryPin: string } | null, created: false };
        }
        const pickup = trip.stops.find((stop) => stop.id === input.pickupStopId);
        const dropoff = trip.stops.find((stop) => stop.id === input.dropoffStopId);
        if (!pickup || !dropoff || pickup.sequence >= dropoff.sequence) {
          throw new AppError("Pickup must be before the destination on this trip.", 422, "STOP_ORDER");
        }
        if (!trip.acceptedCategories.includes(input.category)) {
          throw new AppError("This trip does not carry that parcel category.", 422, "PARCEL_NOT_ELIGIBLE");
        }
        if (SIZE_RANK[input.parcelSize] > SIZE_RANK[trip.maxParcelSize]) {
          throw new AppError("This parcel is larger than the trip allows.", 422, "PARCEL_NOT_ELIGIBLE");
        }
        const asking = tripAskingPriceCents({
          pricingModel: trip.pricingModel,
          askingPriceCents: trip.askingPriceCents,
          weightGrams: input.weightGrams,
          parcelQuantity: input.parcelQuantity
        });
        if (!Number.isSafeInteger(asking) || asking < 1) throw new AppError("This parcel is below the trip price unit.", 422, "PRICE_UNAVAILABLE");
        const proposed = input.proposedPriceCents ?? asking;
        if (proposed > asking) throw new AppError("An offer cannot be above the asking price.", 422, "PRICE_ABOVE_ASKING");
        const acceptNow = proposed === asking;
        if (acceptNow) {
          await assertApprovedTraveller(tx, trip.travellerId);
          await assertCapacity(tx, trip, input.weightGrams, input.parcelQuantity);
        }
        const bookingId = randomUUID();
        let taskId: string | null = null;
        let secrets: { pickupPin: string; deliveryPin: string } | null = null;
        if (acceptNow) {
          const issued = await createParcelTask(tx, {
            trip,
            bookingId,
            customerId,
            agreed: proposed,
            weightGrams: input.weightGrams,
            parcelQuantity: input.parcelQuantity,
            parcelSize: input.parcelSize,
            category: input.category,
            fragile: input.fragile ?? false,
            description: input.parcelDescription.trim(),
            pickup,
            dropoff
          });
          taskId = issued.taskId;
          secrets = issued.secrets;
        }
        await tx.bigieTripBooking.create({
          data: {
            id: bookingId,
            tripId,
            customerId,
            pickupStopId: pickup.id,
            dropoffStopId: dropoff.id,
            taskId,
            status: acceptNow ? "ACCEPTED" : "PROPOSED",
            parcelDescription: input.parcelDescription.trim(),
            parcelQuantity: input.parcelQuantity,
            weightGrams: input.weightGrams,
            parcelSize: input.parcelSize,
            category: input.category,
            fragile: input.fragile ?? false,
            reservedWeightGrams: acceptNow ? input.weightGrams : 0,
            reservedParcels: acceptNow ? input.parcelQuantity : 0,
            askingPriceCents: asking,
            proposedPriceCents: proposed,
            agreedPriceCents: acceptNow ? proposed : null,
            currency: trip.currency,
            idempotencyKey: input.idempotencyKey,
            settlementStatus: "UNPAID",
            acceptedAt: acceptNow ? new Date() : null
          }
        });
        if (acceptNow) {
          const { recordAgreedSnapshot } = await import("./finance.service.js");
          await recordAgreedSnapshot(tx, {
            service: trip.scope === "INTERNATIONAL" ? "INTERNATIONAL_PUBLISHED_TRIP" : "DOMESTIC_PUBLISHED_TRIP",
            customerId,
            helperId: trip.travellerId,
            currency: trip.currency,
            agreedServiceMinor: proposed,
            taskId,
            bookingId,
            countryCode: trip.originCountryCode,
            originCountryCode: trip.originCountryCode,
            destinationCountryCode: trip.destinationCountryCode
          });
        }
        return { bookingId, secrets, created: true };
      },
      { timeout: 15000 }
    );
    return { booking: await presentBooking(created.bookingId, customerId), secrets: created.secrets, created: created.created };
  } catch (error) {
    if (!isUnique(error)) throw error;
    const replay = await prisma.bigieTripBooking.findUnique({
      where: { tripId_idempotencyKey: { tripId, idempotencyKey: input.idempotencyKey } }
    });
    if (!replay || replay.customerId !== customerId) throw error;
    return { booking: await presentBooking(replay.id, customerId), secrets: null, created: false };
  }
}

export async function acceptTripBooking(actorId: string, bookingId: string) {
  const accepted = await prisma.$transaction(
    async (tx) => {
      const found = await tx.bigieTripBooking.findUnique({ where: { id: bookingId } });
      if (!found) throw new AppError("Booking not found.", 404, "NOT_FOUND");
      await lockTrip(tx, found.tripId);
      const current = await tx.bigieTripBooking.findUnique({ where: { id: bookingId } });
      const trip = await tx.bigiePublishedTrip.findUnique({ where: { id: found.tripId }, include: tripInclude });
      if (!current || !trip) throw new AppError("Booking not found.", 404, "NOT_FOUND");
      await expireUnpaidBookings(tx, trip.id, trip.departureAt);
      const isCustomer = current.customerId === actorId;
      const isTraveller = trip.travellerId === actorId;
      if (!isCustomer && !isTraveller) throw new AppError("Booking not found.", 404, "NOT_FOUND");
      if (current.status === "ACCEPTED" || current.status === "COLLECTED" || current.status === "COMPLETED") {
        return { bookingId: current.id, secrets: null as { pickupPin: string; deliveryPin: string } | null, viewerId: current.customerId };
      }
      assertInternationalClosed(trip);
      if (trip.status !== "PUBLISHED" || trip.departureAt.getTime() <= Date.now()) {
        throw new AppError("This trip is not accepting bookings.", 409, "TRIP_NOT_BOOKABLE");
      }
      const agreed = isTraveller && current.status === "PROPOSED" ? current.proposedPriceCents : isCustomer && current.status === "COUNTERED" ? current.counterPriceCents : null;
      if (agreed == null) throw new AppError("That action doesn't match this booking.", 409, "INVALID_STATUS_TRANSITION");
      if (current.agreedPriceCents != null && current.agreedPriceCents !== agreed) {
        throw new AppError("The agreed price cannot change.", 409, "PRICE_LOCKED");
      }
      await assertApprovedTraveller(tx, trip.travellerId);
      await assertCapacity(tx, trip, current.weightGrams, current.parcelQuantity);
      const pickup = trip.stops.find((stop) => stop.id === current.pickupStopId);
      const dropoff = trip.stops.find((stop) => stop.id === current.dropoffStopId);
      if (!pickup || !dropoff) throw new AppError("Booking not found.", 404, "NOT_FOUND");
      const issued = await createParcelTask(tx, {
        trip,
        bookingId: current.id,
        customerId: current.customerId,
        agreed,
        weightGrams: current.weightGrams,
        parcelQuantity: current.parcelQuantity,
        parcelSize: current.parcelSize,
        category: current.category,
        fragile: current.fragile,
        description: current.parcelDescription,
        pickup,
        dropoff
      });
      const moved = await tx.bigieTripBooking.updateMany({
        where: { id: current.id, status: { in: ["PROPOSED", "COUNTERED"] }, agreedPriceCents: null, taskId: null },
        data: {
          status: "ACCEPTED",
          agreedPriceCents: agreed,
          reservedWeightGrams: current.weightGrams,
          reservedParcels: current.parcelQuantity,
          taskId: issued.taskId,
          acceptedAt: new Date()
        }
      });
      if (moved.count !== 1) throw new AppError("That booking was already accepted.", 409, "DUPLICATE_BOOKING");
      const { recordAgreedSnapshot } = await import("./finance.service.js");
      await recordAgreedSnapshot(tx, {
        service: trip.scope === "INTERNATIONAL" ? "INTERNATIONAL_PUBLISHED_TRIP" : "DOMESTIC_PUBLISHED_TRIP",
        customerId: current.customerId,
        helperId: trip.travellerId,
        currency: trip.currency,
        agreedServiceMinor: agreed,
        taskId: issued.taskId,
        bookingId: current.id,
        countryCode: trip.originCountryCode,
        originCountryCode: trip.originCountryCode,
        destinationCountryCode: trip.destinationCountryCode
      });
      return { bookingId: current.id, secrets: isCustomer ? issued.secrets : null, viewerId: actorId };
    },
    { timeout: 15000 }
  );
  return { booking: await presentBooking(accepted.bookingId, accepted.viewerId), secrets: accepted.secrets };
}

export async function counterTripBooking(travellerId: string, bookingId: string, counterPriceCents: number) {
  const booking = await prisma.bigieTripBooking.findUnique({ where: { id: bookingId }, include: { trip: true } });
  if (!booking || booking.trip.travellerId !== travellerId) throw new AppError("Booking not found.", 404, "NOT_FOUND");
  if (booking.status !== "PROPOSED" || booking.proposedPriceCents == null) {
    throw new AppError("That action doesn't match this booking.", 409, "INVALID_STATUS_TRANSITION");
  }
  if (counterPriceCents > booking.askingPriceCents || counterPriceCents < booking.proposedPriceCents) {
    throw new AppError("A counteroffer must sit between the proposal and the asking price.", 422, "PRICE_ABOVE_ASKING");
  }
  await prisma.bigieTripBooking.update({
    where: { id: bookingId },
    data: { status: "COUNTERED", counterPriceCents }
  });
  return { booking: await presentBooking(bookingId, travellerId) };
}

export async function declineTripBooking(actorId: string, bookingId: string) {
  const booking = await prisma.bigieTripBooking.findUnique({ where: { id: bookingId }, include: { trip: true } });
  if (!booking) throw new AppError("Booking not found.", 404, "NOT_FOUND");
  const isTraveller = booking.trip.travellerId === actorId;
  const isCustomer = booking.customerId === actorId;
  if (!isTraveller && !isCustomer) throw new AppError("Booking not found.", 404, "NOT_FOUND");
  if (booking.status !== "PROPOSED" && booking.status !== "COUNTERED") {
    throw new AppError("That action doesn't match this booking.", 409, "INVALID_STATUS_TRANSITION");
  }
  await prisma.bigieTripBooking.update({
    where: { id: bookingId },
    data: { status: isTraveller ? "REJECTED" : "CANCELLED", reservedWeightGrams: 0, reservedParcels: 0 }
  });
  return { booking: await presentBooking(bookingId, actorId) };
}

export async function cancelTripBooking(actorId: string, bookingId: string) {
  await prisma.$transaction(async (tx) => {
    const booking = await tx.bigieTripBooking.findUnique({ where: { id: bookingId }, include: { trip: true } });
    if (!booking || (booking.customerId !== actorId && booking.trip.travellerId !== actorId)) {
      throw new AppError("Booking not found.", 404, "NOT_FOUND");
    }
    await lockTrip(tx, booking.tripId);
    await releaseBooking(tx, bookingId, actorId);
  });
  return { booking: await presentBooking(bookingId, actorId) };
}

export function tripSettlementFixtureAllowed(): boolean {
  return process.env.NODE_ENV === "test";
}

export async function authorizeTripSettlementFixture(actorId: string, bookingId: string) {
  if (!tripSettlementFixtureAllowed()) throw new AppError("Not found.", 404, "NOT_FOUND");
  const booking = await prisma.bigieTripBooking.findUnique({ where: { id: bookingId }, include: { trip: true } });
  if (!booking || (booking.customerId !== actorId && booking.trip.travellerId !== actorId)) {
    throw new AppError("Booking not found.", 404, "NOT_FOUND");
  }
  if (booking.status !== "ACCEPTED" && booking.status !== "COLLECTED") {
    throw new AppError("That action doesn't match this booking.", 409, "INVALID_STATUS_TRANSITION");
  }
  return {
    booking: await presentBooking(bookingId, actorId),
    financiallySettled: false as const,
    recorded: false as const
  };
}

async function requireDispatchable(bookingId: string, travellerId: string) {
  const booking = await prisma.$transaction(async (tx) => {
    const found = await tx.bigieTripBooking.findUnique({ where: { id: bookingId }, include: { trip: true } });
    if (!found || found.trip.travellerId !== travellerId || !found.taskId) throw new AppError("Booking not found.", 404, "NOT_FOUND");
    await lockTrip(tx, found.tripId);
    await expireUnpaidBookings(tx, found.tripId, found.trip.departureAt);
    const current = await tx.bigieTripBooking.findUnique({ where: { id: bookingId }, include: { trip: true } });
    if (!current || current.trip.travellerId !== travellerId || !current.taskId) throw new AppError("Booking not found.", 404, "NOT_FOUND");
    assertInternationalClosed(current.trip);
    if (current.status === "EXPIRED") throw new AppError("This unpaid booking has expired.", 409, "BOOKING_EXPIRED");
    if (process.env.NODE_ENV !== "test" || current.settlementStatus !== "PROVIDER_AUTHORIZED" || current.agreedPriceCents == null) {
      throw new AppError("This parcel is not ready to dispatch. Settlement is not recorded.", 409, "SETTLEMENT_NOT_READY");
    }
    const authorization = await tx.bigieProviderAuthorization.findFirst({
      where: { bookingId, component: "DELIVERY", status: "AUTHORIZED", livemode: false }
    });
    if (
      !authorization ||
      authorization.amountMinor !== current.agreedPriceCents ||
      authorization.currency.toLowerCase() !== current.currency.toLowerCase()
    ) {
      throw new AppError("This parcel is not ready to dispatch. Settlement is not recorded.", 409, "SETTLEMENT_NOT_READY");
    }
    return current;
  });
  return booking;
}

export async function confirmTripPickup(travellerId: string, bookingId: string, pin: string) {
  const booking = await requireDispatchable(bookingId, travellerId);
  const result = await confirmBigiePickupPin(travellerId, booking.taskId!, pin);
  return { task: result.task, booking: await presentBooking(bookingId, travellerId) };
}

export async function confirmTripDelivery(travellerId: string, bookingId: string, pin: string) {
  const booking = await requireDispatchable(bookingId, travellerId);
  const result = await confirmBigieDeliveryPin(travellerId, booking.taskId!, pin);
  return { task: result.task, booking: await presentBooking(bookingId, travellerId) };
}

export async function closeTrip(travellerId: string, tripId: string) {
  const existing = await loadTrip(tripId);
  if (!existing || existing.travellerId !== travellerId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
  if (existing.status !== "PUBLISHED" && existing.status !== "CLOSED") {
    throw new AppError("This trip cannot be closed.", 409, "TRIP_NOT_BOOKABLE");
  }
  const trip = await prisma.bigiePublishedTrip.update({
    where: { id: tripId },
    data: { status: "CLOSED", closedAt: existing.closedAt ?? new Date() },
    include: tripInclude
  });
  return { trip: presentOwner(trip) };
}

export async function cancelTrip(travellerId: string, tripId: string, note?: string) {
  const outcome = await prisma.$transaction(async (tx) => {
    await lockTrip(tx, tripId);
    const trip = await tx.bigiePublishedTrip.findUnique({ where: { id: tripId }, include: tripInclude });
    if (!trip || trip.travellerId !== travellerId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
    if (trip.status === "COMPLETED") throw new AppError("This trip can no longer be changed.", 409, "TRIP_NOT_BOOKABLE");
    const cancelledIds: string[] = [];
    const collectedIds: string[] = [];
    for (const booking of trip.bookings) {
      if (["REJECTED", "CANCELLED", "EXPIRED", "COMPLETED"].includes(booking.status)) continue;
      const task = booking.taskId
        ? await tx.bigieTask.findUnique({ where: { id: booking.taskId }, select: { pickupConfirmedAt: true } })
        : null;
      if (booking.status === "COLLECTED" || task?.pickupConfirmedAt) {
        collectedIds.push(booking.id);
        continue;
      }
      await releaseBooking(tx, booking.id, travellerId);
      cancelledIds.push(booking.id);
    }
    await tx.bigiePublishedTrip.update({
      where: { id: tripId },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancellationNote: note?.trim() || null }
    });
    const notified = new Set<string>();
    for (const booking of trip.bookings) {
      if (notified.has(booking.customerId)) continue;
      if (!cancelledIds.includes(booking.id) && !collectedIds.includes(booking.id)) continue;
      notified.add(booking.customerId);
      await enqueueOutboxEvent(
        {
          eventKey: `trip-cancel-${tripId}-${booking.customerId}`,
          type: "bigie.trip.cancelled",
          recipientUserId: booking.customerId,
          taskId: booking.taskId,
          title: "A trip you booked was cancelled",
          body: "The traveller cancelled this trip. Collected parcels stay in progress. No refund is sent in this phase.",
          screen: "BigieRequests"
        },
        tx
      );
    }
    await tx.auditLog.create({
      data: {
        actorId: travellerId,
        action: "bigie.trip.cancel",
        entity: "BigiePublishedTrip",
        entityId: tripId,
        metadata: { cancelledIds, collectedIds, refundHandling: "NOT_EXECUTED" }
      }
    });
    return { cancelledIds, collectedIds };
  });
  await afterOutboxCommit();
  const trip = await loadTrip(tripId);
  return {
    trip: trip ? presentOwner(trip) : null,
    cancelledBookingIds: outcome.cancelledIds,
    collectedBookingIds: outcome.collectedIds,
    refundHandling: "NOT_EXECUTED" as const
  };
}

export async function listTripsForAdmin() {
  const trips = await prisma.bigiePublishedTrip.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      traveller: { select: { id: true, email: true, fullName: true, helperProfile: { select: { status: true } } } },
      stops: { orderBy: { sequence: "asc" }, select: { sequence: true, countryCode: true, city: true } },
      bookings: {
        select: { id: true, status: true, taskId: true, settlementStatus: true, reservedWeightGrams: true, reservedParcels: true, agreedPriceCents: true, currency: true }
      }
    }
  });
  return {
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    trips: trips.map((trip) => ({
      id: trip.id,
      status: trip.status,
      scope: trip.scope,
      traveller: trip.traveller,
      route: {
        originCountryCode: trip.originCountryCode,
        originCity: trip.originCity,
        destinationCountryCode: trip.destinationCountryCode,
        destinationCity: trip.destinationCity,
        stops: trip.stops
      },
      departureAt: trip.departureAt,
      arrivalAt: trip.arrivalAt,
      transportMethod: trip.transportMethod,
      weightCapacityGrams: trip.weightCapacityGrams,
      parcelCapacity: trip.parcelCapacity,
      pricingModel: trip.pricingModel,
      askingPriceCents: trip.askingPriceCents,
      currency: trip.currency,
      cancellationNote: trip.cancellationNote,
      description: trip.description,
      collectionConditions: trip.collectionConditions,
      bookingCounts: trip.bookings.reduce<Record<string, number>>((counts, booking) => {
        counts[booking.status] = (counts[booking.status] ?? 0) + 1;
        return counts;
      }, {}),
      bookings: trip.bookings
    }))
  };
}
