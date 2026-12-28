import { AccountStatus, CourierApprovalStatus, Prisma, UserRole, type PrismaClient } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { isAccountTombstone } from "../gigs/courier-authority.js";

/**
 * Checkpoint I5 reviewed customer access.
 *
 * Dry-run is the only default. Nothing here runs on API startup.
 * A CLIENT grant is allowed only for an existing non-tombstone user whose roles are
 * exactly {WORKER}, whose account is not globally SUSPENDED, and whose
 * WorkerProfile.courierApprovalStatus is APPROVED. The column is the courier authority.
 * User.accountStatus is not courier permission. ACTIVE, PENDING_APPROVAL, and REJECTED
 * on an otherwise approved courier column stay out of the automatic grant.
 *
 * The write locks the user row and rechecks accountStatus before adding CLIENT.
 * A global suspend that commits first wins. A second grant does not append CLIENT again.
 * WORKER, defaultRole, courierApprovalStatus, deliveryEligible, transportMode,
 * accountStatus, seller rows, and helper rows are not modified.
 * Granting CLIENT does not approve Bigie and does not widen courier eligibility.
 *
 * Rollback: stop running the grant. Do not delete CLIENT when the person has customer
 * history. Do not restore courier access by copying accountStatus backwards.
 * Do not clear a global SUSPENDED.
 *
 * The separate null-courier reconcile can copy a legacy account status onto a null
 * courierApprovalStatus only for a named user, with an explicit reason code.
 * It does not set reviewedAt or reviewedById and does not overwrite a non-null value.
 */

export const LEGACY_CLIENT_GRANT_ACTION = "LEGACY_CLIENT_GRANT";
export const LEGACY_COURIER_NULL_RECONCILE_ACTION = "LEGACY_COURIER_NULL_RECONCILE";
export const LEGACY_CLIENT_GRANT_REASON = "eligible_approved_courier";

const NEEDS_REVIEW_REASONS = [
  "null_courier",
  "conflicting_status",
  "worker_active",
  "not_exact_worker",
  "partial_tombstone",
  "courier_pending",
  "courier_rejected",
  "courier_suspended",
  "missing_profile",
  "excluded_other"
] as const;

const EXCLUDED_REASONS = ["tombstone", "admin", "global_suspended", "already_client"] as const;

const TOMBSTONE_SQL = `
  u."email" = ('deleted+' || u."id" || '@deleted.local')
  AND u."passwordHash" IS NULL
  AND u."fullName" = 'Deleted User'
`;

const PARTIAL_TOMBSTONE_SQL = `
  NOT (${TOMBSTONE_SQL})
  AND (
    u."email" ~ '^deleted\\+.+@deleted\\.local$'
    OR u."fullName" = 'Deleted User'
  )
`;

const REASON_SQL = `
CASE
  WHEN ${TOMBSTONE_SQL} THEN 'tombstone'
  WHEN u."accountStatus" = 'DELETED' THEN 'tombstone'
  WHEN ${PARTIAL_TOMBSTONE_SQL} THEN 'partial_tombstone'
  WHEN 'ADMIN' = ANY(u."roles") THEN 'admin'
  WHEN u."accountStatus" = 'SUSPENDED' THEN 'global_suspended'
  WHEN 'CLIENT' = ANY(u."roles") THEN 'already_client'
  WHEN cardinality(u."roles") <> 1 OR u."roles" <> ARRAY['WORKER']::"UserRole"[] THEN 'not_exact_worker'
  WHEN wp."id" IS NULL THEN 'missing_profile'
  WHEN wp."courierApprovalStatus" IS NULL THEN 'null_courier'
  WHEN wp."courierApprovalStatus" = 'PENDING' THEN 'courier_pending'
  WHEN wp."courierApprovalStatus" = 'REJECTED' THEN 'courier_rejected'
  WHEN wp."courierApprovalStatus" = 'SUSPENDED' THEN 'courier_suspended'
  WHEN u."accountStatus" = 'ACTIVE' THEN 'worker_active'
  WHEN wp."courierApprovalStatus" IS NOT NULL
    AND u."accountStatus" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
    AND wp."courierApprovalStatus"::text IS DISTINCT FROM (
      CASE u."accountStatus"
        WHEN 'PENDING_APPROVAL' THEN 'PENDING'
        WHEN 'APPROVED' THEN 'APPROVED'
        WHEN 'REJECTED' THEN 'REJECTED'
      END
    ) THEN 'conflicting_status'
  WHEN u."accountStatus" = 'APPROVED' AND wp."courierApprovalStatus" = 'APPROVED' THEN 'eligible'
  ELSE 'excluded_other'
END
`;

