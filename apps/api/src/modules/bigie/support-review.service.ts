import {
  Prisma,
  type BigieSupportOpenedByRole,
  type BigieSupportReview,
  type BigieSupportReviewReason,
  type BigieTransportMethod
} from "@prisma/client";
import { BIGIE_PROVIDER_SUPPORT_REASONS } from "@gigflow/shared";
import { BIGIE_REVIEW_RECORDED_COPY } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import {
  assertExpectedStamp,
  decodeAdminCursor,
  encodeAdminCursor,
  identifierSearch,
  parseAdminLimitOrLegacy
} from "./admin-list.js";

/**
 * Bigie support queue. One row per task and reason while it is OPEN.
 * Customers open COMPLETION_DISAGREEMENT and CANCEL_AFTER_START.
 * An admin scan opens ACCEPTED_NOT_STARTED and IN_PROGRESS_OVERDUE.
 * Suspending a helper opens PROVIDER_SUSPENDED for that helper's active tasks.
 * Opening, resolving, or scanning a review does not complete the task, change the agreed price,
 * or write a payment, gig, or commerce order.
 *
 * BIGIE_ACCEPTED_NOT_STARTED_HOURS: hours after the confirmed offer was accepted before a scan
 * opens ACCEPTED_NOT_STARTED. Acceptance time is BigieOffer.updatedAt on the CONFIRMED offer.
 * BigieTask.confirmedAt is when the request was opened for offers, so the scan does not use it.
 * BIGIE_IN_PROGRESS_OVERDUE_HOURS: hours after BigieTask.startedAt before a scan opens
 * IN_PROGRESS_OVERDUE.
 * Safe default for each is 24. Blank, zero, negative, and non-numeric values use 24 so a scan
 * cannot flag a task that was just accepted or just started. There is no production cron.
 */

const DEFAULT_THRESHOLD_HOURS = 24;
const MAX_THRESHOLD_HOURS = 24 * 30;

const ACTIVE_PROVIDER_STATUSES = ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"] as const;

export function bigieSupportThresholdHours(
  name: "BIGIE_ACCEPTED_NOT_STARTED_HOURS" | "BIGIE_IN_PROGRESS_OVERDUE_HOURS"
): number {
  const raw = process.env[name]?.trim() ?? "";
  if (!raw) return DEFAULT_THRESHOLD_HOURS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) return DEFAULT_THRESHOLD_HOURS;
  return Math.min(parsed, MAX_THRESHOLD_HOURS);
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function presentCustomerSupportReview(review: Pick<BigieSupportReview, "id" | "reason" | "status">) {
  return {
    id: review.id,
    reason: review.reason,
    status: review.status,
    message: BIGIE_REVIEW_RECORDED_COPY
  };
}

type ReviewTask = {
  status: string;
  customerId?: string;
  acceptedHelperId?: string | null;
  acceptedTransportMethod?: string | null;
  confirmedPriceCents?: number | null;
  updatedAt?: Date;
  cancelledAt?: Date | null;
};

type ReviewRow = BigieSupportReview & { task?: ReviewTask };

function supportRevision(review: Pick<BigieSupportReview, "status" | "assignedAdminId" | "internalNote" | "resolvedAt" | "resolvedById">) {
  return [
    review.status,
    review.assignedAdminId ?? "",
    review.internalNote ?? "",
    review.resolvedAt?.toISOString() ?? "",
    review.resolvedById ?? ""
  ].join("|");
}

function presentAdminListItem(review: ReviewRow) {
  return {
    id: review.id,
    taskId: review.taskId,
    reason: review.reason,
    status: review.status,
    taskStatus: review.task?.status ?? null,
    createdAt: review.createdAt.toISOString(),
    resolvedAt: review.resolvedAt?.toISOString() ?? null,
    assignedAdminId: review.assignedAdminId,
    awaitingAdmin: review.status === "OPEN" && !review.assignedAdminId,
    openedByParticipant: Boolean(review.openedByUserId),
    caseAgeMs: Date.now() - review.createdAt.getTime()
  };
}

