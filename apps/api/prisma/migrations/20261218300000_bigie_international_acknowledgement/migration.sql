-- International acknowledgements on the existing task and offer.
-- Nullable so local, city-to-city, and historical rows stay unchanged.
-- Do not apply this migration to production from this phase.

ALTER TABLE "BigieTask" ADD COLUMN "crossBorderAcknowledged" BOOLEAN;
ALTER TABLE "BigieOffer" ADD COLUMN "carrierAcknowledged" BOOLEAN;
