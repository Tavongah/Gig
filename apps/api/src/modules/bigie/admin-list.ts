/**
 * Shared cursor pagination for Bigie admin lists.
 * Identifiers only — no emails, phones, or street fields.
 */
import { AppError } from "../../lib/errors.js";

const LIST_LIMIT_DEFAULT = 20;
const LIST_LIMIT_MAX = 50;
const LEGACY_UNPAGED_TAKE = 100;

export function parseAdminLimit(raw: unknown): number {
  if (raw == null || raw === "") return LIST_LIMIT_DEFAULT;
  const value = typeof raw === "number" ? raw : Number(String(raw));
  if (!Number.isFinite(value)) return LIST_LIMIT_DEFAULT;
  return Math.min(LIST_LIMIT_MAX, Math.max(1, Math.floor(value)));
}

/** When the client omits limit, keep the previous 100-row cap so existing suites still see their rows. */
export function parseAdminLimitOrLegacy(raw: unknown): number {
  if (raw == null || raw === "") return LEGACY_UNPAGED_TAKE;
  return parseAdminLimit(raw);
}

export function encodeAdminCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`, "utf8").toString("base64url");
}

export function decodeAdminCursor(raw: string | undefined): { createdAt: Date; id: string } | null {
  if (!raw?.trim()) return null;
  try {
    const text = Buffer.from(raw, "base64url").toString("utf8");
    const sep = text.indexOf("|");
    if (sep < 1) return null;
    const createdAt = new Date(text.slice(0, sep));
    const id = text.slice(sep + 1);
    if (Number.isNaN(createdAt.getTime()) || !id) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

export function identifierSearch(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (value.length < 8 || value.length > 80) return null;
  if (!/^[0-9a-fA-F-]+$/.test(value)) return null;
  return value;
}

export function assertExpectedStamp(current: string, expected: string | undefined, message: string, code: string): void {
  if (!expected) return;
  if (current !== expected) {
    throw new AppError(message, 409, code);
  }
}
