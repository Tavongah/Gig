import { randomUUID } from "node:crypto";
import { GigStatus } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { suspendAccountGlobally } from "../admin/worker-approval.service.js";

export const CONTENT_REPORT_TARGETS = ["LISTING", "MESSAGE", "USER"] as const;
export const CONTENT_REPORT_CATEGORIES = [
  "HARASSMENT",
  "HATE",
  "SEXUAL",
  "VIOLENCE",
  "SCAM",
  "ILLEGAL",
  "SPAM",
  "OTHER"
] as const;
export const MODERATION_ACTIONS = ["DISMISS", "HIDE_LISTING", "RESTORE_LISTING", "SUSPEND_USER"] as const;

export type ContentReportTarget = (typeof CONTENT_REPORT_TARGETS)[number];
export type ContentReportCategory = (typeof CONTENT_REPORT_CATEGORIES)[number];
export type ModerationAction = (typeof MODERATION_ACTIONS)[number];

const REPORT_RECEIVED = "Report received. DUTS will review it.";

/** Deliveries already underway. Blocking still allows safety and completion messages. */
const ACTIVE_DELIVERY_STATUSES = new Set<string>([
  GigStatus.WORKER_ASSIGNED,
  GigStatus.WORKER_EN_ROUTE,
  GigStatus.WORKER_ARRIVED,
  GigStatus.PACKAGE_COLLECTED,
  GigStatus.EN_ROUTE_TO_DROPOFF,
  GigStatus.ARRIVED_AT_DROPOFF,
  GigStatus.IN_PROGRESS,
  GigStatus.WAITING_EXTRA_TIME_APPROVAL,
  GigStatus.WAITING_CUSTOMER_CONFIRMATION,
  GigStatus.DISPUTED
]);

const PROHIBITED_PUBLIC_TEXT: RegExp[] = [
  /\bchild\s+porn/i,
  /\bsexual\s+content\s+of\s+a\s+child/i,
  /\b(i will|going to)\s+kill\s+you\b/i,
  /\b(bomb|explosive)s?\s+for\s+sale\b/i,
  /\b(cocaine|heroin|meth)\s+for\s+sale\b/i,
  /\b(nigger|faggot|kike)\b/i
];

type ReportRow = {
  id: string;
  reporterId: string;
  targetType: string;
  targetId: string;
  category: string;
  details: string | null;
  status: string;
  createdAt: Date;
  reviewedAt: Date | null;
  reviewedById: string | null;
  resolutionNote: string | null;
  reporterName?: string;
};

export function acceptablePublicText(value: string | null | undefined): boolean {
  const text = value?.trim() ?? "";
  if (!text) return true;
  return !PROHIBITED_PUBLIC_TEXT.some((pattern) => pattern.test(text));
}

export function assertAcceptablePublicText(value: string | null | undefined): void {
  if (!acceptablePublicText(value)) {
    throw new AppError("That text can't be posted.", 422, "CONTENT_NOT_ALLOWED");
  }
}

