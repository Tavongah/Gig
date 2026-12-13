-- AUTHORIZED production courier backfill ONLY. Do not run until the owner approves
-- after 20261209120000_worker_courier_approval_status is applied and a backup succeeds.
-- Same conservative predicate as apps/api/scripts/sql/backfill-worker-courier-approval-status.sql
-- Skips dual-role, tombstones, SUSPENDED, ACTIVE/other statuses, contradictory customer rows,
-- and the protected dual-role user if it ever appears.
-- Idempotent: only writes when courierApprovalStatus IS NULL. Never overwrites.

-- Expected production counts from 2026-12-13 read-only inventory (column did not exist yet):
--   worker-only APPROVED -> APPROVED: 8
--   worker-only PENDING_APPROVAL -> PENDING: 3
--   dual-role: 1 (skip)
--   CLIENT-only leftover WorkerProfile: 3 (skip)
--   protected user 1124c55d-61d2-47dd-b416-cdde46221712: not present
-- Re-run the READ ONLY inventory before applying. Counts can change.

BEGIN;

UPDATE "WorkerProfile" AS wp
SET "courierApprovalStatus" = (
  CASE u."accountStatus"
    WHEN 'PENDING_APPROVAL' THEN 'PENDING'
    WHEN 'APPROVED' THEN 'APPROVED'
    WHEN 'REJECTED' THEN 'REJECTED'
  END
)::"CourierApprovalStatus"
FROM "User" AS u
WHERE
wp."userId" = u."id"
AND wp."courierApprovalStatus" IS NULL
AND u."id" <> '1124c55d-61d2-47dd-b416-cdde46221712'
AND u."roles" = ARRAY['WORKER']::"UserRole"[]
AND cardinality(u."roles") = 1
AND u."accountStatus" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
AND u."email" !~ '^deleted\+.+@deleted\.local$'
AND u."fullName" <> 'Deleted User'
AND NOT EXISTS (SELECT 1 FROM "Gig" AS g WHERE g."clientId" = u."id")
AND NOT EXISTS (SELECT 1 FROM "CommerceOrder" AS o WHERE o."customerId" = u."id")
AND NOT EXISTS (SELECT 1 FROM "Seller" AS s WHERE s."ownerUserId" = u."id")
AND NOT EXISTS (SELECT 1 FROM "Merchant" AS m WHERE m."ownerUserId" = u."id");

-- Inspect row count, then COMMIT or ROLLBACK.
-- COMMIT;
-- ROLLBACK;
