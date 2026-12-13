import { DeliveryRecoveryStatus, GigStatus, Prisma, UserRole } from "@prisma/client";
import { workerCancelOutcome } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { isAccountTombstone } from "./courier-authority.js";
import { bigieOperationsCounts } from "../bigie/admin-ops.service.js";

/**
 * Admin recovery for an active courier assignment.
 * Stage J1 exposes a paginated operations dashboard on top of this API.
 * Before pickup, the only supported mutation is the existing release back to search.
 * After pickup, or whenever custody may be with the courier, the case stays open.
 * No refunds, captures, charges, payouts, earnings reversals, or completions.
 * List payloads are identifiers and recovery fields only — no street, phone, PIN, or money.
 */

const TERMINAL = new Set<GigStatus>([GigStatus.COMPLETED, GigStatus.CANCELLED, GigStatus.DRAFT]);

const POST_PICKUP: GigStatus[] = [
  GigStatus.PACKAGE_COLLECTED,
  GigStatus.EN_ROUTE_TO_DROPOFF,
  GigStatus.ARRIVED_AT_DROPOFF
];

export function deliveryCustodyKnown(status: GigStatus, checkoutCollected = false): boolean {
  if (checkoutCollected || POST_PICKUP.includes(status)) return true;
  return workerCancelOutcome(status) !== "REMATCH";
}

async function checkoutCollected(db: Prisma.TransactionClient | typeof prisma, gigId: string): Promise<boolean> {
  const stop = await db.commerceCheckoutPickupStop.findFirst({
    where: {
      checkout: { linkedDeliveryGigId: gigId },
      OR: [{ status: "COLLECTED" }, { collectedAt: { not: null } }]
    },
    select: { id: true }
  });
  return Boolean(stop);
}

export async function openDeliveryRecoveries(
  tx: Prisma.TransactionClient,
  input: { courierUserId: string; reason: string; openedByAdminId: string }
): Promise<number> {
  const gigs = await tx.gig.findMany({
    where: {
      assignedWorkerId: input.courierUserId,
      status: { notIn: [...TERMINAL] }
    },
    select: { id: true },
    orderBy: { id: "asc" }
  });
  let opened = 0;
  for (const gig of gigs) {
    await tx.$queryRaw`SELECT "id" FROM "Gig" WHERE "id" = ${gig.id} FOR UPDATE`;
    const current = await tx.gig.findUnique({
      where: { id: gig.id },
      select: { id: true, status: true, assignedWorkerId: true }
    });
    if (!current || current.assignedWorkerId !== input.courierUserId || TERMINAL.has(current.status)) {
      continue;
    }
    const collected = await checkoutCollected(tx, current.id);
    const custodyKnown = deliveryCustodyKnown(current.status, collected);
    const alreadyOpen = await tx.deliveryRecovery.findFirst({
      where: { gigId: current.id, status: DeliveryRecoveryStatus.OPEN },
      select: { id: true }
    });
    if (alreadyOpen) continue;
    const row = await tx.deliveryRecovery.create({
      data: {
        gigId: current.id,
        courierUserId: input.courierUserId,
        reason: input.reason,
        deliveryStatusSnapshot: current.status,
        custodyKnown,
        status: DeliveryRecoveryStatus.OPEN,
        openedByAdminId: input.openedByAdminId
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: input.openedByAdminId,
        action: "delivery.recovery_opened",
        entity: "DeliveryRecovery",
        entityId: row.id,
        metadata: {
          recoveryId: row.id,
          gigId: current.id,
          courierUserId: input.courierUserId,
          reason: input.reason
        }
      }
    });
    opened += 1;
  }
  return opened;
}

const recoverySelect = {
  id: true,
  gigId: true,
  courierUserId: true,
  reason: true,
  deliveryStatusSnapshot: true,
  custodyKnown: true,
  status: true,
  assignedAdminId: true,
  openedByAdminId: true,
  internalNote: true,
  resolution: true,
  resolvedById: true,
  resolvedAt: true,
  createdAt: true,
  updatedAt: true
} as const;