function presentAdminDetail(review: ReviewRow) {
  const revision = supportRevision(review);
  return {
    ...presentAdminListItem(review),
    openedByUserId: review.openedByUserId,
    openedByRole: review.openedByRole ?? null,
    participantNote: review.participantNote ?? null,
    resolvedById: review.resolvedById,
    internalNote: review.internalNote,
    resolutionNote: review.resolutionNote,
    expectedUpdatedAt: revision,
    incident: {
      reason: review.reason,
      openedAt: review.createdAt.toISOString(),
      openedByUserId: review.openedByUserId
    },
    currentTask: {
      id: review.taskId,
      status: review.task?.status ?? null,
      acceptedTransportMethod: review.task?.acceptedTransportMethod ?? null,
      confirmedPriceCents: review.task?.confirmedPriceCents ?? null,
      cancelledAt: review.task?.cancelledAt?.toISOString() ?? null,
      expectedUpdatedAt: review.task?.updatedAt?.toISOString() ?? null
    }
  };
}

const detailInclude = {
  task: {
    select: {
      status: true,
      customerId: true,
      acceptedHelperId: true,
      acceptedTransportMethod: true,
      confirmedPriceCents: true,
      updatedAt: true,
      cancelledAt: true
    }
  }
} satisfies Prisma.BigieSupportReviewInclude;

function assertNotOwnCase(adminId: string, task: { customerId: string; acceptedHelperId: string | null } | undefined) {
  if (!task) return;
  if (task.customerId === adminId || task.acceptedHelperId === adminId) {
    throw new AppError("Another admin must handle a case you are a party to.", 403, "SELF_APPROVAL");
  }
}

function cleanParticipantNote(value: string | undefined | null): string | null {
  const note = value?.trim() ?? "";
  return note ? note.slice(0, 500) : null;
}

export async function ensureOpenSupportReview(
  tx: Prisma.TransactionClient,
  input: {
    taskId: string;
    reason: BigieSupportReviewReason;
    openedByUserId: string | null;
    openedByRole?: BigieSupportOpenedByRole | null;
    participantNote?: string | null;
  }
): Promise<{ review: BigieSupportReview; created: boolean }> {
  const participantNote = cleanParticipantNote(input.participantNote);
  const openedByRole: BigieSupportOpenedByRole | null =
    input.openedByRole ?? (input.openedByUserId ? "CUSTOMER" : "SYSTEM");
  const existing = await tx.bigieSupportReview.findFirst({
    where: { taskId: input.taskId, reason: input.reason, status: "OPEN" }
  });
  if (existing) {
    if (input.openedByUserId && participantNote && openedByRole && openedByRole !== "SYSTEM") {
      await upsertParticipantReport(tx, {
        reviewId: existing.id,
        taskId: input.taskId,
        reporterUserId: input.openedByUserId,
        reporterRole: openedByRole,
        note: participantNote
      });
    }
    return { review: existing, created: false };
  }

  const review = await tx.bigieSupportReview.create({
    data: {
      taskId: input.taskId,
      reason: input.reason,
      status: "OPEN",
      openedByUserId: input.openedByUserId,
      openedByRole
    }
  });
  if (input.openedByUserId && participantNote && openedByRole && openedByRole !== "SYSTEM") {
    await upsertParticipantReport(tx, {
      reviewId: review.id,
      taskId: input.taskId,
      reporterUserId: input.openedByUserId,
      reporterRole: openedByRole,
      note: participantNote
    });
  }
  await tx.auditLog.create({
    data: {
      actorId: input.openedByUserId,
      action: "bigie.support_review.open",
      entity: "BigieSupportReview",
      entityId: review.id,
      metadata: {
        taskId: input.taskId,
        reviewId: review.id,
        status: "OPEN",
        reason: input.reason,
        openedByRole,
        ...(participantNote ? { participantNote } : {})
      }
    }
  });
  return { review, created: true };
}

async function upsertParticipantReport(
  tx: Prisma.TransactionClient,
  input: {
    reviewId: string;
    taskId: string;
    reporterUserId: string;
    reporterRole: BigieSupportOpenedByRole;
    note: string;
  }
) {
  await tx.bigieSupportParticipantReport.upsert({
    where: { reviewId_reporterUserId: { reviewId: input.reviewId, reporterUserId: input.reporterUserId } },
    create: {
      reviewId: input.reviewId,
      taskId: input.taskId,
      reporterUserId: input.reporterUserId,
      reporterRole: input.reporterRole,
      note: input.note
    },
    update: { note: input.note }
  });
}