const RECONCILE_CANDIDATE_SQL = `
  'WORKER' = ANY(u."roles")
  AND NOT ('ADMIN' = ANY(u."roles"))
  AND NOT (${TOMBSTONE_SQL})
  AND NOT (${PARTIAL_TOMBSTONE_SQL})
  AND u."accountStatus" <> 'DELETED'
  AND u."accountStatus" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
  AND wp."id" IS NOT NULL
  AND wp."courierApprovalStatus" IS NULL
`;

type SqlClient = Prisma.TransactionClient | PrismaClient;

export type LegacyClientAccessReport = {
  scoped: number;
  eligible: number;
  alreadyClient: number;
  needsReview: Record<string, number>;
  excluded: Record<string, number>;
  nullCourier: number;
  conflicts: number;
  proposedRoleChanges: number;
  dualRoleNullCourier: number;
  dualRoleNullLegacyApproved: number;
  reconcileCandidates: number;
  reconcileByTarget: { PENDING: number; APPROVED: number; REJECTED: number };
  writes: 0;
};

export type GrantSkip = { userId: string; reasonCode: string };
export type GrantResult = {
  granted: Array<{ userId: string; reasonCode: typeof LEGACY_CLIENT_GRANT_REASON }>;
  skipped: GrantSkip[];
};

export type ReconcileResult = {
  updated: Array<{ userId: string; reasonCode: string }>;
  skipped: GrantSkip[];
};

