import {
  BigieCustodyActorRole,
  BigieCustodyEventStatus,
  BigieCustodyKind,
  Prisma
} from "@prisma/client";
import {
  BIGIE_CUSTODY_NO_HANDOFF_RECORDED_COPY,
  BIGIE_CUSTODY_UNKNOWN_GOODS_COPY,
  BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY,
  bigieLooksLikeGoodsMovement
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

const PUBLIC_NOTE_MAX = 200;

function cleanNote(value: string | undefined): string | null {
  const note = value?.trim() ?? "";
  return note ? note.slice(0, PUBLIC_NOTE_MAX) : null;
}

export type CustodySummary = {
  packageCustody: string;
  packageCustodyNote: string;
  handoverConfirmationMethod: string;
  events: Array<{
    id: string;
    kind: string;
    status: string;
    actorRole: string;
    claimedAt: string;
    confirmedAt: string | null;
    confirmationMethod: string | null;
    publicNote: string | null;
  }>;
};

function looksLikeGoods(task: {
  category: string | null;
  itemCategory: string | null;
  parcelSize: string | null;
  handoff: boolean | null;
  destinationLabel: string | null;
  destinationLine: string | null;
  goodsMovement: boolean | null;
}): boolean | null {
  if (task.goodsMovement === true) return true;
  if (task.goodsMovement === false) return false;
  return null;
}

export function presentCustody(
  task: {
    category: string | null;
    itemCategory: string | null;
    parcelSize: string | null;
    handoff: boolean | null;
    destinationLabel: string | null;
    destinationLine: string | null;
    goodsMovement: boolean | null;
  },
  events: Array<{
    id: string;
    kind: BigieCustodyKind;
    status: BigieCustodyEventStatus;
    actorRole: BigieCustodyActorRole;
    claimedAt: Date;
    confirmedAt: Date | null;
    confirmationMethod: string | null;
    publicNote: string | null;
  }>
): CustodySummary {
  const goods = looksLikeGoods(task);
  const derivedGoods =
    goods === true
      ? true
      : goods === false
        ? false
        : bigieLooksLikeGoodsMovement({
            category: task.category,
            itemCategory: task.itemCategory,
            parcelSize: task.parcelSize,
            handoff: task.handoff,
            destinationLabel: task.destinationLabel,
            destinationLine: task.destinationLine
          });
  const listed = events.map((event) => ({
    id: event.id,
    kind: event.kind,
    status: event.status,
    actorRole: event.actorRole,
    claimedAt: event.claimedAt.toISOString(),
    confirmedAt: event.confirmedAt?.toISOString() ?? null,
    confirmationMethod: event.confirmationMethod,
    publicNote: event.publicNote
  }));
  const handoverMethod = BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY;
  if (goods === null && listed.length === 0) {
    return {
      packageCustody: "UNKNOWN",
      packageCustodyNote: derivedGoods ? BIGIE_CUSTODY_UNKNOWN_GOODS_COPY : BIGIE_CUSTODY_NO_HANDOFF_RECORDED_COPY,
      handoverConfirmationMethod: handoverMethod,
      events: listed
    };
  }
  if (goods === false && listed.length === 0) {
    return {
      packageCustody: "NOT_APPLICABLE",
      packageCustodyNote: BIGIE_CUSTODY_NO_HANDOFF_RECORDED_COPY,
      handoverConfirmationMethod: handoverMethod,
      events: listed
    };
  }
  const confirmedHandover = events.some(
    (event) => event.kind === "HANDOVER" && event.status === "CONFIRMED"
  );
  const reportedHandover = events.some((event) => event.kind === "HANDOVER" && event.status === "REPORTED");
  const confirmedCollection = events.some(
    (event) => event.kind === "COLLECTION" && event.status === "CONFIRMED"
  );
  const reportedCollection = events.some((event) => event.kind === "COLLECTION" && event.status === "REPORTED");
  const uncertain = events.some((event) => event.kind === "UNCERTAIN");
  const returned = events.some((event) => event.kind === "RETURN" && event.status !== "DISPUTED");
  let packageCustody = "UNKNOWN";
  let packageCustodyNote = derivedGoods ? BIGIE_CUSTODY_UNKNOWN_GOODS_COPY : BIGIE_CUSTODY_NO_HANDOFF_RECORDED_COPY;
  if (uncertain) {
    packageCustody = "UNCERTAIN";
    packageCustodyNote =
      "A participant reported custody uncertainty. This is not independently verified. DUTS is not an emergency service.";
  } else if (returned) {
    packageCustody = "RETURN_REPORTED";
    packageCustodyNote =
      "A return was reported. Support resolution is not a goods return. This report is not independently verified.";
  } else if (confirmedHandover) {
    packageCustody = "HANDOVER_CUSTOMER_CONFIRMED";
    packageCustodyNote = `${BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY} Customer confirmation is not recipient identity proof.`;
  } else if (reportedHandover) {
    packageCustody = "HANDOVER_REPORTED";
    packageCustodyNote =
      "The helper reported handover. This is not independently verified and is not a completed customer receipt.";
  } else if (confirmedCollection) {
    packageCustody = "COLLECTION_CONFIRMED";
    packageCustodyNote = "Collection was confirmed. Starting the task is not collection. Finish is not handover.";
  } else if (reportedCollection) {
    packageCustody = "COLLECTION_REPORTED";
    packageCustodyNote =
      "Collection was reported by a participant. This is not independently verified. Finish is not handover.";
  }
  return {
    packageCustody,
    packageCustodyNote,
    handoverConfirmationMethod: handoverMethod,
    events: listed
  };
}

export async function loadCustodySummary(
  db: Prisma.TransactionClient | typeof prisma,
  task: {
    id: string;
    category: string | null;
    itemCategory: string | null;
    parcelSize: string | null;
    handoff: boolean | null;
    destinationLabel: string | null;
    destinationLine: string | null;
    goodsMovement: boolean | null;
  }
): Promise<CustodySummary> {
  const events = await db.bigieCustodyEvent.findMany({
    where: { taskId: task.id },
    orderBy: [{ claimedAt: "asc" }, { id: "asc" }]
  });
  return presentCustody(task, events);
}

async function actorOnTask(
  db: Prisma.TransactionClient,
  taskId: string,
  userId: string
): Promise<{ role: BigieCustodyActorRole; goodsMovement: boolean | null; status: string } | null> {
  const task = await db.bigieTask.findUnique({
    where: { id: taskId },
    select: { customerId: true, acceptedHelperId: true, goodsMovement: true, status: true }
  });
  if (!task) return null;
  if (task.acceptedHelperId === userId) {
    return { role: "HELPER", goodsMovement: task.goodsMovement, status: task.status };
  }
  if (task.customerId === userId) {
    return { role: "CUSTOMER", goodsMovement: task.goodsMovement, status: task.status };
  }
  return null;
}

export async function reportCustodyEvent(
  userId: string,
  taskId: string,
  input: { kind: string; publicNote?: string; admin?: boolean }
) {
  const kindRaw = input.kind;
  if (kindRaw !== "COLLECTION" && kindRaw !== "HANDOVER" && kindRaw !== "RETURN" && kindRaw !== "UNCERTAIN") {
    throw new AppError("Choose collection, handover, return, or uncertain.", 422, "VALIDATION_ERROR");
  }
  const kind = kindRaw as BigieCustodyKind;

  const result = await prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<
      Array<{
        id: string;
        status: string;
        customerId: string;
        acceptedHelperId: string | null;
        goodsMovement: boolean | null;
      }>
    >`
      SELECT "id", "status"::text AS "status", "customerId", "acceptedHelperId", "goodsMovement"
      FROM "BigieTask"
      WHERE "id" = ${taskId}
      FOR UPDATE
    `;
    const task = locked[0];
    if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
    let role: BigieCustodyActorRole;
    if (input.admin) {
      if (task.customerId === userId || task.acceptedHelperId === userId) {
        throw new AppError("Another admin must record recovery on a case you are a party to.", 403, "SELF_APPROVAL");
      }
      role = "ADMIN";
    } else if (task.acceptedHelperId === userId) {
      role = "HELPER";
    } else if (task.customerId === userId) {
      role = "CUSTOMER";
    } else {
      throw new AppError("Request not found.", 404, "NOT_FOUND");
    }
    if (task.goodsMovement === false && kind !== "UNCERTAIN") {
      throw new AppError("This request is not a goods movement.", 409, "CUSTODY_NOT_APPLICABLE");
    }
    if (task.goodsMovement == null && kind !== "UNCERTAIN") {
      throw new AppError(
        "Historical requests keep unknown custody. DUTS will not invent collection or handover.",
        409,
        "CUSTODY_HISTORICAL_UNKNOWN"
      );
    }
    if (kind === "COLLECTION" && role === "CUSTOMER" && !input.admin) {
      // customer may confirm later; reporting collection is helper-side
      throw new AppError("Only the helper can report collection.", 403, "CUSTODY_ROLE");
    }
    if (kind === "HANDOVER" && role === "CUSTOMER") {
      throw new AppError("Use confirm receipt to record customer confirmation.", 409, "USE_CONFIRM_RECEIPT");
    }
    const status: BigieCustodyEventStatus = role === "ADMIN" ? "REPORTED" : "REPORTED";
    const confirmationMethod =
      role === "HELPER"
        ? "PROVIDER_REPORT"
        : role === "ADMIN"
          ? "ADMIN_RECORDED_RECOVERY"
          : "PARTICIPANT_REPORT";
    const event = await tx.bigieCustodyEvent.create({
      data: {
        taskId,
        kind,
        status,
        actorRole: role,
        actorUserId: userId,
        confirmationMethod,
        publicNote: cleanNote(input.publicNote),
        goodsApplicable: task.goodsMovement
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: userId,
        action: "bigie.custody.report",
        entity: "BigieCustodyEvent",
        entityId: event.id,
        metadata: { taskId, eventId: event.id, kind, status, confirmationMethod }
      }
    });
    const full = await tx.bigieTask.findUniqueOrThrow({ where: { id: taskId } });
    const summary = await loadCustodySummary(tx, full);
    const recipientUserId =
      role === "HELPER" ? task.customerId : role === "CUSTOMER" ? task.acceptedHelperId : null;
    if (recipientUserId) {
      await (await import("../notifications/participant-notify.js")).noticeCustody(tx, {
        recipientUserId,
        taskId,
        eventId: event.id,
        kind,
        confirmed: false
      });
    }
    return {
      event: { id: event.id, kind: event.kind, status: event.status },
      ...summary,
      recipientUserId,
      noticeKind: kind
    };
  });
  if (result.recipientUserId) {
    const { afterOutboxCommit } = await import("../notifications/outbox.service.js");
    await afterOutboxCommit();
  }
  const { recipientUserId: _r, noticeKind: _k, ...rest } = result;
  return rest;
}