export async function openProviderSupportReview(
  helperId: string,
  taskId: string,
  reason: string,
  note: string
) {
  if (!BIGIE_PROVIDER_SUPPORT_REASONS.includes(reason as (typeof BIGIE_PROVIDER_SUPPORT_REASONS)[number])) {
    throw new AppError("Choose a provider support reason.", 422, "VALIDATION_ERROR");
  }
  const participantNote = cleanParticipantNote(note);
  if (!participantNote) throw new AppError("Add a note.", 422, "VALIDATION_ERROR");

  const result = await prisma.$transaction(async (tx) => {
    const task = await tx.bigieTask.findUnique({
      where: { id: taskId },
      select: { id: true, acceptedHelperId: true, customerId: true, status: true }
    });
    if (!task || task.acceptedHelperId !== helperId) throw new AppError("Request not found.", 404, "NOT_FOUND");
    if (!["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"].includes(task.status)) {
      throw new AppError("That action doesn't match this request.", 409, "INVALID_STATUS_TRANSITION");
    }
    const helper = await tx.helperProfile.findUnique({ where: { userId: helperId }, select: { status: true } });
    if (helper?.status === "SUSPENDED") {
      // historical read is allowed; new work is not. Reporting a safety/custody problem remains allowed.
    }
    const { review } = await ensureOpenSupportReview(tx, {
      taskId,
      reason: reason as BigieSupportReviewReason,
      openedByUserId: helperId,
      openedByRole: "HELPER",
      participantNote
    });
    await (await import("../notifications/participant-notify.js")).noticeProblemReported(tx, {
      recipientUserId: task.customerId,
      taskId,
      reviewId: review.id
    });
    return {
      supportReview: presentCustomerSupportReview(review),
      reviewRecorded: true as const,
      message: BIGIE_REVIEW_RECORDED_COPY,
      independentReport: true as const,
      customerId: task.customerId
    };
  });
  const { afterOutboxCommit } = await import("../notifications/outbox.service.js");
  await afterOutboxCommit();
  const { customerId: _c, ...rest } = result;
  return rest;
}

async function ensureOpenSupportReviewIsolated(input: {
  taskId: string;
  reason: BigieSupportReviewReason;
  openedByUserId: string | null;
}): Promise<{ review: BigieSupportReview; created: boolean }> {
  try {
    return await prisma.$transaction((tx) => ensureOpenSupportReview(tx, input), { timeout: 15000 });
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    const review = await prisma.bigieSupportReview.findFirst({
      where: { taskId: input.taskId, reason: input.reason, status: "OPEN" }
    });
    if (!review) throw error;
    return { review, created: false };
  }
}

export async function openTransportSuspendedReviews(helperUserId: string, method: BigieTransportMethod) {
  const tasks = await prisma.bigieTask.findMany({
    where: {
      acceptedHelperId: helperUserId,
      acceptedTransportMethod: method,
      status: { in: [...ACTIVE_PROVIDER_STATUSES] }
    },
    select: { id: true }
  });
  let opened = 0;
  for (const task of tasks) {
    const result = await ensureOpenSupportReviewIsolated({
      taskId: task.id,
      reason: "TRANSPORT_SUSPENDED",
      openedByUserId: null
    });
    if (result.created) opened += 1;
  }
  return { opened };
}

export async function openProviderSuspendedReviews(helperUserId: string) {
  const tasks = await prisma.bigieTask.findMany({
    where: { acceptedHelperId: helperUserId, status: { in: [...ACTIVE_PROVIDER_STATUSES] } },
    select: { id: true }
  });
  let opened = 0;
  for (const task of tasks) {
    const result = await ensureOpenSupportReviewIsolated({
      taskId: task.id,
      reason: "PROVIDER_SUSPENDED",
      openedByUserId: null
    });
    if (result.created) opened += 1;
  }
  return { opened };
}

