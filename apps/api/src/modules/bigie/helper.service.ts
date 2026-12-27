import { HelperStatus, Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import {
  assertExpectedStamp,
  decodeAdminCursor,
  encodeAdminCursor,
  identifierSearch,
  parseAdminLimitOrLegacy
} from "./admin-list.js";
import { assertBigieWorkEligible, assertIdentityReady, identityDocumentsComplete, presentIdentityForAdmin, releasePublicProfilePhoto, workEligible } from "./identity.service.js";
import { openProviderSuspendedReviews } from "./support-review.service.js";

const ownProfileSelect = {
  id: true,
  status: true,
  legalName: true,
  dateOfBirth: true,
  idDocumentType: true,
  idIssuingCountry: true,
  residenceCountryCode: true,
  idExpiresOn: true,
  accuracyConfirmedAt: true,
  privacyAcknowledgedAt: true,
  identityVerifiedAt: true,
  internationalEligibleAt: true,
  publicProfilePhotoKey: true,
  createdAt: true,
  reviewedAt: true,
  rejectionReason: true,
  transports: {
    orderBy: { method: "asc" as const },
    select: {
      id: true,
      method: true,
      status: true,
      statusReason: true,
      capacityNote: true,
      licenceStatus: true,
      registrationStatus: true,
      insuranceStatus: true,
      suitabilityStatus: true,
      createdAt: true,
      reviewedAt: true,
      vehicles: {
        orderBy: { createdAt: "asc" as const },
        select: {
          id: true,
          method: true,
          plateLast4: true,
          makeModelNote: true,
          status: true,
          statusReason: true,
          createdAt: true,
          reviewedAt: true,
          updatedAt: true
        }
      }
    }
  }
} satisfies Prisma.HelperProfileSelect;

const adminProfileSelect = {
  id: true,
  userId: true,
  status: true,
  legalName: true,
  dateOfBirth: true,
  idDocumentType: true,
  idIssuingCountry: true,
  residenceCountryCode: true,
  idExpiresOn: true,
  identityVerifiedAt: true,
  internationalEligibleAt: true,
  createdAt: true,
  updatedAt: true,
  reviewedAt: true,
  reviewedById: true,
  rejectionReason: true,
  user: { select: { fullName: true } },
  transports: {
    orderBy: { method: "asc" as const },
    select: {
      id: true,
      method: true,
      status: true,
      createdAt: true,
      reviewedAt: true
    }
  },
  identityDocuments: {
    where: { deletedAt: null, kind: { not: "PUBLIC_PROFILE_PHOTO" } },
    orderBy: { createdAt: "desc" as const },
    select: { id: true, kind: true, reviewStatus: true, contentType: true, byteSize: true }
  }
} satisfies Prisma.HelperProfileSelect;

function presentAdminHelper(row: {
  id: string;
  userId: string;
  status: HelperStatus;
  createdAt: Date;
  updatedAt: Date;
  reviewedAt: Date | null;
  reviewedById: string | null;
  rejectionReason: string | null;
  legalName: string | null;
  dateOfBirth: Date | null;
  idDocumentType: string | null;
  idIssuingCountry: string | null;
  residenceCountryCode: string | null;
  idExpiresOn: Date | null;
  identityVerifiedAt: Date | null;
  internationalEligibleAt: Date | null;
  user: { fullName: string };
  transports?: Array<{
    id: string;
    method: string;
    status: string;
    createdAt: Date;
    reviewedAt: Date | null;
  }>;
  identityDocuments?: Array<{ id: string; kind: string; reviewStatus: string; contentType: string; byteSize: number }>;
}) {
  return {
    id: row.id,
    userId: row.userId,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expectedUpdatedAt: row.updatedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewedById: row.reviewedById,
    rejectionReason: row.rejectionReason,
    identity: presentIdentityForAdmin(
      {
        id: row.id,
        userId: row.userId,
        status: row.status,
        legalName: row.legalName,
        dateOfBirth: row.dateOfBirth,
        idDocumentType: row.idDocumentType as "NATIONAL_ID" | "PASSPORT" | "DRIVER_LICENSE" | null,
        idIssuingCountry: row.idIssuingCountry,
        residenceCountryCode: row.residenceCountryCode,
        idExpiresOn: row.idExpiresOn,
        accuracyConfirmedAt: null,
        privacyAcknowledgedAt: null,
        identityVerifiedAt: row.identityVerifiedAt,
        internationalEligibleAt: row.internationalEligibleAt,
        publicProfilePhotoKey: null
      },
      row.identityDocuments ?? []
    ),
    user: { fullName: row.user.fullName },
    transports: (row.transports ?? []).map((transport) => ({
      id: transport.id,
      method: transport.method,
      status: transport.status,
      createdAt: transport.createdAt.toISOString(),
      reviewedAt: transport.reviewedAt?.toISOString() ?? null
    }))
  };
}

async function writeHelperAudit(
  tx: Prisma.TransactionClient,
  input: { actorId: string; action: string; profileId: string; from: HelperStatus | null; to: HelperStatus }
) {
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      action: input.action,
      entity: "HelperProfile",
      entityId: input.profileId,
      metadata: { from: input.from, to: input.to }
    }
  });
}