async function assertRecoveryAdmin(adminId: string): Promise<void> {
  const admin = await prisma.user.findUnique({
    where: { id: adminId },
    select: { id: true, roles: true, accountStatus: true, email: true, fullName: true, passwordHash: true }
  });
  if (
    !admin ||
    isAccountTombstone(admin) ||
    admin.accountStatus === "SUSPENDED" ||
    !admin.roles.includes(UserRole.ADMIN)
  ) {
    throw new AppError("FORBIDDEN", 403, "FORBIDDEN");
  }
}

function assertNotSelfCourier(courierUserId: string, adminId: string): void {
  if (courierUserId === adminId) {
    throw new AppError("Another admin must handle a delivery assigned to you.", 403, "SELF_APPROVAL");
  }
}

export const OPERATIONS_MODULES = [
  { id: "delivery-recovery", label: "Delivery recovery", available: true },
  { id: "bigie-support", label: "Bigie support", available: true },
  { id: "helper-reviews", label: "Bigie helper applications", available: true },
  { id: "transport-reviews", label: "Bigie transport reviews", available: true },
  { id: "task-monitor", label: "Bigie task monitor", available: true },
  { id: "ops-alerts", label: "Operational alerts", available: true },
  { id: "notification-health", label: "Notification delivery", available: true },
  { id: "disputes", label: "Disputes", available: false },
  { id: "notifications", label: "Notifications", available: false },
  { id: "audit", label: "Audit", available: false }
] as const;

const LIST_LIMIT_DEFAULT = 20;
const LIST_LIMIT_MAX = 50;

export type RecoveryListQuery = {
  status?: "OPEN" | "RESOLVED";
  custodyKnown?: boolean;
  assigned?: "unassigned" | "assigned" | "mine";
  search?: string;
  cursor?: string;
  limit?: number;
  adminId?: string;
};

function parseLimit(raw: number | undefined): number {
  if (!Number.isFinite(raw) || raw == null) return LIST_LIMIT_DEFAULT;
  return Math.min(LIST_LIMIT_MAX, Math.max(1, Math.floor(raw)));
}

function encodeRecoveryCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, "utf8").toString("base64url");
}

