import { createHmac } from "node:crypto";
import { prisma } from "../../config/prisma.js";
import { env } from "../../config/env.js";
import { AppError } from "../../lib/errors.js";
import { normalizePhoneNumber } from "./access.service.js";

export type RestrictionKind = "EMAIL" | "PHONE" | "FIREBASE";

function hashIdentifier(kind: RestrictionKind, value: string): string {
  return createHmac("sha256", env.JWT_SECRET).update(`${kind}:${value}`).digest("hex");
}

export function restrictionHash(kind: RestrictionKind, raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (kind === "EMAIL") return hashIdentifier(kind, trimmed.toLowerCase());
  if (kind === "PHONE") return hashIdentifier(kind, normalizePhoneNumber(trimmed));
  return hashIdentifier(kind, trimmed);
}

export async function assertIdentifierAllowed(kind: RestrictionKind, raw: string | null | undefined): Promise<void> {
  if (!raw?.trim()) return;
  const valueHash = restrictionHash(kind, raw);
  if (!valueHash) return;
  const existing = await prisma.accountRestriction.findUnique({
    where: { kind_valueHash: { kind, valueHash } }
  });
  if (existing) {
    throw new AppError("ACCOUNT_RESTRICTED", 403, "ACCOUNT_RESTRICTED", {
      [kind === "PHONE" ? "phoneNumber" : "email"]:
        "This account cannot be created. Contact DUTS support if you believe this is a mistake."
    });
  }
}

export async function recordAccountRestrictions(input: {
  email?: string | null;
  phoneNumber?: string | null;
  firebaseUid?: string | null;
  reason: string;
  sourceUserId: string;
}): Promise<void> {
  const rows: Array<{ kind: RestrictionKind; valueHash: string; reason: string; sourceUserId: string }> = [];
  const emailHash = input.email ? restrictionHash("EMAIL", input.email) : null;
  const phoneHash = input.phoneNumber ? restrictionHash("PHONE", input.phoneNumber) : null;
  const firebaseHash = input.firebaseUid ? restrictionHash("FIREBASE", input.firebaseUid) : null;
  if (emailHash) rows.push({ kind: "EMAIL", valueHash: emailHash, reason: input.reason, sourceUserId: input.sourceUserId });
  if (phoneHash) rows.push({ kind: "PHONE", valueHash: phoneHash, reason: input.reason, sourceUserId: input.sourceUserId });
  if (firebaseHash) {
    rows.push({ kind: "FIREBASE", valueHash: firebaseHash, reason: input.reason, sourceUserId: input.sourceUserId });
  }
  for (const row of rows) {
    await prisma.accountRestriction.upsert({
      where: { kind_valueHash: { kind: row.kind, valueHash: row.valueHash } },
      create: row,
      update: { reason: row.reason, sourceUserId: row.sourceUserId }
    });
  }
}

export async function phoneIsRestrictedOrSuspended(phoneNumber: string): Promise<boolean> {
  const normalized = normalizePhoneNumber(phoneNumber);
  const live = await prisma.user.findFirst({
    where: { phoneNumber: normalized, accountStatus: "SUSPENDED" },
    select: { id: true }
  });
  if (live) return true;
  const valueHash = restrictionHash("PHONE", normalized);
  if (!valueHash) return false;
  const restriction = await prisma.accountRestriction.findUnique({
    where: { kind_valueHash: { kind: "PHONE", valueHash } }
  });
  return Boolean(restriction);
}
