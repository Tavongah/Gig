import { createHash } from "node:crypto";
import { BigieTransportMethod, BigieTransportStatus, Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { assertExpectedStamp } from "./admin-list.js";
import { bigieMotorizedEnabled } from "@gigflow/shared";
import { isMotorizedMethod } from "./eligibility.service.js";

function normalizePlate(plate: string): string {
  return plate.replace(/[^A-Z0-9]/gi, "").toUpperCase();
}

function fingerprint(userId: string, normalized: string): string {
  return createHash("sha256").update(`bigie-plate:${userId}:${normalized}`).digest("hex");
}

function presentVehicle(row: {
  id: string;
  transportProfileId: string;
  method: BigieTransportMethod;
  plateLast4: string | null;
  makeModelNote: string | null;
  status: BigieTransportStatus;
  statusReason: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    transportProfileId: row.transportProfileId,
    method: row.method,
    plateLast4: row.plateLast4,
    makeModelNote: row.makeModelNote,
    status: row.status,
    statusReason: row.statusReason,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expectedUpdatedAt: row.updatedAt.toISOString(),
    approvalNote:
      "Approving this vehicle does not approve another vehicle, the method, helper status, or DUTS courier access."
  };
}

export async function listMyVehicles(userId: string) {
  const rows = await prisma.bigieTransportVehicle.findMany({
    where: { userId },
    orderBy: [{ method: "asc" }, { createdAt: "asc" }]
  });
  return { vehicles: rows.map(presentVehicle) };
}

export async function registerVehicle(
  userId: string,
  input: { method: string; plate: string; makeModelNote?: string }
) {
  if (!isMotorizedMethod(input.method)) {
    throw new AppError(
      input.method === "WALKER" ? "Walker does not use motor vehicle records." : "This way of travelling does not use a vehicle record.",
      422,
      "WALKER_NO_VEHICLE"
    );
  }
  if (!bigieMotorizedEnabled(process.env)) {
    throw new AppError("Motorized Bigie transport is not available yet.", 403, "MOTORIZED_DISABLED");
  }
  const method = input.method as BigieTransportMethod;
  const normalized = normalizePlate(input.plate);
  if (normalized.length < 4 || normalized.length > 12) {
    throw new AppError("Enter the vehicle plate, 4 to 12 letters or numbers.", 422, "VALIDATION_ERROR");
  }
  const profile = await prisma.bigieTransportProfile.findUnique({
    where: { userId_method: { userId, method } },
    select: { id: true, status: true }
  });
  if (!profile) throw new AppError("Apply for that transport method first.", 404, "TRANSPORT_NOT_FOUND");

  const plateFingerprint = fingerprint(userId, normalized);
  const plateLast4 = normalized.slice(-4);
  const makeModelNote = input.makeModelNote?.trim().slice(0, 80) || null;

  try {
    const vehicle = await prisma.$transaction(async (tx) => {
      const created = await tx.bigieTransportVehicle.create({
        data: {
          transportProfileId: profile.id,
          userId,
          method,
          plateLast4,
          plateFingerprint,
          makeModelNote,
          status: BigieTransportStatus.PENDING
        }
      });
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: "bigie.vehicle.register",
          entity: "BigieTransportVehicle",
          entityId: created.id,
          metadata: { vehicleId: created.id, method, plateLast4 }
        }
      });
      return created;
    });
    return { vehicle: presentVehicle(vehicle), created: true as const };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const existing = await prisma.bigieTransportVehicle.findUnique({
        where: { transportProfileId_plateFingerprint: { transportProfileId: profile.id, plateFingerprint } }
      });
      if (existing) return { vehicle: presentVehicle(existing), created: false as const };
      throw new AppError("That vehicle is already registered.", 409, "VEHICLE_EXISTS");
    }
    throw error;
  }
}

