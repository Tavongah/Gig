-- Links an offer to the helper's own journey. Null on every existing offer.
-- Does not change tasks, bookings, or customer checkout.
-- Rollback on a disposable database only: drop the foreign key, index, and column.
-- Do not apply this migration to production from this phase.

ALTER TABLE "BigieOffer" ADD COLUMN "tripId" TEXT;

CREATE INDEX "BigieOffer_tripId_idx" ON "BigieOffer"("tripId");

ALTER TABLE "BigieOffer" ADD CONSTRAINT "BigieOffer_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "BigiePublishedTrip"("id") ON DELETE SET NULL ON UPDATE CASCADE;
