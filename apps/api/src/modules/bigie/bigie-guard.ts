import type { NextFunction, Request, Response } from "express";
import { AccountStatus } from "@prisma/client";
import { isBigieCustomerAccessAllowed, isBigiePilotUserId } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

/**
 * Pilot allowlist for customer and helper Bigie routes.
 * BIGIE_PILOT_USER_IDS is a comma-separated list of user ids.
 * In restricted pilot mode an empty list denies everyone.
 * Public customer mode (BIGIE_ACCESS=public or BIGIE_PUBLIC_CUSTOMERS=true) does not use the list.
 * Never commit real customer ids. Admin routes do not use this list.
 * Read at request time so a test process can set it without changing production defaults.
 */
export function isBigiePilotUser(userId: string): boolean {
  return isBigiePilotUserId(userId, process.env.BIGIE_PILOT_USER_IDS);
}

export function requireBigiePilot(req: Request, res: Response, next: NextFunction): void {
  const userId = req.auth?.userId;
  if (!userId || !isBigieCustomerAccessAllowed(userId, process.env)) {
    res.status(403).json({ error: "Bigie isn't available for this account.", code: "PILOT_NOT_ALLOWED" });
    return;
  }
  next();
}

/**
 * Global account suspension. Reloads User.accountStatus from the database.
 * A token that still says ACTIVE and CLIENT is not enough.
 * HelperProfile SUSPENDED is a separate provider block and is not handled here.
 */
export async function requireActiveBigieAccount(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const userId = req.auth?.userId;
    if (!userId || !req.auth) {
      res.status(401).json({ error: "AUTH_REQUIRED" });
      return;
    }
    if (!req.auth.fromDatabase) {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { accountStatus: true }
      });
      if (!user) {
        res.status(401).json({ error: "AUTH_REQUIRED" });
        return;
      }
      req.auth.accountStatus = user.accountStatus;
    }
    if (req.auth.accountStatus === AccountStatus.DELETED) {
      res.status(401).json({ error: "ACCOUNT_DELETED", code: "ACCOUNT_DELETED" });
      return;
    }
    if (req.auth.accountStatus === AccountStatus.SUSPENDED) {
      res.status(403).json({ error: "Your account has been suspended.", code: "ACCOUNT_SUSPENDED" });
      return;
    }
    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Open drafts per customer. Default 20.
 * BIGIE_MAX_OPEN_DRAFTS overrides with a positive integer. Missing or invalid values keep 20.
 * Enforcement rejects a new draft. It does not delete existing rows.
 */
export const BIGIE_MAX_OPEN_DRAFTS_DEFAULT = 20;

/**
 * Transcript rows stored for one task. Default 200.
 * BIGIE_MAX_TRANSCRIPT_ENTRIES overrides with a positive integer. Missing or invalid values keep 200.
 * Enforcement rejects the new rows. It does not delete existing rows.
 */
export const BIGIE_MAX_TRANSCRIPT_ENTRIES_DEFAULT = 200;

function positiveInt(value: string | undefined, fallback: number): number {
  if (value == null || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

export function bigieMaxOpenDrafts(): number {
  return positiveInt(process.env.BIGIE_MAX_OPEN_DRAFTS, BIGIE_MAX_OPEN_DRAFTS_DEFAULT);
}

export function bigieMaxTranscriptEntries(): number {
  return positiveInt(process.env.BIGIE_MAX_TRANSCRIPT_ENTRIES, BIGIE_MAX_TRANSCRIPT_ENTRIES_DEFAULT);
}

/**
 * Per-user Bigie limits. The global API limiter is not a substitute.
 * Fixed one-hour window, counted in this process.
 * Defaults: helper apply 5, task confirm 30, offer submit 60.
 * Offer submit counts every POST, including a revision of a still-PROPOSED offer and an identical retry.
 * The default is 60 attempts per user per hour. A revision does not get a separate bucket.
 * Env: BIGIE_RATE_HELPER_APPLY, BIGIE_RATE_TASK_CONFIRM, BIGIE_RATE_OFFER_SUBMIT.
 * Missing, zero, negative, and non-numeric values keep those defaults.
 * A test process may set a tiny positive integer. That does not change the defaults above.
 */
export const BIGIE_RATE_DEFAULTS = {
  helper_apply: 5,
  transport_apply: 20,
  task_confirm: 30,
  offer_submit: 60,
  document_upload: 20,
  vehicle_register: 20,
  custody_report: 30,
  provider_support: 20,
  customs_upload: 40
} as const;

const RATE_ENV = {
  helper_apply: "BIGIE_RATE_HELPER_APPLY",
  transport_apply: "BIGIE_RATE_TRANSPORT_APPLY",
  task_confirm: "BIGIE_RATE_TASK_CONFIRM",
  offer_submit: "BIGIE_RATE_OFFER_SUBMIT",
  document_upload: "BIGIE_RATE_DOCUMENT_UPLOAD",
  vehicle_register: "BIGIE_RATE_VEHICLE_REGISTER",
  custody_report: "BIGIE_RATE_CUSTODY_REPORT",
  provider_support: "BIGIE_RATE_PROVIDER_SUPPORT",
  customs_upload: "BIGIE_RATE_CUSTOMS_UPLOAD"
} as const;

const RATE_WINDOW_MS = 60 * 60 * 1000;

type RateAction = keyof typeof BIGIE_RATE_DEFAULTS;

const rateBuckets = new Map<string, { start: number; count: number }>();

export function requireBigieRateLimit(action: RateAction) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    try {
      const userId = req.auth?.userId ?? "";
      const limit = positiveInt(process.env[RATE_ENV[action]], BIGIE_RATE_DEFAULTS[action]);
      const now = Date.now();
      const key = `${action}:${userId}`;
      const current = rateBuckets.get(key);
      if (!current || now - current.start >= RATE_WINDOW_MS) {
        rateBuckets.set(key, { start: now, count: 1 });
        next();
        return;
      }
      if (current.count >= limit) {
        throw new AppError("Too many attempts. Wait a while and try again.", 429, "BIGIE_RATE_LIMITED");
      }
      current.count += 1;
      next();
    } catch (error) {
      next(error);
    }
  };
}