function decodeRecoveryCursor(raw: string | undefined): { createdAt: Date; id: string } | null {
  if (!raw?.trim()) return null;
  try {
    const text = Buffer.from(raw, "base64url").toString("utf8");
    const sep = text.indexOf("|");
    if (sep < 1) return null;
    const createdAt = new Date(text.slice(0, sep));
    const id = text.slice(sep + 1);
    if (Number.isNaN(createdAt.getTime()) || !id) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

function identifierSearch(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (value.length < 8 || value.length > 80) return null;
  if (!/^[0-9a-fA-F-]+$/.test(value)) return null;
  return value;
}

function assertExpectedUpdatedAt(updatedAt: Date, expected?: string): void {
  if (!expected) return;
  if (updatedAt.toISOString() !== expected) {
    throw new AppError("This recovery changed. Refresh and try again.", 409, "RECOVERY_STALE");
  }
}

function publicRecovery(row: {
  id: string;
  gigId: string;
  courierUserId: string;
  reason: string;
  deliveryStatusSnapshot: GigStatus;
  custodyKnown: boolean;
  status: DeliveryRecoveryStatus;
  assignedAdminId: string | null;
  openedByAdminId: string | null;
  internalNote: string | null;
  resolution: string | null;
  resolvedById: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: row.id,
    gigId: row.gigId,
    courierUserId: row.courierUserId,
    reason: row.reason,
    deliveryStatusSnapshot: row.deliveryStatusSnapshot,
    custodyKnown: row.custodyKnown,
    status: row.status,
    assignedAdminId: row.assignedAdminId,
    openedByAdminId: row.openedByAdminId,
    internalNote: row.internalNote,
    resolution: row.resolution,
    resolvedById: row.resolvedById,
    resolvedAt: row.resolvedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    expectedUpdatedAt: row.updatedAt.toISOString(),
    caseAgeMs: Date.now() - row.createdAt.getTime(),
    awaitingAdmin: row.status === DeliveryRecoveryStatus.OPEN && !row.assignedAdminId
  };
}

export async function listOperationsModules() {
  const [recoveryOpen, bigie, alertsOpen, outboxHealth] = await Promise.all([
    prisma.deliveryRecovery.count({
      where: { status: DeliveryRecoveryStatus.OPEN }
    }),
    bigieOperationsCounts(),
    import("../notifications/ops-alerts.service.js").then(({ operationalAlertOpenCount }) =>
      operationalAlertOpenCount().catch(() => 0)
    ),
    import("../notifications/outbox.service.js").then(({ notificationDeliveryHealth }) =>
      notificationDeliveryHealth().catch(() => null)
    )
  ]);
  const outboxOpen = outboxHealth ? outboxHealth.failed + outboxHealth.dead : 0;
  const counts: Record<string, number | null> = {
    "delivery-recovery": recoveryOpen,
    "bigie-support": bigie.supportOpen,
    "helper-reviews": bigie.helperPending,
    "transport-reviews": bigie.transportPending,
    "task-monitor": bigie.liveTasks,
    "ops-alerts": alertsOpen,
    "notification-health": outboxOpen
  };
  return {
    modules: OPERATIONS_MODULES.map((module) => {
      if (module.id === "delivery-recovery") {
        return { ...module, available: true as const, openCount: recoveryOpen };
      }
      if (module.id === "ops-alerts") {
        return { ...module, available: true as const, openCount: alertsOpen };
      }
      if (module.id === "notification-health") {
        return { ...module, available: true as const, openCount: outboxOpen };
      }
      if (
        module.id === "bigie-support" ||
        module.id === "helper-reviews" ||
        module.id === "transport-reviews" ||
        module.id === "task-monitor"
      ) {
        if (!bigie.bigieAvailable) {
          return { id: module.id, label: module.label, available: false as const };
        }
        return { ...module, available: true as const, openCount: counts[module.id] ?? 0 };
      }
      return { id: module.id, label: module.label, available: false as const };
    })
  };
}

export async function deliveryRecoveryOverview() {
  const [open, resolved, openCustodyKnown, openUnassigned, openAssigned, oldestOpen] = await Promise.all([
    prisma.deliveryRecovery.count({ where: { status: DeliveryRecoveryStatus.OPEN } }),
    prisma.deliveryRecovery.count({ where: { status: DeliveryRecoveryStatus.RESOLVED } }),
    prisma.deliveryRecovery.count({
      where: { status: DeliveryRecoveryStatus.OPEN, custodyKnown: true }
    }),
    prisma.deliveryRecovery.count({
      where: { status: DeliveryRecoveryStatus.OPEN, assignedAdminId: null }
    }),
    prisma.deliveryRecovery.count({
      where: { status: DeliveryRecoveryStatus.OPEN, assignedAdminId: { not: null } }
    }),
    prisma.deliveryRecovery.findFirst({
      where: { status: DeliveryRecoveryStatus.OPEN },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true }
    })
  ]);
  return {
    statuses: {
      OPEN: open,
      RESOLVED: resolved
    },
    open,
    resolved,
    openCustodyKnown,
    openPrePickup: open - openCustodyKnown,
    openAwaitingAdmin: openUnassigned,
    openAssigned,
    oldestOpenAgeMs: oldestOpen ? Date.now() - oldestOpen.createdAt.getTime() : null
  };
}

export async function listDeliveryRecoveries(status?: "OPEN" | "RESOLVED") {
  const page = await listDeliveryRecoveriesPage({ status });
  return page.recoveries;
}

export async function listDeliveryRecoveriesPage(query: RecoveryListQuery = {}) {
  const limit = parseLimit(query.limit);
  const cursor = decodeRecoveryCursor(query.cursor);
  const search = identifierSearch(query.search);
  const where: Prisma.DeliveryRecoveryWhereInput = {};
  if (query.status) where.status = query.status;
  if (query.custodyKnown === true) where.custodyKnown = true;
  if (query.custodyKnown === false) where.custodyKnown = false;
  if (query.assigned === "unassigned") where.assignedAdminId = null;
  if (query.assigned === "assigned") where.assignedAdminId = { not: null };
  if (query.assigned === "mine" && query.adminId) where.assignedAdminId = query.adminId;
  if (search) {
    where.OR = [
      { id: { startsWith: search } },
      { gigId: { startsWith: search } },
      { courierUserId: { startsWith: search } }
    ];
  }
  if (cursor) {
    const cursorWhere: Prisma.DeliveryRecoveryWhereInput = {
      OR: [
        { createdAt: { lt: cursor.createdAt } },
        { createdAt: cursor.createdAt, id: { lt: cursor.id } }
      ]
    };
    where.AND = [cursorWhere];
  }

  const rows = await prisma.deliveryRecovery.findMany({
    where,
    select: {
      ...recoverySelect,
      gig: { select: { id: true, status: true, assignedWorkerId: true } }
    },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1
  });
  const extra = rows.length > limit;
  const page = extra ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    recoveries: page.map((row) => {
      const { gig, ...recovery } = row;
      return {
        ...publicRecovery(recovery),
        currentDelivery: {
          gigId: gig.id,
          status: gig.status,
          assignedToIncidentCourier: gig.assignedWorkerId === recovery.courierUserId
        }
      };
    }),
    nextCursor: extra && last ? encodeRecoveryCursor(last.createdAt, last.id) : null,
    limit
  };
}

