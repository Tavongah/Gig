/**
 * Checkpoint I2 courierApprovalStatus backfill.
 * Local database only: 127.0.0.1:55432/duts_gig_dev.
 * Idempotent. Does not print user identifiers, emails, phones, or connection strings.
 *
 * The migration adds the nullable column only. This script is the reviewed backfill.
 * Admin approve/reject/suspend/reactivate do not write the column, so it can go stale until a later cutover.
 * Rollback of later code is enough. Do not drop the column. Do not reset the database.
 *
 * Run from apps/api: npx tsx scripts/courier-approval-backfill.ts
 */
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { Prisma } from "@prisma/client";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

export const BACKFILL_SQL_PATH = resolve(here, "sql/backfill-worker-courier-approval-status.sql");

const WHERE_MARKER = "WHERE\n";

export function loadBackfillSql(): string {
  return readFileSync(BACKFILL_SQL_PATH, "utf8");
}

export function backfillPredicate(): string {
  const sql = loadBackfillSql();
  const start = sql.lastIndexOf(WHERE_MARKER);
  if (start < 0) {
    throw new Error("Backfill SQL is missing its WHERE clause.");
  }
  const predicate = sql.slice(start + WHERE_MARKER.length).trim().replace(/;\s*$/, "");
  const statement = sql.replace(/--.*$/gm, "");
  if (!predicate.includes(`wp."courierApprovalStatus" IS NULL`)) {
    throw new Error("Backfill SQL is not conditional on a null courierApprovalStatus.");
  }
  if (/\bDROP\b|\bDELETE\b|\bTRUNCATE\b|UPDATE\s+"User"/i.test(statement)) {
    throw new Error("Backfill SQL is not a WorkerProfile-only update.");
  }
  return predicate;
}

export function assertLocalGigDevDatabase(): { host: string; port: string; database: string } {
  assertLocalRegressionDatabase();
  return { host: "127.0.0.1", port: "55432", database: "duts_gig_dev" };
}

type SqlClient = {
  $executeRawUnsafe(query: string): Promise<number>;
  $queryRaw<T = unknown>(query: TemplateStringsArray, ...values: unknown[]): Promise<T>;
};

const REASON_CASE = `
CASE
  WHEN wp."id" IS NOT NULL AND wp."courierApprovalStatus" IS NOT NULL THEN 'already_set'
  WHEN u."email" ~ '^deleted\\+.+@deleted\\.local$'
    AND u."passwordHash" IS NULL
    AND u."fullName" = 'Deleted User' THEN 'tombstone'
  WHEN cardinality(u."roles") <> 1 OR u."roles" <> ARRAY['WORKER']::"UserRole"[] THEN
    CASE
      WHEN 'ADMIN' = ANY(u."roles") AND NOT ('WORKER' = ANY(u."roles")) THEN 'admin'
      WHEN 'WORKER' = ANY(u."roles") THEN 'dual_role'
      ELSE 'inconsistent_status'
    END
  WHEN wp."id" IS NULL THEN 'missing_profile'
  WHEN u."accountStatus" = 'SUSPENDED' THEN 'suspended'
  WHEN u."accountStatus" NOT IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED') THEN 'inconsistent_status'
  WHEN u."email" ~ '^deleted\\+.+@deleted\\.local$' OR u."fullName" = 'Deleted User' THEN 'partial_tombstone'
  WHEN EXISTS (SELECT 1 FROM "Gig" AS g WHERE g."clientId" = u."id")
    OR EXISTS (SELECT 1 FROM "CommerceOrder" AS o WHERE o."customerId" = u."id")
    OR EXISTS (SELECT 1 FROM "Seller" AS s WHERE s."ownerUserId" = u."id")
    OR EXISTS (SELECT 1 FROM "Merchant" AS m WHERE m."ownerUserId" = u."id") THEN 'contradictory'
  ELSE 'eligible'
END
`;

export async function runCourierApprovalBackfill(client: SqlClient): Promise<number> {
  return client.$executeRawUnsafe(loadBackfillSql());
}

export async function countEligibleForBackfill(client: SqlClient): Promise<number> {
  const predicate = backfillPredicate();
  const rows = await client.$queryRaw<Array<{ n: number }>>`
    SELECT count(*)::int AS n
    FROM "WorkerProfile" AS wp
    JOIN "User" AS u ON TRUE
    WHERE ${Prisma.raw(predicate)}
  `;
  return rows[0]?.n ?? 0;
}

