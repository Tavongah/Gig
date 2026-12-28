/**
 * Transactional outbox for Bigie notifications.
 *
 * Pattern (J5.1): the business transaction writes OutboxEvent only.
 * The worker claims with DB row locks (FOR UPDATE SKIP LOCKED), then creates
 * Notification using unique idempotencyKey, records DeliveryAttempt, and
 * mock-pushes / emits socket AFTER that persist. Crash before notify is
 * recoverable. Crash after notify does not duplicate in-app. Crash before
 * socket still leaves the inbox row.
 *
 * Do not deliver external notifications inside the business transaction.
 * Do not invent historical outbox rows. Dual-path Bigie persist is disabled.
 */
import {
  DeliveryAttemptChannel,
  DeliveryAttemptStatus,
  NotificationChannel,
  OutboxErrorClass,
  OutboxEventStatus,
  Prisma
} from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { peekSocketServer } from "../../lib/socket.js";
import { persistInAppNotification, type DbClient } from "./inbox.service.js";
import { recordMockDelivery, refusePaidSmsFallback } from "./mock-transport.js";
import {
  backoffMs,
  outboxInlineDrainEnabled,
  outboxMaxAttempts,
  outboxWorkerBatchSize,
  outboxWorkerLeaseMs
} from "./notification-runtime.js";
import { sendPushToUser } from "./push.service.js";

const PRIVATE_PATTERN =
  /\b(\+?\d[\d\s\-()]{7,}\d)|(\b\d{1,5}\s+\w+\s+(street|st|road|rd|avenue|ave|lane|ln)\b)|password|secret|token|otp|pin\b/i;

export type EnqueueOutboxInput = {
  eventKey: string;
  type: string;
  recipientUserId: string;
  taskId?: string | null;
  title: string;
  body: string;
  screen?: string | null;
  boundPush?: boolean;
};

export type OutboxHealth = {
  pending: number;
  oldestPendingAgeSeconds: number | null;
  processing: number;
  failed: number;
  dead: number;
  retryBacklog: number;
  lastSuccessfulWorkerAt: string | null;
  lastSuccessfulSchedulerAt: string | null;
};

function sanitizeLine(value: string): string {
  return value.replace(PRIVATE_PATTERN, "[redacted]").trim().slice(0, 240);
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export async function enqueueOutboxEvent(input: EnqueueOutboxInput, db: DbClient = prisma) {
  const title = sanitizeLine(input.title);
  const body = sanitizeLine(input.body);
  const id = input.eventKey.slice(0, 200);
  try {
    const row = await db.outboxEvent.create({
      data: {
        id,
        type: input.type,
        recipientUserId: input.recipientUserId,
        taskId: input.taskId ?? null,
        title,
        body,
        screen: input.screen ?? null,
        boundPush: input.boundPush !== false,
        status: OutboxEventStatus.PENDING,
        nextAttemptAt: new Date()
      }
    });
    return { event: row, created: true as const };
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    const existing = await db.outboxEvent.findUnique({ where: { id } });
    if (!existing) throw error;
    return { event: existing, created: false as const };
  }
}

export async function afterOutboxCommit(): Promise<void> {
  if (!outboxInlineDrainEnabled()) return;
  await drainOutboxBatch();
}

function ownerId(): string {
  return `j51:${process.pid}:${Date.now().toString(36)}`;
}

export async function claimOutboxBatch(batch = outboxWorkerBatchSize(), leaseMs = outboxWorkerLeaseMs()) {
  const until = new Date(Date.now() + leaseMs);
  const owner = ownerId();
  const claimed = await prisma.$queryRaw<Array<{ id: string }>>`
    WITH picked AS (
      SELECT id FROM "OutboxEvent"
      WHERE "status" IN ('PENDING'::"OutboxEventStatus", 'FAILED'::"OutboxEventStatus", 'PROCESSING'::"OutboxEventStatus")
        AND ("leasedUntil" IS NULL OR "leasedUntil" < NOW())
        AND "nextAttemptAt" <= NOW()
      ORDER BY "createdAt" ASC
      LIMIT ${batch}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE "OutboxEvent" o
    SET "status" = 'PROCESSING'::"OutboxEventStatus",
        "leasedUntil" = ${until},
        "leasedBy" = ${owner},
        "updatedAt" = NOW()
    FROM picked
    WHERE o.id = picked.id
    RETURNING o.id
  `;
  if (claimed.length === 0) return [];
  return prisma.outboxEvent.findMany({
    where: { id: { in: claimed.map((row) => row.id) } },
    orderBy: { createdAt: "asc" }
  });
}

async function markProcessorSuccess(id: string): Promise<void> {
  await prisma.operationalProcessor.upsert({
    where: { id },
    create: { id, lastSuccessAt: new Date(), lastError: null },
    update: { lastSuccessAt: new Date(), lastError: null }
  });
}

async function recordAttempt(
  outboxEventId: string,
  channel: DeliveryAttemptChannel,
  status: DeliveryAttemptStatus,
  errorClass?: OutboxErrorClass | null,
  errorMessage?: string | null
) {
  await prisma.deliveryAttempt.create({
    data: {
      outboxEventId,
      channel,
      status,
      errorClass: errorClass ?? null,
      errorMessage: errorMessage ? sanitizeLine(errorMessage) : null
    }
  });
}

async function loadRecipient(userId: string) {
  return prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      accountStatus: true,
      helperProfile: { select: { status: true } },
      workerProfile: { select: { courierApprovalStatus: true } }
    }
  });
}

