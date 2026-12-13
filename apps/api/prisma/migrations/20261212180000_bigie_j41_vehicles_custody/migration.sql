-- Checkpoint J4.1. Additive 12th I/J-era migration.
-- Does not rewrite BigieOffer_one_confirmed_per_task,
-- BigieSupportReview_one_open_per_task_reason, or DeliveryRecovery_one_open_per_gig.
-- Nullable columns only. No backfill of verification, vehicles, or custody.
-- Existing method-level APPROVED rows stay method-level; they do not become vehicle approvals.
--
-- Deletion:
--   Transport profile delete cascades vehicles and documents (identity for that helper).
--   Vehicle delete cascades that vehicle's documents. Licence rows have null vehicleId.
--   Task delete cascades custody events and support reviews (and participant reports).
--   Offer/task vehicle FKs SET NULL so historical tasks are not destroyed if a vehicle row is removed.
--   AuditLog is not cascaded by these tables.
--   Do not delete historical tasks to invent missing custody.
--
-- Custody uniqueness strategy:
--   Append-only. Reports, disputes, corrections, returns, and UNCERTAIN may repeat.
--   Partial unique: at most one CONFIRMED collection and one CONFIRMED handover per task.
--   Do not use one-event-of-every-type; that would block corrections and returns.

ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_CUSTOMER_UNAVAILABLE';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_INCORRECT_PICKUP';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_GOODS_DIFFER';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_UNSAFE';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_ACCESS';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_MISSING_DAMAGED';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_UNABLE_TO_COMPLETE';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_CUSTODY_UNCERTAINTY';
ALTER TYPE "BigieSupportReviewReason" ADD VALUE 'PROVIDER_OTHER';

CREATE TYPE "BigieSupportOpenedByRole" AS ENUM ('CUSTOMER', 'HELPER', 'SYSTEM');
CREATE TYPE "BigieDocumentKind" AS ENUM ('LICENCE', 'REGISTRATION', 'INSURANCE', 'SUITABILITY_PHOTO');
CREATE TYPE "BigieCustodyKind" AS ENUM ('COLLECTION', 'HANDOVER', 'RETURN', 'UNCERTAIN');
CREATE TYPE "BigieCustodyActorRole" AS ENUM ('HELPER', 'CUSTOMER', 'RECIPIENT', 'ADMIN');
CREATE TYPE "BigieCustodyEventStatus" AS ENUM ('REPORTED', 'CONFIRMED', 'DISPUTED', 'CORRECTION', 'FINAL');

ALTER TABLE "BigieTask" ADD COLUMN "acceptedVehicleId" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "acceptedVehicleNote" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "goodsMovement" BOOLEAN;

ALTER TABLE "BigieOffer" ADD COLUMN "selectedVehicleId" TEXT;

ALTER TABLE "BigieSupportReview" ADD COLUMN "openedByRole" "BigieSupportOpenedByRole";
ALTER TABLE "BigieSupportReview" ADD COLUMN "participantNote" TEXT;

