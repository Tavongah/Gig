import type { AccountStatus, UserRole } from "@prisma/client";

declare global {
  namespace Express {
    interface AuthContext {
      userId: string;
      roles: UserRole[];
      accountStatus: AccountStatus;
      defaultRole: UserRole;
      sessionVersion: number;
      /** Set when this request loaded roles and accountStatus from the user row. */
      fromDatabase?: boolean;
    }

    interface Request {
      auth?: AuthContext;
    }
  }
}

export {};
