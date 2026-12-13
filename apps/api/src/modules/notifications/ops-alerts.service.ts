/**
 * Operational alerts derived from existing Support and custody rows.
 * Acknowledge writes AuditLog only — it does not resolve support or invent custody.
 */
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { parseBigieEnabled } from "@gigflow/shared";

export const OPS_ALERT_PRIORITY: Record<string, "P0" | "P1" | "P2" | "P3" | "P4"> = {
  unsafe: "P0",
  "uncertain-custody": "P1",
  "missing-damaged": "P1",
  "suspend-active": "P2",
  "cancel-after-collection": "P2",
  "conflicting-custody": "P3",
  "completion-disagreement": "P4"
};

const ACK_ACTION = "ops.alert.ack";

type AlertRow = {
  id: string;
  kind: keyof typeof OPS_ALERT_PRIORITY;
  priority: "P0" | "P1" | "P2" | "P3" | "P4";
  source: "BigieSupportReview" | "BigieCustodyEvent";
  sourceId: string;
  taskId: string;
  label: string;
  createdAt: string;
  acknowledged: boolean;
};

function pack(row: Omit<AlertRow, "id" | "priority">): AlertRow {
  return {
    ...row,
    id: `${row.source}:${row.sourceId}`,
    priority: OPS_ALERT_PRIORITY[row.kind] ?? "P4"
  };
}

async function ackSet(entityIds: string[]): Promise<Set<string>> {
  if (entityIds.length === 0) return new Set();
  const rows = await prisma.auditLog.findMany({
    where: { action: ACK_ACTION, entityId: { in: entityIds } },
    select: { entityId: true }
  });
  return new Set(rows.map((row) => row.entityId));
}

export async function listOperationalAlerts() {
  if (!parseBigieEnabled(process.env.BIGIE_ENABLED)) {
    return { alerts: [] as AlertRow[], counts: emptyCounts(), priorityRules: OPS_ALERT_PRIORITY };
  }

  const [unsafe, uncertainSupport, missing, suspended, cancelOpen, disagreements, uncertainEvents] = await Promise.all([
    prisma.bigieSupportReview.findMany({
      where: { status: "OPEN", reason: "PROVIDER_UNSAFE" },
      select: { id: true, taskId: true, createdAt: true }
    }),
    prisma.bigieSupportReview.findMany({
      where: { status: "OPEN", reason: "PROVIDER_CUSTODY_UNCERTAINTY" },
      select: { id: true, taskId: true, createdAt: true }
    }),
    prisma.bigieSupportReview.findMany({
      where: { status: "OPEN", reason: "PROVIDER_MISSING_DAMAGED" },
      select: { id: true, taskId: true, createdAt: true }
    }),
    prisma.bigieSupportReview.findMany({
      where: { status: "OPEN", reason: "PROVIDER_SUSPENDED" },
      select: { id: true, taskId: true, createdAt: true }
    }),
    prisma.bigieSupportReview.findMany({
      where: { status: "OPEN", reason: "CANCEL_AFTER_START" },
      select: { id: true, taskId: true, createdAt: true }
    }),
    prisma.bigieSupportReview.findMany({
      where: { status: "OPEN", reason: "COMPLETION_DISAGREEMENT" },
      select: { id: true, taskId: true, createdAt: true }
    }),
    prisma.bigieCustodyEvent.findMany({
      where: { kind: "UNCERTAIN" },
      select: { id: true, taskId: true, claimedAt: true }
    })
  ]);

  const cancelTaskIds = cancelOpen.map((row) => row.taskId);
  const collectionAfterCancel =
    cancelTaskIds.length === 0
      ? []
      : await prisma.bigieCustodyEvent.findMany({
          where: { taskId: { in: cancelTaskIds }, kind: "COLLECTION" },
          select: { taskId: true }
        });
  const collectedTaskIds = new Set(collectionAfterCancel.map((row) => row.taskId));

  const conflictTaskIds = new Set<string>();
  const taskIdsForConflict = [
    ...uncertainEvents.map((row) => row.taskId),
    ...uncertainSupport.map((row) => row.taskId)
  ];
  if (taskIdsForConflict.length) {
    const others = await prisma.bigieCustodyEvent.findMany({
      where: { taskId: { in: taskIdsForConflict }, kind: { in: ["COLLECTION", "HANDOVER"] } },
      select: { taskId: true }
    });
    for (const row of others) conflictTaskIds.add(row.taskId);
  }

  const alerts: AlertRow[] = [];
  for (const row of unsafe) {
    alerts.push(
      pack({
        kind: "unsafe",
        source: "BigieSupportReview",
        sourceId: row.id,
        taskId: row.taskId,
        label: "Unsafe report",
        createdAt: row.createdAt.toISOString(),
        acknowledged: false
      })
    );
  }
  for (const row of uncertainSupport) {
    alerts.push(
      pack({
        kind: "uncertain-custody",
        source: "BigieSupportReview",
        sourceId: row.id,
        taskId: row.taskId,
        label: "Uncertain custody (support)",
        createdAt: row.createdAt.toISOString(),
        acknowledged: false
      })
    );
  }
  for (const row of uncertainEvents) {
    alerts.push(
      pack({
        kind: "uncertain-custody",
        source: "BigieCustodyEvent",
        sourceId: row.id,
        taskId: row.taskId,
        label: "Uncertain custody event",
        createdAt: row.claimedAt.toISOString(),
        acknowledged: false
      })
    );
  }
  for (const row of missing) {
    alerts.push(
      pack({
        kind: "missing-damaged",
        source: "BigieSupportReview",
        sourceId: row.id,
        taskId: row.taskId,
        label: "Missing or damaged goods",
        createdAt: row.createdAt.toISOString(),
        acknowledged: false
      })
    );
  }
  for (const row of suspended) {
    alerts.push(
      pack({
        kind: "suspend-active",
        source: "BigieSupportReview",
        sourceId: row.id,
        taskId: row.taskId,
        label: "Provider suspended during an active task",
        createdAt: row.createdAt.toISOString(),
        acknowledged: false
      })
    );
  }
  for (const row of cancelOpen) {
    if (!collectedTaskIds.has(row.taskId)) continue;
    alerts.push(
      pack({
        kind: "cancel-after-collection",
        source: "BigieSupportReview",
        sourceId: row.id,
        taskId: row.taskId,
        label: "Cancel after collection was reported",
        createdAt: row.createdAt.toISOString(),
        acknowledged: false
      })
    );
  }
  for (const row of [...uncertainSupport, ...uncertainEvents]) {
    const taskId = row.taskId;
    if (!conflictTaskIds.has(taskId)) continue;
    const source = "id" in row && "claimedAt" in row ? "BigieCustodyEvent" : "BigieSupportReview";
    alerts.push(
      pack({
        kind: "conflicting-custody",
        source: source as AlertRow["source"],
        sourceId: row.id,
        taskId,
        label: "Conflicting custody reports",
        createdAt: ("createdAt" in row ? row.createdAt : row.claimedAt).toISOString(),
        acknowledged: false
      })
    );
  }
  for (const row of disagreements) {
    alerts.push(
      pack({
        kind: "completion-disagreement",
        source: "BigieSupportReview",
        sourceId: row.id,
        taskId: row.taskId,
        label: "Completion disagreement",
        createdAt: row.createdAt.toISOString(),
        acknowledged: false
      })
    );
  }

  const acked = await ackSet(alerts.map((row) => row.sourceId));
  for (const alert of alerts) {
    alert.acknowledged = acked.has(alert.sourceId);
  }

  const open = alerts.filter((row) => !row.acknowledged);
  const counts = {
    open: open.length,
    unsafe: open.filter((row) => row.kind === "unsafe").length,
    uncertainCustody: open.filter((row) => row.kind === "uncertain-custody").length,
    missingDamaged: open.filter((row) => row.kind === "missing-damaged").length,
    suspendActive: open.filter((row) => row.kind === "suspend-active").length,
    cancelAfterCollection: open.filter((row) => row.kind === "cancel-after-collection").length,
    conflictingCustody: open.filter((row) => row.kind === "conflicting-custody").length,
    completionDisagreement: open.filter((row) => row.kind === "completion-disagreement").length
  };

  open.sort((a, b) => a.priority.localeCompare(b.priority) || b.createdAt.localeCompare(a.createdAt));
  return { alerts: open, counts, priorityRules: OPS_ALERT_PRIORITY };
}