function assertApprovedDatabase(): void {
  const value = process.env.DATABASE_URL?.trim() ?? "";
  let host = "";
  let port = "";
  let database = "";
  try {
    const parsed = new URL(value);
    host = parsed.hostname;
    port = parsed.port;
    database = decodeURIComponent((parsed.pathname.replace(/^\//, "").split("/")[0] ?? "").trim());
  } catch {
    host = "";
  }
  const production = /duts\.tech|amazonaws|digitalocean|neon\.tech|supabase|render\.com|railway\.app|googleapis|azure\.com/i;
  const approved = new Set(["duts_gig_dev", "duts_gig_dev_rc", "duts_gig_dev_baseline_a0d9"]);
  if (production.test(host) || production.test(database) || host !== "127.0.0.1" || port !== "55432" || !approved.has(database)) {
    throw new Error(
      `REFUSED: CLIENT grant database must be 127.0.0.1:55432/duts_gig_dev or an isolated compare DB (host=${host || "missing"}, port=${port || "missing"}, database=${database || "missing"}).`
    );
  }
}

function idFilter(userIds: string[] | undefined): Prisma.Sql {
  if (userIds === undefined) return Prisma.sql`TRUE`;
  if (userIds.length === 0) return Prisma.sql`FALSE`;
  return Prisma.sql`u."id" = ANY(${userIds}::text[])`;
}

function emptyNeedsReview(): Record<string, number> {
  return Object.fromEntries(NEEDS_REVIEW_REASONS.map((reason) => [reason, 0]));
}

function emptyExcluded(): Record<string, number> {
  return Object.fromEntries(EXCLUDED_REASONS.map((reason) => [reason, 0]));
}

function scopedUsers(whereIds: Prisma.Sql) {
  return Prisma.sql`
    FROM "User" AS u
    LEFT JOIN "WorkerProfile" AS wp ON wp."userId" = u."id"
    WHERE (${whereIds})
      AND ('WORKER' = ANY(u."roles") OR wp."id" IS NOT NULL)
  `;
}

export function legacyAccountToCourierStatus(
  status: AccountStatus
): CourierApprovalStatus | null {
  if (status === AccountStatus.PENDING_APPROVAL) return CourierApprovalStatus.PENDING;
  if (status === AccountStatus.APPROVED) return CourierApprovalStatus.APPROVED;
  if (status === AccountStatus.REJECTED) return CourierApprovalStatus.REJECTED;
  return null;
}

export function assertReviewedReasonCode(reasonCode: string): string {
  const code = reasonCode.trim();
  if (!/^[a-z][a-z0-9_]{2,48}$/.test(code)) {
    throw new Error("A reviewed reason code is required. Use lowercase letters, digits, and underscores.");
  }
  return code;
}

export async function classifyLegacyClientAccess(
  db: SqlClient = prisma,
  userIds?: string[]
): Promise<LegacyClientAccessReport> {
  assertApprovedDatabase();
  const rows = await db.$queryRaw<
    Array<{
      scoped: number;
      eligible: number;
      already_client: number;
      null_courier: number;
      conflicting_status: number;
      worker_active: number;
      not_exact_worker: number;
      partial_tombstone: number;
      courier_pending: number;
      courier_rejected: number;
      courier_suspended: number;
      missing_profile: number;
      excluded_other: number;
      tombstone: number;
      admin: number;
      global_suspended: number;
      null_courier_rows: number;
      dual_role_null: number;
      dual_role_null_approved: number;
      reconcile_candidates: number;
      reconcile_pending: number;
      reconcile_approved: number;
      reconcile_rejected: number;
    }>
  >`
    SELECT
      count(*)::int AS scoped,
      count(*) FILTER (WHERE reason = 'eligible')::int AS eligible,
      count(*) FILTER (WHERE reason = 'already_client')::int AS already_client,
      count(*) FILTER (WHERE reason = 'null_courier')::int AS null_courier,
      count(*) FILTER (WHERE reason = 'conflicting_status')::int AS conflicting_status,
      count(*) FILTER (WHERE reason = 'worker_active')::int AS worker_active,
      count(*) FILTER (WHERE reason = 'not_exact_worker')::int AS not_exact_worker,
      count(*) FILTER (WHERE reason = 'partial_tombstone')::int AS partial_tombstone,
      count(*) FILTER (WHERE reason = 'courier_pending')::int AS courier_pending,
      count(*) FILTER (WHERE reason = 'courier_rejected')::int AS courier_rejected,
      count(*) FILTER (WHERE reason = 'courier_suspended')::int AS courier_suspended,
      count(*) FILTER (WHERE reason = 'missing_profile')::int AS missing_profile,
      count(*) FILTER (WHERE reason = 'excluded_other')::int AS excluded_other,
      count(*) FILTER (WHERE reason = 'tombstone')::int AS tombstone,
      count(*) FILTER (WHERE reason = 'admin')::int AS admin,
      count(*) FILTER (WHERE reason = 'global_suspended')::int AS global_suspended,
      count(*) FILTER (
        WHERE wp_id IS NOT NULL AND courier_status IS NULL AND NOT is_tombstone
      )::int AS null_courier_rows,
      count(*) FILTER (
        WHERE cardinality(roles) > 1
          AND 'WORKER' = ANY(roles)
          AND NOT ('ADMIN' = ANY(roles))
          AND wp_id IS NOT NULL
          AND courier_status IS NULL
          AND NOT is_tombstone
          AND NOT is_partial
      )::int AS dual_role_null,
      count(*) FILTER (
        WHERE cardinality(roles) > 1
          AND 'WORKER' = ANY(roles)
          AND NOT ('ADMIN' = ANY(roles))
          AND wp_id IS NOT NULL
          AND courier_status IS NULL
          AND account_status = 'APPROVED'
          AND NOT is_tombstone
          AND NOT is_partial
      )::int AS dual_role_null_approved,
      count(*) FILTER (WHERE reconcile_candidate)::int AS reconcile_candidates,
      count(*) FILTER (WHERE reconcile_candidate AND account_status = 'PENDING_APPROVAL')::int AS reconcile_pending,
      count(*) FILTER (WHERE reconcile_candidate AND account_status = 'APPROVED')::int AS reconcile_approved,
      count(*) FILTER (WHERE reconcile_candidate AND account_status = 'REJECTED')::int AS reconcile_rejected
    FROM (
      SELECT
        u."roles" AS roles,
        u."accountStatus"::text AS account_status,
        wp."id" AS wp_id,
        wp."courierApprovalStatus"::text AS courier_status,
        (${Prisma.raw(TOMBSTONE_SQL)}) AS is_tombstone,
        (${Prisma.raw(PARTIAL_TOMBSTONE_SQL)}) AS is_partial,
        (${Prisma.raw(RECONCILE_CANDIDATE_SQL)}) AS reconcile_candidate,
        ${Prisma.raw(REASON_SQL)} AS reason
      ${scopedUsers(idFilter(userIds))}
    ) AS classified
  `;
  const row = rows[0];
  const needsReview = emptyNeedsReview();
  const excluded = emptyExcluded();
  if (row) {
    needsReview.null_courier = row.null_courier;
    needsReview.conflicting_status = row.conflicting_status;
    needsReview.worker_active = row.worker_active;
    needsReview.not_exact_worker = row.not_exact_worker;
    needsReview.partial_tombstone = row.partial_tombstone;
    needsReview.courier_pending = row.courier_pending;
    needsReview.courier_rejected = row.courier_rejected;
    needsReview.courier_suspended = row.courier_suspended;
    needsReview.missing_profile = row.missing_profile;
    needsReview.excluded_other = row.excluded_other;
    excluded.tombstone = row.tombstone;
    excluded.admin = row.admin;
    excluded.global_suspended = row.global_suspended;
    excluded.already_client = row.already_client;
  }
  const eligible = row?.eligible ?? 0;
  return {
    scoped: row?.scoped ?? 0,
    eligible,
    alreadyClient: row?.already_client ?? 0,
    needsReview,
    excluded,
    nullCourier: row?.null_courier_rows ?? 0,
    conflicts: row?.conflicting_status ?? 0,
    proposedRoleChanges: eligible,
    dualRoleNullCourier: row?.dual_role_null ?? 0,
    dualRoleNullLegacyApproved: row?.dual_role_null_approved ?? 0,
    reconcileCandidates: row?.reconcile_candidates ?? 0,
    reconcileByTarget: {
      PENDING: row?.reconcile_pending ?? 0,
      APPROVED: row?.reconcile_approved ?? 0,
      REJECTED: row?.reconcile_rejected ?? 0
    },
    writes: 0
  };
}

export async function reasonsForLegacyClientAccess(
  db: SqlClient,
  userIds: string[]
): Promise<Map<string, string>> {
  assertApprovedDatabase();
  if (userIds.length === 0) return new Map();
  const rows = await db.$queryRaw<Array<{ id: string; reason: string }>>`
    SELECT u."id", ${Prisma.raw(REASON_SQL)} AS reason
    ${scopedUsers(idFilter(userIds))}
  `;
  const reasons = new Map(rows.map((row) => [row.id, row.reason]));
  for (const userId of userIds) {
    if (!reasons.has(userId)) reasons.set(userId, "out_of_scope");
  }
  return reasons;
}

async function listEligibleUserIds(db: SqlClient): Promise<string[]> {
  assertApprovedDatabase();
  const rows = await db.$queryRaw<Array<{ id: string }>>`
    SELECT u."id"
    ${scopedUsers(Prisma.sql`TRUE`)}
      AND ${Prisma.raw(REASON_SQL)} = 'eligible'
  `;
  return rows.map((row) => row.id);
}

function isPartialTombstone(user: {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string | null;
}): boolean {
  if (isAccountTombstone(user)) return false;
  return /^deleted\+.+@deleted\.local$/.test(user.email) || user.fullName === "Deleted User";
}

type LockedGrantUser = {
  id: string;
  email: string;
  fullName: string;
  passwordHash: string | null;
  roles: UserRole[];
  accountStatus: AccountStatus;
  defaultRole: UserRole;
  workerProfile: { id: string; courierApprovalStatus: CourierApprovalStatus | null } | null;
};

function grantSkipReason(user: LockedGrantUser | null): string {
  if (!user) return "missing";
  if (isAccountTombstone(user) || user.accountStatus === AccountStatus.DELETED) return "tombstone";
  if (isPartialTombstone(user)) return "partial_tombstone";
  if (user.roles.includes(UserRole.ADMIN)) return "admin";
  if (user.accountStatus === AccountStatus.SUSPENDED) return "global_suspended";
  if (user.roles.includes(UserRole.CLIENT)) return "already_client";
  const exactWorker = user.roles.length === 1 && user.roles[0] === UserRole.WORKER;
  if (!exactWorker) return "not_exact_worker";
  if (!user.workerProfile) return "missing_profile";
  const courier = user.workerProfile.courierApprovalStatus;
  if (courier == null) return "null_courier";
  if (courier === CourierApprovalStatus.PENDING) return "courier_pending";
  if (courier === CourierApprovalStatus.REJECTED) return "courier_rejected";
  if (courier === CourierApprovalStatus.SUSPENDED) return "courier_suspended";
  if (user.accountStatus === AccountStatus.ACTIVE) return "worker_active";
  const mapped = legacyAccountToCourierStatus(user.accountStatus);
  if (mapped && mapped !== courier) return "conflicting_status";
  if (user.accountStatus === AccountStatus.APPROVED && courier === CourierApprovalStatus.APPROVED) {
    return LEGACY_CLIENT_GRANT_REASON;
  }
  return "excluded_other";
}

async function holdGrantLockForTests(): Promise<void> {
  const hold = Number(process.env.LEGACY_GRANT_LOCK_HOLD_MS ?? "0");
  if (!Number.isFinite(hold) || hold <= 0 || hold > 3000) return;
  await new Promise((resolve) => setTimeout(resolve, hold));
}

async function grantOne(tx: Prisma.TransactionClient, userId: string): Promise<
  | { ok: true; userId: string }
  | { ok: false; userId: string; reasonCode: string }
> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      passwordHash: true,
      roles: true,
      accountStatus: true,
      defaultRole: true,
      workerProfile: { select: { id: true, courierApprovalStatus: true } }
    }
  });
  const reason = grantSkipReason(user);
  if (reason !== LEGACY_CLIENT_GRANT_REASON || !user) {
    return { ok: false, userId, reasonCode: reason };
  }
  await holdGrantLockForTests();
  const suspended = await tx.user.findUnique({
    where: { id: userId },
    select: { accountStatus: true, roles: true }
  });
  if (!suspended || suspended.accountStatus === AccountStatus.DELETED) {
    return { ok: false, userId, reasonCode: "tombstone" };
  }
  if (suspended.accountStatus === AccountStatus.SUSPENDED) {
    return { ok: false, userId, reasonCode: "global_suspended" };
  }
  if (suspended.roles.includes(UserRole.CLIENT)) {
    return { ok: false, userId, reasonCode: "already_client" };
  }
  const deletedEmail = `deleted+${userId}@deleted.local`;
  const updated = await tx.$executeRaw`
    UPDATE "User" AS u
    SET
      "roles" = array_append(u."roles", 'CLIENT'::"UserRole"),
      "updatedAt" = NOW()
    WHERE u."id" = ${userId}
      AND cardinality(u."roles") = 1
      AND u."roles" = ARRAY['WORKER']::"UserRole"[]
      AND NOT ('ADMIN'::"UserRole" = ANY(u."roles"))
      AND NOT ('CLIENT'::"UserRole" = ANY(u."roles"))
      AND u."accountStatus" = 'APPROVED'::"AccountStatus"
      AND u."fullName" <> 'Deleted User'
      AND u."email" <> ${deletedEmail}
      AND u."email" !~ '^deleted\\+.+@deleted\\.local$'
      AND EXISTS (
        SELECT 1
        FROM "WorkerProfile" AS wp
        WHERE wp."userId" = u."id"
          AND wp."courierApprovalStatus" = 'APPROVED'::"CourierApprovalStatus"
      )
  `;
  if (Number(updated) !== 1) {
    return { ok: false, userId, reasonCode: "not_granted" };
  }
  await tx.auditLog.create({
    data: {
      actorId: null,
      action: LEGACY_CLIENT_GRANT_ACTION,
      entity: "User",
      entityId: userId,
      metadata: { reasonCode: LEGACY_CLIENT_GRANT_REASON }
    }
  });
  return { ok: true, userId };
}

