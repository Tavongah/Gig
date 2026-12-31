/**
 * Retention and minimization for customs records.
 *
 * - Deleting a delivery or an account detaches the record. It is never destroyed by that deletion.
 * - Once a detached record is closed, free text, messages, non-financial documents and the erased
 *   person's account link are removed. Amounts, dates, payment references, official receipts,
 *   verified assessments, payment proof and the action history stay.
 * - Every closed record expires: six years after closure when money moved or an official receipt
 *   exists, otherwise twelve months. The sweep then deletes the record and its audit entries.
 * - Optional package attachments are deleted 90 days after the delivery ends.
 */
import { randomUUID } from "node:crypto";
import { Prisma, type BigieCustomsRequest } from "@prisma/client";
import { CUSTOMS_CLOSED_STATUSES } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";

type Tx = Prisma.TransactionClient;

export const CUSTOMS_FINANCIAL_RETENTION_YEARS = 6;
export const CUSTOMS_CASE_RETENTION_MONTHS = 12;
export const PACKAGE_ATTACHMENT_RETENTION_DAYS = 90;
const ERASED_PREFIX = "erased:";
const BATCH = 100;

const withEvidence = {
  documents: { select: { id: true, kind: true, reviewStatus: true, uploadedById: true } },
  settlement: { select: { id: true, paidOn: true, createdAt: true } },
  task: { select: { status: true } }
} satisfies Prisma.BigieCustomsRequestInclude;
type Row = Prisma.BigieCustomsRequestGetPayload<{ include: typeof withEvidence }>;

/** Documents kept as financial evidence after minimization. */
function financialDocument(doc: { kind: string; reviewStatus: string }): boolean {
  if (doc.reviewStatus === "REJECTED") return false;
  if (doc.kind === "RECEIPT" || doc.kind === "PAYMENT_PROOF") return true;
  return doc.kind === "ASSESSMENT" && doc.reviewStatus === "VERIFIED";
}

function isFinancial(row: Row): boolean {
  return Boolean(row.settlement) || row.documents.some((doc) => doc.kind === "RECEIPT" && doc.reviewStatus !== "REJECTED");
}

/** A held record on a live delivery is still in use. */
function finished(row: Row): boolean {
  if (!(CUSTOMS_CLOSED_STATUSES as string[]).includes(row.status)) return false;
  return !row.blocksDelivery || !row.task || row.task.status === "CANCELLED" || row.task.status === "COMPLETED";
}

export function customsRetainUntil(closedAt: Date, financial: boolean): Date {
  const until = new Date(closedAt);
  if (financial) until.setUTCFullYear(until.getUTCFullYear() + CUSTOMS_FINANCIAL_RETENTION_YEARS);
  else until.setUTCMonth(until.getUTCMonth() + CUSTOMS_CASE_RETENTION_MONTHS);
  return until;
}

function expiry(row: Row): Date {
  const times = [row.resolvedAt ?? row.updatedAt, row.clearedAt, row.settlement?.paidOn, row.settlement?.createdAt]
    .filter((time): time is Date => Boolean(time))
    .map((time) => time.getTime());
  return customsRetainUntil(new Date(Math.max(...times)), isFinancial(row));
}

/** Runs inside the account deletion transaction. */
export async function detachCustomsForDeletedAccount(tx: Tx, userId: string): Promise<void> {
  const now = new Date();
  const rows = await tx.bigieCustomsRequest.findMany({
    where: { OR: [{ customerId: userId }, { helperId: userId }] },
    select: { id: true, customerId: true, helperId: true, detachedAt: true, erasedParties: true }
  });
  for (const row of rows) {
    const parties = new Set(row.erasedParties);
    if (row.customerId === userId) parties.add("CUSTOMER");
    if (row.helperId === userId) parties.add("HELPER");
    await tx.bigieCustomsRequest.update({
      where: { id: row.id },
      // minimizedAt is cleared so a second erasure is applied too. resolvedAt keeps the original clock.
      data: { detachedAt: row.detachedAt ?? now, erasedParties: [...parties], minimizedAt: null, retainUntil: null }
    });
  }
  await tx.bigieCustomsDocument.deleteMany({ where: { uploadedById: userId, requestId: null } });
}