export function mapHelperApplyConflict(error: unknown): AppError | null {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
    return new AppError("You already have a helper application.", 409, "HELPER_PROFILE_EXISTS");
  }
  return null;
}

export async function applyForHelper(userId: string) {
  const existing = await prisma.helperProfile.findUnique({ where: { userId }, select: { id: true } });
  if (existing) {
    throw new AppError("You already have a helper application.", 409, "HELPER_PROFILE_EXISTS");
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const profile = await tx.helperProfile.create({
      data: { userId, status: HelperStatus.DRAFT },
      select: ownProfileSelect
    });
    await writeHelperAudit(tx, {
      actorId: userId,
      action: "bigie.helper.apply",
      profileId: profile.id,
      from: null,
      to: HelperStatus.DRAFT
    });
      return profile;
    });
  } catch (error) {
    const conflict = mapHelperApplyConflict(error);
    if (conflict) throw conflict;
    throw error;
  }
}

export async function getMyHelperProfile(userId: string) {
  const profile = await prisma.helperProfile.findUnique({
    where: { userId },
    select: {
      ...ownProfileSelect,
      identityDocuments: {
        where: { deletedAt: null, kind: { not: "PUBLIC_PROFILE_PHOTO" } },
        orderBy: { createdAt: "desc" },
        select: { id: true, kind: true, reviewStatus: true, contentType: true, byteSize: true }
      }
    }
  });
  if (!profile) return null;
  const { bigieDocumentUploadsEnabled } = await import("@gigflow/shared");
  return {
    ...profile,
    dateOfBirth: profile.dateOfBirth?.toISOString().slice(0, 10) ?? null,
    idExpiresOn: profile.idExpiresOn?.toISOString().slice(0, 10) ?? null,
    residenceCountry: profile.residenceCountryCode,
    accuracyConfirmedAt: profile.accuracyConfirmedAt?.toISOString() ?? null,
    privacyAcknowledgedAt: profile.privacyAcknowledgedAt?.toISOString() ?? null,
    identityVerifiedAt: profile.identityVerifiedAt?.toISOString() ?? null,
    internationalEligibleAt: profile.internationalEligibleAt?.toISOString() ?? null,
    publicProfilePhotoKey: undefined,
    workEligible: workEligible(profile),
    documentUploadsEnabled: bigieDocumentUploadsEnabled(process.env),
    identityDocumentsComplete: identityDocumentsComplete(profile, profile.identityDocuments),
    identityDocuments: profile.identityDocuments
  };
}

export async function requireApprovedHelper(userId: string) {
  return assertBigieWorkEligible(userId);
}

