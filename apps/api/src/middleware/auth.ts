import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { AccountStatus, CourierApprovalStatus, UserRole } from "@prisma/client";
import { env } from "../config/env.js";
import { prisma } from "../config/prisma.js";
import { isDeletedAccount } from "../modules/gigs/courier-authority.js";
import { isAccessTokenDenied } from "../modules/auth/token-denylist.js";
import { sessionVersionAccepted } from "../modules/auth/session-version.js";

/**
 * Checkpoint I3 session checks.
 * A valid signature only identifies the account. Roles and accountStatus come from the
 * current user row. A missing or malformed accountStatus claim is not treated as ACTIVE.
 * There is no cross-request auth cache. A database error denies the request.
 * Logout denylists the presented token (hashed) in Redis, with an in-memory fallback
 * on this process, and disconnects sockets that presented that same token on this process.
 * Other devices keep working unless they share that token. Token lifetime stays 7 days.
 * Contract: a revoked or invalid credential is 401; a valid identity that lacks a
 * capability (suspended, missing role, courier not approved) is 403.
 */

interface JwtPayload {
  sub?: string;
  roles?: UserRole[];
  accountStatus?: AccountStatus;
  defaultRole?: UserRole;
  sessionVersion?: unknown;
}

const liveUserSelect = {
  id: true,
  roles: true,
  accountStatus: true,
  defaultRole: true,
  sessionVersion: true,
  email: true,
  fullName: true,
  passwordHash: true
} as const;

export type LiveAccountDecision =
  | {
      ok: true;
      auth: Express.AuthContext;
    }
  | {
      ok: false;
      status: number;
      error: string;
      message?: string;
    };

function parseBearerToken(header: string | undefined): string | null {
  if (!header?.startsWith("Bearer ")) {
    return null;
  }
  return header.slice("Bearer ".length);
}

function deny(res: Response, status: number, error: string, message?: string): void {
  res.status(status).json({
    error,
    ...(message ? { message } : {}),
    ...(error === "ACCOUNT_SUSPENDED" || error === "ACCOUNT_DELETED" ? { code: error } : {})
  });
}

export async function resolveLiveAccount(
  userId: string,
  sessionVersionClaim?: unknown,
  options?: { ignoreSessionVersion?: boolean; allowSuspended?: boolean }
): Promise<LiveAccountDecision> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: liveUserSelect
  });
  if (!user) {
    return { ok: false, status: 401, error: "AUTH_REQUIRED" };
  }
  const auth: Express.AuthContext = {
    userId: user.id,
    roles: user.roles,
    accountStatus: user.accountStatus,
    defaultRole: user.defaultRole,
    sessionVersion: user.sessionVersion,
    fromDatabase: true
  };
  if (isDeletedAccount(user)) {
    return { ok: false, status: 401, error: "ACCOUNT_DELETED" };
  }
  if (!options?.allowSuspended && user.accountStatus === AccountStatus.SUSPENDED) {
    return {
      ok: false,
      status: 403,
      error: "ACCOUNT_SUSPENDED",
      message: "Your account has been suspended."
    };
  }
  if (!options?.ignoreSessionVersion && !sessionVersionAccepted(sessionVersionClaim, user.sessionVersion)) {
    return { ok: false, status: 401, error: "INVALID_TOKEN" };
  }
  return { ok: true, auth };
}

