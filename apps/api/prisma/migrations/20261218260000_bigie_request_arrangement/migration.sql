-- Request kind and handover choice on the existing Bigie task.
-- Null on every existing row. Historical sends, gigs, and imports are unchanged.
-- Do not apply this migration to production from this phase.

ALTER TABLE "BigieTask" ADD COLUMN "requestKind" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "pickupArrangement" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "deliveryArrangement" TEXT;