async function inTransaction<T>(db: SqlClient, run: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  if ("$transaction" in db && typeof db.$transaction === "function") {
    return db.$transaction((tx) => run(tx), { timeout: 15_000 });
  }
  return run(db as Prisma.TransactionClient);
}

export async function applyLegacyClientGrants(db: SqlClient = prisma, userIds: string[]): Promise<GrantResult> {
  assertApprovedDatabase();
  const granted: GrantResult["granted"] = [];
  const skipped: GrantSkip[] = [];
  const seen = new Set<string>();
  for (const userId of userIds) {
    if (seen.has(userId)) continue;
    seen.add(userId);
    const outcome = await inTransaction(db, (tx) => grantOne(tx, userId));
    if (outcome.ok) {
      granted.push({ userId: outcome.userId, reasonCode: LEGACY_CLIENT_GRANT_REASON });
    } else {
      skipped.push({ userId: outcome.userId, reasonCode: outcome.reasonCode });
    }
  }
  return { granted, skipped };
}

type LockedReconcileUser = LockedGrantUser & {
  workerProfile: {
    id: string;
    courierApprovalStatus: CourierApprovalStatus | null;
    reviewedAt: Date | null;
    reviewedById: string | null;
  } | null;
};

function reconcileSkipReason(user: LockedReconcileUser | null): string {
  if (!user) return "missing";
  if (isAccountTombstone(user) || user.accountStatus === AccountStatus.DELETED) return "tombstone";
  if (isPartialTombstone(user)) return "partial_tombstone";
  if (user.roles.includes(UserRole.ADMIN)) return "admin";
  if (!user.roles.includes(UserRole.WORKER)) return "not_worker";
  if (user.accountStatus === AccountStatus.SUSPENDED) return "global_suspended";
  if (!user.workerProfile) return "missing_profile";
  if (user.workerProfile.courierApprovalStatus != null) return "already_set";
  if (!legacyAccountToCourierStatus(user.accountStatus)) return "unmapped_status";
  return "candidate";
}