async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction,
  mode: "protected" | "logout" | "optional" | "delete"
): Promise<void> {
  const token = parseBearerToken(req.header("authorization"));
  if (!token) {
    if (mode === "optional") {
      next();
      return;
    }
    deny(res, 401, "AUTH_REQUIRED");
    return;
  }

  let userId = "";
  let sessionVersionClaim: unknown;
  try {
    const payload = jwt.verify(token, env.JWT_SECRET) as JwtPayload;
    userId = typeof payload.sub === "string" ? payload.sub : "";
    sessionVersionClaim = payload.sessionVersion;
  } catch {
    if (mode === "optional") {
      next();
      return;
    }
    deny(res, 401, "INVALID_TOKEN");
    return;
  }

  if (mode !== "logout") {
    try {
      if (await isAccessTokenDenied(token)) {
        if (mode === "optional") {
          next();
          return;
        }
        deny(res, 401, "INVALID_TOKEN");
        return;
      }
    } catch {
      if (mode === "optional") {
        next();
        return;
      }
      deny(res, 503, "AUTH_UNAVAILABLE");
      return;
    }
  }

  if (!userId) {
    if (mode === "optional") {
      next();
      return;
    }
    deny(res, 401, "INVALID_TOKEN");
    return;
  }

  try {
    const decision = await resolveLiveAccount(userId, sessionVersionClaim, {
      allowSuspended: mode === "delete"
    });
    if (decision.ok) {
      req.auth = decision.auth;
      next();
      return;
    }
    if (mode === "logout") {
      next();
      return;
    }
    if (mode === "optional") {
      next();
      return;
    }
    deny(res, decision.status, decision.error, decision.message);
  } catch {
    if (mode === "optional") {
      next();
      return;
    }
    if (!res.headersSent) {
      deny(res, 503, "AUTH_UNAVAILABLE");
    }
  }
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  void authenticate(req, res, next, "protected");
}

/** Logout may run for suspended and deleted rows. The presented token is denylisted in the handler. */
export function requireLogoutAuth(req: Request, res: Response, next: NextFunction): void {
  void authenticate(req, res, next, "logout");
}

/** Account deletion stays available to suspended owners. Deleted tombstones cannot delete again. */
export function requireDeleteAuth(req: Request, res: Response, next: NextFunction): void {
  void authenticate(req, res, next, "delete");
}

export function optionalAuth(req: Request, res: Response, next: NextFunction): void {
  void authenticate(req, res, next, "optional");
}

/**
 * Shop, orders, delivery requests, customer tasks, and Bigie customer calls.
 * Any live account may do these. This does not grant worker, merchant, or admin.
 * Suspended and deleted accounts never reach here: requireAuth already stopped them.
 */
export function requireCustomerAccess(req: Request, res: Response, next: NextFunction): void {
  if (!req.auth?.fromDatabase) {
    deny(res, 401, "AUTH_REQUIRED");
    return;
  }
  next();
}

export function requireRole(...roles: UserRole[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      if (!req.auth?.fromDatabase) {
        deny(res, 401, "AUTH_REQUIRED");
        return;
      }

      const isAllowed = req.auth.roles.some((role) => roles.includes(role));
      if (!isAllowed) {
        deny(res, 403, "FORBIDDEN");
        return;
      }
      next();
    } catch {
      if (!res.headersSent) {
        deny(res, 503, "AUTH_UNAVAILABLE");
      }
    }
  };
}

export function requireApprovedWorker(req: Request, res: Response, next: NextFunction): void {
  void (async () => {
    if (!req.auth?.fromDatabase) {
      res.status(401).json({ error: "AUTH_REQUIRED" });
      return;
    }

    if (!req.auth.roles.includes(UserRole.WORKER)) {
      res.status(403).json({ error: "FORBIDDEN" });
      return;
    }

    const profile = await prisma.workerProfile.findUnique({
      where: { userId: req.auth.userId },
      select: { courierApprovalStatus: true }
    });
    const status = profile?.courierApprovalStatus ?? null;
    if (status === CourierApprovalStatus.PENDING) {
      res.status(403).json({ error: "WORKER_PENDING_APPROVAL", message: "Your account is still under review." });
      return;
    }
    if (status === CourierApprovalStatus.REJECTED) {
      res.status(403).json({ error: "WORKER_REJECTED", message: "Your worker application was not approved." });
      return;
    }
    if (status === CourierApprovalStatus.SUSPENDED) {
      res.status(403).json({ error: "COURIER_SUSPENDED", message: "Courier access is suspended." });
      return;
    }
    if (status !== CourierApprovalStatus.APPROVED) {
      res.status(403).json({ error: "WORKER_NOT_APPROVED" });
      return;
    }
    next();
  })().catch(() => {
    if (!res.headersSent) {
      res.status(503).json({ error: "AUTH_UNAVAILABLE" });
    }
  });
}

export async function getCurrentUser(userId: string) {
  return prisma.user.findUniqueOrThrow({
    where: { id: userId },
    include: { workerProfile: { include: { serviceCategories: true } } }
  });
}
