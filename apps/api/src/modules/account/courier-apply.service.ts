import { CourierApprovalStatus, Prisma, UserRole } from "@prisma/client";
import { courierApplySchema, zodErrorsToFieldMap, type CourierApplyInput } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { isAccountTombstone } from "../gigs/courier-authority.js";

/**
 * Checkpoint I6. An existing customer applies for courier on the same account.
 * The session user id is the only account this writes. WORKER is not added here.
 * Admin approval adds WORKER later. courierApprovalStatus stays the authority.
 * deliveryEligible stays false. Documents are not marked verified.
 * Lock order is User, then WorkerProfile. Bigie task-before-offer locks are not used.
 */

const PHASE1 = new Set(["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"]);

export type CourierApplyOutcome =
  | "PENDING"
  | "NEEDS_REVIEW"
  | "ALREADY_APPROVED"
  | "REJECTED"
  | "SUSPENDED";

export interface CourierApplyResponse {
  httpStatus: number;
  body: {
    outcome: CourierApplyOutcome;
    created: boolean;
    courierApprovalStatus: CourierApprovalStatus | null;
    deliveryEligible: boolean;
    workerRoleAdded: false;
  };
}

type ProfileRow = {
  id: string;
  userId: string;
  courierApprovalStatus: CourierApprovalStatus | null;
  deliveryEligible: boolean;
  bio: string;
  updatedAt: Date;
};

function outcomeFor(status: CourierApprovalStatus | null): CourierApplyOutcome {
  if (status === CourierApprovalStatus.PENDING) return "PENDING";
  if (status === CourierApprovalStatus.APPROVED) return "ALREADY_APPROVED";
  if (status === CourierApprovalStatus.REJECTED) return "REJECTED";
  if (status === CourierApprovalStatus.SUSPENDED) return "SUSPENDED";
  return "NEEDS_REVIEW";
}

function responseFor(profile: ProfileRow, created: boolean, httpStatus: number): CourierApplyResponse {
  return {
    httpStatus,
    body: {
      outcome: outcomeFor(profile.courierApprovalStatus),
      created,
      courierApprovalStatus: profile.courierApprovalStatus,
      deliveryEligible: profile.deliveryEligible,
      workerRoleAdded: false
    }
  };
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function rejectForeignUserId(body: unknown, sessionUserId: string): void {
  if (!body || typeof body !== "object" || Array.isArray(body) || !("userId" in body)) return;
  const value = (body as { userId?: unknown }).userId;
  if (value !== sessionUserId) {
    throw new AppError("The account id does not match this session.", 403, "USER_MISMATCH");
  }
  delete (body as { userId?: unknown }).userId;
}

export async function savePendingCourierProfile(
  tx: Prisma.TransactionClient,
  userId: string,
  input: CourierApplyInput
): Promise<{ created: boolean; profile: ProfileRow }> {
  const categories = await tx.serviceCategory.findMany({
    where: { id: { in: input.serviceCategoryIds }, isActive: true },
    select: { id: true }
  });
  if (categories.length !== new Set(input.serviceCategoryIds).size) {
    throw new AppError("Select an available service.", 422, "INVALID_CATEGORY");
  }
  if (!input.transportMode || !PHASE1.has(input.transportMode)) {
    throw new AppError("Choose Walking, Bicycle, or Public Transport.", 422, "INVALID_TRANSPORT_MODE");
  }

  const data = {
    userId,
    bio: input.bio.trim(),
    city: input.city.trim(),
    serviceArea: input.serviceArea.trim(),
    workExperience: input.workExperience.trim(),
    travelDistanceMiles: input.travelDistanceMiles,
    hourlyRateCents: input.hourlyRateCents,
    minJobAmountCents: input.minJobAmountCents,
    hasVehicle: input.hasVehicle,
    backgroundCheckConsent: true as const,
    governmentIdAcknowledged: true as const,
    proofOfAddressAcknowledged: true as const,
    platformRulesAgreed: true as const,
    identityVerificationStatus: "PENDING",
    courierApprovalStatus: CourierApprovalStatus.PENDING,
    deliveryEligible: false,
    transportMode: input.transportMode,
    serviceCategories: {
      connect: input.serviceCategoryIds.map((id) => ({ id }))
    }
  };

  const profileSelect = {
    id: true,
    userId: true,
    courierApprovalStatus: true,
    deliveryEligible: true,
    bio: true,
    updatedAt: true
  } as const;
  await tx.$executeRaw`SAVEPOINT courier_profile_insert`;
  try {
    const profile = await tx.workerProfile.create({
      data,
      select: profileSelect
    });
    await tx.$executeRaw`RELEASE SAVEPOINT courier_profile_insert`;
    return { created: true, profile };
  } catch (error) {
    await tx.$executeRaw`ROLLBACK TO SAVEPOINT courier_profile_insert`;
    if (!isUniqueConflict(error)) throw error;
    const profile = await tx.workerProfile.findUnique({
      where: { userId },
      select: {
        id: true,
        userId: true,
        courierApprovalStatus: true,
        deliveryEligible: true,
        bio: true,
        updatedAt: true
      }
    });
    if (!profile) throw error;
    return { created: false, profile };
  }
}

export async function applyForCourier(sessionUserId: string, raw: unknown): Promise<CourierApplyResponse> {
  rejectForeignUserId(raw, sessionUserId);
  const parsed = courierApplySchema.safeParse(raw);
  if (!parsed.success) {
    throw new AppError("Check the application and try again.", 422, "VALIDATION_ERROR", zodErrorsToFieldMap(parsed.error));
  }
  const input = parsed.data;

  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${sessionUserId} FOR UPDATE`;
    const user = await tx.user.findUnique({
      where: { id: sessionUserId },
      select: {
        id: true,
        email: true,
        fullName: true,
        passwordHash: true,
        roles: true,
        accountStatus: true,
        defaultRole: true,
        workerProfile: {
          select: {
            id: true,
            userId: true,
            courierApprovalStatus: true,
            deliveryEligible: true,
            bio: true,
            updatedAt: true
          }
        }
      }
    });
    if (!user || isAccountTombstone(user)) {
      throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
    }
    if (user.accountStatus === "SUSPENDED") {
      throw new AppError("Your account has been suspended.", 403, "ACCOUNT_SUSPENDED");
    }
    if (!user.roles.includes(UserRole.CLIENT)) {
      throw new AppError("This application is for an existing customer account.", 403, "NOT_A_CUSTOMER");
    }

    if (user.workerProfile) {
      await tx.$queryRaw`SELECT "id" FROM "WorkerProfile" WHERE "userId" = ${sessionUserId} FOR UPDATE`;
      const current = await tx.workerProfile.findUnique({
        where: { userId: sessionUserId },
        select: {
          id: true,
          userId: true,
          courierApprovalStatus: true,
          deliveryEligible: true,
          bio: true,
          updatedAt: true
        }
      });
      if (!current) {
        throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
      }
      return responseFor(current, false, 200);
    }

    const saved = await savePendingCourierProfile(tx, sessionUserId, input);
    if (saved.created) {
      await tx.auditLog.create({
        data: {
          actorId: sessionUserId,
          action: "courier.apply",
          entity: "WorkerProfile",
          entityId: sessionUserId,
          metadata: { outcome: "PENDING", workerRoleAdded: false }
        }
      });
    }
    return responseFor(saved.profile, saved.created, saved.created ? 201 : 200);
  });
}