/** Approved helpers keep work auth. Suspended helpers may read their own accepted history only. */
export async function requireHelperHistoricalRead(userId: string) {
  const profile = await prisma.helperProfile.findUnique({ where: { userId }, select: { status: true } });
  if (profile?.status === HelperStatus.SUSPENDED) {
    return { status: profile.status, workAuthorized: false as const };
  }
  if (profile?.status !== HelperStatus.APPROVED) {
    throw new AppError("Helper approval is required.", 403, "HELPER_NOT_APPROVED");
  }
  return { status: profile.status, workAuthorized: true as const };
}

export async function listHelpers() {
  const page = await listHelpersPage({});
  return page.helpers;
}

export async function helperOverview() {
  const [draft, pending, approved, rejected, suspended] = await Promise.all([
    prisma.helperProfile.count({ where: { status: HelperStatus.DRAFT } }),
    prisma.helperProfile.count({ where: { status: HelperStatus.PENDING } }),
    prisma.helperProfile.count({ where: { status: HelperStatus.APPROVED } }),
    prisma.helperProfile.count({ where: { status: HelperStatus.REJECTED } }),
    prisma.helperProfile.count({ where: { status: HelperStatus.SUSPENDED } })
  ]);
  return {
    statuses: {
      DRAFT: draft,
      PENDING: pending,
      APPROVED: approved,
      REJECTED: rejected,
      SUSPENDED: suspended
    },
    draft,
    pending,
    approved,
    rejected,
    suspended,
    prospective: draft + pending
  };
}

export type HelperListQuery = {
  status?: HelperStatus;
  search?: string;
  cursor?: string;
  limit?: unknown;
};

export async function listHelpersPage(query: HelperListQuery = {}) {
  const limit = parseAdminLimitOrLegacy(query.limit);
  const cursor = decodeAdminCursor(query.cursor);
  const search = identifierSearch(query.search);
  const where: Prisma.HelperProfileWhereInput = {};
  if (query.status) where.status = query.status;
  if (search) {
    where.OR = [{ id: { startsWith: search } }, { userId: { startsWith: search } }];
  }
  if (cursor) {
    where.AND = [
      {
        OR: [
          { createdAt: { lt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { lt: cursor.id } }
        ]
      }
    ];
  }
  const rows = await prisma.helperProfile.findMany({
    where,
    select: adminProfileSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1
  });
  const extra = rows.length > limit;
  const page = extra ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    helpers: page.map(presentAdminHelper),
    nextCursor: extra && last ? encodeAdminCursor(last.createdAt, last.id) : null,
    limit
  };
}

export async function getHelper(profileId: string) {
  const profile = await prisma.helperProfile.findUnique({
    where: { id: profileId },
    select: adminProfileSelect
  });
  if (!profile) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  return presentAdminHelper(profile);
}

export async function listHelperAudit(profileId: string) {
  const exists = await prisma.helperProfile.findUnique({ where: { id: profileId }, select: { id: true } });
  if (!exists) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  const events = await prisma.auditLog.findMany({
    where: { entity: "HelperProfile", entityId: profileId },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { id: true, action: true, actorId: true, createdAt: true, metadata: true }
  });
  return {
    events: events.map((event) => ({
      id: event.id,
      action: event.action,
      actorId: event.actorId,
      createdAt: event.createdAt.toISOString(),
      metadata:
        event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
          ? Object.fromEntries(
              Object.entries(event.metadata as Record<string, unknown>).filter(
                ([key, value]) => (key === "from" || key === "to") && typeof value === "string"
              )
            )
          : null
    }))
  };
}

function selfReviewMessage(nextStatus: HelperStatus): string {
  if (nextStatus === HelperStatus.REJECTED) return "You can't reject your own helper application.";
  if (nextStatus === HelperStatus.SUSPENDED) return "You can't suspend your own helper application.";
  if (nextStatus === HelperStatus.CORRECTIONS_REQUIRED) return "You can't review your own helper application.";
  return "You can't approve your own helper application.";
}

function transitionMessage(nextStatus: HelperStatus): string {
  if (nextStatus === HelperStatus.REJECTED) return "Only a pending application can be rejected.";
  if (nextStatus === HelperStatus.SUSPENDED) return "Only an approved helper can be suspended.";
  if (nextStatus === HelperStatus.CORRECTIONS_REQUIRED) return "Only a pending application can be sent back for corrections.";
  return "Only a pending application can be approved.";
}