CREATE TABLE "BigieSupportParticipantReport" (
  "id" TEXT NOT NULL,
  "reviewId" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "reporterUserId" TEXT NOT NULL,
  "reporterRole" "BigieSupportOpenedByRole" NOT NULL,
  "note" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieSupportParticipantReport_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieSupportParticipantReport_reviewId_reporterUserId_key"
  ON "BigieSupportParticipantReport"("reviewId", "reporterUserId");
CREATE INDEX "BigieSupportParticipantReport_taskId_createdAt_idx"
  ON "BigieSupportParticipantReport"("taskId", "createdAt");

ALTER TABLE "BigieSupportParticipantReport"
  ADD CONSTRAINT "BigieSupportParticipantReport_reviewId_fkey"
  FOREIGN KEY ("reviewId") REFERENCES "BigieSupportReview"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieTransportVehicle" (
  "id" TEXT NOT NULL,
  "transportProfileId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "method" "BigieTransportMethod" NOT NULL,
  "plateLast4" TEXT,
  "plateFingerprint" TEXT,
  "makeModelNote" TEXT,
  "status" "BigieTransportStatus" NOT NULL DEFAULT 'PENDING',
  "statusReason" TEXT,
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieTransportVehicle_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieTransportVehicle_transportProfileId_plateFingerprint_key"
  ON "BigieTransportVehicle"("transportProfileId", "plateFingerprint");
CREATE INDEX "BigieTransportVehicle_userId_method_status_idx"
  ON "BigieTransportVehicle"("userId", "method", "status");
CREATE INDEX "BigieTransportVehicle_transportProfileId_status_idx"
  ON "BigieTransportVehicle"("transportProfileId", "status");

ALTER TABLE "BigieTransportVehicle"
  ADD CONSTRAINT "BigieTransportVehicle_transportProfileId_fkey"
  FOREIGN KEY ("transportProfileId") REFERENCES "BigieTransportProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieTransportVehicle"
  ADD CONSTRAINT "BigieTransportVehicle_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieTransportDocument" (
  "id" TEXT NOT NULL,
  "transportProfileId" TEXT NOT NULL,
  "vehicleId" TEXT,
  "userId" TEXT NOT NULL,
  "kind" "BigieDocumentKind" NOT NULL,
  "objectKey" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "sha256" TEXT,
  "uploadedById" TEXT NOT NULL,
  "uploadedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "reviewStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'SUBMITTED',
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "expiresAt" TIMESTAMP(3),
  "rejectionReason" TEXT,
  CONSTRAINT "BigieTransportDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieTransportDocument_objectKey_key" ON "BigieTransportDocument"("objectKey");
CREATE INDEX "BigieTransportDocument_transportProfileId_kind_idx"
  ON "BigieTransportDocument"("transportProfileId", "kind");
CREATE INDEX "BigieTransportDocument_vehicleId_kind_idx"
  ON "BigieTransportDocument"("vehicleId", "kind");
CREATE INDEX "BigieTransportDocument_userId_uploadedAt_idx"
  ON "BigieTransportDocument"("userId", "uploadedAt");

ALTER TABLE "BigieTransportDocument"
  ADD CONSTRAINT "BigieTransportDocument_transportProfileId_fkey"
  FOREIGN KEY ("transportProfileId") REFERENCES "BigieTransportProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieTransportDocument"
  ADD CONSTRAINT "BigieTransportDocument_vehicleId_fkey"
  FOREIGN KEY ("vehicleId") REFERENCES "BigieTransportVehicle"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieCustodyEvent" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "kind" "BigieCustodyKind" NOT NULL,
  "status" "BigieCustodyEventStatus" NOT NULL DEFAULT 'REPORTED',
  "actorRole" "BigieCustodyActorRole" NOT NULL,
  "actorUserId" TEXT,
  "claimedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "confirmedAt" TIMESTAMP(3),
  "confirmationMethod" TEXT,
  "confirmationCodeHash" TEXT,
  "confirmationExpiresAt" TIMESTAMP(3),
  "confirmationAttempts" INTEGER NOT NULL DEFAULT 0,
  "publicNote" TEXT,
  "supersedesEventId" TEXT,
  "goodsApplicable" BOOLEAN,
  CONSTRAINT "BigieCustodyEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieCustodyEvent_taskId_kind_claimedAt_idx"
  ON "BigieCustodyEvent"("taskId", "kind", "claimedAt");
CREATE INDEX "BigieCustodyEvent_taskId_status_idx"
  ON "BigieCustodyEvent"("taskId", "status");

CREATE UNIQUE INDEX "BigieCustodyEvent_one_confirmed_collection_per_task"
  ON "BigieCustodyEvent" ("taskId")
  WHERE "kind" = 'COLLECTION' AND "status" = 'CONFIRMED';

CREATE UNIQUE INDEX "BigieCustodyEvent_one_confirmed_handover_per_task"
  ON "BigieCustodyEvent" ("taskId")
  WHERE "kind" = 'HANDOVER' AND "status" = 'CONFIRMED';

ALTER TABLE "BigieCustodyEvent"
  ADD CONSTRAINT "BigieCustodyEvent_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE INDEX "BigieTask_acceptedVehicleId_idx" ON "BigieTask"("acceptedVehicleId");
CREATE INDEX "BigieOffer_selectedVehicleId_idx" ON "BigieOffer"("selectedVehicleId");

ALTER TABLE "BigieTask"
  ADD CONSTRAINT "BigieTask_acceptedVehicleId_fkey"
  FOREIGN KEY ("acceptedVehicleId") REFERENCES "BigieTransportVehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "BigieOffer"
  ADD CONSTRAINT "BigieOffer_selectedVehicleId_fkey"
  FOREIGN KEY ("selectedVehicleId") REFERENCES "BigieTransportVehicle"("id") ON DELETE SET NULL ON UPDATE CASCADE;
