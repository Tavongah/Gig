-- Manual Bigie settlement for verified electronic payments.
-- Do not apply this migration to production from this phase.

ALTER TABLE "BigieCardCharge" ADD COLUMN "settlementReference" TEXT;
ALTER TABLE "BigieCardCharge" ADD COLUMN "settledAt" TIMESTAMP(3);
ALTER TABLE "BigieCardCharge" ADD COLUMN "settledById" TEXT;
ALTER TABLE "BigieCardCharge" ADD COLUMN "disputeOpen" BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX "BigieCardCharge_settlementReference_key" ON "BigieCardCharge"("settlementReference");

ALTER TABLE "BigieLocalPayment" ADD COLUMN "refundReference" TEXT;
ALTER TABLE "BigieLocalPayment" ADD COLUMN "disputeOpen" BOOLEAN NOT NULL DEFAULT false;
