-- Additive Send & Deliver fields on BigieTask.
-- Historical rows keep null pins, null serviceability, and null timing.
-- Null pins keep the existing start, finish, and completion path.
-- Rollback on a disposable database only: drop these columns.
-- Do not apply this migration to production from this phase.

ALTER TABLE "BigieTask" ADD COLUMN "serviceability" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "timingMode" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "scheduledStart" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "scheduledEnd" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "parcelQuantity" INTEGER;
ALTER TABLE "BigieTask" ADD COLUMN "declaredValueCents" INTEGER;
ALTER TABLE "BigieTask" ADD COLUMN "fragile" BOOLEAN;
ALTER TABLE "BigieTask" ADD COLUMN "pickupPin" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "deliveryPin" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "pickupPinFailCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BigieTask" ADD COLUMN "deliveryPinFailCount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "BigieTask" ADD COLUMN "pickupPinLockedUntil" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "deliveryPinLockedUntil" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "pickupConfirmedAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "deliveryConfirmedAt" TIMESTAMP(3);