async function reviewVehicle(
  vehicleId: string,
  adminId: string,
  nextStatus: BigieTransportStatus,
  action: string,
  reason: string | null,
  expectedUpdatedAt?: string
) {
  const vehicle = await prisma.bigieTransportVehicle.findUnique({ where: { id: vehicleId } });
  if (!vehicle) throw new AppError("Vehicle not found.", 404, "VEHICLE_NOT_FOUND");
  if (vehicle.userId === adminId) {
    throw new AppError("You can't review your own vehicle.", 403, "SELF_APPROVAL");
  }
  assertExpectedStamp(
    vehicle.updatedAt.toISOString(),
    expectedUpdatedAt,
    "This vehicle changed. Refresh and try again.",
    "VEHICLE_STALE"
  );
  if (vehicle.status === nextStatus) return presentVehicle(vehicle);
  const expected = nextStatus === BigieTransportStatus.SUSPENDED ? BigieTransportStatus.APPROVED : BigieTransportStatus.PENDING;
  if (vehicle.status !== expected) {
    throw new AppError("That vehicle cannot take this review action.", 409, "INVALID_STATUS_TRANSITION");
  }
  return prisma.$transaction(async (tx) => {
    const moved = await tx.bigieTransportVehicle.updateMany({
      where: { id: vehicleId, status: expected },
      data: {
        status: nextStatus,
        reviewedAt: new Date(),
        reviewedById: adminId,
        statusReason: nextStatus === BigieTransportStatus.APPROVED ? null : reason
      }
    });
    if (moved.count !== 1) throw new AppError("This vehicle was already reviewed.", 409, "VEHICLE_REVIEW_CONFLICT");
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action,
        entity: "BigieTransportVehicle",
        entityId: vehicleId,
        metadata: { vehicleId, method: vehicle.method, from: expected, to: nextStatus, plateLast4: vehicle.plateLast4 }
      }
    });
    const saved = await tx.user.findUniqueOrThrow({
      where: { id: vehicle.userId },
      select: { roles: true, defaultRole: true, accountStatus: true }
    });
    if (saved.roles.includes("ADMIN") && vehicle.userId === adminId) {
      throw new AppError("You can't review your own vehicle.", 403, "SELF_APPROVAL");
    }
    const row = await tx.bigieTransportVehicle.findUniqueOrThrow({ where: { id: vehicleId } });
    return presentVehicle(row);
  });
}

export function approveVehicle(vehicleId: string, adminId: string, expectedUpdatedAt?: string) {
  return reviewVehicle(vehicleId, adminId, BigieTransportStatus.APPROVED, "bigie.vehicle.approve", null, expectedUpdatedAt);
}

export function rejectVehicle(vehicleId: string, adminId: string, reason?: string, expectedUpdatedAt?: string) {
  return reviewVehicle(
    vehicleId,
    adminId,
    BigieTransportStatus.REJECTED,
    "bigie.vehicle.reject",
    reason?.trim() || null,
    expectedUpdatedAt
  );
}

export function suspendVehicle(vehicleId: string, adminId: string, reason?: string, expectedUpdatedAt?: string) {
  return reviewVehicle(
    vehicleId,
    adminId,
    BigieTransportStatus.SUSPENDED,
    "bigie.vehicle.suspend",
    reason?.trim() || null,
    expectedUpdatedAt
  );
}

/**
 * There is no vehicle delete endpoint. Offer/task vehicle FKs use onDelete: Restrict.
 * Prefer deactivate/archive. Do not hard-delete vehicles referenced by historical offers
 * or accepted tasks. acceptedVehicleNote remains the display snapshot.
 */
export async function listAdminVehicles(profileId: string) {
  const profile = await prisma.bigieTransportProfile.findUnique({
    where: { id: profileId },
    select: { id: true }
  });
  if (!profile) throw new AppError("Transport application not found.", 404, "TRANSPORT_NOT_FOUND");
  const rows = await prisma.bigieTransportVehicle.findMany({
    where: { transportProfileId: profileId },
    orderBy: { createdAt: "asc" }
  });
  return { vehicles: rows.map(presentVehicle) };
}
