import { BigieTransportMethod, BigieTransportStatus, Prisma } from "@prisma/client";
import { bigieMotorizedEnabled, isBigieTransportMethod } from "@gigflow/shared";
import { isMotorizedMethod } from "./eligibility.service.js";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import {
  assertExpectedStamp,
  decodeAdminCursor,
  encodeAdminCursor,
  identifierSearch,
  parseAdminLimitOrLegacy
} from "./admin-list.js";
import { openTransportSuspendedReviews } from "./support-review.service.js";

const ownTransportSelect = {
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
  reviewedAt: true
} satisfies Prisma.BigieTransportProfileSelect;

const adminTransportSelect = {
  id: true,
  userId: true,
  helperProfileId: true,
  method: true,
  status: true,
  statusReason: true,
  capacityNote: true,
  reviewedAt: true,
  reviewedById: true,
  licenceStatus: true,
  registrationStatus: true,
  insuranceStatus: true,
  suitabilityStatus: true,
  createdAt: true,
  updatedAt: true,
  user: { select: { fullName: true } },
  helperProfile: { select: { status: true } }
} satisfies Prisma.BigieTransportProfileSelect;

function mapTransportConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

async function pauseForReviewOverlap() {
  const raw = process.env.BIGIE_REVIEW_TEST_DELAY_MS;
  if (!raw) return;
  const delay = Number(raw);
  if (!Number.isInteger(delay) || delay < 1 || delay > 2000) return;
  await new Promise((resolve) => setTimeout(resolve, delay));
}

async function writeTransportAudit(
  tx: Prisma.TransactionClient,
  input: {
    actorId: string;
    action: string;
    profileId: string;
    userId: string;
    method: BigieTransportMethod;
    from: BigieTransportStatus | null;
    to: BigieTransportStatus;
  }
) {
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      action: input.action,
      entity: "BigieTransportProfile",
      entityId: input.profileId,
      metadata: {
        transportProfileId: input.profileId,
        userId: input.userId,
        method: input.method,
        from: input.from,
        to: input.to
      }
    }
  });
}

export async function listMyTransport(userId: string) {
  return prisma.bigieTransportProfile.findMany({
    where: { userId },
    select: ownTransportSelect,
    orderBy: { method: "asc" }
  });
}

export async function applyForTransport(userId: string, methodRaw: string) {
  if (!isBigieTransportMethod(methodRaw)) {
    throw new AppError("Choose a transport method DUTS already supports.", 400, "VALIDATION_ERROR");
  }
  if (isMotorizedMethod(methodRaw) && !bigieMotorizedEnabled(process.env)) {
    throw new AppError("Motorized Bigie transport is not available yet.", 403, "MOTORIZED_DISABLED");
  }
  const method = methodRaw;
  const helper = await prisma.helperProfile.findUnique({ where: { userId }, select: { id: true, status: true } });
  if (!helper) throw new AppError("Apply as a helper before adding a transport method.", 404, "HELPER_NOT_FOUND");

  const existing = await prisma.bigieTransportProfile.findUnique({
    where: { userId_method: { userId, method } },
    select: ownTransportSelect
  });
  if (existing) return { profile: existing, created: false as const };

  try {
    const profile = await prisma.$transaction(async (tx) => {
      const created = await tx.bigieTransportProfile.create({
        data: {
          helperProfileId: helper.id,
          userId,
          method,
          status: BigieTransportStatus.PENDING
        },
        select: ownTransportSelect
      });
      await writeTransportAudit(tx, {
        actorId: userId,
        action: "bigie.transport.apply",
        profileId: created.id,
        userId,
        method,
        from: null,
        to: BigieTransportStatus.PENDING
      });
      const unchanged = await tx.helperProfile.findUnique({ where: { id: helper.id }, select: { status: true } });
      if (unchanged?.status !== helper.status) {
        throw new AppError("Transport application could not be saved.", 409, "TRANSPORT_APPLY_CONFLICT");
      }
      return created;
    });
    return { profile, created: true as const };
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (!mapTransportConflict(error)) throw error;
    const raced = await prisma.bigieTransportProfile.findUnique({
      where: { userId_method: { userId, method } },
      select: ownTransportSelect
    });
    if (raced) return { profile: raced, created: false as const };
    throw new AppError("You already applied for that transport method.", 409, "TRANSPORT_EXISTS");
  }
}

