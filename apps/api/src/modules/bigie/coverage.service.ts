/**
 * Coverage comes from one approved, free person who can finish the whole journey.
 * Shop discovery is a separate radius. Walking is not the service radius.
 * A city name does not skip this check. Customer pickup does not need a Bigie.
 */
import { BigieTaskStatus, BigieTransportMethod, BigieTransportStatus, GigStatus, HelperStatus, Prisma } from "@prisma/client";
import {
  bigieCoversJourney,
  bigieMotorizedEnabled,
  countEligibleJourneys,
  fulfillmentAllowed,
  NO_BIGIE_AVAILABLE_COPY,
  parseBigieLocationMaxAgeMinutes,
  parseBigieServiceRadiusKm,
  parseWalkingDeliveryMaxKm,
  type CoverageBigie,
  type CoverageStop
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { isPersonalTransportMethod } from "./eligibility.service.js";

export { NO_BIGIE_AVAILABLE_COPY };
import { isAccountTombstone } from "../gigs/courier-authority.js";

const ACTIVE_TASK: BigieTaskStatus[] = [
  BigieTaskStatus.OFFER_ACCEPTED,
  BigieTaskStatus.IN_PROGRESS,
  BigieTaskStatus.AWAITING_CUSTOMER_CONFIRMATION
];

/** A future scheduled acceptance does not take the Bigie's immediate availability. */
function immediateBigieOccupancy(userIds: string[]): Prisma.BigieTaskWhereInput {
  const now = new Date();
  return {
    acceptedHelperId: { in: userIds },
    OR: [
      { status: { in: [BigieTaskStatus.IN_PROGRESS, BigieTaskStatus.AWAITING_CUSTOMER_CONFIRMATION] } },
      {
        status: BigieTaskStatus.OFFER_ACCEPTED,
        OR: [
          { timingMode: null },
          { timingMode: { not: "SCHEDULED" } },
          { scheduledStart: null },
          { scheduledStart: { lte: now } }
        ]
      }
    ]
  };
}

const BUSY_GIG: GigStatus[] = [
  GigStatus.WORKER_SELECTED,
  GigStatus.WORKER_ASSIGNED,
  GigStatus.WORKER_EN_ROUTE,
  GigStatus.WORKER_ARRIVED,
  GigStatus.PACKAGE_COLLECTED,
  GigStatus.EN_ROUTE_TO_DROPOFF,
  GigStatus.ARRIVED_AT_DROPOFF,
  GigStatus.IN_PROGRESS,
  GigStatus.WAITING_EXTRA_TIME_APPROVAL,
  GigStatus.WAITING_CUSTOMER_CONFIRMATION,
  GigStatus.DISPUTED
];

const COURIER_MODES = ["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"] as const;

type Db = Prisma.TransactionClient | typeof prisma;

export const LOCATION_CONFIRM_COPY = "Confirm this place on the map before we assign a Bigie.";

export type CoveragePool = "bigie" | "courier" | "either";

function finite(value: unknown): number | null {
  if (value == null) return null;
  if (
    typeof value === "object" &&
    value !== null &&
    "toNumber" in value &&
    typeof (value as { toNumber: () => number }).toNumber === "function"
  ) {
    const number = (value as { toNumber: () => number }).toNumber();
    return Number.isFinite(number) ? number : null;
  }
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}

function coverageLimits() {
  return {
    serviceRadiusKm: parseBigieServiceRadiusKm(process.env.BIGIE_SERVICE_RADIUS_KM),
    walkingMaxKm: parseWalkingDeliveryMaxKm(process.env.BIGIE_WALKING_MAX_KM),
    locationMaxAgeMs: parseBigieLocationMaxAgeMinutes(process.env.BIGIE_LOCATION_MAX_AGE_MINUTES) * 60_000
  };
}

function point(latitude: number | null, longitude: number | null): { latitude: number; longitude: number } | null {
  if (latitude == null || longitude == null) return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  return { latitude, longitude };
}

export async function listEligibleBigies(
  db: Db,
  excludeUserId?: string | null,
  pool: CoveragePool = "either"
): Promise<CoverageBigie[]> {
  const motorized = bigieMotorizedEnabled(process.env);
  const byUser = new Map<
    string,
    {
      latitude: number | null;
      longitude: number | null;
      locationUpdatedAt: Date | null;
      methods: Set<string>;
      free: boolean;
    }
  >();

  function ensure(userId: string) {
    const existing = byUser.get(userId);
    if (existing) return existing;
    const created = {
      latitude: null as number | null,
      longitude: null as number | null,
      locationUpdatedAt: null as Date | null,
      methods: new Set<string>(),
      free: true
    };
    byUser.set(userId, created);
    return created;
  }

  if (pool === "bigie" || pool === "either") {
    const profiles = await db.bigieTransportProfile.findMany({
      where: {
        status: BigieTransportStatus.APPROVED,
        ...(motorized
          ? {}
          : { method: { in: [BigieTransportMethod.WALKER, BigieTransportMethod.BICYCLE, BigieTransportMethod.BUS] } }),
        helperProfile: { status: HelperStatus.APPROVED },
        user: { accountStatus: { not: "SUSPENDED" } },
        ...(excludeUserId ? { userId: { not: excludeUserId } } : {})
      },
      select: {
        userId: true,
        method: true,
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            passwordHash: true,
            latitude: true,
            longitude: true,
            workerProfile: { select: { currentLatitude: true, currentLongitude: true, locationUpdatedAt: true } }
          }
        }
      }
    });

    for (const row of profiles) {
      if (isAccountTombstone(row.user)) continue;
      if (!motorized && !isPersonalTransportMethod(row.method)) continue;
      const slot = ensure(row.userId);
      slot.methods.add(row.method);
      const currentLat = finite(row.user.workerProfile?.currentLatitude);
      const currentLng = finite(row.user.workerProfile?.currentLongitude);
      if (currentLat != null && currentLng != null) {
        slot.latitude = currentLat;
        slot.longitude = currentLng;
        slot.locationUpdatedAt = row.user.workerProfile?.locationUpdatedAt ?? null;
      } else if (slot.latitude == null || slot.longitude == null) {
        slot.latitude = finite(row.user.latitude);
        slot.longitude = finite(row.user.longitude);
        slot.locationUpdatedAt = null;
      }
    }
  }

  if (pool === "courier" || pool === "either") {
    const couriers = await db.workerProfile.findMany({
      where: {
        deliveryEligible: true,
        courierApprovalStatus: "APPROVED",
        availabilityStatus: "AVAILABLE",
        transportMode: { in: [...COURIER_MODES] },
        user: { accountStatus: { not: "SUSPENDED" } },
        ...(excludeUserId ? { userId: { not: excludeUserId } } : {})
      },
      select: {
        userId: true,
        transportMode: true,
        currentLatitude: true,
        currentLongitude: true,
        locationUpdatedAt: true,
        user: {
          select: {
            id: true,
            email: true,
            fullName: true,
            passwordHash: true,
            latitude: true,
            longitude: true
          }
        }
      }
    });
    for (const row of couriers) {
      if (!row.transportMode || isAccountTombstone(row.user)) continue;
      const slot = ensure(row.userId);
      slot.methods.add(row.transportMode);
      const currentLat = finite(row.currentLatitude);
      const currentLng = finite(row.currentLongitude);
      if (currentLat != null && currentLng != null) {
        slot.latitude = currentLat;
        slot.longitude = currentLng;
        slot.locationUpdatedAt = row.locationUpdatedAt ?? null;
      } else if (slot.latitude == null || slot.longitude == null) {
        slot.latitude = finite(row.user.latitude);
        slot.longitude = finite(row.user.longitude);
      }
    }
  }

  if (!byUser.size) return [];

  const ids = [...byUser.keys()];
  const [busyTasks, busyGigs] = await Promise.all([
    pool === "courier"
      ? Promise.resolve([] as Array<{ acceptedHelperId: string | null }>)
      : db.bigieTask.findMany({
          where: immediateBigieOccupancy(ids),
          select: { acceptedHelperId: true }
        }),
    pool === "bigie"
      ? Promise.resolve([] as Array<{ assignedWorkerId: string | null }>)
      : db.gig.findMany({
          where: { assignedWorkerId: { in: ids }, status: { in: BUSY_GIG } },
          select: { assignedWorkerId: true }
        })
  ]);
  for (const row of busyTasks) {
    if (row.acceptedHelperId) {
      const slot = byUser.get(row.acceptedHelperId);
      if (slot) slot.free = false;
    }
  }
  for (const row of busyGigs) {
    if (row.assignedWorkerId) {
      const slot = byUser.get(row.assignedWorkerId);
      if (slot) slot.free = false;
    }
  }

  const bigies: CoverageBigie[] = [];
  for (const [userId, slot] of byUser) {
    bigies.push({
      userId,
      latitude: slot.latitude,
      longitude: slot.longitude,
      approved: true,
      free: slot.free,
      methods: [...slot.methods],
      locationUpdatedAt: slot.locationUpdatedAt
    });
  }
  return bigies;
}

