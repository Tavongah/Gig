/**
 * Coverage comes from approved, free Bigies inside the service radius.
 * One is enough. A registration nearby is not a delivery promise.
 * Harare and Gweru keep the order path they already have.
 */
import { BigieTaskStatus, BigieTransportMethod, BigieTransportStatus, HelperStatus, Prisma } from "@prisma/client";
import {
  bigieMotorizedEnabled,
  countEligibleBigies,
  fulfillmentAllowed,
  NO_BIGIE_AVAILABLE_COPY,
  parseBigieServiceRadiusKm,
  resolveSupportedPackagePricingCity,
  type CoverageBigie,
  type CoverageStop
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";

export { NO_BIGIE_AVAILABLE_COPY };
import { isAccountTombstone } from "../gigs/courier-authority.js";

const ACTIVE_TASK: BigieTaskStatus[] = [
  BigieTaskStatus.OFFER_ACCEPTED,
  BigieTaskStatus.IN_PROGRESS,
  BigieTaskStatus.AWAITING_CUSTOMER_CONFIRMATION
];

type Db = Prisma.TransactionClient | typeof prisma;

export const LOCATION_CONFIRM_COPY = "Confirm this place on the map before we assign a Bigie.";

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

function legacyArea(label: string | null | undefined, latitude: number | null, longitude: number | null): boolean {
  return (
    resolveSupportedPackagePricingCity({
      deliveryLabel: label,
      typedAddress: label,
      customerLatitude: latitude,
      customerLongitude: longitude
    }) != null
  );
}

export async function listEligibleBigies(db: Db, excludeUserId?: string | null): Promise<CoverageBigie[]> {
  const motorized = bigieMotorizedEnabled(process.env);
  const profiles = await db.bigieTransportProfile.findMany({
    where: {
      status: BigieTransportStatus.APPROVED,
      ...(motorized ? {} : { method: BigieTransportMethod.WALKER }),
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
          workerProfile: { select: { currentLatitude: true, currentLongitude: true } }
        }
      }
    }
  });

  const byUser = new Map<string, (typeof profiles)[number]["user"]>();
  for (const row of profiles) {
    if (isAccountTombstone(row.user)) continue;
    if (!motorized && row.method !== BigieTransportMethod.WALKER) continue;
    byUser.set(row.userId, row.user);
  }
  if (!byUser.size) return [];

  const busyRows = await db.bigieTask.findMany({
    where: { acceptedHelperId: { in: [...byUser.keys()] }, status: { in: ACTIVE_TASK } },
    select: { acceptedHelperId: true }
  });
  const busy = new Set(busyRows.map((row) => row.acceptedHelperId).filter((id): id is string => Boolean(id)));

  const bigies: CoverageBigie[] = [];
  for (const [userId, user] of byUser) {
    const latitude = finite(user.workerProfile?.currentLatitude) ?? finite(user.latitude);
    const longitude = finite(user.workerProfile?.currentLongitude) ?? finite(user.longitude);
    bigies.push({
      userId,
      latitude,
      longitude,
      approved: true,
      free: !busy.has(userId)
    });
  }
  return bigies;
}

export async function fulfillmentBlock(
  input: {
    deliveryLabel?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    destinationLatitude?: number | null;
    destinationLongitude?: number | null;
    excludeUserId?: string | null;
  },
  db: Db = prisma
): Promise<string | null> {
  const latitude = finite(input.latitude);
  const longitude = finite(input.longitude);
  const destinationLatitude = finite(input.destinationLatitude);
  const destinationLongitude = finite(input.destinationLongitude);
  const stops: CoverageStop[] = [];
  if (latitude != null && longitude != null) stops.push({ latitude, longitude });
  if (destinationLatitude != null && destinationLongitude != null) {
    stops.push({ latitude: destinationLatitude, longitude: destinationLongitude });
  }
  const legacy = legacyArea(input.deliveryLabel, latitude, longitude);
  if (!stops.length) return legacy ? null : LOCATION_CONFIRM_COPY;

  const bigies = await listEligibleBigies(db, input.excludeUserId);
  const nearby = countEligibleBigies(bigies, stops, parseBigieServiceRadiusKm(process.env.BIGIE_SERVICE_RADIUS_KM));
  const decision = fulfillmentAllowed({
    deliveryLabel: input.deliveryLabel,
    latitude,
    longitude,
    nearbyFreeBigies: nearby
  });
  return decision.ok ? null : decision.message;
}

/** The named Bigie must be inside the radius. Assignment also requires that they are free. Legacy Harare/Gweru orders skip the radius. */
export async function helperFulfillmentBlock(
  input: {
    helperId: string;
    deliveryLabel?: string | null;
    latitude?: number | null;
    longitude?: number | null;
    destinationLatitude?: number | null;
    destinationLongitude?: number | null;
    customerId: string;
    /** Bids can be sent while busy. Accepting the bid is what must not overbook. */
    assigning?: boolean;
  },
  db: Db = prisma
): Promise<string | null> {
  if (input.helperId === input.customerId) return NO_BIGIE_AVAILABLE_COPY;
  const latitude = finite(input.latitude);
  const longitude = finite(input.longitude);
  if (legacyArea(input.deliveryLabel, latitude, longitude) && (latitude == null || longitude == null)) {
    if (!input.assigning) return null;
    const active = await db.bigieTask.count({
      where: { acceptedHelperId: input.helperId, status: { in: ACTIVE_TASK } }
    });
    return active > 0 ? NO_BIGIE_AVAILABLE_COPY : null;
  }
  const block = await fulfillmentBlock(
    {
      deliveryLabel: input.deliveryLabel,
      latitude,
      longitude,
      destinationLatitude: input.destinationLatitude,
      destinationLongitude: input.destinationLongitude,
      excludeUserId: input.customerId
    },
    db
  );
  const stops: CoverageStop[] = [];
  if (latitude != null && longitude != null) stops.push({ latitude, longitude });
  const destinationLatitude = finite(input.destinationLatitude);
  const destinationLongitude = finite(input.destinationLongitude);
  if (destinationLatitude != null && destinationLongitude != null) {
    stops.push({ latitude: destinationLatitude, longitude: destinationLongitude });
  }
  const bigies = await listEligibleBigies(db, input.customerId);
  const helper = bigies.find((row) => row.userId === input.helperId);
  const radius = parseBigieServiceRadiusKm(process.env.BIGIE_SERVICE_RADIUS_KM);
  if (input.assigning && helper && !helper.free) return NO_BIGIE_AVAILABLE_COPY;
  const covers = Boolean(helper && stops.length > 0 && countEligibleBigies([helper], stops, radius) >= 1);
  if (covers) return null;
  if (legacyArea(input.deliveryLabel, latitude, longitude)) return block && block !== NO_BIGIE_AVAILABLE_COPY ? block : null;
  return block ?? NO_BIGIE_AVAILABLE_COPY;
}