export async function scanBigieSupportReviews() {
  const acceptedHours = bigieSupportThresholdHours("BIGIE_ACCEPTED_NOT_STARTED_HOURS");
  const progressHours = bigieSupportThresholdHours("BIGIE_IN_PROGRESS_OVERDUE_HOURS");
  const acceptedBefore = new Date(Date.now() - acceptedHours * 60 * 60 * 1000);
  const progressBefore = new Date(Date.now() - progressHours * 60 * 60 * 1000);

  const accepted = await prisma.bigieOffer.findMany({
    where: {
      status: "CONFIRMED",
      updatedAt: { lt: acceptedBefore },
      task: { status: "OFFER_ACCEPTED" }
    },
    select: { taskId: true }
  });
  const running = await prisma.bigieTask.findMany({
    where: { status: "IN_PROGRESS", startedAt: { not: null, lt: progressBefore } },
    select: { id: true }
  });

  const openedReviews: Array<{ id: string; taskId: string; reason: BigieSupportReviewReason; status: "OPEN" }> = [];
  const seenAccepted = new Set<string>();
  for (const offer of accepted) {
    if (seenAccepted.has(offer.taskId)) continue;
    seenAccepted.add(offer.taskId);
    const result = await ensureOpenSupportReviewIsolated({
      taskId: offer.taskId,
      reason: "ACCEPTED_NOT_STARTED",
      openedByUserId: null
    });
    if (result.created) {
      openedReviews.push({
        id: result.review.id,
        taskId: result.review.taskId,
        reason: result.review.reason,
        status: "OPEN"
      });
    }
  }
  for (const task of running) {
    const result = await ensureOpenSupportReviewIsolated({
      taskId: task.id,
      reason: "IN_PROGRESS_OVERDUE",
      openedByUserId: null
    });
    if (result.created) {
      openedReviews.push({
        id: result.review.id,
        taskId: result.review.taskId,
        reason: result.review.reason,
        status: "OPEN"
      });
    }
  }

  return {
    opened: openedReviews.length,
    acceptedNotStartedHours: acceptedHours,
    inProgressOverdueHours: progressHours,
    reviews: openedReviews
  };
}

export async function supportReviewOverview() {
  const [
    open,
    resolved,
    completionDisagreement,
    cancelAfterStart,
    providerSuspended,
    transportSuspended,
    unassigned
  ] = await Promise.all([
    prisma.bigieSupportReview.count({ where: { status: "OPEN" } }),
    prisma.bigieSupportReview.count({ where: { status: "RESOLVED" } }),
    prisma.bigieSupportReview.count({ where: { status: "OPEN", reason: "COMPLETION_DISAGREEMENT" } }),
    prisma.bigieSupportReview.count({ where: { status: "OPEN", reason: "CANCEL_AFTER_START" } }),
    prisma.bigieSupportReview.count({ where: { status: "OPEN", reason: "PROVIDER_SUSPENDED" } }),
    prisma.bigieSupportReview.count({ where: { status: "OPEN", reason: "TRANSPORT_SUSPENDED" } }),
    prisma.bigieSupportReview.count({ where: { status: "OPEN", assignedAdminId: null } })
  ]);
  return {
    statuses: { OPEN: open, RESOLVED: resolved },
    open,
    resolved,
    completionDisagreement,
    cancelAfterStart,
    providerSuspended,
    transportSuspended,
    unassigned
  };
}

export async function listSupportReviews(filters: { status?: "OPEN" | "RESOLVED"; reason?: BigieSupportReviewReason }) {
  const page = await listSupportReviewsPage(filters);
  return page.reviews;
}

export type SupportListQuery = {
  status?: "OPEN" | "RESOLVED";
  reason?: BigieSupportReviewReason;
  assigned?: "unassigned" | "assigned" | "mine";
  search?: string;
  cursor?: string;
  limit?: unknown;
  adminId?: string;
};

export async function listSupportReviewsPage(query: SupportListQuery = {}) {
  const limit = parseAdminLimitOrLegacy(query.limit);
  const cursor = decodeAdminCursor(query.cursor);
  const search = identifierSearch(query.search);
  const where: Prisma.BigieSupportReviewWhereInput = {};
  if (query.status) where.status = query.status;
  if (query.reason) where.reason = query.reason;
  if (query.assigned === "unassigned") where.assignedAdminId = null;
  if (query.assigned === "assigned") where.assignedAdminId = { not: null };
  if (query.assigned === "mine" && query.adminId) where.assignedAdminId = query.adminId;
  if (search) {
    where.OR = [{ id: { startsWith: search } }, { taskId: { startsWith: search } }];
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
  const rows = await prisma.bigieSupportReview.findMany({
    where,
    include: detailInclude,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1
  });
  const extra = rows.length > limit;
  const page = extra ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    reviews: page.map(presentAdminListItem),
    nextCursor: extra && last ? encodeAdminCursor(last.createdAt, last.id) : null,
    limit
  };
}

