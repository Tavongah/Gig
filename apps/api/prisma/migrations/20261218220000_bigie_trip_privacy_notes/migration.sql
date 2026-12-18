-- Optional notes on a Bigie's own trip. Existing trips stay valid with null notes.
-- Does not change bookings, tasks, or who can read a trip.
-- Rollback on a disposable database only: drop the two columns.
-- Do not apply this migration to production from this phase.

ALTER TABLE "BigiePublishedTrip" ADD COLUMN "description" TEXT;
ALTER TABLE "BigiePublishedTrip" ADD COLUMN "collectionConditions" TEXT;
