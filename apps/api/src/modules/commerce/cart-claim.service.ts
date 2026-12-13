/**
 * Server-side guest-cart claim ledger. First successful claim of a guest-basket
 * identity is the only one that applies. Uses Redis SET NX — no new database field.
 * Account cart lines themselves stay on the client (existing architecture).
 */
import { redis } from "../../config/redis.js";
import { AppError } from "../../lib/errors.js";

const PREFIX = "cart:claim:";
/** Align with the 7-day access token plus retry window after login. */
const TTL_SECONDS = 60 * 24 * 60 * 60;

export async function claimGuestCartIdentity(
  userId: string,
  guestCartId: string
): Promise<{ applied: boolean; alreadyClaimed: boolean }> {
  if (!userId || !guestCartId) {
    throw new AppError("GUEST_CART_ID_REQUIRED", 400, "GUEST_CART_ID_REQUIRED");
  }
  const key = `${PREFIX}${userId}:${guestCartId}`;
  try {
    const result = await redis.set(key, "1", "EX", TTL_SECONDS, "NX");
    if (result === "OK") return { applied: true, alreadyClaimed: false };
    return { applied: false, alreadyClaimed: true };
  } catch {
    throw new AppError("CART_CLAIM_UNAVAILABLE", 503, "CART_CLAIM_UNAVAILABLE");
  }
}
