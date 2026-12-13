-- Bigie Stage G customer-proposed price and offer revisions.
-- Additive only. Does not change BigieOffer_one_confirmed_per_task
-- or BigieSupportReview_one_open_per_task_reason.
-- Existing tasks keep null customerOfferCents. They are not backfilled.
-- Existing offers keep null kind. revision starts at 1 and does not change stored amounts.

CREATE TYPE "BigieOfferKind" AS ENUM ('MATCH', 'COUNTER');

ALTER TABLE "BigieTask" ADD COLUMN "customerOfferCents" INTEGER;
ALTER TABLE "BigieTask" ADD CONSTRAINT "BigieTask_customerOfferCents_range"
  CHECK ("customerOfferCents" IS NULL OR ("customerOfferCents" >= 1 AND "customerOfferCents" <= 10000000));

ALTER TABLE "BigieOffer" ADD COLUMN "kind" "BigieOfferKind";
ALTER TABLE "BigieOffer" ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "BigieOffer" ADD CONSTRAINT "BigieOffer_revision_positive" CHECK ("revision" >= 1);