/**
 * Unset in production. A positive value pauses before the conditional update so two
 * decisions can overlap in tests. It does not change the status predicate or who may review.
 * Values outside 1..2000 are ignored.
 */
async function pauseForReviewOverlap() {
  const raw = process.env.BIGIE_REVIEW_TEST_DELAY_MS;
  if (!raw) return;
  const delay = Number(raw);
  if (!Number.isInteger(delay) || delay < 1 || delay > 2000) return;
  await new Promise((resolve) => setTimeout(resolve, delay));
}

async function reviewHelper(
  profileId: string,
  adminId: string,
  nextStatus: HelperStatus,
  action: string,
  reason: string | null,
  expectedUpdatedAt?: string
) {
  const profile = await prisma.helperProfile.findUnique({ where: { id: profileId } });
  if (!profile) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  if (profile.userId === adminId) {
    throw new AppError(selfReviewMessage(nextStatus), 403, "SELF_APPROVAL");
  }
  assertExpectedStamp(
    profile.updatedAt.toISOString(),
    expectedUpdatedAt,
    "This helper application changed. Refresh and try again.",
    "HELPER_STALE"
  );
  if (profile.status === nextStatus) {
    const current = await prisma.helperProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: adminProfileSelect
    });
    return presentAdminHelper(current);
  }
  const expected =
    nextStatus === HelperStatus.SUSPENDED
      ? HelperStatus.APPROVED
      : nextStatus === HelperStatus.CORRECTIONS_REQUIRED
        ? HelperStatus.PENDING
        : HelperStatus.PENDING;
  if (profile.status !== expected) {
    throw new AppError(transitionMessage(nextStatus), 409, "INVALID_STATUS_TRANSITION");
  }
  if (nextStatus !== HelperStatus.APPROVED && !reason?.trim()) {
    throw new AppError("Add a reason.", 422, "REASON_REQUIRED");
  }
  let publicProfilePhotoKey: string | null = null;
  if (nextStatus === HelperStatus.APPROVED) {
    await assertIdentityReady(profileId);
  }

  await pauseForReviewOverlap();

  return prisma.$transaction(async (tx) => {
    if (nextStatus === HelperStatus.APPROVED) {
      publicProfilePhotoKey = await releasePublicProfilePhoto(tx, { id: profile.id, userId: profile.userId }, adminId);
    }
    const updated = await tx.helperProfile.updateMany({
      where: { id: profileId, status: expected },
      data: {
        status: nextStatus,
        reviewedAt: new Date(),
        reviewedById: adminId,
        rejectionReason: nextStatus === HelperStatus.APPROVED ? null : reason,
        identityVerifiedAt: nextStatus === HelperStatus.APPROVED ? new Date() : profile.identityVerifiedAt,
        internationalEligibleAt:
          nextStatus === HelperStatus.APPROVED && profile.idDocumentType === "PASSPORT"
            ? new Date()
            : profile.internationalEligibleAt,
        publicProfilePhotoKey: nextStatus === HelperStatus.APPROVED ? publicProfilePhotoKey : profile.publicProfilePhotoKey
      }
    });
    if (updated.count !== 1) {
      throw new AppError("This helper application was already reviewed.", 409, "HELPER_REVIEW_CONFLICT");
    }
    await writeHelperAudit(tx, {
      actorId: adminId,
      action,
      profileId,
      from: expected,
      to: nextStatus
    });
    const saved = await tx.helperProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: adminProfileSelect
    });
    if (
      nextStatus === HelperStatus.APPROVED ||
      nextStatus === HelperStatus.CORRECTIONS_REQUIRED ||
      nextStatus === HelperStatus.REJECTED ||
      nextStatus === HelperStatus.SUSPENDED
    ) {
      await (await import("../notifications/participant-notify.js")).noticeHelperDecision(tx, {
        helperUserId: profile.userId,
        profileId,
        decision:
          nextStatus === HelperStatus.APPROVED
            ? "approved"
            : nextStatus === HelperStatus.CORRECTIONS_REQUIRED
              ? "corrections"
              : nextStatus === HelperStatus.REJECTED
                ? "rejected"
                : "suspended"
      });
    }
    return presentAdminHelper(saved);
  });
}