function presentAdminTransport(row: {
  id: string;
  userId: string;
  helperProfileId: string;
  method: BigieTransportMethod;
  status: BigieTransportStatus;
  statusReason: string | null;
  capacityNote: string | null;
  reviewedAt: Date | null;
  reviewedById: string | null;
  licenceStatus: string;
  registrationStatus: string;
  insuranceStatus: string;
  suitabilityStatus: string;
  createdAt: Date;
  updatedAt: Date;
  user: { fullName: string };
  helperProfile: { status: string };
}) {
  return {
    id: row.id,
    userId: row.userId,
    helperProfileId: row.helperProfileId,
    method: row.method,
    status: row.status,
    statusReason: row.statusReason,
    capacityNote: row.capacityNote,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reviewedById: row.reviewedById,
    licenceStatus: row.licenceStatus,
    registrationStatus: row.registrationStatus,
    insuranceStatus: row.insuranceStatus,
    suitabilityStatus: row.suitabilityStatus,
    documentCheckClaim: "recorded_not_legal" as const,
    documentChecksNote:
      "Document check statuses are recorded DUTS operating checks. They are not legally verified. Approving a method is not document verification. Approving one car method does not approve every car.",
    methodApprovalNote:
      "Approving this method allows bidding for this method only. It does not verify documents, grant WORKER or ADMIN, or change DUTS courier approval.",
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expectedUpdatedAt: row.updatedAt.toISOString(),
    user: { fullName: row.user.fullName },
    helperProfile: { status: row.helperProfile.status }
  };
}

export async function transportOverview() {
  const [pending, approved, rejected, suspended] = await Promise.all([
    prisma.bigieTransportProfile.count({ where: { status: BigieTransportStatus.PENDING } }),
    prisma.bigieTransportProfile.count({ where: { status: BigieTransportStatus.APPROVED } }),
    prisma.bigieTransportProfile.count({ where: { status: BigieTransportStatus.REJECTED } }),
    prisma.bigieTransportProfile.count({ where: { status: BigieTransportStatus.SUSPENDED } })
  ]);
  return {
    statuses: {
      PENDING: pending,
      APPROVED: approved,
      REJECTED: rejected,
      SUSPENDED: suspended
    },
    pending,
    approved,
    rejected,
    suspended
  };
}

export async function listTransportProfiles(status?: BigieTransportStatus) {
  const page = await listTransportProfilesPage({ status });
  return page.profiles;
}

export type TransportListQuery = {
  status?: BigieTransportStatus;
  method?: BigieTransportMethod;
  search?: string;
  cursor?: string;
  limit?: unknown;
};

export async function listTransportProfilesPage(query: TransportListQuery = {}) {
  const limit = parseAdminLimitOrLegacy(query.limit);
  const cursor = decodeAdminCursor(query.cursor);
  const search = identifierSearch(query.search);
  const where: Prisma.BigieTransportProfileWhereInput = {};
  if (query.status) where.status = query.status;
  if (query.method) where.method = query.method;
  if (search) {
    where.OR = [
      { id: { startsWith: search } },
      { userId: { startsWith: search } },
      { helperProfileId: { startsWith: search } }
    ];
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
  const rows = await prisma.bigieTransportProfile.findMany({
    where,
    select: adminTransportSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1
  });
  const extra = rows.length > limit;
  const page = extra ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    profiles: page.map(presentAdminTransport),
    nextCursor: extra && last ? encodeAdminCursor(last.createdAt, last.id) : null,
    limit
  };
}

export async function getTransportProfile(profileId: string) {
  const profile = await prisma.bigieTransportProfile.findUnique({
    where: { id: profileId },
    select: adminTransportSelect
  });
  if (!profile) throw new AppError("Transport application not found.", 404, "TRANSPORT_NOT_FOUND");
  const presented = presentAdminTransport(profile);
  const [vehicles, documents] = await Promise.all([
    prisma.bigieTransportVehicle.findMany({
      where: { transportProfileId: profileId },
      orderBy: { createdAt: "asc" },
      select: {
        id: true,
        method: true,
        plateLast4: true,
        makeModelNote: true,
        status: true,
        statusReason: true,
        reviewedAt: true,
        createdAt: true,
        updatedAt: true
      }
    }),
    prisma.bigieTransportDocument.findMany({
      where: { transportProfileId: profileId },
      orderBy: { uploadedAt: "desc" },
      select: {
        id: true,
        vehicleId: true,
        kind: true,
        contentType: true,
        byteSize: true,
        uploadedAt: true,
        reviewStatus: true,
        reviewedAt: true,
        expiresAt: true,
        rejectionReason: true
      }
    })
  ]);
  return {
    ...presented,
    vehicles: vehicles.map((row) => ({
      ...row,
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      expectedUpdatedAt: row.updatedAt.toISOString()
    })),
    documents: documents.map((row) => ({
      ...row,
      uploadedAt: row.uploadedAt.toISOString(),
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      verificationClaim: "duts_operating_check_not_legal" as const
    }))
  };
}