function participantNoteFromMetadata(metadata: unknown): string | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const note = (metadata as Record<string, unknown>).participantNote;
  return typeof note === "string" && note.trim() ? note.trim().slice(0, 500) : null;
}

export async function getSupportReview(reviewId: string) {
  const review = await prisma.bigieSupportReview.findUnique({ where: { id: reviewId }, include: detailInclude });
  if (!review) throw new AppError("Support review not found.", 404, "NOT_FOUND");
  const opened = await prisma.auditLog.findFirst({
    where: { entity: "BigieSupportReview", entityId: reviewId, action: "bigie.support_review.open" },
    orderBy: { createdAt: "asc" },
    select: { metadata: true }
  });
  const reports = await prisma.bigieSupportParticipantReport.findMany({
    where: { reviewId },
    orderBy: { createdAt: "asc" },
    select: { id: true, reporterRole: true, createdAt: true, note: true }
  });
  return {
    ...presentAdminDetail(review),
    participantNote: review.participantNote ?? participantNoteFromMetadata(opened?.metadata),
    participantReports: reports.map((row) => ({
      id: row.id,
      reporterRole: row.reporterRole,
      createdAt: row.createdAt.toISOString(),
      note: row.note
    }))
  };
}

export async function listSupportReviewAudit(reviewId: string) {
  const exists = await prisma.bigieSupportReview.findUnique({ where: { id: reviewId }, select: { id: true } });
  if (!exists) throw new AppError("Support review not found.", 404, "NOT_FOUND");
  const events = await prisma.auditLog.findMany({
    where: { entity: "BigieSupportReview", entityId: reviewId },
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
              ["taskId", "reviewId", "status", "reason", "participantNote"]
                .map((key) => [key, (event.metadata as Record<string, unknown>)[key]] as const)
                .filter(([, value]) => typeof value === "string")
            )
          : null
    }))
  };
}

export async function updateSupportReview(
  adminId: string,
  reviewId: string,
  input: { assignToSelf?: boolean; internalNote?: string; expectedUpdatedAt?: string }
) {
  const existing = await prisma.bigieSupportReview.findUnique({ where: { id: reviewId }, include: detailInclude });
  if (!existing) throw new AppError("Support review not found.", 404, "NOT_FOUND");
  assertNotOwnCase(adminId, existing.task);
  assertExpectedStamp(
    supportRevision(existing),
    input.expectedUpdatedAt,
    "This support review changed. Refresh and try again.",
    "REVIEW_STALE"
  );

  const nextNote = input.internalNote === undefined ? undefined : input.internalNote.trim().slice(0, 2000) || null;
  const assign = input.assignToSelf === true;
  if (!assign && nextNote === undefined) {
    throw new AppError("Assign yourself or add a note.", 422, "VALIDATION_ERROR");
  }

  if (
    existing.assignedAdminId &&
    existing.assignedAdminId !== adminId &&
    (assign || nextNote !== undefined)
  ) {
    throw new AppError("Another admin already owns this review.", 409, "REVIEW_OWNED");
  }

  const sameAssign = !assign || existing.assignedAdminId === adminId;
  const sameNote = nextNote === undefined || (existing.internalNote ?? null) === nextNote;
  if (sameAssign && sameNote) return presentAdminDetail(existing);

  const updated = await prisma.bigieSupportReview.update({
    where: { id: reviewId },
    data: {
      ...(assign ? { assignedAdminId: adminId } : {}),
      ...(nextNote !== undefined ? { internalNote: nextNote } : {})
    },
    include: detailInclude
  });
  return presentAdminDetail(updated);
}