export function approveHelper(profileId: string, adminId: string, expectedUpdatedAt?: string) {
  return reviewHelper(profileId, adminId, HelperStatus.APPROVED, "bigie.helper.approve", null, expectedUpdatedAt);
}

export function requestHelperCorrections(profileId: string, adminId: string, reason?: string, expectedUpdatedAt?: string) {
  return reviewHelper(
    profileId,
    adminId,
    HelperStatus.CORRECTIONS_REQUIRED,
    "bigie.helper.corrections",
    reason?.trim() || null,
    expectedUpdatedAt
  );
}

export function rejectHelper(profileId: string, adminId: string, reason?: string, expectedUpdatedAt?: string) {
  return reviewHelper(
    profileId,
    adminId,
    HelperStatus.REJECTED,
    "bigie.helper.reject",
    reason?.trim() || null,
    expectedUpdatedAt
  );
}

export async function suspendHelper(
  profileId: string,
  adminId: string,
  reason?: string,
  expectedUpdatedAt?: string
) {
  const profile = await reviewHelper(
    profileId,
    adminId,
    HelperStatus.SUSPENDED,
    "bigie.helper.suspend",
    reason?.trim() || null,
    expectedUpdatedAt
  );
  await openProviderSuspendedReviews(profile.userId);
  return profile;
}

export async function approveInternationalHelper(profileId: string, adminId: string, expectedUpdatedAt?: string) {
  const profile = await prisma.helperProfile.findUnique({ where: { id: profileId } });
  if (!profile) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  if (profile.userId === adminId) {
    throw new AppError("You can't approve your own helper application.", 403, "SELF_APPROVAL");
  }
  assertExpectedStamp(
    profile.updatedAt.toISOString(),
    expectedUpdatedAt,
    "This helper application changed. Refresh and try again.",
    "HELPER_STALE"
  );
  if (profile.status !== HelperStatus.APPROVED || !profile.identityVerifiedAt) {
    throw new AppError("Local identity approval is required first.", 409, "IDENTITY_NOT_VERIFIED");
  }
  const { hasPassportDocument, documentExpired } = await import("./identity.service.js");
  if (documentExpired(profile.idExpiresOn)) {
    throw new AppError("The identity document has expired.", 409, "DOCUMENT_EXPIRED");
  }
  const docs = await prisma.bigieIdentityDocument.findMany({
    where: { helperProfileId: profileId, deletedAt: null }
  });
  if (!hasPassportDocument(profile, docs)) {
    throw new AppError("A valid passport is required for international eligibility.", 409, "PASSPORT_REQUIRED");
  }
  return prisma.$transaction(async (tx) => {
    await tx.bigieIdentityDocument.updateMany({
      where: { helperProfileId: profileId, kind: "PASSPORT_PAGE", deletedAt: null, reviewStatus: "SUBMITTED" },
      data: { reviewStatus: "VERIFIED", reviewedAt: new Date(), reviewedById: adminId }
    });
    await tx.helperProfile.update({
      where: { id: profileId },
      data: { internationalEligibleAt: new Date(), reviewedAt: new Date(), reviewedById: adminId }
    });
    await writeHelperAudit(tx, {
      actorId: adminId,
      action: "bigie.helper.international_approve",
      profileId,
      from: HelperStatus.APPROVED,
      to: HelperStatus.APPROVED
    });
    await (await import("../notifications/participant-notify.js")).noticeHelperDecision(tx, {
      helperUserId: profile.userId,
      profileId,
      decision: "international"
    });
    const saved = await tx.helperProfile.findUniqueOrThrow({ where: { id: profileId }, select: adminProfileSelect });
    return presentAdminHelper(saved);
  });
}

