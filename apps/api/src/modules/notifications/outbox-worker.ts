/**
 * DB-lease outbox worker. Safe defaults are OFF.
 * Starts only when OUTBOX_WORKER_ENABLED=true. Live push/SMS/WhatsApp stay
 * gated by NOTIFICATION_TRANSPORT (mock unless explicitly live).
 * Crash of this process leaves claimed rows recoverable after lease expiry.
 */
import { drainOutboxBatch } from "./outbox.service.js";
import { outboxWorkerEnabled, outboxWorkerPollMs } from "./notification-runtime.js";

let timer: NodeJS.Timeout | null = null;
let inFlight: Promise<void> | null = null;
let stopping = false;

async function tick(): Promise<void> {
  if (stopping || inFlight) return;
  inFlight = drainOutboxBatch()
    .then(() => undefined)
    .catch((error) => {
      console.warn("[outbox-worker] drain failed", error instanceof Error ? error.message : "unknown");
    })
    .finally(() => {
      inFlight = null;
    });
  await inFlight;
}

export function startOutboxWorker(): boolean {
  if (!outboxWorkerEnabled()) return false;
  if (timer) return true;
  stopping = false;
  timer = setInterval(() => {
    void tick();
  }, outboxWorkerPollMs());
  void tick();
  return true;
}

export async function stopOutboxWorker(): Promise<void> {
  stopping = true;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (inFlight) await inFlight.catch(() => undefined);
}
