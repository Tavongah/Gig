-- EcoCash payments to DUTS for local and city-to-city Bigie fees and product budgets.
-- Cash confirmation, marketplace checkout, and international Stripe charges stay unchanged.
-- Do not apply this migration to production from this phase.

CREATE TABLE "BigieLocalPayment" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'zb',
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "merchantReference" TEXT NOT NULL,
    "providerReference" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3),
    "refundedMinor" INTEGER NOT NULL DEFAULT 0,
    "settlementReference" TEXT,
    "settledAt" TIMESTAMP(3),
    "settledById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigieLocalPayment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieLocalPayment_taskId_purpose_key" ON "BigieLocalPayment"("taskId", "purpose");
CREATE UNIQUE INDEX "BigieLocalPayment_merchantReference_key" ON "BigieLocalPayment"("merchantReference");
CREATE UNIQUE INDEX "BigieLocalPayment_idempotencyKey_key" ON "BigieLocalPayment"("idempotencyKey");
CREATE UNIQUE INDEX "BigieLocalPayment_settlementReference_key" ON "BigieLocalPayment"("settlementReference");
CREATE INDEX "BigieLocalPayment_customerId_status_idx" ON "BigieLocalPayment"("customerId", "status");

ALTER TABLE "BigieLocalPayment" ADD CONSTRAINT "BigieLocalPayment_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