export async function listTransportAudit(profileId: string) {
  const exists = await prisma.bigieTransportProfile.findUnique({
    where: { id: profileId },
    select: { id: true }
  });
  if (!exists) throw new AppError("Transport application not found.", 404, "TRANSPORT_NOT_FOUND");
  const events = await prisma.auditLog.findMany({
    where: { entity: "BigieTransportProfile", entityId: profileId },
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
              ["transportProfileId", "userId", "method", "from", "to"]
                .map((key) => [key, (event.metadata as Record<string, unknown>)[key]] as const)
                .filter(([, value]) => typeof value === "string")
            )
          : null
    }))
  };
}

function selfReviewMessage(nextStatus: BigieTransportStatus): string {
  if (nextStatus === BigieTransportStatus.REJECTED) return "You can't reject your own transport method.";
  if (nextStatus === BigieTransportStatus.SUSPENDED) return "You can't suspend your own transport method.";
  return "You can't approve your own transport method.";
}

function transitionMessage(nextStatus: BigieTransportStatus): string {
  if (nextStatus === BigieTransportStatus.REJECTED) return "Only a pending transport method can be rejected.";
  if (nextStatus === BigieTransportStatus.SUSPENDED) return "Only an approved transport method can be suspended.";
  return "Only a pending transport method can be approved.";
}

async function reviewTransport(
  profileId: string,
  adminId: string,
  nextStatus: BigieTransportStatus,
  action: string,
  reason: string | null,
  expectedUpdatedAt?: string
) {
  const profile = await prisma.bigieTransportProfile.findUnique({ where: { id: profileId } });
  if (!profile) throw new AppError("Transport application not found.", 404, "TRANSPORT_NOT_FOUND");
  if (profile.userId === adminId) {
    throw new AppError(selfReviewMessage(nextStatus), 403, "SELF_APPROVAL");
  }
  assertExpectedStamp(
    profile.updatedAt.toISOString(),
    expectedUpdatedAt,
    "This transport method changed. Refresh and try again.",
    "TRANSPORT_STALE"
  );
  if (profile.status === nextStatus) {
    const current = await prisma.bigieTransportProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: adminTransportSelect
    });
    return presentAdminTransport(current);
  }
  const expected = nextStatus === BigieTransportStatus.SUSPENDED ? BigieTransportStatus.APPROVED : BigieTransportStatus.PENDING;
  if (profile.status !== expected) {
    throw new AppError(transitionMessage(nextStatus), 409, "INVALID_STATUS_TRANSITION");
  }

  await pauseForReviewOverlap();

  return prisma.$transaction(async (tx) => {
    const updated = await tx.bigieTransportProfile.updateMany({
      where: { id: profileId, status: expected },
      data: {
        status: nextStatus,
        reviewedAt: new Date(),
        reviewedById: adminId,
        statusReason: nextStatus === BigieTransportStatus.APPROVED ? null : reason
      }
    });
    if (updated.count !== 1) {
      throw new AppError("This transport method was already reviewed.", 409, "TRANSPORT_REVIEW_CONFLICT");
    }
    await writeTransportAudit(tx, {
      actorId: adminId,
      action,
      profileId,
      userId: profile.userId,
      method: profile.method,
      from: expected,
      to: nextStatus
    });
    const saved = await tx.bigieTransportProfile.findUniqueOrThrow({
      where: { id: profileId },
      select: adminTransportSelect
    });
    return presentAdminTransport(saved);
  });
}

export function approveTransport(profileId: string, adminId: string, expectedUpdatedAt?: string) {
  return reviewTransport(
    profileId,
    adminId,
    BigieTransportStatus.APPROVED,
    "bigie.transport.approve",
    null,
    expectedUpdatedAt
  );
}

export function rejectTransport(profileId: string, adminId: string, reason?: string, expectedUpdatedAt?: string) {
  return reviewTransport(
    profileId,
    adminId,
    BigieTransportStatus.REJECTED,
    "bigie.transport.reject",
    reason?.trim() || null,
    expectedUpdatedAt
  );
}

export async function suspendTransport(
  profileId: string,
  adminId: string,
  reason?: string,
  expectedUpdatedAt?: string
) {
  const before = await prisma.bigieTransportProfile.findUnique({
    where: { id: profileId },
    select: { userId: true, method: true }
  });
  const profile = await reviewTransport(
    profileId,
    adminId,
    BigieTransportStatus.SUSPENDED,
    "bigie.transport.suspend",
    reason?.trim() || null,
    expectedUpdatedAt
  );
  if (before) {
    await openTransportSuspendedReviews(before.userId, before.method);
  }
  return profile;
}

export async function approvedTransportMethods(userId: string) {
  const rows = await prisma.bigieTransportProfile.findMany({
    where: { userId, status: BigieTransportStatus.APPROVED },
    select: { method: true }
  });
  return rows.map((row) => row.method);
}
