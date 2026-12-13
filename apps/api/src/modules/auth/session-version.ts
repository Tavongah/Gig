/**
 * Durable account-wide session generation stored on User.sessionVersion.
 * Individual device logout remains the hashed-token denylist (jti/fingerprint).
 * This counter is PostgreSQL-backed and must not rely exclusively on Redis.
 *
 * Compatibility policy (remove after JWT max lifetime once production is migrated):
 * - Tokens issued after this stage include integer claim `sessionVersion`.
 * - Legacy tokens missing the claim are accepted ONLY while DB sessionVersion
 *   equals SESSION_VERSION_BOOTSTRAP (1). They are not permanently valid.
 * - Future production migrate MUST leave the column at 1 so existing sessions
 *   are not mass-logged-out unless explicitly approved.
 */
import type { Prisma } from "@prisma/client";

export const SESSION_VERSION_BOOTSTRAP = 1;

export function sessionVersionAccepted(claim: unknown, dbVersion: number): boolean {
  if (!Number.isInteger(dbVersion) || dbVersion < SESSION_VERSION_BOOTSTRAP) {
    return false;
  }
  if (typeof claim === "number" && Number.isInteger(claim)) {
    return claim === dbVersion;
  }
  return dbVersion === SESSION_VERSION_BOOTSTRAP;
}

export async function incrementSessionVersion(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<number> {
  const updated = await tx.user.update({
    where: { id: userId },
    data: { sessionVersion: { increment: 1 } },
    select: { sessionVersion: true }
  });
  if (updated.sessionVersion < SESSION_VERSION_BOOTSTRAP) {
    throw new Error("SESSION_VERSION_DECREASED");
  }
  return updated.sessionVersion;
}

export async function consumeUnusedResetTokens(
  tx: Prisma.TransactionClient,
  userId: string
): Promise<void> {
  await tx.passwordResetToken.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: new Date() }
  });
}
