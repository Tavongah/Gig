/**
 * Narrow session-invalidation hook so api.ts can notify without a
 * circular import on the session store.
 */

type Handler = (failedToken: string) => void;

let handler: Handler | null = null;
let inFlight = false;

export function registerSessionInvalidationHandler(next: Handler): void {
  handler = next;
}

export function notifySessionInvalidated(failedToken: string): void {
  if (!failedToken || inFlight || !handler) return;
  inFlight = true;
  try {
    handler(failedToken);
  } finally {
    inFlight = false;
  }
}
