import {
  BigieTransportMethod,
  BigieTransportStatus,
  BigieVerificationStatus,
  Prisma,
  type BigieTransportVehicle
} from "@prisma/client";
import { bigieMotorizedEnabled } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

const MOTORIZED = new Set<BigieTransportMethod>(["MOTORBIKE", "CAR", "TRICYCLE", "BAKKIE", "VAN", "TRUCK"]);

/** Walking, bicycle, and public transport do not need a vehicle or the motorized switch. */
export function isPersonalTransportMethod(method: string | null | undefined): boolean {
  return method === "WALKER" || method === "BICYCLE" || method === "BUS";
}

export function isMotorizedMethod(method: string | null | undefined): boolean {
  return (
    method === "MOTORBIKE" ||
    method === "CAR" ||
    method === "TRICYCLE" ||
    method === "BAKKIE" ||
    method === "VAN" ||
    method === "TRUCK"
  );
}

function personalVehicleMessage(method: string): string {
  if (method === "WALKER") return "Walker does not use motor vehicle records.";
  return "This way of travelling does not use a vehicle record.";
}

function notExpired(expiresAt: Date | null): boolean {
  if (!expiresAt) return true;
  return expiresAt.getTime() > Date.now();
}

function usableDoc(status: BigieVerificationStatus, expiresAt: Date | null, requireVerified: boolean): boolean {
  if (!notExpired(expiresAt)) return false;
  if (status === BigieVerificationStatus.REJECTED) return false;
  if (requireVerified) return status === BigieVerificationStatus.VERIFIED;
  return status === BigieVerificationStatus.VERIFIED || status === BigieVerificationStatus.SUBMITTED;
}

export async function operationalMethods(
  userId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<BigieTransportMethod[]> {
  const profiles = await db.bigieTransportProfile.findMany({
    where: { userId, status: BigieTransportStatus.APPROVED },
    include: {
      vehicles: { include: { documents: true } },
      documents: true
    }
  });
  const eligible: BigieTransportMethod[] = [];
  for (const profile of profiles) {
    if (isPersonalTransportMethod(profile.method)) {
      eligible.push(profile.method);
      continue;
    }
    if (!bigieMotorizedEnabled(process.env)) continue;
    if (!MOTORIZED.has(profile.method)) continue;
    const licence = profile.documents.find(
      (doc) => doc.kind === "LICENCE" && doc.vehicleId == null && usableDoc(doc.reviewStatus, doc.expiresAt, true)
    );
    if (!licence) continue;
    const vehicle = profile.vehicles.find((row) => vehicleOperational(row, true));
    if (vehicle) eligible.push(profile.method);
  }
  return eligible;
}

export function vehicleOperational(
  vehicle: BigieTransportVehicle & {
    documents: Array<{ kind: string; reviewStatus: BigieVerificationStatus; expiresAt: Date | null }>;
  },
  requireVerifiedDocs: boolean
): boolean {
  if (vehicle.status !== BigieTransportStatus.APPROVED) return false;
  if (isPersonalTransportMethod(vehicle.method)) return false;
  const registration = vehicle.documents.find(
    (doc) => doc.kind === "REGISTRATION" && usableDoc(doc.reviewStatus, doc.expiresAt, requireVerifiedDocs)
  );
  const insurance = vehicle.documents.find(
    (doc) => doc.kind === "INSURANCE" && usableDoc(doc.reviewStatus, doc.expiresAt, requireVerifiedDocs)
  );
  const photo = vehicle.documents.find(
    (doc) => doc.kind === "SUITABILITY_PHOTO" && usableDoc(doc.reviewStatus, doc.expiresAt, false)
  );
  return Boolean(registration && insurance && photo);
}

export async function assertVehicleEligibleForOffer(
  db: Prisma.TransactionClient | typeof prisma,
  input: { userId: string; method: BigieTransportMethod; vehicleId: string | null | undefined }
): Promise<{ vehicleId: string | null; vehicleNote: string | null }> {
  if (isPersonalTransportMethod(input.method)) {
    if (input.vehicleId) {
      throw new AppError(personalVehicleMessage(input.method), 422, "WALKER_NO_VEHICLE");
    }
    return { vehicleId: null, vehicleNote: input.method };
  }
  if (!input.vehicleId) {
    throw new AppError("Choose the approved vehicle you will use.", 409, "VEHICLE_REQUIRED");
  }
  const vehicle = await db.bigieTransportVehicle.findUnique({
    where: { id: input.vehicleId },
    include: { documents: true, transportProfile: { include: { documents: true } } }
  });
  if (!vehicle || vehicle.userId !== input.userId || vehicle.method !== input.method) {
    throw new AppError("That vehicle is not available.", 404, "VEHICLE_NOT_FOUND");
  }
  if (vehicle.transportProfile.status !== BigieTransportStatus.APPROVED) {
    throw new AppError("That transport method is no longer approved.", 409, "TRANSPORT_NOT_APPROVED");
  }
  const licence = vehicle.transportProfile.documents.find(
    (doc) => doc.kind === "LICENCE" && doc.vehicleId == null && usableDoc(doc.reviewStatus, doc.expiresAt, true)
  );
  if (!licence || !vehicleOperational(vehicle, true)) {
    throw new AppError(
      "That vehicle is not operationally eligible. DUTS-verified licence, registration, and insurance, plus a vehicle photo, are required for new motorized work. Upload is not verification.",
      409,
      "VEHICLE_NOT_ELIGIBLE"
    );
  }
  const last4 = vehicle.plateLast4 ? ` · last4 ${vehicle.plateLast4}` : "";
  return { vehicleId: vehicle.id, vehicleNote: `${vehicle.method}${last4}` };
}