export async function hiddenListingIds(): Promise<Set<string>> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "Product" WHERE "moderationHidden" = true
  `;
  return new Set(rows.map((row) => row.id));
}

export async function isListingHidden(productId: string): Promise<boolean> {
  const rows = await prisma.$queryRaw<Array<{ moderationHidden: boolean }>>`
    SELECT "moderationHidden" FROM "Product" WHERE "id" = ${productId}
  `;
  return Boolean(rows[0]?.moderationHidden);
}

async function targetExists(targetType: ContentReportTarget, targetId: string): Promise<boolean> {
  if (targetType === "LISTING") {
    const row = await prisma.product.findUnique({ where: { id: targetId }, select: { id: true } });
    return Boolean(row);
  }
  if (targetType === "MESSAGE") {
    const row = await prisma.chatMessage.findUnique({ where: { id: targetId }, select: { id: true } });
    return Boolean(row);
  }
  const row = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
  return Boolean(row);
}

export async function submitContentReport(input: {
  reporterId: string;
  targetType: ContentReportTarget;
  targetId: string;
  category: ContentReportCategory;
  details?: string | null;
}) {
  if (input.targetType === "USER" && input.targetId === input.reporterId) {
    throw new AppError("You can't report your own account.", 422, "SELF_REPORT");
  }
  const details = input.details?.trim() || null;
  assertAcceptablePublicText(details);
  if (!(await targetExists(input.targetType, input.targetId))) {
    throw new AppError("That content is no longer available.", 404, "REPORT_TARGET_NOT_FOUND");
  }
  if (input.targetType === "MESSAGE") {
    const message = await prisma.chatMessage.findUnique({
      where: { id: input.targetId },
      select: { senderId: true }
    });
    if (message?.senderId === input.reporterId) {
      throw new AppError("You can't report your own message.", 422, "SELF_REPORT");
    }
  }
  const id = randomUUID();
  await prisma.$executeRaw`
    INSERT INTO "ContentReport"
      ("id", "reporterId", "targetType", "targetId", "category", "details", "status", "createdAt")
    VALUES
      (${id}, ${input.reporterId}, ${input.targetType}, ${input.targetId}, ${input.category}, ${details}, 'OPEN', NOW())
  `;
  await prisma.auditLog.create({
    data: {
      actorId: input.reporterId,
      action: "content.report.submit",
      entity: "ContentReport",
      entityId: id,
      metadata: {
        targetType: input.targetType,
        targetId: input.targetId,
        category: input.category
      }
    }
  });
  return {
    report: { id, status: "OPEN" as const },
    message: REPORT_RECEIVED
  };
}

export async function blockUser(blockerId: string, blockedUserId: string) {
  if (blockerId === blockedUserId) {
    throw new AppError("You can't block your own account.", 422, "SELF_BLOCK");
  }
  const blocked = await prisma.user.findUnique({ where: { id: blockedUserId }, select: { id: true } });
  if (!blocked) throw new AppError("That account is not available.", 404, "USER_NOT_FOUND");
  await prisma.$executeRaw`
    INSERT INTO "UserBlock" ("id", "blockerId", "blockedUserId", "createdAt")
    VALUES (${randomUUID()}, ${blockerId}, ${blockedUserId}, NOW())
    ON CONFLICT ("blockerId", "blockedUserId") DO NOTHING
  `;
  await prisma.auditLog.create({
    data: {
      actorId: blockerId,
      action: "content.user.block",
      entity: "User",
      entityId: blockedUserId,
      metadata: { blockerId, blockedUserId }
    }
  });
  return { blocked: true as const, userId: blockedUserId };
}

export async function unblockUser(blockerId: string, blockedUserId: string) {
  await prisma.$executeRaw`
    DELETE FROM "UserBlock" WHERE "blockerId" = ${blockerId} AND "blockedUserId" = ${blockedUserId}
  `;
  return { blocked: false as const, userId: blockedUserId };
}

export async function listBlocks(blockerId: string) {
  const rows = await prisma.$queryRaw<Array<{ blockedUserId: string; fullName: string; createdAt: Date }>>`
    SELECT b."blockedUserId", u."fullName", b."createdAt"
    FROM "UserBlock" b
    JOIN "User" u ON u."id" = b."blockedUserId"
    WHERE b."blockerId" = ${blockerId}
    ORDER BY b."createdAt" DESC
  `;
  return {
    blocks: rows.map((row) => ({
      userId: row.blockedUserId,
      fullName: row.fullName,
      blockedAt: row.createdAt.toISOString()
    }))
  };
}

export async function usersBlocked(leftId: string, rightId: string): Promise<boolean> {
  if (!leftId || !rightId || leftId === rightId) return false;
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT "id" FROM "UserBlock"
    WHERE ("blockerId" = ${leftId} AND "blockedUserId" = ${rightId})
       OR ("blockerId" = ${rightId} AND "blockedUserId" = ${leftId})
    LIMIT 1
  `;
  return rows.length > 0;
}

export function deliveryStillNeedsContact(status: string): boolean {
  return ACTIVE_DELIVERY_STATUSES.has(status);
}

export async function assertDirectMessageAllowed(
  senderId: string,
  recipientId: string | null,
  gigStatus: string
): Promise<void> {
  if (!recipientId || recipientId === senderId) return;
  if (!(await usersBlocked(senderId, recipientId))) return;
  if (deliveryStillNeedsContact(gigStatus)) return;
  throw new AppError(
    "You can't message this person. Safety and completion messages stay open on an active delivery.",
    403,
    "USER_BLOCKED"
  );
}

export async function assertBigieOfferAllowed(customerId: string, helperId: string): Promise<void> {
  if (await usersBlocked(customerId, helperId)) {
    throw new AppError("This request is no longer available.", 404, "NOT_FOUND");
  }
}

