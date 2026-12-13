/**
 * Checkpoint I4 reconciliation.
 * Copies legacy accountStatus onto courierApprovalStatus only for unambiguous rows.
 * A disagreeing non-null value is counted and left unchanged.
 * Local database only. Does not print emails, phones, or connection strings.
 *
 * Run from apps/api: npx tsx scripts/courier-approval-reconcile.ts
 */
import { PrismaClient } from "@prisma/client";
import { Prisma } from "@prisma/client";
import { classifyCourierBackfill, runCourierApprovalBackfill } from "./courier-approval-backfill.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";

assertLocalRegressionDatabase();

const CONFLICT_SQL = Prisma.sql`
  SELECT count(*)::int AS n
  FROM "WorkerProfile" AS wp
  JOIN "User" AS u ON u."id" = wp."userId"
  WHERE wp."courierApprovalStatus" IS NOT NULL
    AND u."roles" = ARRAY['WORKER']::"UserRole"[]
    AND cardinality(u."roles") = 1
    AND u."accountStatus" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
    AND u."email" !~ '^deleted\\+.+@deleted\\.local$'
    AND u."fullName" <> 'Deleted User'
    AND NOT EXISTS (SELECT 1 FROM "Gig" AS g WHERE g."clientId" = u."id")
    AND NOT EXISTS (SELECT 1 FROM "CommerceOrder" AS o WHERE o."customerId" = u."id")
    AND NOT EXISTS (SELECT 1 FROM "Seller" AS s WHERE s."ownerUserId" = u."id")
    AND NOT EXISTS (SELECT 1 FROM "Merchant" AS m WHERE m."ownerUserId" = u."id")
    AND wp."courierApprovalStatus"::text <> CASE u."accountStatus"
      WHEN 'PENDING_APPROVAL' THEN 'PENDING'
      WHEN 'APPROVED' THEN 'APPROVED'
      WHEN 'REJECTED' THEN 'REJECTED'
    END
`;

async function main() {
  const prisma = new PrismaClient();
  try {
    const before = await classifyCourierBackfill(prisma);
    const conflictsBefore = await prisma.$queryRaw<Array<{ n: number }>>(CONFLICT_SQL);
    const copied = await runCourierApprovalBackfill(prisma);
    const after = await classifyCourierBackfill(prisma);
    const conflictsAfter = await prisma.$queryRaw<Array<{ n: number }>>(CONFLICT_SQL);
    const profiles = await prisma.$queryRaw<Array<{ null_status: number; set_status: number }>>`
      SELECT
        count(*) FILTER (WHERE "courierApprovalStatus" IS NULL)::int AS null_status,
        count(*) FILTER (WHERE "courierApprovalStatus" IS NOT NULL)::int AS set_status
      FROM "WorkerProfile"
    `;
    console.log(
      JSON.stringify({
        copied,
        conflicts: conflictsAfter[0]?.n ?? 0,
        conflictsBefore: conflictsBefore[0]?.n ?? 0,
        eligibleBefore: before.eligible,
        eligibleAfter: after.eligible,
        unresolved: after.manualReview,
        exclusive: after.exclusive,
        profiles: profiles[0] ?? { null_status: 0, set_status: 0 }
      })
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "reconcile failed";
  console.error(message.replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]"));
  process.exit(1);
});
