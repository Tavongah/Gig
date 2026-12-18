-- Manual Bigie identity. Do not apply to production from this phase.
-- Existing helper rows stay valid. Approval does not become identity verification until the application has the required private documents.

ALTER TYPE "HelperStatus" ADD VALUE IF NOT EXISTS 'DRAFT';
ALTER TYPE "HelperStatus" ADD VALUE IF NOT EXISTS 'CORRECTIONS_REQUIRED';

CREATE TYPE "BigieIdDocumentType" AS ENUM ('NATIONAL_ID', 'PASSPORT');
CREATE TYPE "BigieIdentityDocumentKind" AS ENUM ('IDENTITY_FRONT', 'IDENTITY_BACK', 'PROFILE_PHOTO', 'PUBLIC_PROFILE_PHOTO');

ALTER TABLE "HelperProfile" ADD COLUMN "legalName" TEXT;
ALTER TABLE "HelperProfile" ADD COLUMN "dateOfBirth" TIMESTAMP(3);
ALTER TABLE "HelperProfile" ADD COLUMN "idDocumentType" "BigieIdDocumentType";
ALTER TABLE "HelperProfile" ADD COLUMN "idIssuingCountry" TEXT;
ALTER TABLE "HelperProfile" ADD COLUMN "accuracyConfirmedAt" TIMESTAMP(3);
ALTER TABLE "HelperProfile" ADD COLUMN "privacyAcknowledgedAt" TIMESTAMP(3);
ALTER TABLE "HelperProfile" ADD COLUMN "submittedAt" TIMESTAMP(3);
ALTER TABLE "HelperProfile" ADD COLUMN "identityVerifiedAt" TIMESTAMP(3);
ALTER TABLE "HelperProfile" ADD COLUMN "publicProfilePhotoKey" TEXT;

CREATE TABLE "BigieIdentityDocument" (
  "id" TEXT NOT NULL,
  "helperProfileId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" "BigieIdentityDocumentKind" NOT NULL,
  "objectKey" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "sha256" TEXT,
  "reviewStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'SUBMITTED',
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "rejectionReason" TEXT,
  "retentionUntil" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieIdentityDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieIdentityDocument_objectKey_key" ON "BigieIdentityDocument"("objectKey");
CREATE INDEX "BigieIdentityDocument_helperProfileId_kind_idx" ON "BigieIdentityDocument"("helperProfileId", "kind");
CREATE INDEX "BigieIdentityDocument_userId_createdAt_idx" ON "BigieIdentityDocument"("userId", "createdAt");

ALTER TABLE "BigieIdentityDocument"
  ADD CONSTRAINT "BigieIdentityDocument_helperProfileId_fkey"
  FOREIGN KEY ("helperProfileId") REFERENCES "HelperProfile"("id") ON DELETE CASCADE ON UPDATE CASCADE;