function journeyStops(input: {
  latitude?: number | null;
  longitude?: number | null;
  destinationLatitude?: number | null;
  destinationLongitude?: number | null;
  stops?: CoverageStop[];
}): Array<{ latitude: number; longitude: number }> {
  const explicit = (input.stops ?? [])
    .map((stop) => (stop ? point(finite(stop.latitude), finite(stop.longitude)) : null))
    .filter((stop): stop is { latitude: number; longitude: number } => Boolean(stop));
  if (explicit.length) return explicit;
  const stops: Array<{ latitude: number; longitude: number }> = [];
  const origin = point(finite(input.latitude), finite(input.longitude));
  const destination = point(finite(input.destinationLatitude), finite(input.destinationLongitude));
  if (origin) stops.push(origin);
  if (
    destination &&
    (!origin || destination.latitude !== origin.latitude || destination.longitude !== origin.longitude)
  ) {
    stops.push(destination);
  }
  return stops;
}

export async function fulfillmentBlock(
  input: {
    deliveryLabel?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    destinationLatitude?: number | null;
    destinationLongitude?: number | null;
    /** Journey order. When set, these are the shop/pickup stops and the customer. */
    stops?: CoverageStop[];
    excludeUserId?: string | null;
    /** Customer collects from the merchant. A Bigie is not required. */
    pickup?: boolean;
    /** Bigie tasks stay on approved helpers. Commerce delivery can also use an eligible courier. */
    pool?: CoveragePool;
    method?: string | null;
    /**
     * Bigie Send & Deliver: non-walking methods only need to be near the pickup.
     * Shop checkout leaves this off, so a local courier still has to cover the customer too.
     */
    pickupDiscovery?: boolean;
  },
  db: Db = prisma
): Promise<string | null> {
  if (input.pickup) return null;
  const stops = journeyStops(input);
  if (!stops.length) return LOCATION_CONFIRM_COPY;

  const limits = coverageLimits();
  const bigies = await listEligibleBigies(db, input.excludeUserId, input.pool ?? "either");
  const nearby = countEligibleJourneys(bigies, stops, limits.serviceRadiusKm, limits.walkingMaxKm, {
    method: input.method,
    locationMaxAgeMs: limits.locationMaxAgeMs,
    pickupDiscovery: input.pickupDiscovery
  });
  const decision = fulfillmentAllowed({
    deliveryLabel: input.deliveryLabel,
    latitude: stops[0]?.latitude,
    longitude: stops[0]?.longitude,
    nearbyFreeBigies: nearby
  });
  return decision.ok ? null : decision.message;
}

