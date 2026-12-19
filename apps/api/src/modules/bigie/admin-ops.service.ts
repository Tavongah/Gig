/**
 * Stage J2 operations reads that must not live in helper/transport/support
 * mutation services (those files are source-checked for isolation).
 * No new tables. No CommerceOrder, Gig, or Payment writes.
 */
import { HelperStatus, Prisma, type BigieTaskStatus } from "@prisma/client";
import {
  bigieLooksLikeGoodsMovement,
  bigiePackageCustodyNote,
  parseBigieEnabled
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { loadCustodySummary } from "./custody.service.js";
import {
  decodeAdminCursor,
  encodeAdminCursor,
  identifierSearch,
  parseAdminLimitOrLegacy
} from "./admin-list.js";

const LIVE_TASK_STATUSES: BigieTaskStatus[] = [
  "OPEN_FOR_OFFERS",
  "OFFER_ACCEPTED",
  "IN_PROGRESS",
  "AWAITING_CUSTOMER_CONFIRMATION"
];

const TASK_STATUSES: BigieTaskStatus[] = [
  "DRAFT",
  "OPEN_FOR_OFFERS",
  "OFFER_ACCEPTED",
  "IN_PROGRESS",
  "AWAITING_CUSTOMER_CONFIRMATION",
  "COMPLETED",
  "CANCELLED"
];

export async function getHelperAccountSnapshot(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      roles: true,
      defaultRole: true,
      accountStatus: true,
      workerProfile: { select: { courierApprovalStatus: true } }
    }
  });
  if (!user) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  return {
    userId: user.id,
    roles: user.roles,
    defaultRole: user.defaultRole,
    accountStatus: user.accountStatus,
    courierApprovalStatus: user.workerProfile?.courierApprovalStatus ?? null
  };
}

export async function bigieOperationsCounts() {
  if (!parseBigieEnabled(process.env.BIGIE_ENABLED)) {
    return {
      supportOpen: null as number | null,
      helperPending: null as number | null,
      transportPending: null as number | null,
      liveTasks: null as number | null,
      bigieAvailable: false
    };
  }
  const [supportOpen, helperPending, transportPending, liveTasks] = await Promise.all([
    prisma.bigieSupportReview.count({ where: { status: "OPEN" } }),
    prisma.helperProfile.count({ where: { status: HelperStatus.PENDING } }),
    prisma.bigieTransportProfile.count({ where: { status: "PENDING" } }),
    prisma.bigieTask.count({ where: { status: { in: LIVE_TASK_STATUSES } } })
  ]);
  return {
    supportOpen,
    helperPending,
    transportPending,
    liveTasks,
    bigieAvailable: true
  };
}

