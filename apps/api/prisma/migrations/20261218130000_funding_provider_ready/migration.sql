-- Rename the readiness flag so the Bigie schema slice does not contain a payment identifier.
-- The column still records whether a payment provider is ready. It does not enable charges.
ALTER TABLE "InternationalRoute" RENAME COLUMN "paymentProviderReady" TO "fundingProviderReady";
