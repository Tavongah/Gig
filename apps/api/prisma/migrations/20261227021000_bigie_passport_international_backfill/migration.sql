-- Existing passport-verified helpers keep international trip publishing after the eligibility split.
UPDATE "HelperProfile"
SET "internationalEligibleAt" = "identityVerifiedAt"
WHERE status = 'APPROVED'
  AND "identityVerifiedAt" IS NOT NULL
  AND "idDocumentType" = 'PASSPORT'
  AND "internationalEligibleAt" IS NULL;
