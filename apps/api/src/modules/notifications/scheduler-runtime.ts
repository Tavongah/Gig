/**
 * Wires the document-reminder scheduler into a running process.
 * Safe defaults OFF. Starts only when NOTIFICATION_SCHEDULER_ENABLED=true.
 */
import { runNotificationSchedulerPass } from "./scheduler.js";
import { notificationSchedulerEnabled, schedulerPollMs } from "./notification-runtime.js";

let timer: NodeJS.Timeout | null = null;
let inFlight: Promise<void> | null = null;
let stopping = false;

async function tick(): Promise<void> {
  if (stopping || inFlight) return;
  inFlight = runNotificationSchedulerPass()
    .then(() => undefined)
    .catch((error) => {
      console.warn("[notify-scheduler] pass failed", error instanceof Error ? error.message : "unknown");
    })
    .finally(() => {
      inFlight = null;
    });
  await inFlight;
}

export function startNotificationScheduler(): boolean {
  if (!notificationSchedulerEnabled()) return false;
  if (timer) return true;
  stopping = false;
  timer = setInterval(() => {
    void tick();
  }, schedulerPollMs());
  void tick();
  return true;
}

export async function stopNotificationScheduler(): Promise<void> {
  stopping = true;
  if (timer) {
    clearInterval(timer);
    timer = null;
  }
  if (inFlight) await inFlight.catch(() => undefined);
}