async function minimize(tx: Tx, row: Row, now: Date): Promise<void> {
  // One random alias per person per record, so records cannot be joined back to the account.
  const aliases = new Map<string, string>();
  const alias = (id: string, role: string) => {
    if (id.startsWith(ERASED_PREFIX)) return id;
    const next = aliases.get(id) ?? `${ERASED_PREFIX}${role.toLowerCase()}:${randomUUID()}`;
    aliases.set(id, next);
    return next;
  };
  if (row.erasedParties.includes("CUSTOMER")) alias(row.customerId, "CUSTOMER");
  if (row.erasedParties.includes("HELPER")) alias(row.helperId, "HELPER");
  const swap = (id: string) => aliases.get(id) ?? id;

  const drop = row.documents.filter((doc) => !financialDocument(doc)).map((doc) => doc.id);
  if (drop.length) await tx.bigieCustomsDocument.deleteMany({ where: { id: { in: drop } } });
  await tx.bigieCustomsEvent.updateMany({ where: { requestId: row.id }, data: { message: null } });
  for (const [from, to] of aliases) {
    await tx.bigieCustomsDocument.updateMany({ where: { requestId: row.id, uploadedById: from }, data: { uploadedById: to } });
    await tx.bigieCustomsEvent.updateMany({ where: { requestId: row.id, actorId: from }, data: { actorId: to } });
  }
  const info = (row.packageInfo ?? {}) as Prisma.JsonObject;
  await tx.bigieCustomsRequest.update({
    where: { id: row.id },
    data: {
      customerId: swap(row.customerId),
      helperId: swap(row.helperId),
      submittedById: swap(row.submittedById),
      details: null,
      clearanceNote: null,
      packageInfo: { ...info, contents: null } as Prisma.InputJsonObject,
      minimizedAt: now,
      retainUntil: expiry(row)
    }
  });
  await tx.bigieCustomsEvent.create({
    data: { requestId: row.id, actorId: "system", actorRole: "SYSTEM", action: "MINIMIZED", internal: true, detail: { documentsRemoved: drop.length } }
  });
}

/** Deletes one record and everything under it. */
export async function purgeCustomsRecord(tx: Tx, id: string): Promise<void> {
  await tx.bigieCustomsSettlement.deleteMany({ where: { requestId: id } });
  await tx.bigieCustomsDocument.deleteMany({ where: { requestId: id } });
  await tx.bigieCustomsEvent.deleteMany({ where: { requestId: id } });
  await tx.auditLog.deleteMany({ where: { entity: "BigieCustomsRequest", entityId: id } });
  await tx.bigieCustomsRequest.deleteMany({ where: { id } });
}

async function locked(id: string, work: (tx: Tx, row: Row) => Promise<void>) {
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "BigieCustomsRequest" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.bigieCustomsRequest.findUnique({ where: { id }, include: withEvidence });
    if (row) await work(tx, row);
  });
}

export async function sweepCustomsRetention(now = new Date()) {
  const result = { scheduled: 0, minimized: 0, purged: 0, attachments: 0 };
  const settled: Prisma.BigieCustomsRequestWhereInput = {
    status: { in: CUSTOMS_CLOSED_STATUSES },
    OR: [{ blocksDelivery: false }, { taskId: null }, { task: { status: { in: ["CANCELLED", "COMPLETED"] } } }]
  };
  const due = await prisma.bigieCustomsRequest.findMany({
    where: { AND: [settled, { OR: [{ retainUntil: null }, { detachedAt: { not: null }, minimizedAt: null }] }] },
    select: { id: true },
    orderBy: { createdAt: "asc" },
    take: BATCH
  });
  for (const { id } of due) {
    await locked(id, async (tx, row) => {
      if (!finished(row)) return;
      if (row.detachedAt && !row.minimizedAt) {
        await minimize(tx, row, now);
        result.minimized += 1;
      } else if (!row.retainUntil) {
        await tx.bigieCustomsRequest.update({ where: { id }, data: { retainUntil: expiry(row) } });
        result.scheduled += 1;
      }
    });
  }
  const expired = await prisma.bigieCustomsRequest.findMany({ where: { retainUntil: { lte: now } }, select: { id: true }, take: BATCH });
  for (const { id } of expired) {
    await locked(id, async (tx, row) => {
      if (!finished(row) || !row.retainUntil || row.retainUntil > now) return;
      await purgeCustomsRecord(tx, id);
      result.purged += 1;
    });
  }
  const cutoff = new Date(now.getTime() - PACKAGE_ATTACHMENT_RETENTION_DAYS * 86_400_000);
  const removed = await prisma.bigieCustomsDocument.deleteMany({
    where: {
      requestId: null,
      OR: [{ taskId: null }, { task: { status: { in: ["COMPLETED", "CANCELLED", "DRAFT"] }, updatedAt: { lte: cutoff } } }]
    }
  });
  result.attachments = removed.count;
  return result;
}

export function isErasedParty(row: Pick<BigieCustomsRequest, "erasedParties">, role: string): boolean {
  return row.erasedParties.includes(role);
}