export async function getDeliveryRecovery(id: string) {
  const row = await prisma.deliveryRecovery.findUnique({
    where: { id },
    select: {
      ...recoverySelect,
      gig: { select: { id: true, status: true, assignedWorkerId: true, fulfillmentType: true } }
    }
  });
  if (!row) throw new AppError("NOT_FOUND", 404, "NOT_FOUND");
  const { gig, ...recovery } = row;
  return {
    recovery: publicRecovery(recovery),
    incident: {
      deliveryStatusSnapshot: recovery.deliveryStatusSnapshot,
      custodyKnown: recovery.custodyKnown,
      reason: recovery.reason,
      openedAt: recovery.createdAt
    },
    currentDelivery: {
      gigId: gig.id,
      status: gig.status,
      assignedWorkerId: gig.assignedWorkerId,
      assignedToIncidentCourier: gig.assignedWorkerId === recovery.courierUserId,
      fulfillmentType: gig.fulfillmentType
    },
    supportedActions: await supportedActionsFor(row.gigId, row.courierUserId, row.status)
  };
}

export async function listDeliveryRecoveryAudit(id: string) {
  const exists = await prisma.deliveryRecovery.findUnique({
    where: { id },
    select: { id: true }
  });
  if (!exists) throw new AppError("NOT_FOUND", 404, "NOT_FOUND");
  const events = await prisma.auditLog.findMany({
    where: { entity: "DeliveryRecovery", entityId: id },
    orderBy: { createdAt: "asc" },
    take: 100,
    select: {
      id: true,
      action: true,
      entity: true,
      entityId: true,
      actorId: true,
      createdAt: true,
      metadata: true
    }
  });
  return {
    events: events.map((event) => ({
      id: event.id,
      action: event.action,
      entity: event.entity,
      entityId: event.entityId,
      actorId: event.actorId,
      createdAt: event.createdAt,
      metadata: sanitizeAuditMetadata(event.metadata)
    }))
  };
}

function sanitizeAuditMetadata(metadata: Prisma.JsonValue | null): Record<string, unknown> | null {
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata)) return null;
  const allowed = [
    "recoveryId",
    "gigId",
    "courierUserId",
    "reason",
    "action",
    "adminId"
  ];
  const out: Record<string, unknown> = {};
  for (const key of allowed) {
    const value = (metadata as Record<string, unknown>)[key];
    if (typeof value === "string") out[key] = value;
  }
  return out;
}

async function supportedActionsFor(gigId: string, courierUserId: string, status: DeliveryRecoveryStatus): Promise<string[]> {
  if (status !== DeliveryRecoveryStatus.OPEN) return [];
  const gig = await prisma.gig.findUnique({
    where: { id: gigId },
    select: { status: true, assignedWorkerId: true }
  });
  if (!gig) return [];
  if (gig.assignedWorkerId !== courierUserId) return ["acknowledge_unassigned"];
  const collected = await checkoutCollected(prisma, gigId);
  if (workerCancelOutcome(gig.status) === "REMATCH" && !collected && !POST_PICKUP.includes(gig.status)) {
    return ["release_before_pickup"];
  }
  return [];
}

