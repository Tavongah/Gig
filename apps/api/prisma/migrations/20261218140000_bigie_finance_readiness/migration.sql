-- Phase 7 local finance readiness. Additive only. Do not apply to production from this phase.
-- Rollback on a disposable database: drop the new tables, then drop the new enums.
-- Existing prices, commissions, earnings, and payments are not rewritten.

CREATE TYPE "BigieCommissionBasis" AS ENUM ('PERCENTAGE', 'FIXED', 'PERCENTAGE_WITH_MINIMUM');
CREATE TYPE "BigieCommissionService" AS ENUM ('MARKETPLACE_DELIVERY', 'SEND_AND_DELIVER', 'DOMESTIC_PUBLISHED_TRIP', 'INTERNATIONAL_PUBLISHED_TRIP', 'BUY_AND_DELIVER', 'MERCHANT_PRODUCT');
CREATE TYPE "BigieCommissionPolicyStatus" AS ENUM ('DRAFT', 'ACTIVE', 'RETIRED');
CREATE TYPE "BigieEarningStage" AS ENUM ('ESTIMATED', 'DELIVERY_COMPLETED', 'PAYOUT_UNAVAILABLE');

CREATE TABLE "BigieCommissionPolicy" (
  "id" TEXT NOT NULL,
  "service" "BigieCommissionService" NOT NULL,
  "basis" "BigieCommissionBasis" NOT NULL,
  "countryCode" TEXT,
  "originCountryCode" TEXT,
  "destinationCountryCode" TEXT,
  "currency" TEXT NOT NULL,
  "percentageBps" INTEGER NOT NULL DEFAULT 0,
  "fixedMinor" INTEGER NOT NULL DEFAULT 0,
  "minimumMinor" INTEGER,
  "maximumMinor" INTEGER,
  "version" INTEGER NOT NULL,
  "status" "BigieCommissionPolicyStatus" NOT NULL DEFAULT 'DRAFT',
  "effectiveFrom" TIMESTAMP(3) NOT NULL,
  "createdById" TEXT NOT NULL,
  "activatedById" TEXT,
  "activatedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieCommissionPolicy_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieCommissionPolicy_service_currency_status_idx" ON "BigieCommissionPolicy"("service", "currency", "status");

CREATE TABLE "BigieFinancialSnapshot" (
  "id" TEXT NOT NULL,
  "service" "BigieCommissionService" NOT NULL,
  "customerId" TEXT NOT NULL,
  "helperId" TEXT,
  "taskId" TEXT,
  "bookingId" TEXT,
  "purchaseId" TEXT,
  "currency" TEXT NOT NULL,
  "customerDeliveryMinor" INTEGER NOT NULL,
  "agreedServiceMinor" INTEGER NOT NULL,
  "productAmountMinor" INTEGER NOT NULL DEFAULT 0,
  "policyId" TEXT,
  "policyVersion" INTEGER,
  "commissionMinor" INTEGER,
  "grossEarningsMinor" INTEGER,
  "providerFeeMinor" INTEGER,
  "taxMinor" INTEGER,
  "customerTotalMinor" INTEGER NOT NULL,
  "commissionStatus" TEXT NOT NULL,
  "estimate" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieFinancialSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieFinancialSnapshot_taskId_key" ON "BigieFinancialSnapshot"("taskId");
CREATE UNIQUE INDEX "BigieFinancialSnapshot_bookingId_key" ON "BigieFinancialSnapshot"("bookingId");
CREATE UNIQUE INDEX "BigieFinancialSnapshot_purchaseId_key" ON "BigieFinancialSnapshot"("purchaseId");
CREATE INDEX "BigieFinancialSnapshot_customerId_createdAt_idx" ON "BigieFinancialSnapshot"("customerId", "createdAt");
CREATE INDEX "BigieFinancialSnapshot_helperId_createdAt_idx" ON "BigieFinancialSnapshot"("helperId", "createdAt");

CREATE TABLE "BigieEarning" (
  "id" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "helperId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "grossMinor" INTEGER NOT NULL,
  "commissionMinor" INTEGER NOT NULL,
  "netMinor" INTEGER NOT NULL,
  "stage" "BigieEarningStage" NOT NULL DEFAULT 'ESTIMATED',
  "payoutAvailable" BOOLEAN NOT NULL DEFAULT false,
  "financiallySettled" BOOLEAN NOT NULL DEFAULT false,
  "providerReference" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieEarning_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieEarning_snapshotId_key" ON "BigieEarning"("snapshotId");
CREATE INDEX "BigieEarning_helperId_createdAt_idx" ON "BigieEarning"("helperId", "createdAt");
CREATE INDEX "BigieEarning_customerId_createdAt_idx" ON "BigieEarning"("customerId", "createdAt");

CREATE TABLE "BigiePayoutProvider" (
  "id" TEXT NOT NULL,
  "countryCode" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "providerCode" TEXT NOT NULL,
  "providerApproved" BOOLEAN NOT NULL DEFAULT false,
  "operational" BOOLEAN NOT NULL DEFAULT false,
  "note" TEXT,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigiePayoutProvider_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigiePayoutProvider_countryCode_currency_providerCode_key" ON "BigiePayoutProvider"("countryCode", "currency", "providerCode");
