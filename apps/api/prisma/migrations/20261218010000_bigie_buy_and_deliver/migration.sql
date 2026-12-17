-- Phase 5 local migration. Additive. Do not apply to production from this phase.
-- Rollback on a disposable database only: drop the new tables and enums below.
-- Existing agreed prices, Payment rows, and booking reservations are not rewritten.
-- Historical settlementStatus values stay as stored. FIXTURE_AUTHORIZED does not dispatch.

CREATE TYPE "BigiePurchaseStatus" AS ENUM (
  'REQUESTED',
  'AVAILABILITY_CONFIRMED',
  'DIFFERENCE_PENDING',
  'CUSTOMER_APPROVED',
  'PRODUCT_UNAVAILABLE',
  'CANCELLED',
  'REFUND_REQUIRED'
);

CREATE TYPE "BigiePurchaseQuoteStatus" AS ENUM ('PROPOSED', 'APPROVED', 'REJECTED');

CREATE TYPE "BigieAuthorizationComponent" AS ENUM ('PRODUCT', 'DELIVERY');

CREATE TYPE "BigieAuthorizationStatus" AS ENUM (
  'REQUIRES_ACTION',
  'AUTHORIZED',
  'FAILED',
  'CANCELLED',
  'REFUND_REQUIRED'
);

CREATE TABLE "BigiePurchase" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "status" "BigiePurchaseStatus" NOT NULL DEFAULT 'REQUESTED',
  "productDescription" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "shopName" TEXT,
  "referenceNote" TEXT,
  "evidenceObjectKey" TEXT,
  "estimatedProductAmountMinor" INTEGER NOT NULL,
  "approvedProductAmountMinor" INTEGER,
  "approvedQuantity" INTEGER,
  "actualProductAmountMinor" INTEGER,
  "agreedDeliveryAmountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "currencyExponent" INTEGER NOT NULL,
  "execution" TEXT NOT NULL DEFAULT 'NOT_PERMITTED',
  "executionBlockReason" TEXT,
  "fundingDisposition" TEXT NOT NULL DEFAULT 'UNAVAILABLE',
  "refundableAmountMinor" INTEGER NOT NULL DEFAULT 0,
  "adjustmentMinor" INTEGER NOT NULL DEFAULT 0,
  "approvedQuoteId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigiePurchase_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigiePurchaseQuote" (
  "id" TEXT NOT NULL,
  "purchaseId" TEXT NOT NULL,
  "helperId" TEXT NOT NULL,
  "availableQuantity" INTEGER NOT NULL,
  "actualProductAmountMinor" INTEGER NOT NULL,
  "expectedDeliveryAmountMinor" INTEGER NOT NULL,
  "shopName" TEXT NOT NULL,
  "differenceNote" TEXT,
  "status" "BigiePurchaseQuoteStatus" NOT NULL DEFAULT 'PROPOSED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigiePurchaseQuote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieProviderAuthorization" (
  "id" TEXT NOT NULL,
  "ownerUserId" TEXT NOT NULL,
  "bookingId" TEXT,
  "purchaseId" TEXT,
  "component" "BigieAuthorizationComponent" NOT NULL,
  "amountMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "currencyExponent" INTEGER NOT NULL,
  "status" "BigieAuthorizationStatus" NOT NULL DEFAULT 'REQUIRES_ACTION',
  "provider" TEXT NOT NULL,
  "providerMode" TEXT NOT NULL,
  "livemode" BOOLEAN NOT NULL DEFAULT false,
  "idempotencyKey" TEXT NOT NULL,
  "providerReference" TEXT,
  "authorizedAt" TIMESTAMP(3),
  "failedAt" TIMESTAMP(3),
  "lastEventCreatedAt" TIMESTAMP(3),
  "refundRequiredAmountMinor" INTEGER NOT NULL DEFAULT 0,
  "reconciliationNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieProviderAuthorization_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieProviderEvent" (
  "id" TEXT NOT NULL,
  "authorizationId" TEXT,
  "eventType" TEXT NOT NULL,
  "createdAtProvider" TIMESTAMP(3) NOT NULL,
  "applied" BOOLEAN NOT NULL DEFAULT false,
  "reconciliation" TEXT,
  "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieProviderEvent_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "BigieTripBooking" ADD COLUMN "acceptedAt" TIMESTAMP(3);

CREATE UNIQUE INDEX "BigiePurchase_taskId_key" ON "BigiePurchase"("taskId");
CREATE INDEX "BigiePurchase_customerId_status_idx" ON "BigiePurchase"("customerId", "status");
CREATE INDEX "BigiePurchaseQuote_purchaseId_createdAt_idx" ON "BigiePurchaseQuote"("purchaseId", "createdAt");
CREATE INDEX "BigiePurchaseQuote_helperId_idx" ON "BigiePurchaseQuote"("helperId");
CREATE UNIQUE INDEX "BigieProviderAuthorization_providerReference_key" ON "BigieProviderAuthorization"("providerReference");
CREATE UNIQUE INDEX "BigieProviderAuthorization_ownerUserId_idempotencyKey_key" ON "BigieProviderAuthorization"("ownerUserId", "idempotencyKey");
CREATE INDEX "BigieProviderAuthorization_bookingId_component_idx" ON "BigieProviderAuthorization"("bookingId", "component");
CREATE INDEX "BigieProviderAuthorization_purchaseId_component_idx" ON "BigieProviderAuthorization"("purchaseId", "component");
CREATE INDEX "BigieProviderAuthorization_status_idx" ON "BigieProviderAuthorization"("status");
CREATE INDEX "BigieProviderEvent_authorizationId_createdAtProvider_idx" ON "BigieProviderEvent"("authorizationId", "createdAtProvider");

ALTER TABLE "BigiePurchase" ADD CONSTRAINT "BigiePurchase_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigiePurchase" ADD CONSTRAINT "BigiePurchase_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigiePurchaseQuote" ADD CONSTRAINT "BigiePurchaseQuote_purchaseId_fkey" FOREIGN KEY ("purchaseId") REFERENCES "BigiePurchase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigiePurchaseQuote" ADD CONSTRAINT "BigiePurchaseQuote_helperId_fkey" FOREIGN KEY ("helperId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieProviderAuthorization" ADD CONSTRAINT "BigieProviderAuthorization_ownerUserId_fkey" FOREIGN KEY ("ownerUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieProviderEvent" ADD CONSTRAINT "BigieProviderEvent_authorizationId_fkey" FOREIGN KEY ("authorizationId") REFERENCES "BigieProviderAuthorization"("id") ON DELETE CASCADE ON UPDATE CASCADE;
