-- One hosted Checkout row per international Bigie delivery fee or product budget.
-- Nullable relations and a new table. Local, city-to-city, marketplace, and historical rows are unchanged.
-- Do not apply this migration to production from this phase.

CREATE TABLE "BigieCardCharge" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "purchaseId" TEXT,
    "offerId" TEXT,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "stripeCheckoutSessionId" TEXT,
    "stripePaymentIntentId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "refundedMinor" INTEGER NOT NULL DEFAULT 0,
    "stripeRefundId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigieCardCharge_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieCardCharge_taskId_purpose_key" ON "BigieCardCharge"("taskId", "purpose");
CREATE UNIQUE INDEX "BigieCardCharge_stripeCheckoutSessionId_key" ON "BigieCardCharge"("stripeCheckoutSessionId");
CREATE UNIQUE INDEX "BigieCardCharge_stripePaymentIntentId_key" ON "BigieCardCharge"("stripePaymentIntentId");
CREATE UNIQUE INDEX "BigieCardCharge_idempotencyKey_key" ON "BigieCardCharge"("idempotencyKey");
CREATE INDEX "BigieCardCharge_customerId_status_idx" ON "BigieCardCharge"("customerId", "status");

ALTER TABLE "BigieCardCharge" ADD CONSTRAINT "BigieCardCharge_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