export async function confirmCustomerReceipt(customerId: string, taskId: string, publicNote?: string) {
  const result = await prisma.$transaction(async (tx) => {
    const task = await actorOnTask(tx, taskId, customerId);
    if (!task || task.role !== "CUSTOMER") throw new AppError("Request not found.", 404, "NOT_FOUND");
    if (task.goodsMovement !== true) {
      throw new AppError("This request is not a goods movement.", 409, "CUSTODY_NOT_APPLICABLE");
    }
    const existingConfirmed = await tx.bigieCustodyEvent.findFirst({
      where: { taskId, kind: "HANDOVER", status: "CONFIRMED" }
    });
    if (existingConfirmed) {
      const full = await tx.bigieTask.findUniqueOrThrow({ where: { id: taskId } });
      const summary = await loadCustodySummary(tx, full);
      return { ...summary, helperId: null as string | null };
    }
    const event = await tx.bigieCustodyEvent.create({
      data: {
        taskId,
        kind: "HANDOVER",
        status: "CONFIRMED",
        actorRole: "CUSTOMER",
        actorUserId: customerId,
        confirmedAt: new Date(),
        confirmationMethod: "CUSTOMER_RECEIPT_CONFIRMATION",
        publicNote: cleanNote(publicNote),
        goodsApplicable: true
      }
    });
    await tx.auditLog.create({
      data: {
        actorId: customerId,
        action: "bigie.custody.customer_receipt",
        entity: "BigieCustodyEvent",
        entityId: event.id,
        metadata: {
          taskId,
          eventId: event.id,
          kind: "HANDOVER",
          status: "CONFIRMED",
          confirmationMethod: "CUSTOMER_RECEIPT_CONFIRMATION"
        }
      }
    });
    const full = await tx.bigieTask.findUniqueOrThrow({ where: { id: taskId } });
    const helperId = (await tx.bigieTask.findUnique({ where: { id: taskId }, select: { acceptedHelperId: true } }))
      ?.acceptedHelperId;
    if (helperId) {
      await (await import("../notifications/participant-notify.js")).noticeCustody(tx, {
        recipientUserId: helperId,
        taskId,
        eventId: event.id,
        kind: "HANDOVER",
        confirmed: true
      });
    }
    const summary = await loadCustodySummary(tx, full);
    return { ...summary, helperId };
  });
  if (result.helperId) {
    const { afterOutboxCommit } = await import("../notifications/outbox.service.js");
    await afterOutboxCommit();
  }
  const { helperId: _h, ...rest } = result;
  return rest;
}