function emptyCounts() {
  return {
    open: 0,
    unsafe: 0,
    uncertainCustody: 0,
    missingDamaged: 0,
    suspendActive: 0,
    cancelAfterCollection: 0,
    conflictingCustody: 0,
    completionDisagreement: 0
  };
}

export async function operationalAlertOpenCount(): Promise<number> {
  const listed = await listOperationalAlerts();
  return listed.counts.open;
}

export async function acknowledgeOperationalAlert(adminId: string, packedId: string) {
  const sep = packedId.indexOf(":");
  if (sep < 1) throw new AppError("Unknown alert.", 404, "NOT_FOUND");
  const source = packedId.slice(0, sep);
  const sourceId = packedId.slice(sep + 1);
  if (source !== "BigieSupportReview" && source !== "BigieCustodyEvent") {
    throw new AppError("Unknown alert.", 404, "NOT_FOUND");
  }
  if (source === "BigieSupportReview") {
    const review = await prisma.bigieSupportReview.findUnique({
      where: { id: sourceId },
      select: { id: true, status: true }
    });
    if (!review) throw new AppError("Alert not found.", 404, "NOT_FOUND");
  } else {
    const event = await prisma.bigieCustodyEvent.findUnique({
      where: { id: sourceId },
      select: { id: true }
    });
    if (!event) throw new AppError("Alert not found.", 404, "NOT_FOUND");
  }

  const already = await prisma.auditLog.findFirst({
    where: { action: ACK_ACTION, entity: source, entityId: sourceId }
  });
  if (!already) {
    await prisma.auditLog.create({
      data: {
        actorId: adminId,
        action: ACK_ACTION,
        entity: source,
        entityId: sourceId,
        metadata: { acknowledged: true, doesNotResolveSupport: true, doesNotChangeCustody: true }
      }
    });
  }
  if (source === "BigieSupportReview") {
    const review = await prisma.bigieSupportReview.findUnique({
      where: { id: sourceId },
      select: { status: true }
    });
    if (review?.status !== "OPEN" && review?.status !== "RESOLVED") {
      // status is only OPEN or RESOLVED
    }
    return {
      ok: true as const,
      acknowledged: true,
      supportStatus: review?.status ?? null,
      resolved: review?.status === "RESOLVED",
      message: "Acknowledging an operational alert does not resolve the support case and does not change custody."
    };
  }
  return {
    ok: true as const,
    acknowledged: true,
    supportStatus: null,
    resolved: false,
    message: "Acknowledging an operational alert does not resolve the support case and does not change custody."
  };
}