export type BackfillReport = {
  scoped: number;
  eligible: number;
  manualReview: number;
  exclusive: Record<string, number>;
  overlap: {
    suspendedAndTombstone: number;
    suspendedAndDualRole: number;
    suspendedAndExactWorker: number;
  };
};

export async function classifyCourierBackfill(client: SqlClient, userIds?: string[]): Promise<BackfillReport> {
  const idFilter =
    userIds === undefined
      ? Prisma.sql`TRUE`
      : userIds.length === 0
        ? Prisma.sql`FALSE`
        : Prisma.sql`u."id" = ANY(${userIds}::text[])`;
  const rows = await client.$queryRaw<
    Array<{
      scoped: number;
      eligible: number;
      already_set: number;
      tombstone: number;
      dual_role: number;
      admin: number;
      missing_profile: number;
      suspended: number;
      inconsistent_status: number;
      partial_tombstone: number;
      contradictory: number;
      manual_review: number;
      suspended_and_tombstone: number;
      suspended_and_dual_role: number;
      suspended_and_exact_worker: number;
    }>
  >`
    WITH scoped AS (
      SELECT
        u."id",
        u."accountStatus"::text AS account_status,
        u."roles",
        ${Prisma.raw(REASON_CASE)} AS reason
      FROM "User" AS u
      LEFT JOIN "WorkerProfile" AS wp ON wp."userId" = u."id"
      WHERE (${idFilter})
        AND ('WORKER' = ANY(u."roles") OR wp."id" IS NOT NULL)
    )
    SELECT
      count(*)::int AS scoped,
      count(*) FILTER (WHERE reason = 'eligible')::int AS eligible,
      count(*) FILTER (WHERE reason = 'already_set')::int AS already_set,
      count(*) FILTER (WHERE reason = 'tombstone')::int AS tombstone,
      count(*) FILTER (WHERE reason = 'dual_role')::int AS dual_role,
      count(*) FILTER (WHERE reason = 'admin')::int AS admin,
      count(*) FILTER (WHERE reason = 'missing_profile')::int AS missing_profile,
      count(*) FILTER (WHERE reason = 'suspended')::int AS suspended,
      count(*) FILTER (WHERE reason = 'inconsistent_status')::int AS inconsistent_status,
      count(*) FILTER (WHERE reason = 'partial_tombstone')::int AS partial_tombstone,
      count(*) FILTER (WHERE reason = 'contradictory')::int AS contradictory,
      count(*) FILTER (WHERE reason IN ('partial_tombstone', 'contradictory'))::int AS manual_review,
      count(*) FILTER (
        WHERE reason = 'tombstone' AND account_status = 'SUSPENDED'
      )::int AS suspended_and_tombstone,
      count(*) FILTER (
        WHERE reason = 'dual_role' AND account_status = 'SUSPENDED'
      )::int AS suspended_and_dual_role,
      count(*) FILTER (
        WHERE cardinality(roles) = 1
          AND roles = ARRAY['WORKER']::"UserRole"[]
          AND account_status = 'SUSPENDED'
      )::int AS suspended_and_exact_worker
    FROM scoped
  `;
  const row = rows[0];
  return {
    scoped: row?.scoped ?? 0,
    eligible: row?.eligible ?? 0,
    manualReview: row?.manual_review ?? 0,
    exclusive: {
      eligible: row?.eligible ?? 0,
      alreadySet: row?.already_set ?? 0,
      tombstone: row?.tombstone ?? 0,
      dualRole: row?.dual_role ?? 0,
      admin: row?.admin ?? 0,
      missingProfile: row?.missing_profile ?? 0,
      suspended: row?.suspended ?? 0,
      inconsistentStatus: row?.inconsistent_status ?? 0,
      partialTombstone: row?.partial_tombstone ?? 0,
      contradictory: row?.contradictory ?? 0
    },
    overlap: {
      suspendedAndTombstone: row?.suspended_and_tombstone ?? 0,
      suspendedAndDualRole: row?.suspended_and_dual_role ?? 0,
      suspendedAndExactWorker: row?.suspended_and_exact_worker ?? 0
    }
  };
}

export async function reasonForUsers(
  client: SqlClient,
  userIds: string[]
): Promise<Map<string, string>> {
  if (userIds.length === 0) return new Map();
  const rows = await client.$queryRaw<Array<{ id: string; reason: string | null }>>`
    SELECT u."id",
      CASE
        WHEN NOT ('WORKER' = ANY(u."roles") OR wp."id" IS NOT NULL) THEN NULL
        ELSE ${Prisma.raw(REASON_CASE)}
      END AS reason
    FROM "User" AS u
    LEFT JOIN "WorkerProfile" AS wp ON wp."userId" = u."id"
    WHERE u."id" = ANY(${userIds}::text[])
  `;
  return new Map(rows.map((row) => [row.id, row.reason ?? "out_of_scope"]));
}

