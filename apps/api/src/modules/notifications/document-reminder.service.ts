/**
 * Document expiry reminders. Validity is still enforced at offer/eligibility time.
 * Expired docs block NEW unauthorized motorized work; accepted tasks are not auto-cancelled.
 * Deduplicate by document identity + version + interval via OutboxEvent id.
 */
import { NOTIFICATION_DOCUMENT_EXPIRED_COPY } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { dueDocumentInterval, enqueueOutboxEvent } from "./outbox.service.js";

export function reminderIdempotencyKey(documentId: string, version: string, interval: string): string {
  return `doc-expiry:${documentId}:${version}:${interval}`;
}

export async function evaluateExpiredDocumentReminders(now = new Date()) {
  const docs = await prisma.bigieTransportDocument.findMany({
    where: {
      expiresAt: { not: null },
      reviewStatus: { in: ["VERIFIED", "SUBMITTED"] }
    },
    select: {
      id: true,
      userId: true,
      kind: true,
      expiresAt: true,
      reviewedAt: true,
      uploadedAt: true
    }
  });
  let created = 0;
  let skipped = 0;
  for (const doc of docs) {
    if (!doc.expiresAt) {
      skipped += 1;
      continue;
    }
    const interval = dueDocumentInterval(doc.expiresAt, now);
    if (!interval) {
      skipped += 1;
      continue;
    }
    const version = (doc.reviewedAt ?? doc.uploadedAt).toISOString();
    const key = reminderIdempotencyKey(doc.id, version, interval);
    const title = interval === "expired" ? "Document check expired" : "Document check reminder";
    const body =
      interval === "expired"
        ? NOTIFICATION_DOCUMENT_EXPIRED_COPY
        : "A transport document is nearing its recorded expiry. This is an operating reminder, not a legal finding.";
    const result = await enqueueOutboxEvent({
      eventKey: key,
      type: interval === "expired" ? "DOCUMENT_EXPIRED" : `DOCUMENT_REMINDER_${interval.toUpperCase()}`,
      recipientUserId: doc.userId,
      title,
      body,
      screen: "HelperApply"
    });
    if (result.created) created += 1;
    else skipped += 1;
  }
  return { scanned: docs.length, created, skipped };
}

export async function reminderExistsForDocumentVersion(documentId: string, version: string): Promise<boolean> {
  const prefixes = ["30d", "7d", "1d", "expired"].map((interval) =>
    reminderIdempotencyKey(documentId, version, interval)
  );
  const row = await prisma.outboxEvent.findFirst({
    where: { id: { in: prefixes } },
    select: { id: true }
  });
  return Boolean(row);
}
