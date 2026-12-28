import { AccountStatus, CourierApprovalStatus, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { createDownloadSignedUrl, isSpacesConfigured } from "../../lib/spaces.js";
import { holdCourierLockForTests, isDeletedAccount } from "../gigs/courier-authority.js";
import { openDeliveryRecoveries } from "../gigs/delivery-recovery.service.js";
import { disconnectUserSockets, revokeCourierSocketAccess } from "../realtime/realtime.service.js";
import { disableAllPushTokensForUser } from "../notifications/push.service.js";

const workerUserSelect = {
  id: true,
  email: true,
  fullName: true,
  phoneNumber: true,
  avatarUrl: true,
  accountStatus: true,
  city: true,
  region: true,
  createdAt: true,
  workerProfile: {
    include: { serviceCategories: true }
  }
} as const;

async function withIdentityDocumentUrls(user: {
  id: string;
  avatarUrl?: string | null;
  workerProfile?: Record<string, unknown> | null;
  [key: string]: unknown;
}) {
  const profile = (user.workerProfile ?? null) as {
    governmentIdFrontKey?: string | null;
    governmentIdBackKey?: string | null;
    governmentIdType?: string | null;
    identityVerificationStatus?: string | null;
    identityDocumentsUploadedAt?: Date | null;
  } | null;
  let governmentIdFrontUrl: string | null = null;
  let governmentIdBackUrl: string | null = null;

  if (isSpacesConfigured() && profile?.governmentIdFrontKey && !profile.governmentIdFrontKey.startsWith("local-")) {
    try {
      governmentIdFrontUrl = await createDownloadSignedUrl(profile.governmentIdFrontKey, 600);
    } catch {
      governmentIdFrontUrl = null;
    }
  }
  if (isSpacesConfigured() && profile?.governmentIdBackKey && !profile.governmentIdBackKey.startsWith("local-")) {
    try {
      governmentIdBackUrl = await createDownloadSignedUrl(profile.governmentIdBackKey, 600);
    } catch {
      governmentIdBackUrl = null;
    }
  }

  return {
    ...user,
    identity: {
      profilePhotoUrl: user.avatarUrl ?? null,
      governmentIdType: profile?.governmentIdType ?? null,
      governmentIdFrontUrl,
      governmentIdBackUrl,
      uploadStatus:
        profile?.governmentIdFrontKey && user.avatarUrl
          ? "UPLOADED"
          : profile?.governmentIdFrontKey || user.avatarUrl
            ? "PARTIAL"
            : "MISSING",
      verificationStatus: profile?.identityVerificationStatus ?? "PENDING",
      documentsUploadedAt: profile?.identityDocumentsUploadedAt?.toISOString() ?? null
    }
  };
}

export async function listPendingWorkers() {
  const workers = await prisma.user.findMany({
    where: {
      accountStatus: { notIn: [AccountStatus.SUSPENDED, AccountStatus.DELETED] },
      workerProfile: { is: { courierApprovalStatus: CourierApprovalStatus.PENDING } }
    },
    select: workerUserSelect,
    orderBy: { createdAt: "desc" }
  });
  return Promise.all(workers.map((worker) => withIdentityDocumentUrls(worker)));
}

export async function getWorkerApplication(userId: string) {
  const user = await prisma.user.findFirst({
    where: {
      id: userId,
      OR: [{ roles: { has: UserRole.WORKER } }, { workerProfile: { isNot: null } }]
    },
    select: workerUserSelect
  });
  if (!user) {
    throw new AppError("NOT_FOUND", 404, "NOT_FOUND", { worker: "Worker not found" });
  }
  return withIdentityDocumentUrls(user);
}

export async function setIdentityVerificationStatus(
  workerId: string,
  status: "PENDING" | "APPROVED" | "REJECTED"
) {
  const user = await getWorkerOrThrow(workerId);
  if (!user.workerProfile) {
    throw new AppError("NOT_FOUND", 404, "NOT_FOUND", { worker: "Worker profile not found" });
  }
  await prisma.workerProfile.update({
    where: { userId: workerId },
    data: { identityVerificationStatus: status }
  });
  return getWorkerApplication(workerId);
}

async function getWorkerOrThrow(workerId: string) {
  const user = await prisma.user.findUnique({
    where: { id: workerId },
    include: { workerProfile: true }
  });
  if (!user || (!user.roles.includes(UserRole.WORKER) && !user.workerProfile)) {
    throw new AppError("NOT_FOUND", 404, "NOT_FOUND", { worker: "Worker not found" });
  }
  return user;
}

async function holdReviewPrelockForTests(): Promise<void> {
  const hold = Number(process.env.COURIER_REVIEW_PRELOCK_MS ?? "0");
  if (!Number.isFinite(hold) || hold <= 0 || hold > 3000) return;
  await new Promise((resolve) => setTimeout(resolve, hold));
}

/**
 * Checkpoint I4. Approve, reject, suspend, and reactivate write courierApprovalStatus.
 * They do not change User.accountStatus. Global suspension is a separate path.
 * Courier suspend does not cancel, reassign, refund, or complete a delivery.
 * It opens a delivery recovery for each active assignment and blocks new courier work.
 * Courier reactivate does not clear a global SUSPENDED and does not resolve recoveries.
 * Do not drop courierApprovalStatus. Do not reset the database.
 *
 * Rollback: keep these checks, or copy courierApprovalStatus back onto accountStatus
 * only for unambiguous non-global, non-tombstone rows. Never clear SUSPENDED or a tombstone.
 */
async function denySelfWorkerReview(workerId: string, adminId: string): Promise<void> {
  const admin = await prisma.user.findUnique({
    where: { id: adminId },
    select: {
      id: true,
      roles: true,
      accountStatus: true,
      email: true,
      fullName: true,
      passwordHash: true
    }
  });
  if (
    !admin ||
    isDeletedAccount(admin) ||
    admin.accountStatus === AccountStatus.SUSPENDED ||
    !admin.roles.includes(UserRole.ADMIN)
  ) {
    throw new AppError("FORBIDDEN", 403, "FORBIDDEN");
  }
  if (workerId !== adminId) return;

  try {
    await prisma.auditLog.create({
      data: {
        actorId: adminId,
        action: "worker.self_review_denied",
        entity: "User",
        entityId: workerId,
        metadata: { adminId, workerId }
      }
    });
  } catch {
    /* The review is still denied when the audit row cannot be written. */
  }
  throw new AppError("You cannot review your own worker profile.", 403, "SELF_APPROVAL");
}

async function ensureWorkerProfile(
  tx: Prisma.TransactionClient,
  user: { id: string; city: string | null; region: string | null; workerProfile: { id: string } | null },
  status: CourierApprovalStatus,
  adminId: string,
  rejectionReason: string | null
) {
  const review = {
    courierApprovalStatus: status,
    reviewedAt: new Date(),
    reviewedById: adminId,
    rejectionReason
  };
  if (user.workerProfile) return;
  await tx.workerProfile.create({
    data: {
      userId: user.id,
      bio: "Worker profile created during admin review.",
      city: user.city ?? "Unknown",
      serviceArea: user.region ?? "Unknown",
      workExperience: "Pending",
      platformRulesAgreed: true,
      backgroundCheckConsent: true,
      governmentIdAcknowledged: true,
      proofOfAddressAcknowledged: true,
      ...review
    }
  });
}

async function applyCourierReview(
  workerId: string,
  adminId: string,
  status: CourierApprovalStatus,
  rejectionReason: string | null
) {
  await denySelfWorkerReview(workerId, adminId);
  const user = await getWorkerOrThrow(workerId);
  if (isDeletedAccount(user)) {
    throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
  }
  if (user.accountStatus === AccountStatus.SUSPENDED && status !== CourierApprovalStatus.SUSPENDED) {
    throw new AppError("Global suspension is still in effect.", 403, "ACCOUNT_SUSPENDED");
  }

  const current = user.workerProfile?.courierApprovalStatus ?? null;
  if (current === status) {
    return prisma.user.findUniqueOrThrow({ where: { id: workerId }, select: workerUserSelect });
  }

  await holdReviewPrelockForTests();

  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${workerId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "WorkerProfile" WHERE "userId" = ${workerId} FOR UPDATE`;
    const locked = await tx.user.findUnique({
      where: { id: workerId },
      include: { workerProfile: true }
    });
    if (!locked || isDeletedAccount(locked)) {
      throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
    }
    if (locked.accountStatus === AccountStatus.SUSPENDED && status !== CourierApprovalStatus.SUSPENDED) {
      throw new AppError("Global suspension is still in effect.", 403, "ACCOUNT_SUSPENDED");
    }
    const lockedStatus = locked.workerProfile?.courierApprovalStatus ?? null;
    if (lockedStatus === status) return;
    if (locked.workerProfile && lockedStatus !== current) {
      throw new AppError("Another review updated this courier first.", 409, "REVIEW_CONFLICT");
    }
    if (!locked.workerProfile) {
      await ensureWorkerProfile(tx, locked, status, adminId, rejectionReason);
    } else {
      const won = await tx.workerProfile.updateMany({
        where: { userId: workerId, courierApprovalStatus: current },
        data: {
          courierApprovalStatus: status,
          reviewedAt: new Date(),
          reviewedById: adminId,
          rejectionReason,
          ...(status === CourierApprovalStatus.SUSPENDED ? { availabilityStatus: "OFFLINE" } : {})
        }
      });
      if (won.count !== 1) {
        const now = await tx.workerProfile.findUnique({ where: { userId: workerId }, select: { courierApprovalStatus: true } });
        if (now?.courierApprovalStatus !== status) {
          throw new AppError("Another review updated this courier first.", 409, "REVIEW_CONFLICT");
        }
      }
    }
    if (status === CourierApprovalStatus.APPROVED) {
      const fresh = await tx.user.findUnique({
        where: { id: workerId },
        select: { id: true, roles: true, accountStatus: true, email: true, fullName: true, passwordHash: true }
      });
      if (!fresh || isDeletedAccount(fresh)) {
        throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
      }
      if (fresh.accountStatus === AccountStatus.SUSPENDED) {
        throw new AppError("Global suspension is still in effect.", 403, "ACCOUNT_SUSPENDED");
      }
      await tx.user.update({
        where: { id: workerId },
        data: {
          isVerified: true,
          ...(fresh.roles.includes(UserRole.WORKER) ? {} : { roles: { push: UserRole.WORKER } })
        }
      });
    }
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: "courier.review",
        entity: "WorkerProfile",
        entityId: workerId,
        metadata: { adminId, workerId, courierApprovalStatus: status }
      }
    });
    if (status === CourierApprovalStatus.SUSPENDED) {
      await holdCourierLockForTests();
      await openDeliveryRecoveries(tx, {
        courierUserId: workerId,
        reason: "COURIER_SUSPENDED",
        openedByAdminId: adminId
      });
    }
  });

  if (status === CourierApprovalStatus.SUSPENDED) {
    await revokeCourierSocketAccess(workerId);
  }

  return prisma.user.findUniqueOrThrow({
    where: { id: workerId },
    select: workerUserSelect
  });
}

export async function approveWorker(workerId: string, adminId: string) {
  return applyCourierReview(workerId, adminId, CourierApprovalStatus.APPROVED, null);
}

export async function rejectWorker(workerId: string, adminId: string, reason?: string) {
  return applyCourierReview(workerId, adminId, CourierApprovalStatus.REJECTED, reason ?? "Application not approved");
}

export async function suspendWorker(workerId: string, adminId: string, reason?: string) {
  return applyCourierReview(workerId, adminId, CourierApprovalStatus.SUSPENDED, reason ?? null);
}

export async function reactivateWorker(workerId: string, adminId: string) {
  return applyCourierReview(workerId, adminId, CourierApprovalStatus.APPROVED, null);
}

function requireSuspensionReason(reason: string | undefined): string {
  const trimmed = reason?.trim() ?? "";
  if (trimmed.length < 8) {
    throw new AppError("Record a suspension reason of at least 8 characters.", 400, "SUSPENSION_REASON_REQUIRED");
  }
  return trimmed;
}

/** Explicit global suspension. Does not rewrite courierApprovalStatus and does not cancel deliveries. */
export async function suspendAccountGlobally(userId: string, adminId: string, reason?: string) {
  const recordedReason = requireSuspensionReason(reason);
  await denySelfWorkerReview(userId, adminId);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || isDeletedAccount(user)) {
    throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
  }
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const locked = await tx.user.findUnique({ where: { id: userId } });
    if (!locked || isDeletedAccount(locked)) {
      throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
    }
    if (locked.accountStatus !== AccountStatus.SUSPENDED) {
      const won = await tx.user.updateMany({
        where: { id: userId, accountStatus: locked.accountStatus },
        data: { accountStatus: AccountStatus.SUSPENDED, sessionVersion: { increment: 1 } }
      });
      if (won.count !== 1) {
        const now = await tx.user.findUnique({ where: { id: userId }, select: { accountStatus: true } });
        if (now?.accountStatus !== AccountStatus.SUSPENDED) {
          throw new AppError("Another review updated this account first.", 409, "REVIEW_CONFLICT");
        }
      }
    }
    await tx.workerProfile.updateMany({
      where: { userId },
      data: { availabilityStatus: "OFFLINE" }
    });
    await openDeliveryRecoveries(tx, {
      courierUserId: userId,
      reason: "ACCOUNT_SUSPENDED",
      openedByAdminId: adminId
    });
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: "account.global_suspend",
        entity: "User",
        entityId: userId,
        metadata: { adminId, userId, reason: recordedReason }
      }
    });
  });
  await disableAllPushTokensForUser(userId);
  await disconnectUserSockets(userId);
  return prisma.user.findUniqueOrThrow({ where: { id: userId }, select: workerUserSelect });
}

export async function unsuspendAccountGlobally(userId: string, adminId: string, reason?: string) {
  const recordedReason = requireSuspensionReason(reason);
  await denySelfWorkerReview(userId, adminId);
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || isDeletedAccount(user)) {
    throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
  }
  if (user.accountStatus !== AccountStatus.SUSPENDED) {
    throw new AppError("This account is not suspended.", 409, "ACCOUNT_NOT_SUSPENDED");
  }
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
    const locked = await tx.user.findUnique({ where: { id: userId } });
    if (!locked || isDeletedAccount(locked)) {
      throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
    }
    if (locked.accountStatus !== AccountStatus.SUSPENDED) {
      throw new AppError("This account is not suspended.", 409, "ACCOUNT_NOT_SUSPENDED");
    }
    await tx.user.update({
      where: { id: userId },
      data: { accountStatus: AccountStatus.ACTIVE, sessionVersion: { increment: 1 } }
    });
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: "account.global_unsuspend",
        entity: "User",
        entityId: userId,
        metadata: { adminId, userId, reason: recordedReason }
      }
    });
  });
  return prisma.user.findUniqueOrThrow({ where: { id: userId }, select: workerUserSelect });
}

export async function listAllGigs(status?: string) {
  return prisma.gig.findMany({
    where: status ? { status: status as never } : undefined,
    include: {
      serviceCategory: true,
      client: { select: { id: true, fullName: true, email: true } },
      assignments: { include: { worker: { select: { id: true, fullName: true, email: true } } } }
    },
    orderBy: { createdAt: "desc" },
    take: 100
  });
}