export async function resolveSupportReview(
  adminId: string,
  reviewId: string,
  resolutionNote: string,
  expectedUpdatedAt?: string
) {
  const note = resolutionNote.trim().slice(0, 2000);
  if (!note) throw new AppError("Add a resolution note.", 422, "VALIDATION_ERROR");

  return prisma.$transaction(async (tx) => {
    const existing = await tx.bigieSupportReview.findUnique({ where: { id: reviewId }, include: detailInclude });
    if (!existing) throw new AppError("Support review not found.", 404, "NOT_FOUND");
    assertNotOwnCase(adminId, existing.task);
    assertExpectedStamp(
      supportRevision(existing),
      expectedUpdatedAt,
      "This support review changed. Refresh and try again.",
      "REVIEW_STALE"
    );
    if (existing.assignedAdminId && existing.assignedAdminId !== adminId) {
      throw new AppError("Another admin already owns this review.", 409, "REVIEW_OWNED");
    }
    if (existing.status === "RESOLVED") return presentAdminDetail(existing);

    const moved = await tx.bigieSupportReview.updateMany({
      where: { id: reviewId, status: "OPEN" },
      data: {
        status: "RESOLVED",
        resolvedAt: new Date(),
        resolvedById: adminId,
        resolutionNote: note
      }
    });
    if (moved.count !== 1) {
      const current = await tx.bigieSupportReview.findUnique({ where: { id: reviewId }, include: detailInclude });
      if (current?.status === "RESOLVED") return presentAdminDetail(current);
      throw new AppError("Support review not found.", 404, "NOT_FOUND");
    }

    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: "bigie.support_review.resolve",
        entity: "BigieSupportReview",
        entityId: reviewId,
        metadata: { taskId: existing.taskId, reviewId, status: "RESOLVED" }
      }
    });

    const updated = await tx.bigieSupportReview.findUniqueOrThrow({ where: { id: reviewId }, include: detailInclude });
    return presentAdminDetail(updated);
  });
}

function adminTaskSummary(task: {
  id: string;
  status: string;
  confirmedPriceCents: number | null;
  cancelledAt: Date | null;
}) {
  return {
    id: task.id,
    status: task.status,
    confirmedPriceCents: task.confirmedPriceCents,
    cancelledAt: task.cancelledAt?.toISOString() ?? null
  };
}

export async function forceCancelBigieTask(
  adminId: string,
  taskId: string,
  reason: string,
  expectedUpdatedAt?: string
) {
  const cancellationReason = reason.trim().slice(0, 500);
  if (!cancellationReason) throw new AppError("Add a reason before cancelling.", 422, "VALIDATION_ERROR");

  return prisma.$transaction(
    async (tx) => {
      const locked = await tx.$queryRaw<
        Array<{
          id: string;
          status: string;
          customerId: string;
          acceptedHelperId: string | null;
          confirmedPriceCents: number | null;
          updatedAt: Date;
        }>
      >`
        SELECT "id", "status"::text AS "status", "customerId", "acceptedHelperId", "confirmedPriceCents", "updatedAt"
        FROM "BigieTask"
        WHERE "id" = ${taskId}
        FOR UPDATE
      `;
      const task = locked[0];
      if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (task.customerId === adminId || task.acceptedHelperId === adminId) {
        throw new AppError("You can't force-cancel your own request.", 403, "SELF_FORCE_CANCEL");
      }
      assertExpectedStamp(
        task.updatedAt.toISOString(),
        expectedUpdatedAt,
        "This request changed. Refresh and try again.",
        "TASK_STALE"
      );
      if (task.status === "CANCELLED") {
        const current = await tx.bigieTask.findUniqueOrThrow({
          where: { id: taskId },
          select: { id: true, status: true, confirmedPriceCents: true, cancelledAt: true }
        });
        return { task: adminTaskSummary(current), idempotent: true };
      }

      const moved = await tx.bigieTask.updateMany({
        where: { id: taskId, status: { not: "CANCELLED" } },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason,
          cancelledByUserId: adminId
        }
      });
      if (moved.count !== 1) {
        const current = await tx.bigieTask.findUnique({
          where: { id: taskId },
          select: { id: true, status: true, confirmedPriceCents: true, cancelledAt: true }
        });
        if (current?.status === "CANCELLED") return { task: adminTaskSummary(current), idempotent: true };
        throw new AppError("That action doesn't match this request.", 409, "INVALID_STATUS_TRANSITION");
      }

      await tx.auditLog.create({
        data: {
          actorId: adminId,
          action: "bigie.task.force_cancel",
          entity: "BigieTask",
          entityId: taskId,
          metadata: { taskId, status: "CANCELLED", reason: cancellationReason }
        }
      });

      const updated = await tx.bigieTask.findUniqueOrThrow({
        where: { id: taskId },
        select: { id: true, status: true, confirmedPriceCents: true, cancelledAt: true }
      });
      return { task: adminTaskSummary(updated), idempotent: false };
    },
    { timeout: 15000 }
  );
}