/** The named Bigie must cover every stop on the method they will use. Assignment also requires that they are free. */
export async function helperFulfillmentBlock(
  input: {
    helperId: string;
    deliveryLabel?: string | null;
    latitude?: unknown;
    longitude?: unknown;
    destinationLatitude?: unknown;
    destinationLongitude?: unknown;
    stops?: CoverageStop[];
    customerId: string;
    /** Bids can be sent while busy. Accepting the bid is what must not overbook. */
    assigning?: boolean;
    method?: string | null;
    pickup?: boolean;
    /** A written address has no coordinates. The Bigie must already have confirmed coverage. */
    manual?: boolean;
  },
  db: Db = prisma
): Promise<string | null> {
  if (input.pickup) return null;
  if (input.helperId === input.customerId) return NO_BIGIE_AVAILABLE_COPY;
  if (input.manual) {
    const bigies = await listEligibleBigies(db, input.customerId, "bigie");
    const helper = bigies.find((row) => row.userId === input.helperId);
    if (!helper) return NO_BIGIE_AVAILABLE_COPY;
    if (input.assigning && !helper.free) return NO_BIGIE_AVAILABLE_COPY;
    return null;
  }
  const stops = journeyStops({
    latitude: finite(input.latitude),
    longitude: finite(input.longitude),
    destinationLatitude: finite(input.destinationLatitude),
    destinationLongitude: finite(input.destinationLongitude),
    stops: input.stops
  });
  if (!stops.length) return LOCATION_CONFIRM_COPY;
  const limits = coverageLimits();
  const bigies = await listEligibleBigies(db, input.customerId, "bigie");
  const helper = bigies.find((row) => row.userId === input.helperId);
  if (!helper) return NO_BIGIE_AVAILABLE_COPY;
  if (input.assigning && !helper.free) return NO_BIGIE_AVAILABLE_COPY;
  const covers = bigieCoversJourney({ ...helper, free: true }, stops, limits.serviceRadiusKm, limits.walkingMaxKm, {
    method: input.method,
    locationMaxAgeMs: limits.locationMaxAgeMs,
    pickupDiscovery: true
  });
  return covers ? null : NO_BIGIE_AVAILABLE_COPY;
}

