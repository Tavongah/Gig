-- AlterTable
ALTER TABLE "BigieTask" ADD COLUMN "publishedTripId" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "paymentCurrency" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "earningsCurrency" TEXT;

-- CreateTable
CREATE TABLE "BigieFxRate" (
    "id" TEXT NOT NULL,
    "baseCurrency" TEXT NOT NULL,
    "quoteCurrency" TEXT NOT NULL,
    "rate" DECIMAL(18,8) NOT NULL,
    "source" TEXT NOT NULL,
    "retrievedAt" TIMESTAMP(3) NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BigieFxRate_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieInternationalFinancePolicy" (
    "id" TEXT NOT NULL,
    "commissionBps" INTEGER NOT NULL DEFAULT 1500,
    "commissionMinimumUsdMinor" INTEGER NOT NULL DEFAULT 50,
    "platformFeeBps" INTEGER NOT NULL DEFAULT 300,
    "platformFeeFixedUsdMinor" INTEGER NOT NULL DEFAULT 30,
    "withdrawalFeeMinor" INTEGER NOT NULL DEFAULT 0,
    "withdrawalFeeCurrency" TEXT NOT NULL DEFAULT 'USD',
    "minimumWithdrawalUsdMinor" INTEGER NOT NULL DEFAULT 1000,
    "contributionMarginBps" INTEGER NOT NULL DEFAULT 1500,
    "minimumContributionUsdMinor" INTEGER NOT NULL DEFAULT 50,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigieInternationalFinancePolicy_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieFulfillmentPartner" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "confirmationMethod" TEXT NOT NULL,
    "contactChannel" TEXT,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigieFulfillmentPartner_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieDeliveryOpsCase" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "queue" TEXT NOT NULL DEFAULT 'UNMATCHED',
    "ownerAdminId" TEXT,
    "assignedHelperId" TEXT,
    "partnerId" TEXT,
    "proposedCustomerTotalMinor" INTEGER,
    "proposedCurrency" TEXT,
    "customerApprovedAt" TIMESTAMP(3),
    "expectedCostMinor" INTEGER,
    "actualCostMinor" INTEGER,
    "costCurrency" TEXT,
    "customerMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigieDeliveryOpsCase_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieDeliveryOpsNote" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "internal" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BigieDeliveryOpsNote_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieDeliveryOpsAudit" (
    "id" TEXT NOT NULL,
    "caseId" TEXT NOT NULL,
    "adminId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BigieDeliveryOpsAudit_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieDeliveryMessage" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "support" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BigieDeliveryMessage_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigiePayoutMethod" (
    "id" TEXT NOT NULL,
    "helperId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "countryCode" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "accountName" TEXT NOT NULL,
    "institution" TEXT,
    "accountLast4" TEXT,
    "mobileMoneyNumber" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigiePayoutMethod_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieWithdrawalRequest" (
    "id" TEXT NOT NULL,
    "helperId" TEXT NOT NULL,
    "payoutMethodId" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "feeMinor" INTEGER NOT NULL,
    "netMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "paymentReference" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "processedAt" TIMESTAMP(3),
    "failureReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigieWithdrawalRequest_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieFxRate_baseCurrency_quoteCurrency_retrievedAt_key" ON "BigieFxRate"("baseCurrency", "quoteCurrency", "retrievedAt");
CREATE INDEX "BigieFxRate_baseCurrency_quoteCurrency_expiresAt_idx" ON "BigieFxRate"("baseCurrency", "quoteCurrency", "expiresAt");
CREATE UNIQUE INDEX "BigieDeliveryOpsCase_taskId_key" ON "BigieDeliveryOpsCase"("taskId");
CREATE INDEX "BigieDeliveryOpsCase_queue_updatedAt_idx" ON "BigieDeliveryOpsCase"("queue", "updatedAt");
CREATE INDEX "BigieDeliveryOpsNote_caseId_createdAt_idx" ON "BigieDeliveryOpsNote"("caseId", "createdAt");
CREATE INDEX "BigieDeliveryOpsAudit_caseId_createdAt_idx" ON "BigieDeliveryOpsAudit"("caseId", "createdAt");
CREATE INDEX "BigieDeliveryMessage_taskId_createdAt_idx" ON "BigieDeliveryMessage"("taskId", "createdAt");
CREATE INDEX "BigiePayoutMethod_helperId_createdAt_idx" ON "BigiePayoutMethod"("helperId", "createdAt");
CREATE INDEX "BigieWithdrawalRequest_helperId_status_idx" ON "BigieWithdrawalRequest"("helperId", "status");
CREATE INDEX "BigieWithdrawalRequest_status_createdAt_idx" ON "BigieWithdrawalRequest"("status", "createdAt");

ALTER TABLE "BigieDeliveryOpsCase" ADD CONSTRAINT "BigieDeliveryOpsCase_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieDeliveryOpsCase" ADD CONSTRAINT "BigieDeliveryOpsCase_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "BigieFulfillmentPartner"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "BigieDeliveryOpsNote" ADD CONSTRAINT "BigieDeliveryOpsNote_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "BigieDeliveryOpsCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieDeliveryOpsAudit" ADD CONSTRAINT "BigieDeliveryOpsAudit_caseId_fkey" FOREIGN KEY ("caseId") REFERENCES "BigieDeliveryOpsCase"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieDeliveryMessage" ADD CONSTRAINT "BigieDeliveryMessage_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

INSERT INTO "BigieInternationalFinancePolicy" (
  "id", "commissionBps", "commissionMinimumUsdMinor", "platformFeeBps", "platformFeeFixedUsdMinor",
  "withdrawalFeeMinor", "withdrawalFeeCurrency", "minimumWithdrawalUsdMinor", "contributionMarginBps",
  "minimumContributionUsdMinor", "status", "createdAt", "updatedAt"
) VALUES (
  'intl-finance-default', 1500, 50, 300, 30, 0, 'USD', 1000, 1500, 50, 'ACTIVE', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
);
