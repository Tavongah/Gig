import { createHash, timingSafeEqual } from "node:crypto";
import { generateDeliveryPin } from "@gigflow/shared";

/** Same task-scoped hash commerce delivery already uses. Plaintext is not stored. */
export function hashBigiePin(pin: string, taskId: string): string {
  return createHash("sha256").update(`${taskId}:${String(pin).trim()}`).digest("hex");
}

export function issueBigiePins(taskId: string) {
  const pickupPin = generateDeliveryPin();
  const deliveryPin = generateDeliveryPin();
  return {
    pickupPin,
    deliveryPin,
    pickupHash: hashBigiePin(pickupPin, taskId),
    deliveryHash: hashBigiePin(deliveryPin, taskId)
  };
}

export function bigiePinMatches(storedHash: string | null | undefined, submitted: string, taskId: string): boolean {
  if (!storedHash) return false;
  const candidate = Buffer.from(hashBigiePin(submitted, taskId), "utf8");
  const expected = Buffer.from(storedHash.trim(), "utf8");
  if (candidate.length !== expected.length) return false;
  return timingSafeEqual(candidate, expected);
}