export async function listContentReportsForAdmin(status?: string) {
  const rows = status
    ? await prisma.$queryRaw<ReportRow[]>`
        SELECT r."id", r."reporterId", r."targetType", r."targetId", r."category", r."details", r."status",
               r."createdAt", r."reviewedAt", r."reviewedById", r."resolutionNote", u."fullName" AS "reporterName"
        FROM "ContentReport" r
        JOIN "User" u ON u."id" = r."reporterId"
        WHERE r."status" = ${status}
        ORDER BY r."createdAt" DESC
        LIMIT 100
      `
    : await prisma.$queryRaw<ReportRow[]>`
        SELECT r."id", r."reporterId", r."targetType", r."targetId", r."category", r."details", r."status",
               r."createdAt", r."reviewedAt", r."reviewedById", r."resolutionNote", u."fullName" AS "reporterName"
        FROM "ContentReport" r
        JOIN "User" u ON u."id" = r."reporterId"
        ORDER BY r."createdAt" DESC
        LIMIT 100
      `;
  return {
    reports: rows.map((row) => ({
      id: row.id,
      targetType: row.targetType,
      targetId: row.targetId,
      category: row.category,
      details: row.details,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
      reviewedAt: row.reviewedAt?.toISOString() ?? null,
      resolutionNote: row.resolutionNote,
      reporter: { id: row.reporterId, fullName: row.reporterName ?? "" }
    }))
  };
}

async function readReport(reportId: string): Promise<ReportRow | null> {
  const rows = await prisma.$queryRaw<ReportRow[]>`
    SELECT "id", "reporterId", "targetType", "targetId", "category", "details", "status",
           "createdAt", "reviewedAt", "reviewedById", "resolutionNote"
    FROM "ContentReport"
    WHERE "id" = ${reportId}
  `;
  return rows[0] ?? null;
}

async function listingOwnerId(productId: string): Promise<string | null> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { merchant: { select: { ownerUserId: true } } }
  });
  return product?.merchant.ownerUserId ?? null;
}

async function messageSenderId(messageId: string): Promise<string | null> {
  const message = await prisma.chatMessage.findUnique({
    where: { id: messageId },
    select: { senderId: true }
  });
  return message?.senderId ?? null;
}

export async function resolveContentReport(input: {
  reportId: string;
  adminId: string;
  action: ModerationAction;
  note?: string | null;
}) {
  const report = await readReport(input.reportId);
  if (!report) throw new AppError("Report not found.", 404, "REPORT_NOT_FOUND");
  const note = input.note?.trim() || null;
  assertAcceptablePublicText(note);

  if (input.action === "HIDE_LISTING" || input.action === "RESTORE_LISTING") {
    if (report.targetType !== "LISTING") {
      throw new AppError("Only a listing report can hide or restore a listing.", 409, "MODERATION_TARGET");
    }
    const product = await prisma.product.findUnique({ where: { id: report.targetId }, select: { id: true } });
    if (!product) throw new AppError("That listing is no longer available.", 404, "REPORT_TARGET_NOT_FOUND");
    const hidden = input.action === "HIDE_LISTING";
    await prisma.$executeRaw`
      UPDATE "Product" SET "moderationHidden" = ${hidden} WHERE "id" = ${product.id}
    `;
  }

  if (input.action === "SUSPEND_USER") {
    const userId =
      report.targetType === "USER"
        ? report.targetId
        : report.targetType === "MESSAGE"
          ? await messageSenderId(report.targetId)
          : await listingOwnerId(report.targetId);
    if (!userId) throw new AppError("There is no account to suspend for this report.", 409, "MODERATION_TARGET");
    if (userId === input.adminId) throw new AppError("Another admin must review your own account.", 403, "SELF_REVIEW");
    await suspendAccountGlobally(userId, input.adminId, note || "Safety review suspension");
  }

  const status = input.action === "DISMISS" ? "DISMISSED" : "ACTIONED";
  await prisma.$executeRaw`
    UPDATE "ContentReport"
    SET "status" = ${status}, "reviewedAt" = NOW(), "reviewedById" = ${input.adminId}, "resolutionNote" = ${note}
    WHERE "id" = ${report.id}
  `;
  await prisma.auditLog.create({
    data: {
      actorId: input.adminId,
      action: `content.moderation.${input.action.toLowerCase()}`,
      entity: "ContentReport",
      entityId: report.id,
      metadata: {
        action: input.action,
        targetType: report.targetType,
        targetId: report.targetId,
        reporterId: report.reporterId,
        status
      }
    }
  });
  const updated = await readReport(report.id);
  return {
    report: {
      id: report.id,
      status: updated?.status ?? status,
      targetType: report.targetType,
      targetId: report.targetId,
      reviewedAt: updated?.reviewedAt?.toISOString() ?? null
    }
  };
}
