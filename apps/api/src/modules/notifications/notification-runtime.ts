/**
 * Explicit processing flags. Safe defaults are OFF.
 * Production does not start workers unless OUTBOX_WORKER_ENABLED /
 * NOTIFICATION_SCHEDULER_ENABLED is explicitly true.
 */
function envFlagTrue(name: string): boolean {
  const raw = (process.env[name] ?? "").trim().toLowerCase();
  return raw === "true" || raw === "1" || raw === "yes" || raw === "on";
}

export function outboxWorkerEnabled(): boolean {
  return envFlagTrue("OUTBOX_WORKER_ENABLED");
}

export function outboxInlineDrainEnabled(): boolean {
  return envFlagTrue("OUTBOX_INLINE_DRAIN");
}

export function notificationSchedulerEnabled(): boolean {
  return envFlagTrue("NOTIFICATION_SCHEDULER_ENABLED");
}

export function outboxWorkerBatchSize(): number {
  const raw = Number.parseInt(process.env.OUTBOX_WORKER_BATCH_SIZE ?? "20", 10);
  if (!Number.isFinite(raw)) return 20;
  return Math.min(50, Math.max(1, raw));
}

export function outboxWorkerLeaseMs(): number {
  const raw = Number.parseInt(process.env.OUTBOX_WORKER_LEASE_MS ?? "30000", 10);
  if (!Number.isFinite(raw)) return 30_000;
  return Math.min(120_000, Math.max(5_000, raw));
}

export function outboxWorkerPollMs(): number {
  const raw = Number.parseInt(process.env.OUTBOX_WORKER_POLL_MS ?? "2000", 10);
  if (!Number.isFinite(raw)) return 2000;
  return Math.min(60_000, Math.max(250, raw));
}

export function outboxMaxAttempts(): number {
  const raw = Number.parseInt(process.env.OUTBOX_MAX_ATTEMPTS ?? "8", 10);
  if (!Number.isFinite(raw)) return 8;
  return Math.min(12, Math.max(3, raw));
}

export function schedulerPollMs(): number {
  const raw = Number.parseInt(process.env.NOTIFICATION_SCHEDULER_POLL_MS ?? "60000", 10);
  if (!Number.isFinite(raw)) return 60_000;
  return Math.min(15 * 60_000, Math.max(5_000, raw));
}

export function schedulerLeaseMs(): number {
  const raw = Number.parseInt(process.env.NOTIFICATION_SCHEDULER_LEASE_MS ?? "30000", 10);
  if (!Number.isFinite(raw)) return 30_000;
  return Math.min(120_000, Math.max(5_000, raw));
}

export function backoffMs(attemptCount: number): number {
  const table = [1_000, 5_000, 25_000, 120_000, 600_000, 1_800_000, 7_200_000, 21_600_000];
  return table[Math.min(attemptCount, table.length - 1)] ?? 21_600_000;
}