function classifyRecipient(user: Awaited<ReturnType<typeof loadRecipient>>): OutboxErrorClass | null {
  if (!user) return OutboxErrorClass.INVALID_RECIPIENT;
  if (user.accountStatus === "SUSPENDED" || user.accountStatus === "DELETED" || user.accountStatus === "REJECTED") {
    return OutboxErrorClass.INVALID_RECIPIENT;
  }
  return null;
}

async function recheckDocumentReminder(event: { id: string; type: string }): Promise<"ok" | "skip"> {
  if (!event.id.startsWith("doc-expiry:")) return "ok";
  const parts = event.id.split(":");
  const documentId = parts[1];
  const version = parts[2];
  const interval = parts[3];
  if (!documentId || !version || !interval) return "skip";
  const doc = await prisma.bigieTransportDocument.findUnique({
    where: { id: documentId },
    select: { id: true, expiresAt: true, reviewedAt: true, uploadedAt: true, reviewStatus: true }
  });
  if (!doc || !doc.expiresAt) return "skip";
  if (doc.reviewStatus !== "VERIFIED" && doc.reviewStatus !== "SUBMITTED") return "skip";
  const currentVersion = (doc.reviewedAt ?? doc.uploadedAt).toISOString();
  if (currentVersion !== version) return "skip";
  const due = dueDocumentInterval(doc.expiresAt, new Date());
  if (due !== interval) return "skip";
  return "ok";
}

export function dueDocumentInterval(expiresAt: Date, now: Date): string | null {
  if (expiresAt.getTime() <= now.getTime()) return "expired";
  const ms = expiresAt.getTime() - now.getTime();
  const day = 86_400_000;
  if (ms <= 1 * day) return "1d";
  if (ms <= 7 * day) return "7d";
  if (ms <= 30 * day) return "30d";
  return null;
}

async function finishDelivered(id: string): Promise<void> {
  await prisma.outboxEvent.update({
    where: { id },
    data: {
      status: OutboxEventStatus.DELIVERED,
      processedAt: new Date(),
      leasedUntil: null,
      leasedBy: null,
      lastError: null,
      lastErrorClass: null
    }
  });
}

async function finishRetry(id: string, attemptCount: number, errorClass: OutboxErrorClass, message: string) {
  const nextCount = attemptCount + 1;
  const dead = nextCount >= outboxMaxAttempts() || errorClass === OutboxErrorClass.PERMANENT || errorClass === OutboxErrorClass.INVALID_RECIPIENT;
  await prisma.outboxEvent.update({
    where: { id },
    data: {
      status: dead ? OutboxEventStatus.DEAD : OutboxEventStatus.FAILED,
      attemptCount: nextCount,
      nextAttemptAt: new Date(Date.now() + backoffMs(nextCount)),
      leasedUntil: null,
      leasedBy: null,
      lastError: sanitizeLine(message),
      lastErrorClass: errorClass
    }
  });
}