export async function taskMonitorOverview() {
  const counts = await prisma.bigieTask.groupBy({
    by: ["status"],
    _count: { _all: true }
  });
  const statuses = Object.fromEntries(TASK_STATUSES.map((status) => [status, 0])) as Record<
    BigieTaskStatus,
    number
  >;
  for (const row of counts) {
    statuses[row.status] = row._count._all;
  }
  const live = LIVE_TASK_STATUSES.reduce((sum, status) => sum + statuses[status], 0);
  const submitted = { status: { not: "DRAFT" as const } };
  const [requests, local, international, awaitingAvailability, accepted, completed, helpers, feeRows, originRows, destinationRows] =
    await Promise.all([
      prisma.bigieTask.count({ where: submitted }),
      prisma.bigieTask.count({ where: { ...submitted, OR: [{ deliveryScope: "LOCAL" }, { deliveryScope: null }] } }),
      prisma.bigieTask.count({ where: { ...submitted, deliveryScope: "INTERNATIONAL" } }),
      prisma.bigieTask.count({ where: { awaitingAvailability: true, status: { not: "CANCELLED" } } }),
      prisma.bigieTask.count({
        where: { status: { in: ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION", "COMPLETED"] } }
      }),
      prisma.bigieTask.count({ where: { status: "COMPLETED" } }),
      prisma.helperProfile.count(),
      prisma.bigieTask.findMany({
        where: { ...submitted, customerOfferCents: { not: null } },
        select: { customerOfferCents: true }
      }),
      prisma.bigieTask.groupBy({
        by: ["locationCountry"],
        where: { ...submitted, deliveryScope: "INTERNATIONAL" },
        _count: { _all: true }
      }),
      prisma.bigieTask.groupBy({
        by: ["destinationCountry"],
        where: { ...submitted, deliveryScope: "INTERNATIONAL" },
        _count: { _all: true }
      })
    ]);
  const fees = feeRows.map((row) => row.customerOfferCents ?? 0).filter((value) => value > 0);
  const proposedFeeAverageCents = fees.length ? Math.round(fees.reduce((sum, value) => sum + value, 0) / fees.length) : 0;
  return {
    statuses,
    live,
    demand: {
      requests,
      local,
      international,
      awaitingAvailability,
      accepted,
      completed,
      prospectiveBigies: helpers,
      proposedFeeAverageCents,
      origins: originRows
        .filter((row) => row.locationCountry)
        .map((row) => ({ country: row.locationCountry, count: row._count._all })),
      destinations: destinationRows
        .filter((row) => row.destinationCountry)
        .map((row) => ({ country: row.destinationCountry, count: row._count._all }))
    }
  };
}

export type TaskListQuery = {
  status?: BigieTaskStatus;
  search?: string;
  cursor?: string;
  limit?: unknown;
};

const taskListSelect = {
  id: true,
  status: true,
  category: true,
  createdAt: true,
  updatedAt: true,
  acceptedTransportMethod: true,
  confirmedPriceCents: true,
  customerOfferCents: true,
  acceptedHelperId: true,
  deliveryScope: true,
  awaitingAvailability: true,
  locationCountry: true,
  destinationCountry: true,
  locationCity: true,
  destinationCity: true,
  _count: { select: { offers: true, supportReviews: true } }
} satisfies Prisma.BigieTaskSelect;

function presentTaskListItem(row: {
  id: string;
  status: BigieTaskStatus;
  category: string | null;
  createdAt: Date;
  updatedAt: Date;
  acceptedTransportMethod: string | null;
  confirmedPriceCents: number | null;
  customerOfferCents: number | null;
  acceptedHelperId: string | null;
  deliveryScope: string | null;
  awaitingAvailability: boolean;
  locationCountry: string | null;
  destinationCountry: string | null;
  locationCity: string | null;
  destinationCity: string | null;
  _count: { offers: number; supportReviews: number };
}) {
  return {
    id: row.id,
    status: row.status,
    category: row.status === "DRAFT" ? null : row.category,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    expectedUpdatedAt: row.updatedAt.toISOString(),
    acceptedTransportMethod: row.acceptedTransportMethod,
    confirmedPriceCents: row.confirmedPriceCents,
    customerOfferCents: row.customerOfferCents,
    acceptedHelperId: row.acceptedHelperId,
    deliveryScope: row.deliveryScope,
    awaitingAvailability: row.awaitingAvailability,
    locationCountry: row.locationCountry,
    destinationCountry: row.destinationCountry,
    locationCity: row.locationCity,
    destinationCity: row.destinationCity,
    offerCount: row._count.offers,
    supportReviewCount: row._count.supportReviews
  };
}

export async function listAdminTasks(query: TaskListQuery = {}) {
  const limit = parseAdminLimitOrLegacy(query.limit);
  const cursor = decodeAdminCursor(query.cursor);
  const search = identifierSearch(query.search);
  const where: Prisma.BigieTaskWhereInput = {};
  if (query.status) where.status = query.status;
  if (search) where.id = { startsWith: search };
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
  const rows = await prisma.bigieTask.findMany({
    where,
    select: taskListSelect,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1
  });
  const extra = rows.length > limit;
  const page = extra ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    tasks: page.map(presentTaskListItem),
    nextCursor: extra && last ? encodeAdminCursor(last.createdAt, last.id) : null,
    limit
  };
}

export async function getAdminTask(taskId: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      status: true,
      category: true,
      itemCategory: true,
      parcelSize: true,
      handoff: true,
      destinationLabel: true,
      destinationLine: true,
      publicDescription: true,
      createdAt: true,
      updatedAt: true,
      confirmedAt: true,
      startedAt: true,
      helperFinishedAt: true,
      customerConfirmedAt: true,
      cancelledAt: true,
      cancellationReason: true,
      acceptedTransportMethod: true,
      preferredMethod: true,
      confirmedPriceCents: true,
      customerOfferCents: true,
      acceptedHelperId: true,
      acceptedOfferId: true,
      deliveryScope: true,
      awaitingAvailability: true,
      locationCountry: true,
      destinationCountry: true,
      locationCity: true,
      destinationCity: true,
      preferredTime: true,
      requestKind: true,
      acceptedVehicleId: true,
      acceptedVehicleNote: true,
      goodsMovement: true,
      offers: {
        select: {
          id: true,
          helperId: true,
          amountCents: true,
          status: true,
          kind: true,
          revision: true,
          transportMethod: true,
          selectedVehicleId: true,
          updatedAt: true
        },
        orderBy: { createdAt: "asc" }
      },
      supportReviews: {
        select: { id: true, reason: true, status: true, createdAt: true, assignedAdminId: true },
        orderBy: { createdAt: "desc" }
      }
    }
  });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const custody = await loadCustodySummary(prisma, task);
  return {
    task: {
      id: task.id,
      status: task.status,
      category: task.status === "DRAFT" ? null : task.category,
      publicDescription: task.status === "DRAFT" ? null : task.publicDescription,
      createdAt: task.createdAt.toISOString(),
      updatedAt: task.updatedAt.toISOString(),
      expectedUpdatedAt: task.updatedAt.toISOString(),
      confirmedAt: task.confirmedAt?.toISOString() ?? null,
      startedAt: task.startedAt?.toISOString() ?? null,
      helperFinishedAt: task.helperFinishedAt?.toISOString() ?? null,
      customerConfirmedAt: task.customerConfirmedAt?.toISOString() ?? null,
      cancelledAt: task.cancelledAt?.toISOString() ?? null,
      cancellationReason: task.cancellationReason,
      acceptedTransportMethod: task.acceptedTransportMethod,
      preferredMethod: task.preferredMethod,
      confirmedPriceCents: task.confirmedPriceCents,
      customerOfferCents: task.customerOfferCents,
      acceptedHelperId: task.acceptedHelperId,
      acceptedOfferId: task.acceptedOfferId,
      deliveryScope: task.deliveryScope,
      awaitingAvailability: task.awaitingAvailability,
      locationCountry: task.locationCountry,
      destinationCountry: task.destinationCountry,
      locationCity: task.locationCity,
      destinationCity: task.destinationCity,
      preferredTime: task.preferredTime,
      requestKind: task.requestKind,
      packageCustody: custody.packageCustody,
      packageCustodyNote: custody.packageCustodyNote,
      handoverConfirmationMethod: custody.handoverConfirmationMethod,
      custodyEvents: custody.events,
      goodsMovement: task.goodsMovement,
      acceptedVehicleId: task.acceptedVehicleId,
      acceptedVehicleNote: task.acceptedVehicleNote,
      directPaymentNote:
        "DUTS does not collect, refund, or settle the agreed amount. Force-cancel does not pay or refund anyone. Admin cannot fabricate physical collection, handover, or return."
    },
    offers: task.offers.map((offer) => ({
      id: offer.id,
      helperId: offer.helperId,
      amountCents: offer.amountCents,
      status: offer.status,
      kind: offer.kind,
      revision: offer.revision,
      transportMethod: offer.transportMethod,
      updatedAt: offer.updatedAt.toISOString()
    })),
    supportReviews: task.supportReviews.map((review) => ({
      id: review.id,
      reason: review.reason,
      status: review.status,
      createdAt: review.createdAt.toISOString(),
      assignedAdminId: review.assignedAdminId
    })),
    readOnly: true
  };
}

export async function listTaskAudit(taskId: string) {
  const exists = await prisma.bigieTask.findUnique({ where: { id: taskId }, select: { id: true } });
  if (!exists) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const reviews = await prisma.bigieSupportReview.findMany({
    where: { taskId },
    select: { id: true }
  });
  const events = await prisma.auditLog.findMany({
    where: {
      OR: [
        { entity: "BigieTask", entityId: taskId },
        ...(reviews.length
          ? [{ entity: "BigieSupportReview", entityId: { in: reviews.map((row) => row.id) } }]
          : [])
      ]
    },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: { id: true, action: true, actorId: true, entity: true, createdAt: true, metadata: true }
  });
  return {
    events: events.map((event) => ({
      id: event.id,
      action: event.action,
      entity: event.entity,
      actorId: event.actorId,
      createdAt: event.createdAt.toISOString(),
      metadata:
        event.metadata && typeof event.metadata === "object" && !Array.isArray(event.metadata)
          ? Object.fromEntries(
              ["taskId", "status", "reason", "reviewId"]
                .map((key) => [key, (event.metadata as Record<string, unknown>)[key]] as const)
                .filter(([, value]) => typeof value === "string")
            )
          : null
    }))
  };
}
