-- Checkpoint I2 conservative courierApprovalStatus backfill.
-- Idempotent: the column must still be null, so a second run changes nothing and never overwrites a non-null value.
-- Does not set reviewedAt, reviewedById, isVerified, or rejectionReason.
-- Does not change roles, accountStatus, deliveryEligible, transportMode, gigs, orders, sellers, merchants, or Bigie rows.
-- Does not create users or worker profiles.
-- Null stays unset. This column is not the live authorization authority.
-- Admin approve, reject, suspend, and reactivate do not dual-write this column, so a later admin status change can leave it stale until a later cutover.
-- Rollback of later code is enough. Do not drop the column. Do not reset the database.
--
-- Account deletion tombstone (auth.service deleteAuthenticatedAccount): email deleted+<userId>@deleted.local,
-- passwordHash cleared, fullName replaced with 'Deleted User', and accountStatus set to SUSPENDED.
-- Full tombstones are skipped even if some other field would look eligible.
-- A deleted-email form or the replacement name alone is also skipped (partial tombstone, manual review).
--
-- Also skipped: roles other than exactly {WORKER}, missing profile, SUSPENDED, ACTIVE and any other accountStatus,
-- and contradictory worker-only rows that also have a client gig, commerce order, seller, or merchant.
-- Helper profiles are not a courier contradiction. Bigie rows are not modified.
-- Maps only PENDING_APPROVAL→PENDING, APPROVED→APPROVED, REJECTED→REJECTED.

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
AND u."roles" = ARRAY['WORKER']::"UserRole"[]
AND cardinality(u."roles") = 1
AND u."accountStatus" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED')
AND u."email" !~ '^deleted\+.+@deleted\.local$'
AND u."fullName" <> 'Deleted User'
AND NOT EXISTS (SELECT 1 FROM "Gig" AS g WHERE g."clientId" = u."id")
AND NOT EXISTS (SELECT 1 FROM "CommerceOrder" AS o WHERE o."customerId" = u."id")
AND NOT EXISTS (SELECT 1 FROM "Seller" AS s WHERE s."ownerUserId" = u."id")
AND NOT EXISTS (SELECT 1 FROM "Merchant" AS m WHERE m."ownerUserId" = u."id");