export async function processOutboxEvent(event: {
  id: string;
  type: string;
  recipientUserId: string;
  taskId: string | null;
  title: string;
  body: string;
  screen: string | null;
  boundPush: boolean;
  attemptCount: number;
}): Promise<"delivered" | "skipped" | "retry"> {
  const reminder = await recheckDocumentReminder(event);
  if (reminder === "skip") {
    await recordAttempt(event.id, DeliveryAttemptChannel.IN_APP, DeliveryAttemptStatus.SKIPPED, null, "document no longer due");
    await finishDelivered(event.id);
    return "skipped";
  }

  const recipient = await loadRecipient(event.recipientUserId);
  const recipientClass = classifyRecipient(recipient);
  if (recipientClass === OutboxErrorClass.INVALID_RECIPIENT) {
    await recordAttempt(event.id, DeliveryAttemptChannel.IN_APP, DeliveryAttemptStatus.SKIPPED, recipientClass, "recipient not eligible");
    await finishRetry(event.id, event.attemptCount, recipientClass, "recipient not eligible");
    return "retry";
  }

  const persisted = await persistInAppNotification({
    userId: event.recipientUserId,
    title: event.title,
    body: event.body,
    type: event.type,
    taskId: event.taskId,
    screen: event.screen,
    idempotencyKey: event.id
  });
  await recordAttempt(
    event.id,
    DeliveryAttemptChannel.IN_APP,
    persisted.created ? DeliveryAttemptStatus.SUCCESS : DeliveryAttemptStatus.SKIPPED,
    null,
    persisted.created ? null : "idempotent in-app"
  );

  const io = peekSocketServer();
  try {
    if (io) {
      io.to(`user:${event.recipientUserId}`).emit("notification", {
        type: event.type,
        title: event.title,
        body: event.body,
        taskId: event.taskId ?? undefined
      });
      await recordAttempt(event.id, DeliveryAttemptChannel.SOCKET, DeliveryAttemptStatus.SUCCESS);
    } else {
      await recordAttempt(event.id, DeliveryAttemptChannel.SOCKET, DeliveryAttemptStatus.SKIPPED, null, "no socket server");
    }
  } catch (error) {
    await recordAttempt(
      event.id,
      DeliveryAttemptChannel.SOCKET,
      DeliveryAttemptStatus.FAILED,
      OutboxErrorClass.TEMPORARY,
      error instanceof Error ? error.message : "socket failed"
    );
  }

  if (event.boundPush === false) {
    await recordAttempt(event.id, DeliveryAttemptChannel.PUSH, DeliveryAttemptStatus.SKIPPED, null, "bounded");
    await finishDelivered(event.id);
    return "delivered";
  }

  try {
    await sendPushToUser(event.recipientUserId, {
      type: event.type,
      title: event.title,
      body: event.body,
      gigId: undefined
    }, { persistPushRow: false, recheckOwnership: true });
    await recordAttempt(event.id, DeliveryAttemptChannel.PUSH, DeliveryAttemptStatus.SUCCESS);
  } catch (error) {
    refusePaidSmsFallback();
    const message = error instanceof Error ? error.message : "push failed";
    const errorClass =
      message === "INVALID_TOKEN" ? OutboxErrorClass.INVALID_TOKEN : OutboxErrorClass.TEMPORARY;
    await recordAttempt(event.id, DeliveryAttemptChannel.PUSH, DeliveryAttemptStatus.FAILED, errorClass, message);
    recordMockDelivery({
      kind: "push",
      userId: event.recipientUserId,
      title: event.title,
      body: event.body,
      type: event.type,
      status: "suppressed",
      reason: "mock-push-failed"
    });
  }

  await finishDelivered(event.id);
  return "delivered";
}

export async function drainOutboxBatch(): Promise<{ claimed: number; delivered: number; skipped: number; retried: number }> {
  const claimed = await claimOutboxBatch();
  let delivered = 0;
  let skipped = 0;
  let retried = 0;
  for (const event of claimed) {
    try {
      const result = await processOutboxEvent(event);
      if (result === "delivered") delivered += 1;
      else if (result === "skipped") skipped += 1;
      else retried += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown";
      await finishRetry(event.id, event.attemptCount, OutboxErrorClass.UNKNOWN, message);
      retried += 1;
    }
  }
  if (claimed.length > 0) {
    await markProcessorSuccess("outbox-worker");
  }
  return { claimed: claimed.length, delivered, skipped, retried };
}

export async function markSchedulerSuccess(): Promise<void> {
  await markProcessorSuccess("notification-scheduler");
}

