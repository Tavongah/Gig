-- Bigie Stage E2.3 public summary, private note, and optional contact consent.
-- Additive nullable columns only. Does not change BigieOffer_one_confirmed_per_task.

ALTER TABLE "BigieTask" ADD COLUMN "publicDescription" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "privateInstructions" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "contactShareConsent" BOOLEAN;
ALTER TABLE "BigieTask" ADD COLUMN "contactShareConsentAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "contactNumber" TEXT;