export async function noteDeliveryRecovery(id: string, adminId: string, note: string, expectedUpdatedAt?: string) {
  await assertRecoveryAdmin(adminId);
  const existing = await prisma.deliveryRecovery.findUnique({
    where: { id },
    select: { id: true, courierUserId: true, status: true, updatedAt: true }
  });
  if (!existing) throw new AppError("NOT_FOUND", 404, "NOT_FOUND");
  assertNotSelfCourier(existing.courierUserId, adminId);
  assertExpectedUpdatedAt(existing.updatedAt, expectedUpdatedAt);
  const updated = await prisma.deliveryRecovery.update({
    where: { id },
    data: {
      internalNote: note.trim().slice(0, 2000),
      assignedAdminId: adminId
    },
    select: recoverySelect
  });
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "delivery.recovery_noted",
      entity: "DeliveryRecovery",
      entityId: id,
      metadata: { recoveryId: id, gigId: updated.gigId, courierUserId: updated.courierUserId }
    }
  });
  return publicRecovery(updated);
}

export async function claimDeliveryRecovery(id: string, adminId: string, expectedUpdatedAt?: string) {
  await assertRecoveryAdmin(adminId);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "DeliveryRecovery" WHERE "id" = ${id} FOR UPDATE`;
    const recovery = await tx.deliveryRecovery.findUnique({ where: { id } });
    if (!recovery) throw new AppError("NOT_FOUND", 404, "NOT_FOUND");
    assertNotSelfCourier(recovery.courierUserId, adminId);
    assertExpectedUpdatedAt(recovery.updatedAt, expectedUpdatedAt);
    if (recovery.status !== DeliveryRecoveryStatus.OPEN) {
      throw new AppError("Recovery is not open.", 409, "RECOVERY_NOT_OPEN");
    }
    if (recovery.assignedAdminId && recovery.assignedAdminId !== adminId) {
      throw new AppError("Another admin already owns this recovery.", 409, "RECOVERY_OWNED");
    }
    if (recovery.assignedAdminId === adminId) {
      return publicRecovery(recovery);
    }
    const updated = await tx.deliveryRecovery.update({
      where: { id },
      data: { assignedAdminId: adminId },
      select: recoverySelect
    });
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: "delivery.recovery_claimed",
        entity: "DeliveryRecovery",
        entityId: id,
        metadata: { recoveryId: id, gigId: updated.gigId, courierUserId: updated.courierUserId, adminId }
      }
    });
    return publicRecovery(updated);
  });
}

export async function actOnDeliveryRecovery(id: string, adminId: string, action: string, expectedUpdatedAt?: string) {
  await assertRecoveryAdmin(adminId);
  if (action !== "release_before_pickup" && action !== "acknowledge_unassigned") {
    throw new AppError("This recovery has no safe automatic action.", 409, "UNSAFE_RECOVERY_ACTION");
  }
  return prisma.$transaction(async (tx) => {
    const recovery = await tx.deliveryRecovery.findUnique({ where: { id } });
    if (!recovery || recovery.status !== DeliveryRecoveryStatus.OPEN) {
      throw new AppError("Recovery is not open.", 409, "RECOVERY_NOT_OPEN");
    }
    assertNotSelfCourier(recovery.courierUserId, adminId);
    assertExpectedUpdatedAt(recovery.updatedAt, expectedUpdatedAt);
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${recovery.courierUserId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "WorkerProfile" WHERE "userId" = ${recovery.courierUserId} FOR UPDATE`;
    await tx.$queryRaw`SELECT "id" FROM "Gig" WHERE "id" = ${recovery.gigId} FOR UPDATE`;
    const gig = await tx.gig.findUnique({
      where: { id: recovery.gigId },
      select: { id: true, status: true, assignedWorkerId: true }
    });
    if (!gig) throw new AppError("NOT_FOUND", 404, "NOT_FOUND");
    const activeAssignments = await tx.gigAssignment.count({
      where: { gigId: gig.id, cancelledAt: null }
    });
    if (activeAssignments > 1) {
      throw new AppError("This recovery has no safe automatic action.", 409, "UNSAFE_RECOVERY_ACTION");
    }
    const collected = await checkoutCollected(tx, gig.id);
    const stillAssigned = gig.assignedWorkerId === recovery.courierUserId;
    if (action === "acknowledge_unassigned") {
      if (stillAssigned) {
        throw new AppError("The courier is still assigned.", 409, "UNSAFE_RECOVERY_ACTION");
      }
    } else {
      if (!stillAssigned || collected || POST_PICKUP.includes(gig.status) || workerCancelOutcome(gig.status) !== "REMATCH") {
        throw new AppError(
          "After pickup the package may still be with the courier. Leave this recovery open for a person to review.",
          409,
          "UNSAFE_RECOVERY_ACTION"
        );
      }
      await tx.gigAssignment.updateMany({
        where: { gigId: gig.id, workerId: recovery.courierUserId, cancelledAt: null },
        data: { cancelledAt: new Date(), completionNotes: "ADMIN_RELEASE_BEFORE_PICKUP" }
      });
      await tx.gigInterest.updateMany({
        where: { gigId: gig.id, workerId: recovery.courierUserId },
        data: { status: "WITHDRAWN" }
      });
      const released = await tx.gig.updateMany({
        where: { id: gig.id, assignedWorkerId: recovery.courierUserId },
        data: {
          status: GigStatus.SEARCHING_FOR_WORKER,
          assignedWorkerId: null,
          customerDeliveryEstimateStart: null,
          customerDeliveryEstimateEnd: null
        }
      });
      if (released.count !== 1) {
        throw new AppError("This recovery has no safe automatic action.", 409, "UNSAFE_RECOVERY_ACTION");
      }
    }
    await tx.deliveryRecovery.update({
      where: { id },
      data: { assignedAdminId: adminId }
    });
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: `delivery.recovery_${action}`,
        entity: "DeliveryRecovery",
        entityId: id,
        metadata: {
          recoveryId: id,
          gigId: gig.id,
          courierUserId: recovery.courierUserId,
          action
        }
      }
    });
    return { action, resolved: false as const };
  });
}

