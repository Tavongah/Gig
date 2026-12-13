/**
 * Process-local and Redis denylist for logged-out access tokens.
 * Does not change JWT lifetime or require a new token schema.
 * Other devices keep working unless they present the same token.
 *
 * Lookup is fail-closed: if Redis cannot be checked and memory has no hit,
 * the caller must deny the request rather than treat the token as valid.
 * Denylist identity is a SHA-256 of the presented token string, not JWT jti.
 * Tokens issued before jti existed still verify until expiry or logout;
 * a missing jti does not revoke every production session.
 */
import { createHash } from "node:crypto";
import { redis } from "../../config/redis.js";

const PREFIX = "auth:denylist:";
const memory = new Map<string, number>();

export class AccessDenylistUnavailableError extends Error {
  constructor() {
    super("AUTH_DENYLIST_UNAVAILABLE");
    this.name = "AccessDenylistUnavailableError";
  }
}

function tokenFingerprint(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function remainingTtlSeconds(expiresAtMs: number): number {
  return Math.max(1, Math.ceil((expiresAtMs - Date.now()) / 1000));
}

export async function denyAccessToken(token: string, expiresAtMs: number): Promise<void> {
  if (!token) return;
  const fingerprint = tokenFingerprint(token);
  const ttl = remainingTtlSeconds(expiresAtMs);
  memory.set(fingerprint, Date.now() + ttl * 1000);
  try {
    await redis.set(`${PREFIX}${fingerprint}`, "1", "EX", ttl);
  } catch {
    // This process still has the in-memory entry. Other processes must see Redis.
  }
}

export function accessTokenFingerprint(token: string): string {
  return tokenFingerprint(token);
}

export async function isAccessTokenDenied(token: string): Promise<boolean> {
  if (!token) return false;
  return isAccessTokenFingerprintDenied(tokenFingerprint(token));
}

export async function isAccessTokenFingerprintDenied(fingerprint: string): Promise<boolean> {
  if (!fingerprint) return false;
  const until = memory.get(fingerprint);
  if (until && until > Date.now()) return true;
  if (until) memory.delete(fingerprint);
  try {
    const hit = await redis.get(`${PREFIX}${fingerprint}`);
    return hit === "1";
  } catch {
    throw new AccessDenylistUnavailableError();
  }
}
