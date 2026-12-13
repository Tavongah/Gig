/**
 * Durable in-app notifications on the existing Notification model.
 * J5.1: unique idempotencyKey column. Bigie producers enqueue OutboxEvent
 * instead of calling this directly. The worker creates the inbox row.
 */
import { NotificationChannel, NotificationStatus, Prisma } from "@prisma/client";
import { brandSanitizeText } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

const PRIVATE_PATTERN =
  /\b(\+?\d[\d\s\-()]{7,}\d)|(\b\d{1,5}\s+\w+\s+(street|st|road|rd|avenue|ave|lane|ln)\b)|password|secret|token|otp|pin\b/i;

export type InboxPayload = {
  type: string;
  gigId?: string | null;
  taskId?: string | null;
  screen?: string | null;
  idempotencyKey?: string | null;
};

export type PersistInboxInput = {
  userId: string;
  title: string;
  body: string;
  type: string;
  gigId?: string | null;
  taskId?: string | null;
  screen?: string | null;
  idempotencyKey: string;
};

export type DbClient = Prisma.TransactionClient | typeof prisma;

function sanitizeLine(value: string): string {
  const cleaned = brandSanitizeText(value).replace(PRIVATE_PATTERN, "[redacted]").trim();
  return cleaned.slice(0, 240);
}

function payloadOf(input: PersistInboxInput): Prisma.InputJsonValue {
  return {
    type: input.type,
    gigId: input.gigId ?? null,
    taskId: input.taskId ?? null,
    screen: input.screen ?? null,
    idempotencyKey: input.idempotencyKey
  };
}

export function durableInboxKey(userId: string, idempotencyKey: string): string {
  return `${userId}:${idempotencyKey}`;
}

export async function persistInAppNotification(input: PersistInboxInput, db: DbClient = prisma) {
  const title = sanitizeLine(input.title);
  const body = sanitizeLine(input.body);
  const durableKey = durableInboxKey(input.userId, input.idempotencyKey);
  const byKey = await db.notification.findUnique({
    where: { idempotencyKey: durableKey }
  });
  if (byKey) return { notification: byKey, created: false as const };
  const existing = await db.notification.findFirst({
    where: {
      userId: input.userId,
      channel: NotificationChannel.IN_APP,
      OR: [
        { idempotencyKey: input.idempotencyKey },
        { payload: { path: ["idempotencyKey"], equals: input.idempotencyKey } }
      ]
    }
  });
  if (existing) return { notification: existing, created: false as const };
  try {
    const notification = await db.notification.create({
      data: {
        userId: input.userId,
        gigId: input.gigId ?? null,
        taskId: input.taskId ?? null,
        channel: NotificationChannel.IN_APP,
        status: NotificationStatus.PENDING,
        title,
        body,
        payload: payloadOf({ ...input, title, body }),
        idempotencyKey: durableKey
      }
    });
    return { notification, created: true as const };
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await db.notification.findUnique({ where: { idempotencyKey: durableKey } });
      if (raced) return { notification: raced, created: false as const };
    }
    throw error;
  }
}

function present(row: {
  id: string;
  title: string;
  body: string;
  payload: Prisma.JsonValue;
  createdAt: Date;
  readAt: Date | null;
  gigId: string | null;
  taskId?: string | null;
  status: NotificationStatus;
}) {
  const payload = (row.payload && typeof row.payload === "object" && !Array.isArray(row.payload)
    ? row.payload
    : {}) as InboxPayload;
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    type: payload.type ?? "GENERIC",
    gigId: row.gigId ?? payload.gigId ?? null,
    taskId: row.taskId ?? payload.taskId ?? null,
    screen: payload.screen ?? null,
    createdAt: row.createdAt.toISOString(),
    readAt: row.readAt?.toISOString() ?? null,
    unread: row.readAt == null
  };
}

export async function listInboxForUser(userId: string, limit = 50) {
  const rows = await prisma.notification.findMany({
    where: { userId, channel: NotificationChannel.IN_APP },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: Math.min(100, Math.max(1, limit))
  });
  const unreadCount = await prisma.notification.count({
    where: { userId, channel: NotificationChannel.IN_APP, readAt: null }
  });
  return { notifications: rows.map(present), unreadCount };
}

export async function markInboxRead(userId: string, notificationId: string) {
  const row = await prisma.notification.findUnique({ where: { id: notificationId } });
  if (!row || row.userId !== userId || row.channel !== NotificationChannel.IN_APP) {
    throw new AppError("Notification not found.", 404, "NOT_FOUND");
  }
  if (row.readAt) return present(row);
  const updated = await prisma.notification.update({
    where: { id: notificationId },
    data: { readAt: new Date(), status: NotificationStatus.READ }
  });
  return present(updated);
}

export function deepLinkForPayload(payload: InboxPayload): { screen: string; params: Record<string, string> } | null {
  if (payload.screen === "HelperJob" && payload.taskId) {
    return { screen: "HelperJob", params: { taskId: payload.taskId } };
  }
  if (payload.screen === "BigieChat" && payload.taskId) {
    return { screen: "BigieChat", params: { taskId: payload.taskId } };
  }
  if (payload.gigId) {
    return { screen: "GigDetail", params: { gigId: payload.gigId } };
  }
  return null;
}
