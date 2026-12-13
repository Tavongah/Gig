-- Checkpoint I2. Additive nullable courier approval copy on WorkerProfile.
-- Null means unset, not approved. No default. New profiles that omit the column stay null.
-- Does not backfill. Does not drop anything. Does not change roles or accountStatus.
-- Does not change BigieOffer_one_confirmed_per_task or BigieSupportReview_one_open_per_task_reason.
-- Live courier authorization still uses User.accountStatus. This column is not authoritative.
-- Admin approve, reject, suspend, and reactivate do not write this column, so it can go stale until a later cutover.
-- Rollback: revert later application code. Do not drop this column. Do not reset the database.
-- Roles and accountStatus stay authoritative while the column sits unused.

CREATE TYPE "CourierApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');

ALTER TABLE "WorkerProfile" ADD COLUMN "courierApprovalStatus" "CourierApprovalStatus";
