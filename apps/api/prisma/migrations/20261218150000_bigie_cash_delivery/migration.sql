-- Send & Deliver cash confirmation. Additive only. Apply on isolated local databases.
-- Rollback on a disposable database: drop the new tables, drop the new earning columns,
-- then remove CASH_PAYMENT_DISAGREEMENT from BigieSupportReviewReason if no row uses it.
-- Existing deliveries, prices, and payment rows are not rewritten.

ALTER TYPE "BigieSupportReviewReason" ADD VALUE IF NOT EXISTS 'CASH_PAYMENT_DISAGREEMENT';

ALTER TABLE "BigieEarning" ADD COLUMN "obligationStatus" TEXT NOT NULL DEFAULT 'ESTIMATED';
ALTER TABLE "BigieEarning" ADD COLUMN "outstandingMinor" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "BigieCashReceipt" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "snapshotId" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "helperId" TEXT NOT NULL,
  "currency" TEXT NOT NULL,
  "agreedServiceMinor" INTEGER NOT NULL,
  "paymentMethod" TEXT NOT NULL DEFAULT 'CASH_TO_ASSIGNED_BIGIE',
  "cashRecipient" TEXT NOT NULL DEFAULT 'ASSIGNED_BIGIE',
  "dutsReceivedMinor" INTEGER NOT NULL DEFAULT 0,
  "customerDeclaredAt" TIMESTAMP(3),
  "bigieConfirmedAt" TIMESTAMP(3),
  "confirmedAt" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'AWAITING',
  "disputedAt" TIMESTAMP(3),
  "supportReviewId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieCashReceipt_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "BigieCashReceipt_duts_zero" CHECK ("dutsReceivedMinor" = 0),
  CONSTRAINT "BigieCashReceipt_recipient" CHECK ("cashRecipient" = 'ASSIGNED_BIGIE'),
  CONSTRAINT "BigieCashReceipt_method" CHECK ("paymentMethod" = 'CASH_TO_ASSIGNED_BIGIE')
);

CREATE UNIQUE INDEX "BigieCashReceipt_taskId_key" ON "BigieCashReceipt"("taskId");
CREATE UNIQUE INDEX "BigieCashReceipt_snapshotId_key" ON "BigieCashReceipt"("snapshotId");
CREATE INDEX "BigieCashReceipt_helperId_status_idx" ON "BigieCashReceipt"("helperId", "status");
CREATE INDEX "BigieCashReceipt_customerId_status_idx" ON "BigieCashReceipt"("customerId", "status");

ALTER TABLE "BigieCashReceipt" ADD CONSTRAINT "BigieCashReceipt_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieOutstandingLimit" (
  "id" TEXT NOT NULL,
  "service" "BigieCommissionService" NOT NULL,
  "currency" TEXT NOT NULL,
  "countryCode" TEXT NOT NULL DEFAULT '',
  "maxOutstandingMinor" INTEGER NOT NULL,
  "enforcementEnabled" BOOLEAN NOT NULL DEFAULT false,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieOutstandingLimit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieOutstandingLimit_service_currency_countryCode_key" ON "BigieOutstandingLimit"("service", "currency", "countryCode");

CREATE TABLE "BigieCommissionEvidence" (
  "id" TEXT NOT NULL,
  "earningId" TEXT NOT NULL,
  "reference" TEXT NOT NULL,
  "verified" BOOLEAN NOT NULL DEFAULT false,
  "recordedById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieCommissionEvidence_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieCommissionEvidence_earningId_key" ON "BigieCommissionEvidence"("earningId");
