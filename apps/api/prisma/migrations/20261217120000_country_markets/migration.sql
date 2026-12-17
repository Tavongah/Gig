-- Additive country and directional route configuration.
-- Does not rewrite User.country, Gig.country, historical BigieTask rows, categories, or payments.
-- deliveryScope and browsingCountry stay null on existing rows.
-- Rollback on a disposable database only: drop InternationalRoute and CountryMarket,
-- drop BigieTask.deliveryScope, drop User.browsingCountry, and drop the new index.
-- Do not apply this migration to production from this phase.

ALTER TABLE "User" ADD COLUMN "browsingCountry" TEXT;

ALTER TABLE "BigieTask" ADD COLUMN "deliveryScope" TEXT;

CREATE INDEX "BigieTask_status_locationCountry_idx" ON "BigieTask"("status", "locationCountry");

CREATE TABLE "CountryMarket" (
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "marketplaceEnabled" BOOLEAN NOT NULL DEFAULT false,
    "localBigieEnabled" BOOLEAN NOT NULL DEFAULT false,
    "internationalParticipation" BOOLEAN NOT NULL DEFAULT false,
    "currencies" TEXT[] NOT NULL,
    "defaultCurrency" TEXT NOT NULL,
    "operational" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "CountryMarket_pkey" PRIMARY KEY ("code")
);

CREATE TABLE "InternationalRoute" (
    "id" TEXT NOT NULL,
    "originCountry" TEXT NOT NULL,
    "destinationCountry" TEXT NOT NULL,
    "activated" BOOLEAN NOT NULL DEFAULT false,
    "operational" BOOLEAN NOT NULL DEFAULT false,
    "currencies" TEXT[] NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InternationalRoute_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "InternationalRoute_originCountry_destinationCountry_key"
  ON "InternationalRoute"("originCountry", "destinationCountry");

INSERT INTO "CountryMarket" (
    "code", "name", "marketplaceEnabled", "localBigieEnabled", "internationalParticipation",
    "currencies", "defaultCurrency", "operational", "createdAt", "updatedAt"
) VALUES (
    'ZW', 'Zimbabwe', true, true, false,
    ARRAY['USD']::TEXT[], 'USD', true, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
);
