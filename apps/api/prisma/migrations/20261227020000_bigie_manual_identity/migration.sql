-- Manual identity fields for local and international Bigie verification.
-- Existing approved helpers stay approved. New submissions collect residence and document expiry.

ALTER TYPE "BigieIdDocumentType" ADD VALUE IF NOT EXISTS 'DRIVER_LICENSE';
ALTER TYPE "BigieIdentityDocumentKind" ADD VALUE IF NOT EXISTS 'PASSPORT_PAGE';

ALTER TABLE "HelperProfile" ADD COLUMN "residenceCountryCode" TEXT;
ALTER TABLE "HelperProfile" ADD COLUMN "idExpiresOn" TIMESTAMP(3);
ALTER TABLE "HelperProfile" ADD COLUMN "internationalEligibleAt" TIMESTAMP(3);