/** Pickup then customer, in journey order. A delivery with no coordinates is not a miss here. */
export function deliveryStops(input: {
  latitude?: unknown;
  longitude?: unknown;
  dropoffLatitude?: unknown;
  dropoffLongitude?: unknown;
}): Array<{ latitude: number; longitude: number }> {
  return journeyStops({
    latitude: finite(input.latitude),
    longitude: finite(input.longitude),
    destinationLatitude: finite(input.dropoffLatitude),
    destinationLongitude: finite(input.dropoffLongitude)
  });
}

/**
 * Same journey rule as acceptance. No stops means acceptance does not reject on distance,
 * so discovery does not hide that delivery for distance either.
 */
export function personCoversDeliveryStops(
  person: {
    userId: string;
    latitude: number | null;
    longitude: number | null;
    locationUpdatedAt?: Date | string | null;
    methods?: readonly string[];
    free?: boolean;
  },
  stops: Array<{ latitude: number; longitude: number }>
): boolean {
  if (!stops.length) return true;
  const limits = coverageLimits();
  return bigieCoversJourney(
    {
      userId: person.userId,
      latitude: person.latitude,
      longitude: person.longitude,
      approved: true,
      free: person.free !== false,
      methods: [...(person.methods ?? [])],
      locationUpdatedAt: person.locationUpdatedAt ?? null
    },
    stops,
    limits.serviceRadiusKm,
    limits.walkingMaxKm,
    { locationMaxAgeMs: limits.locationMaxAgeMs, pickupDiscovery: true }
  );
}

export async function hasActiveWork(userId: string, db: Db = prisma, exceptGigId?: string): Promise<boolean> {
  const ids = await activeWorkUserIds([userId], db, exceptGigId);
  return ids.has(userId);
}

export async function activeWorkUserIds(userIds: string[], db: Db = prisma, exceptGigId?: string): Promise<Set<string>> {
  if (!userIds.length) return new Set();
  const [gigs, tasks] = await Promise.all([
    db.gig.findMany({
      where: {
        assignedWorkerId: { in: userIds },
        status: { in: BUSY_GIG },
        ...(exceptGigId ? { id: { not: exceptGigId } } : {})
      },
      select: { assignedWorkerId: true }
    }),
    db.bigieTask.findMany({
      where: immediateBigieOccupancy(userIds),
      select: { acceptedHelperId: true }
    })
  ]);
  const busy = new Set<string>();
  for (const row of gigs) {
    if (row.assignedWorkerId) busy.add(row.assignedWorkerId);
  }
  for (const row of tasks) {
    if (row.acceptedHelperId) busy.add(row.acceptedHelperId);
  }
  return busy;
}

/** Approved helper pool used for new Bigie tasks. Busy people are not free for another job. */
export async function loadHelperForNewOffers(userId: string, db: Db = prisma): Promise<CoverageBigie | null> {
  const rows = await listEligibleBigies(db, undefined, "bigie");
  return rows.find((row) => row.userId === userId) ?? null;
}

export function helperCanSeeNewTask(
  helper: CoverageBigie,
  task: {
    customerId: string;
    locationLat?: unknown;
    locationLng?: unknown;
    destinationLat?: unknown;
    destinationLng?: unknown;
  }
): boolean {
  if (task.customerId === helper.userId || !helper.free) return false;
  const stops = deliveryStops({
    latitude: task.locationLat,
    longitude: task.locationLng,
    dropoffLatitude: task.destinationLat,
    dropoffLongitude: task.destinationLng
  });
  if (!stops.length) return false;
  return personCoversDeliveryStops(helper, stops);
}

export function throwCoverageBlock(coverage: string | null): void {
  if (!coverage) return;
  if (coverage === NO_BIGIE_AVAILABLE_COPY) {
    throw new AppError(coverage, 409, "NO_BIGIE_AVAILABLE");
  }
  throw new AppError(coverage, 409, "LOCATION_CONFIRM_REQUIRED");
}