export async function resolveDeliveryRecovery(id: string, adminId: string, resolution: string, expectedUpdatedAt?: string) {
  await assertRecoveryAdmin(adminId);
  const allowed = resolution === "RELEASED_BEFORE_PICKUP" || resolution === "ACKNOWLEDGED_UNASSIGNED";
  if (!allowed) {
    throw new AppError("A note does not resolve a recovery. No safe resolution was recorded.", 409, "RECOVERY_NOT_RESOLVABLE");
  }
  return prisma.$transaction(async (tx) => {
    const recovery = await tx.deliveryRecovery.findUnique({ where: { id } });
    if (!recovery) throw new AppError("NOT_FOUND", 404, "NOT_FOUND");
    assertNotSelfCourier(recovery.courierUserId, adminId);
    assertExpectedUpdatedAt(recovery.updatedAt, expectedUpdatedAt);
    if (recovery.status === DeliveryRecoveryStatus.RESOLVED && recovery.resolution === resolution) {
      return publicRecovery(recovery);
    }
    if (recovery.status !== DeliveryRecoveryStatus.OPEN) {
      throw new AppError("Recovery is not open.", 409, "RECOVERY_NOT_OPEN");
    }
    const expectedAction = resolution === "RELEASED_BEFORE_PICKUP" ? "delivery.recovery_release_before_pickup" : "delivery.recovery_acknowledge_unassigned";
    const action = await tx.auditLog.findFirst({
      where: { entity: "DeliveryRecovery", entityId: id, action: expectedAction }
    });
    if (!action) {
      throw new AppError("A note does not resolve a recovery. No safe resolution was recorded.", 409, "RECOVERY_NOT_RESOLVABLE");
    }
    const gig = await tx.gig.findUnique({ where: { id: recovery.gigId }, select: { assignedWorkerId: true, status: true } });
    if (gig?.assignedWorkerId === recovery.courierUserId) {
      throw new AppError("The courier is still assigned. Leave the recovery open.", 409, "RECOVERY_NOT_RESOLVABLE");
    }
    const updated = await tx.deliveryRecovery.update({
      where: { id },
      data: {
        status: DeliveryRecoveryStatus.RESOLVED,
        resolution,
        resolvedById: adminId,
        resolvedAt: new Date(),
        assignedAdminId: adminId
      },
      select: recoverySelect
    });
    return publicRecovery(updated);
  });
}
