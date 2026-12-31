-- AlterTable
ALTER TABLE "BigieTask" ADD COLUMN     "approxWeightGrams" INTEGER,
ADD COLUMN     "customerLocationConfirmedAt" TIMESTAMP(3),
ADD COLUMN     "declaredCurrency" TEXT,
ADD COLUMN     "declaredItemQuantity" INTEGER,
ADD COLUMN     "helperLocationConfirmedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "BigieCustomsRequest" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "helperId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "submittedById" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING_REVIEW',
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "details" TEXT,
    "route" JSONB NOT NULL,
    "packageInfo" JSONB NOT NULL,
    "blocksDelivery" BOOLEAN NOT NULL DEFAULT false,
    "customerDecision" TEXT,
    "resolution" TEXT,
    "resolvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BigieCustomsRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BigieCustomsDocument" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "requestId" TEXT,
    "kind" TEXT NOT NULL,
    "contentType" TEXT NOT NULL,
    "byteSize" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "content" BYTEA NOT NULL,
    "uploadedById" TEXT NOT NULL,
    "reviewStatus" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BigieCustomsDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BigieCustomsEvent" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT,
    "message" TEXT,
    "internal" BOOLEAN NOT NULL DEFAULT false,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BigieCustomsEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BigieCustomsSettlement" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amountMinor" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "reference" TEXT NOT NULL,
    "referenceKey" TEXT NOT NULL,
    "paidOn" TIMESTAMP(3) NOT NULL,
    "documentId" TEXT,
    "idempotencyKey" TEXT NOT NULL,
    "recordedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BigieCustomsSettlement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BigieCustomsRequest_status_createdAt_idx" ON "BigieCustomsRequest"("status", "createdAt");

-- CreateIndex
CREATE INDEX "BigieCustomsRequest_taskId_idx" ON "BigieCustomsRequest"("taskId");

-- CreateIndex
CREATE UNIQUE INDEX "BigieCustomsRequest_taskId_idempotencyKey_key" ON "BigieCustomsRequest"("taskId", "idempotencyKey");

-- CreateIndex
CREATE INDEX "BigieCustomsDocument_taskId_idx" ON "BigieCustomsDocument"("taskId");

-- CreateIndex
CREATE INDEX "BigieCustomsDocument_requestId_idx" ON "BigieCustomsDocument"("requestId");

-- CreateIndex
CREATE INDEX "BigieCustomsDocument_sha256_idx" ON "BigieCustomsDocument"("sha256");

-- CreateIndex
CREATE INDEX "BigieCustomsEvent_requestId_createdAt_idx" ON "BigieCustomsEvent"("requestId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "BigieCustomsSettlement_requestId_key" ON "BigieCustomsSettlement"("requestId");

-- CreateIndex
CREATE UNIQUE INDEX "BigieCustomsSettlement_referenceKey_key" ON "BigieCustomsSettlement"("referenceKey");

-- CreateIndex
CREATE UNIQUE INDEX "BigieCustomsSettlement_idempotencyKey_key" ON "BigieCustomsSettlement"("idempotencyKey");

-- AddForeignKey
ALTER TABLE "BigieCustomsRequest" ADD CONSTRAINT "BigieCustomsRequest_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BigieCustomsDocument" ADD CONSTRAINT "BigieCustomsDocument_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BigieCustomsDocument" ADD CONSTRAINT "BigieCustomsDocument_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "BigieCustomsRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BigieCustomsEvent" ADD CONSTRAINT "BigieCustomsEvent_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "BigieCustomsRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BigieCustomsSettlement" ADD CONSTRAINT "BigieCustomsSettlement_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "BigieCustomsRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BigieCustomsRequest" ADD CONSTRAINT "BigieCustomsRequest_amount_positive" CHECK ("amountMinor" > 0);
ALTER TABLE "BigieCustomsSettlement" ADD CONSTRAINT "BigieCustomsSettlement_amount_positive" CHECK ("amountMinor" > 0);