export async function acquireProcessorLease(id: string, leaseMs: number): Promise<boolean> {
  const until = new Date(Date.now() + leaseMs);
  const owner = ownerId();
  await prisma.operationalProcessor.upsert({
    where: { id },
    create: { id, leasedUntil: until, leasedBy: owner },
    update: {}
  });
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    UPDATE "OperationalProcessor"
    SET "leasedUntil" = ${until},
        "leasedBy" = ${owner},
        "updatedAt" = NOW()
    WHERE id = ${id}
      AND ("leasedUntil" IS NULL OR "leasedUntil" < NOW())
    RETURNING id
  `;
  return rows.length > 0;
}

export async function releaseProcessorLease(id: string): Promise<void> {
  await prisma.operationalProcessor.updateMany({
    where: { id },
    data: { leasedUntil: null, leasedBy: null }
  });
}

export async function notificationDeliveryHealth(): Promise<OutboxHealth> {
  const now = Date.now();
  const [pending, processing, failed, dead, oldestPending, worker, scheduler] = await Promise.all([
    prisma.outboxEvent.count({ where: { status: OutboxEventStatus.PENDING } }),
    prisma.outboxEvent.count({ where: { status: OutboxEventStatus.PROCESSING } }),
    prisma.outboxEvent.count({ where: { status: OutboxEventStatus.FAILED } }),
    prisma.outboxEvent.count({ where: { status: OutboxEventStatus.DEAD } }),
    prisma.outboxEvent.findFirst({
      where: { status: OutboxEventStatus.PENDING },
      orderBy: { createdAt: "asc" },
      select: { createdAt: true }
    }),
    prisma.operationalProcessor.findUnique({
      where: { id: "outbox-worker" },
      select: { lastSuccessAt: true }
    }),
    prisma.operationalProcessor.findUnique({
      where: { id: "notification-scheduler" },
      select: { lastSuccessAt: true }
    })
  ]);
  const retryBacklog = failed + processing;
  return {
    pending,
    oldestPendingAgeSeconds: oldestPending
      ? Math.max(0, Math.floor((now - oldestPending.createdAt.getTime()) / 1000))
      : null,
    processing,
    failed,
    dead,
    retryBacklog,
    lastSuccessfulWorkerAt: worker?.lastSuccessAt?.toISOString() ?? null,
    lastSuccessfulSchedulerAt: scheduler?.lastSuccessAt?.toISOString() ?? null
  };
}

export async function listFailedOutboxEvents(limit = 50) {
  const rows = await prisma.outboxEvent.findMany({
    where: { status: { in: [OutboxEventStatus.FAILED, OutboxEventStatus.DEAD] } },
    orderBy: { updatedAt: "desc" },
    take: Math.min(100, Math.max(1, limit)),
    select: {
      id: true,
      type: true,
      status: true,
      attemptCount: true,
      lastErrorClass: true,
      lastError: true,
      createdAt: true,
      nextAttemptAt: true,
      taskId: true
    }
  });
  return {
    events: rows.map((row) => ({
      id: row.id,
      type: row.type,
      status: row.status,
      attemptCount: row.attemptCount,
      lastErrorClass: row.lastErrorClass,
      lastError: row.lastError ? sanitizeLine(row.lastError) : null,
      createdAt: row.createdAt.toISOString(),
      nextAttemptAt: row.nextAttemptAt.toISOString(),
      taskId: row.taskId
    }))
  };
}

export async function replayOutboxEvent(adminId: string, eventId: string) {
  const event = await prisma.outboxEvent.findUnique({ where: { id: eventId } });
  if (!event) {
    const { AppError } = await import("../../lib/errors.js");
    throw new AppError("Outbox event not found.", 404, "NOT_FOUND");
  }
  if (event.status !== OutboxEventStatus.FAILED && event.status !== OutboxEventStatus.DEAD) {
    const { AppError } = await import("../../lib/errors.js");
    throw new AppError("Only failed events can be replayed.", 409, "NOT_REPLAYABLE");
  }
  await prisma.outboxEvent.update({
    where: { id: eventId },
    data: {
      status: OutboxEventStatus.PENDING,
      nextAttemptAt: new Date(),
      leasedUntil: null,
      leasedBy: null
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "ops.outbox.replay",
      entity: "OutboxEvent",
      entityId: eventId,
      metadata: { replay: true, doesNotEditPayload: true }
    }
  });
  if (outboxInlineDrainEnabled()) {
    await drainOutboxBatch();
  }
  return { ok: true as const, replayed: true, id: eventId };
}

export async function shouldBoundOfferPush(customerId: string, taskId: string, db: DbClient = prisma): Promise<boolean> {
  const recent = await db.outboxEvent.count({
    where: {
      recipientUserId: customerId,
      taskId,
      type: { in: ["BIGIE_OFFER", "BIGIE_OFFER_UPDATED"] },
      createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }
    }
  });
  return recent <= 1;
}

export async function countInAppForKey(idempotencyKey: string): Promise<number> {
  return prisma.notification.count({
    where: {
      channel: NotificationChannel.IN_APP,
      OR: [
        { idempotencyKey },
        { payload: { path: ["idempotencyKey"], equals: idempotencyKey } }
      ]
    }
  });
}
