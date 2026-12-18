-- The new DRAFT value cannot be used in the same transaction that adds it.
ALTER TABLE "HelperProfile" ALTER COLUMN "status" SET DEFAULT 'DRAFT';