export async function authoritySnapshot(client: SqlClient) {
  const [statuses, roles, bigie, profiles] = await Promise.all([
    client.$queryRaw<Array<{ status: string; n: number }>>`
      SELECT "accountStatus"::text AS status, count(*)::int AS n
      FROM "User"
      GROUP BY 1
      ORDER BY 1
    `,
    client.$queryRaw<Array<{ roles: string; n: number }>>`
      SELECT "roles"::text AS roles, count(*)::int AS n
      FROM "User"
      GROUP BY 1
      ORDER BY 1
    `,
    client.$queryRaw<Array<{ tasks: number; offers: number; reviews: number; helpers: number; transports: number }>>`
      SELECT
        (SELECT count(*)::int FROM "BigieTask") AS tasks,
        (SELECT count(*)::int FROM "BigieOffer") AS offers,
        (SELECT count(*)::int FROM "BigieSupportReview") AS reviews,
        (SELECT count(*)::int FROM "HelperProfile") AS helpers,
        (SELECT count(*)::int FROM "BigieTransportProfile") AS transports
    `,
    client.$queryRaw<Array<{ profiles: number; null_status: number; set_status: number }>>`
      SELECT
        count(*)::int AS profiles,
        count(*) FILTER (WHERE "courierApprovalStatus" IS NULL)::int AS null_status,
        count(*) FILTER (WHERE "courierApprovalStatus" IS NOT NULL)::int AS set_status
      FROM "WorkerProfile"
    `
  ]);
  return {
    accountStatus: Object.fromEntries(statuses.map((row) => [row.status, row.n])),
    roles: Object.fromEntries(roles.map((row) => [row.roles, row.n])),
    bigie: bigie[0],
    profiles: profiles[0]
  };
}

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

async function main() {
  const target = assertLocalGigDevDatabase();
  console.log(`CONFIRMED ${target.host}:${target.port}/${target.database}`);
  const { prisma } = await import("../src/config/prisma.js");
  try {
    const beforeEligible = await countEligibleForBackfill(prisma);
    const beforeClass = await classifyCourierBackfill(prisma);
    const beforeAuthority = await authoritySnapshot(prisma);
    if (beforeEligible !== beforeClass.eligible) {
      throw new Error(
        `Backfill predicate eligible ${beforeEligible} does not match classifier eligible ${beforeClass.eligible}. Nothing was written.`
      );
    }
    const backfilled = await runCourierApprovalBackfill(prisma);
    const second = await runCourierApprovalBackfill(prisma);
    const afterClass = await classifyCourierBackfill(prisma);
    const afterAuthority = await authoritySnapshot(prisma);
    const authoritySame =
      sameJson(beforeAuthority.accountStatus, afterAuthority.accountStatus) &&
      sameJson(beforeAuthority.roles, afterAuthority.roles) &&
      sameJson(beforeAuthority.bigie, afterAuthority.bigie);
    const report = {
      database: `${target.host}:${target.port}/${target.database}`,
      before: {
        eligible: beforeEligible,
        scoped: beforeClass.scoped,
        manualReview: beforeClass.manualReview,
        exclusive: beforeClass.exclusive,
        overlap: beforeClass.overlap,
        profiles: beforeAuthority.profiles
      },
      backfilled,
      secondRunChanged: second,
      after: {
        eligible: afterClass.eligible,
        scoped: afterClass.scoped,
        manualReview: afterClass.manualReview,
        exclusive: afterClass.exclusive,
        profiles: afterAuthority.profiles
      },
      rolesUnchanged: sameJson(beforeAuthority.roles, afterAuthority.roles),
      accountStatusUnchanged: sameJson(beforeAuthority.accountStatus, afterAuthority.accountStatus),
      bigieUnchanged: sameJson(beforeAuthority.bigie, afterAuthority.bigie),
      authoritySame
    };
    console.log(JSON.stringify(report, null, 2));
    if (!authoritySame || second !== 0 || backfilled !== beforeEligible || afterClass.eligible !== 0) {
      process.exitCode = 1;
    }
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.includes("courier-approval-backfill")) {
  void main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
    process.exit(1);
  });
}
