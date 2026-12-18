-- Manual Buy & Deliver settlement on the existing purchase.
-- Null on every existing row. No wallet and no automated payout.
-- Do not apply this migration to production from this phase.
ALTER TABLE "BigiePurchase" ADD COLUMN "fundingVerifiedAt" TIMESTAMP(3);
ALTER TABLE "BigiePurchase" ADD COLUMN "fundingVerifiedById" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "fundingPaymentReference" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "purchaseAuthorizedAt" TIMESTAMP(3);
ALTER TABLE "BigiePurchase" ADD COLUMN "purchaseAuthorizedById" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "purchaseConfirmedAt" TIMESTAMP(3);
ALTER TABLE "BigiePurchase" ADD COLUMN "purchaseConfirmedById" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "reimbursementMinor" INTEGER;
ALTER TABLE "BigiePurchase" ADD COLUMN "reimbursementStatus" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "reimbursementRecordedAt" TIMESTAMP(3);
ALTER TABLE "BigiePurchase" ADD COLUMN "reimbursementRecordedById" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "reimbursementPaymentReference" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "refundRecordedAt" TIMESTAMP(3);
ALTER TABLE "BigiePurchase" ADD COLUMN "refundRecordedById" TEXT;
ALTER TABLE "BigiePurchase" ADD COLUMN "refundPaymentReference" TEXT;
CREATE UNIQUE INDEX "BigiePurchase_fundingPaymentReference_key" ON "BigiePurchase"("fundingPaymentReference");
CREATE UNIQUE INDEX "BigiePurchase_reimbursementPaymentReference_key" ON "BigiePurchase"("reimbursementPaymentReference");
CREATE UNIQUE INDEX "BigiePurchase_refundPaymentReference_key" ON "BigiePurchase"("refundPaymentReference");
