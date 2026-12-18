-- Arrangements a Bigie agreed to when offering.
-- Null on existing offers. Historical deliveries are unchanged.
-- Do not apply this migration to production from this phase.
ALTER TABLE "BigieOffer" ADD COLUMN "acceptedPickupArrangement" TEXT;
ALTER TABLE "BigieOffer" ADD COLUMN "acceptedDeliveryArrangement" TEXT;