async function reconcileOne(
  tx: Prisma.TransactionClient,
  userId: string,
  reasonCode: string
): Promise<{ ok: true; userId: string } | { ok: false; userId: string; reasonCode: string }> {
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "WorkerProfile" WHERE "userId" = ${userId} FOR UPDATE`;
  const user = await tx.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      fullName: true,
      passwordHash: true,
      roles: true,
      accountStatus: true,
      defaultRole: true,
      workerProfile: {
        select: { id: true, courierApprovalStatus: true, reviewedAt: true, reviewedById: true }
      }
    }
  });
  const reason = reconcileSkipReason(user);
  if (reason !== "candidate" || !user) {
    return { ok: false, userId, reasonCode: reason };
  }
  const mapped = legacyAccountToCourierStatus(user.accountStatus);
  if (!mapped) return { ok: false, userId, reasonCode: "unmapped_status" };
  const reviewedAt = user.workerProfile?.reviewedAt ?? null;
  const reviewedById = user.workerProfile?.reviewedById ?? null;
  const updated = await tx.$executeRaw`
    UPDATE "WorkerProfile" AS wp
    SET
      "courierApprovalStatus" = ${mapped}::"CourierApprovalStatus",
      "updatedAt" = NOW()
    WHERE wp."userId" = ${userId}
      AND wp."courierApprovalStatus" IS NULL
  `;
  if (Number(updated) !== 1) {
    return { ok: false, userId, reasonCode: "already_set" };
  }
  const after = await tx.workerProfile.findUnique({
    where: { userId },
    select: { reviewedAt: true, reviewedById: true, courierApprovalStatus: true }
  });
  if (!after || after.courierApprovalStatus !== mapped) {
    throw new Error("Courier status reconcile did not keep the mapped value.");
  }
  if (after.reviewedAt?.getTime() !== reviewedAt?.getTime() || after.reviewedById !== reviewedById) {
    throw new Error("Courier status reconcile must not invent reviewedAt or a reviewer id.");
  }
  await tx.auditLog.create({
    data: {
      actorId: null,
      action: LEGACY_COURIER_NULL_RECONCILE_ACTION,
      entity: "User",
      entityId: userId,
      metadata: { reasonCode }
    }
  });
  return { ok: true, userId };
}

export async function applyLegacyCourierNullReconcile(
  db: SqlClient,
  input: { userIds: string[]; reasonCode: string }
): Promise<ReconcileResult> {
  assertApprovedDatabase();
  const reasonCode = assertReviewedReasonCode(input.reasonCode);
  if (input.userIds.length === 0) {
    throw new Error("Name the account to reconcile. A blanket courier status copy is refused.");
  }
  const updated: ReconcileResult["updated"] = [];
  const skipped: GrantSkip[] = [];
  const seen = new Set<string>();
  for (const userId of input.userIds) {
    if (seen.has(userId)) continue;
    seen.add(userId);
    const outcome = await inTransaction(db, (tx) => reconcileOne(tx, userId, reasonCode));
    if (outcome.ok) updated.push({ userId: outcome.userId, reasonCode });
    else skipped.push({ userId: outcome.userId, reasonCode: outcome.reasonCode });
  }
  return { updated, skipped };
}

export async function runLegacyClientGrantCli(argv: string[]): Promise<{
  mode: "dry-run" | "apply";
  report: LegacyClientAccessReport;
  granted: number;
  skipped: number;
}> {
  assertApprovedDatabase();
  const apply = argv.includes("--apply");
  const userIds = explicitGrantIds(argv);
  const report = await classifyLegacyClientAccess(prisma, userIds.length ? userIds : undefined);
  if (!apply) {
    return { mode: "dry-run", report, granted: 0, skipped: 0 };
  }
  if (userIds.length === 0) {
    throw new Error("REFUSED: --apply requires --user-id or an explicit reviewed id list.");
  }
  const result = await applyLegacyClientGrants(prisma, userIds);
  return { mode: "apply", report, granted: result.granted.length, skipped: result.skipped.length };
}

export async function runLegacyCourierNullReconcileCli(argv: string[]): Promise<{
  mode: "dry-run" | "apply";
  report: Pick<
    LegacyClientAccessReport,
    "reconcileCandidates" | "reconcileByTarget" | "dualRoleNullCourier" | "dualRoleNullLegacyApproved" | "nullCourier"
  >;
  updated: number;
  skipped: number;
}> {
  assertApprovedDatabase();
  const apply = argv.includes("--apply");
  const report = await classifyLegacyClientAccess(prisma);
  const summary = {
    reconcileCandidates: report.reconcileCandidates,
    reconcileByTarget: report.reconcileByTarget,
    dualRoleNullCourier: report.dualRoleNullCourier,
    dualRoleNullLegacyApproved: report.dualRoleNullLegacyApproved,
    nullCourier: report.nullCourier
  };
  if (!apply) {
    return { mode: "dry-run", report: summary, updated: 0, skipped: 0 };
  }
  const reasonFlag = argv.indexOf("--reason");
  const reasonCode = reasonFlag >= 0 ? argv[reasonFlag + 1] ?? "" : "";
  const userIds = readUserIds(argv);
  const result = await applyLegacyCourierNullReconcile(prisma, { userIds, reasonCode });
  return { mode: "apply", report: summary, updated: result.updated.length, skipped: result.skipped.length };
}

const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readFlagValues(argv: string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (argv[index] !== flag) continue;
    const value = argv[index + 1] ?? "";
    if (!value || value.startsWith("--")) {
      throw new Error(`REFUSED: ${flag} requires an account id.`);
    }
    values.push(value);
  }
  return values;
}

function readUserIds(argv: string[]): string[] {
  return readFlagValues(argv, "--user-id").map((value) => {
    if (!ACCOUNT_ID.test(value)) throw new Error("REFUSED: --user-id must be an account id.");
    return value;
  });
}

function readReviewedIds(argv: string[]): string[] {
  const ids = readFlagValues(argv, "--reviewed-id").flatMap((value) => value.split(","));
  const list = readFlagValues(argv, "--reviewed-ids").flatMap((value) => value.split(","));
  return [...ids, ...list].map((value) => {
    const id = value.trim();
    if (!ACCOUNT_ID.test(id)) throw new Error("REFUSED: reviewed id list must contain account ids.");
    return id;
  });
}

/** Named accounts only. A blanket --apply is refused before this returns. */
function explicitGrantIds(argv: string[]): string[] {
  const ids = [...readUserIds(argv), ...readReviewedIds(argv)];
  return [...new Set(ids)];
}