export async function revokeHelper(profileId: string, adminId: string, reason?: string, expectedUpdatedAt?: string) {
  const profile = await prisma.helperProfile.findUnique({ where: { id: profileId } });
  if (!profile) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  if (profile.userId === adminId) {
    throw new AppError("You can't reject your own helper application.", 403, "SELF_APPROVAL");
  }
  assertExpectedStamp(
    profile.updatedAt.toISOString(),
    expectedUpdatedAt,
    "This helper application changed. Refresh and try again.",
    "HELPER_STALE"
  );
  if (profile.status !== HelperStatus.APPROVED && profile.status !== HelperStatus.SUSPENDED) {
    throw new AppError("Only an approved or suspended helper can have verification revoked.", 409, "INVALID_STATUS_TRANSITION");
  }
  if (!reason?.trim()) throw new AppError("Add a reason.", 422, "REASON_REQUIRED");
  return prisma.$transaction(async (tx) => {
    const updated = await tx.helperProfile.updateMany({
      where: { id: profileId, status: profile.status },
      data: {
        status: HelperStatus.REJECTED,
        reviewedAt: new Date(),
        reviewedById: adminId,
        rejectionReason: reason.trim(),
        identityVerifiedAt: null,
        internationalEligibleAt: null,
        publicProfilePhotoKey: null
      }
    });
    if (updated.count !== 1) {
      throw new AppError("This helper application was already reviewed.", 409, "HELPER_REVIEW_CONFLICT");
    }
    await writeHelperAudit(tx, {
      actorId: adminId,
      action: "bigie.helper.revoke",
      profileId,
      from: profile.status,
      to: HelperStatus.REJECTED
    });
    await (await import("../notifications/participant-notify.js")).noticeHelperDecision(tx, {
      helperUserId: profile.userId,
      profileId,
      decision: "revoked"
    });
    const saved = await tx.helperProfile.findUniqueOrThrow({ where: { id: profileId }, select: adminProfileSelect });
    return presentAdminHelper(saved);
  });
}

export async function restoreHelper(profileId: string, adminId: string, expectedUpdatedAt?: string) {
  const profile = await prisma.helperProfile.findUnique({ where: { id: profileId } });
  if (!profile) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  if (profile.userId === adminId) {
    throw new AppError("You can't approve your own helper application.", 403, "SELF_APPROVAL");
  }
  assertExpectedStamp(
    profile.updatedAt.toISOString(),
    expectedUpdatedAt,
    "This helper application changed. Refresh and try again.",
    "HELPER_STALE"
  );
  if (profile.status !== HelperStatus.SUSPENDED) {
    throw new AppError("Only a suspended helper can be restored.", 409, "INVALID_STATUS_TRANSITION");
  }
  if (!profile.identityVerifiedAt || !profile.dateOfBirth) {
    throw new AppError("Identity verification is required before restoring this helper.", 409, "IDENTITY_NOT_VERIFIED");
  }
  return prisma.$transaction(async (tx) => {
    const updated = await tx.helperProfile.updateMany({
      where: { id: profileId, status: HelperStatus.SUSPENDED },
      data: {
        status: HelperStatus.APPROVED,
        reviewedAt: new Date(),
        reviewedById: adminId,
        rejectionReason: null
      }
    });
    if (updated.count !== 1) {
      throw new AppError("This helper application was already reviewed.", 409, "HELPER_REVIEW_CONFLICT");
    }
    await writeHelperAudit(tx, {
      actorId: adminId,
      action: "bigie.helper.restore",
      profileId,
      from: HelperStatus.SUSPENDED,
      to: HelperStatus.APPROVED
    });
    await (await import("../notifications/participant-notify.js")).noticeHelperDecision(tx, {
      helperUserId: profile.userId,
      profileId,
      decision: "approved"
    });
    const saved = await tx.helperProfile.findUniqueOrThrow({ where: { id: profileId }, select: adminProfileSelect });
    return presentAdminHelper(saved);
  });
}
