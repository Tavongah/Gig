/**
 * Notification scheduler wired with explicit config and SAFE DEFAULTS (off).
 * Multi-instance: DB lease on OperationalProcessor, not an in-memory flag.
 * Restart-safe and idempotent because document reminders use deterministic
 * OutboxEvent ids (document + version + interval). UTC. No flood after downtime.
 * Intervals 30/7/1/at expiry are DUTS operating defaults, not legal findings.
 */
import { evaluateExpiredDocumentReminders } from "./document-reminder.service.js";
import { acquireProcessorLease, afterOutboxCommit, markSchedulerSuccess, releaseProcessorLease } from "./outbox.service.js";
import { schedulerLeaseMs } from "./notification-runtime.js";

const PROCESSOR_ID = "notification-scheduler";

export async function runNotificationSchedulerPass(now = new Date()): Promise<{
  ran: boolean;
  skippedDuplicate: boolean;
  reminders: { scanned: number; created: number; skipped: number } | null;
  failure: string | null;
}> {
  try {
    const got = await acquireProcessorLease(PROCESSOR_ID, schedulerLeaseMs());
    if (!got) {
      return { ran: false, skippedDuplicate: true, reminders: null, failure: null };
    }
    const reminders = await evaluateExpiredDocumentReminders(now);
    if ((process.env.BIGIE_IDENTITY_RETENTION_ENFORCEMENT ?? "") === "enabled") {
      const { sweepExpiredIdentityDocuments } = await import("../bigie/identity.service.js");
      await sweepExpiredIdentityDocuments(now);
    }
    await afterOutboxCommit();
    await markSchedulerSuccess();
    return { ran: true, skippedDuplicate: false, reminders, failure: null };
  } catch (error) {
    const failure = error instanceof Error ? error.message : "scheduler failed";
    return { ran: false, skippedDuplicate: false, reminders: null, failure };
  }
}

export async function releaseNotificationSchedulerLease(): Promise<void> {
  await releaseProcessorLease(PROCESSOR_ID);
}
