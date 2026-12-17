-- Additive published-trip tables. Existing BigieTask rows are unchanged.
-- Rollback on a disposable database only: drop BigieTripBooking, BigieTripStop,
-- BigiePublishedTrip, and the four new enum types.
-- Do not apply this migration to production from this phase.

CREATE TYPE "BigieTripStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'CLOSED', 'CANCELLED', 'COMPLETED');
CREATE TYPE "BigieTripScope" AS ENUM ('LOCAL', 'INTERNATIONAL');
CREATE TYPE "BigieTripPricingModel" AS ENUM ('PER_KG', 'PER_PARCEL');
CREATE TYPE "BigieTripBookingStatus" AS ENUM ('PROPOSED', 'COUNTERED', 'ACCEPTED', 'COLLECTED', 'COMPLETED', 'REJECTED', 'CANCELLED', 'EXPIRED');

CREATE TABLE "BigiePublishedTrip" (
    "id" TEXT NOT NULL,
    "travellerId" TEXT NOT NULL,
    "status" "BigieTripStatus" NOT NULL DEFAULT 'DRAFT',
    "scope" "BigieTripScope" NOT NULL,
    "originCountryCode" TEXT NOT NULL,
    "originCity" TEXT NOT NULL,
    "destinationCountryCode" TEXT NOT NULL,
    "destinationCity" TEXT NOT NULL,
    "originTimezone" TEXT NOT NULL,
    "destinationTimezone" TEXT NOT NULL,
    "departureAt" TIMESTAMP(3) NOT NULL,
    "arrivalAt" TIMESTAMP(3) NOT NULL,
    "transportMethod" TEXT NOT NULL,
    "weightCapacityGrams" INTEGER NOT NULL,
    "parcelCapacity" INTEGER,
    "maxParcelSize" "BigieParcelSize" NOT NULL,
    "acceptedCategories" TEXT[] NOT NULL,
    "pricingModel" "BigieTripPricingModel" NOT NULL,
    "askingPriceCents" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "handoverNotes" TEXT,
    "cancellationNote" TEXT,
    "publishedAt" TIMESTAMP(3),
    "closedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BigiePublishedTrip_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieTripStop" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "sequence" INTEGER NOT NULL,
    "countryCode" TEXT NOT NULL,
    "city" TEXT NOT NULL,
    "arriveAt" TIMESTAMP(3),
    "departAt" TIMESTAMP(3),
    CONSTRAINT "BigieTripStop_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieTripBooking" (
    "id" TEXT NOT NULL,
    "tripId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "pickupStopId" TEXT NOT NULL,
    "dropoffStopId" TEXT NOT NULL,
    "taskId" TEXT,
    "status" "BigieTripBookingStatus" NOT NULL DEFAULT 'PROPOSED',
    "parcelDescription" TEXT NOT NULL,
    "parcelQuantity" INTEGER NOT NULL,
    "weightGrams" INTEGER NOT NULL,
    "parcelSize" "BigieParcelSize" NOT NULL,
    "category" TEXT NOT NULL,
    "fragile" BOOLEAN NOT NULL DEFAULT false,
    "reservedWeightGrams" INTEGER NOT NULL DEFAULT 0,
    "reservedParcels" INTEGER NOT NULL DEFAULT 0,
    "askingPriceCents" INTEGER NOT NULL,
    "proposedPriceCents" INTEGER,
    "counterPriceCents" INTEGER,
    "agreedPriceCents" INTEGER,
    "currency" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "settlementStatus" TEXT NOT NULL DEFAULT 'UNPAID',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "BigieTripBooking_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigiePublishedTrip_travellerId_status_idx" ON "BigiePublishedTrip"("travellerId", "status");
CREATE INDEX "BigiePublishedTrip_scope_status_departureAt_idx" ON "BigiePublishedTrip"("scope", "status", "departureAt");
CREATE UNIQUE INDEX "BigieTripStop_tripId_sequence_key" ON "BigieTripStop"("tripId", "sequence");
CREATE INDEX "BigieTripStop_countryCode_city_idx" ON "BigieTripStop"("countryCode", "city");
CREATE UNIQUE INDEX "BigieTripBooking_taskId_key" ON "BigieTripBooking"("taskId");
CREATE UNIQUE INDEX "BigieTripBooking_tripId_idempotencyKey_key" ON "BigieTripBooking"("tripId", "idempotencyKey");
CREATE INDEX "BigieTripBooking_tripId_status_idx" ON "BigieTripBooking"("tripId", "status");
CREATE INDEX "BigieTripBooking_customerId_status_idx" ON "BigieTripBooking"("customerId", "status");

ALTER TABLE "BigiePublishedTrip" ADD CONSTRAINT "BigiePublishedTrip_travellerId_fkey" FOREIGN KEY ("travellerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieTripStop" ADD CONSTRAINT "BigieTripStop_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "BigiePublishedTrip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieTripBooking" ADD CONSTRAINT "BigieTripBooking_tripId_fkey" FOREIGN KEY ("tripId") REFERENCES "BigiePublishedTrip"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieTripBooking" ADD CONSTRAINT "BigieTripBooking_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieTripBooking" ADD CONSTRAINT "BigieTripBooking_pickupStopId_fkey" FOREIGN KEY ("pickupStopId") REFERENCES "BigieTripStop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "BigieTripBooking" ADD CONSTRAINT "BigieTripBooking_dropoffStopId_fkey" FOREIGN KEY ("dropoffStopId") REFERENCES "BigieTripStop"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
