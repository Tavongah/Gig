-- Merchant-stated delivery window. Existing rows stay null.
-- Do not backfill a category guess onto products that have no fulfillment information.

CREATE TYPE "DeliveryEstimateUnit" AS ENUM ('MINUTES', 'HOURS', 'DAYS');
CREATE TYPE "ListingFulfillmentType" AS ENUM ('LOCAL_STOCK', 'IMPORTED', 'PREORDER');

ALTER TABLE "Product" ADD COLUMN "deliveryEstimateMin" INTEGER;
ALTER TABLE "Product" ADD COLUMN "deliveryEstimateMax" INTEGER;
ALTER TABLE "Product" ADD COLUMN "deliveryEstimateUnit" "DeliveryEstimateUnit";
ALTER TABLE "Product" ADD COLUMN "fulfillmentType" "ListingFulfillmentType";

ALTER TABLE "CommerceOrderItem" ADD COLUMN "deliveryEstimateMinSnapshot" INTEGER;
ALTER TABLE "CommerceOrderItem" ADD COLUMN "deliveryEstimateMaxSnapshot" INTEGER;
ALTER TABLE "CommerceOrderItem" ADD COLUMN "deliveryEstimateUnitSnapshot" "DeliveryEstimateUnit";
ALTER TABLE "CommerceOrderItem" ADD COLUMN "fulfillmentTypeSnapshot" "ListingFulfillmentType";
