-- Bigie Stage F transport profiles and task selection.
-- Additive only. Does not change BigieOffer_one_confirmed_per_task
-- or BigieSupportReview_one_open_per_task_reason.
-- Existing tasks keep null method and null recommendTransport. They are not backfilled.

CREATE TYPE "BigieTransportMethod" AS ENUM ('WALKER', 'MOTORBIKE', 'CAR', 'TRICYCLE', 'BAKKIE');
CREATE TYPE "BigieTransportStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');
CREATE TYPE "BigieVerificationStatus" AS ENUM ('NOT_SUBMITTED', 'SUBMITTED', 'VERIFIED', 'REJECTED');
CREATE TYPE "BigieParcelSize" AS ENUM ('SMALL', 'MEDIUM', 'LARGE', 'BULKY');
CREATE TYPE "BigieWeightBand" AS ENUM ('UNKNOWN', 'LIGHT', 'MEDIUM', 'HEAVY');

ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'TRANSPORT_SUSPENDED';

ALTER TABLE "BigieTask" ADD COLUMN "itemCategory" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "parcelSize" "BigieParcelSize";
ALTER TABLE "BigieTask" ADD COLUMN "sizeDeclared" BOOLEAN;
ALTER TABLE "BigieTask" ADD COLUMN "weightBand" "BigieWeightBand";
ALTER TABLE "BigieTask" ADD COLUMN "handlingNotes" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "preferredMethod" "BigieTransportMethod";
ALTER TABLE "BigieTask" ADD COLUMN "recommendTransport" BOOLEAN;
ALTER TABLE "BigieTask" ADD COLUMN "acceptedTransportMethod" "BigieTransportMethod";

ALTER TABLE "BigieOffer" ADD COLUMN "transportMethod" "BigieTransportMethod";

CREATE TABLE "BigieTransportProfile" (
  "id" TEXT NOT NULL,
  "helperProfileId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "method" "BigieTransportMethod" NOT NULL,
  "status" "BigieTransportStatus" NOT NULL DEFAULT 'PENDING',
  "statusReason" TEXT,
  "capacityNote" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "licenceStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "registrationStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "insuranceStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "suitabilityStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieTransportProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieTransportProfile_helperProfileId_method_key"
  ON "BigieTransportProfile"("helperProfileId", "method");
CREATE UNIQUE INDEX "BigieTransportProfile_userId_method_key"
  ON "BigieTransportProfile"("userId", "method");
CREATE INDEX "BigieTransportProfile_status_idx" ON "BigieTransportProfile"("status");

ALTER TABLE "BigieTransportProfile"
  ADD CONSTRAINT "BigieTransportProfile_helperProfileId_fkey"
  FOREIGN KEY ("helperProfileId") REFERENCES "HelperProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BigieTransportProfile"
  ADD CONSTRAINT "BigieTransportProfile_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
