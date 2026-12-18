-- Optional pricing guidance and city reach. Existing rows stay null.
-- Null guidance means no suggested price. It does not create a tariff.
-- Rollback on a disposable database only: drop the three columns.
-- Do not apply this migration to production from this phase.

ALTER TABLE "PlatformSetting" ADD COLUMN "bigieLocalGuidanceCents" INTEGER;
ALTER TABLE "PlatformSetting" ADD COLUMN "bigieCityGuidanceCents" INTEGER;
ALTER TABLE "BigieTask" ADD COLUMN "deliveryReach" TEXT;
