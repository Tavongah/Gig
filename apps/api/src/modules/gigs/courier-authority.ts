import { AccountStatus, CourierApprovalStatus, UserRole, type Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

/**
 * Checkpoint I4 courier authority.
 *
 * WorkerProfile.courierApprovalStatus is the courier permission. Null fails closed.
 * User.accountStatus is only the global security field: SUSPENDED and a deletion
 * tombstone block every protected capability. PENDING_APPROVAL, APPROVED, and
 * REJECTED on the user row are not courier permission.
 *
 * Lock order for a delivery or worker mutation, inside one transaction:
 * 1. User row FOR UPDATE
 * 2. WorkerProfile row FOR UPDATE
 * 3. Gig row FOR UPDATE, only when the mutation names a gig
 * Bigie keeps its own task-before-offer locks and is not part of this order.
 *
 * An operation that already passed this in-transaction check may finish.
 * An operation that reaches the check after a suspend commits must fail.
 * A test process may set COURIER_LOCK_HOLD_MS (1–3000) to overlap those cases.
 * Logout denylists the presented token. Other devices keep working.
 */
const PHASE1_TRANSPORT = new Set(["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"]);

type AccountRow = {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string | null;
  roles: UserRole[];
  accountStatus: AccountStatus;
};

export function isAccountTombstone(user: Pick<AccountRow, "id" | "email" | "fullName" | "passwordHash">): boolean {
  return (
    user.email === `deleted+${user.id}@deleted.local` &&
    user.passwordHash == null &&
    user.fullName === "Deleted User"
  );
}

export function isDeletedAccount(
  user: Pick<AccountRow, "id" | "email" | "fullName" | "passwordHash" | "accountStatus">
): boolean {
  return user.accountStatus === AccountStatus.DELETED || isAccountTombstone(user);
}

const accountSelect = {
  id: true,
  email: true,
  fullName: true,
  passwordHash: true,
  roles: true,
  accountStatus: true
} as const;

export async function holdCourierLockForTests(): Promise<void> {
  const hold = Number(process.env.COURIER_LOCK_HOLD_MS ?? "0");
  if (!Number.isFinite(hold) || hold <= 0 || hold > 3000) return;
  await new Promise((resolve) => setTimeout(resolve, hold));
}

async function lockCourierRows(
  db: Prisma.TransactionClient | typeof prisma,
  workerId: string,
  gigId?: string
): Promise<void> {
  await db.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${workerId} FOR UPDATE`;
  await db.$queryRaw`SELECT "id" FROM "WorkerProfile" WHERE "userId" = ${workerId} FOR UPDATE`;
  if (gigId) {
    await db.$queryRaw`SELECT "id" FROM "Gig" WHERE "id" = ${gigId} FOR UPDATE`;
  }
}

export async function recheckLiveAccount(db: Prisma.TransactionClient | typeof prisma, userId: string): Promise<AccountRow> {
  await db.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  const user = await db.user.findUnique({
    where: { id: userId },
    select: accountSelect
  });
  if (!user || isDeletedAccount(user)) {
    throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
  }
  if (user.accountStatus === AccountStatus.SUSPENDED) {
    throw new AppError("Your account has been suspended.", 403, "ACCOUNT_SUSPENDED");
  }
  return user;
}

/** Courier presence, discovery, and earnings stay closed until the role and an APPROVED column are both present. */
export function canPublishCourierPresence(input: {
  roles: readonly UserRole[];
  accountStatus: AccountStatus;
  courierApprovalStatus: CourierApprovalStatus | null;
}): boolean {
  if (
    !input.roles.includes(UserRole.WORKER) ||
    input.accountStatus === AccountStatus.SUSPENDED ||
    input.accountStatus === AccountStatus.DELETED
  ) {
    return false;
  }
  return input.courierApprovalStatus === CourierApprovalStatus.APPROVED;
}

export function assertCourierApproval(status: CourierApprovalStatus | null | undefined): void {
  if (status === CourierApprovalStatus.PENDING) {
    throw new AppError("Your account is still under review.", 403, "WORKER_PENDING_APPROVAL");
  }
  if (status === CourierApprovalStatus.REJECTED) {
    throw new AppError("Your worker application was not approved.", 403, "WORKER_REJECTED");
  }
  if (status === CourierApprovalStatus.SUSPENDED) {
    throw new AppError("Courier access is suspended.", 403, "COURIER_SUSPENDED");
  }
  if (status !== CourierApprovalStatus.APPROVED) {
    throw new AppError("Worker account is not approved", 403, "WORKER_NOT_APPROVED");
  }
}

export async function recheckCourierAuthority(
  db: Prisma.TransactionClient | typeof prisma,
  workerId: string,
  options: { delivery: boolean; gigId?: string }
): Promise<void> {
  await lockCourierRows(db, workerId, options.gigId);
  const user = await db.user.findUnique({
    where: { id: workerId },
    select: {
      ...accountSelect,
      workerProfile: {
        select: { id: true, deliveryEligible: true, transportMode: true, courierApprovalStatus: true }
      }
    }
  });
  if (!user || isDeletedAccount(user)) {
    throw new AppError("This account is deleted.", 403, "ACCOUNT_DELETED");
  }
  if (user.accountStatus === AccountStatus.SUSPENDED) {
    throw new AppError("Your account has been suspended.", 403, "ACCOUNT_SUSPENDED");
  }
  if (!user.roles.includes(UserRole.WORKER) || !user.workerProfile) {
    throw new AppError("Worker account is not approved", 403, "WORKER_NOT_APPROVED");
  }
  assertCourierApproval(user.workerProfile.courierApprovalStatus);
  if (options.delivery) {
    const eligible =
      Boolean(user.workerProfile.deliveryEligible) &&
      PHASE1_TRANSPORT.has(String(user.workerProfile.transportMode ?? ""));
    if (!eligible) {
      throw new AppError("This courier is not eligible for deliveries.", 403, "WORKER_NOT_APPROVED");
    }
  }
  await holdCourierLockForTests();
}

export async function withCourierAuthority<T>(
  workerId: string,
  gigId: string,
  delivery: boolean,
  run: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await recheckCourierAuthority(tx, workerId, { delivery, gigId });
    return run(tx);
  });
}
