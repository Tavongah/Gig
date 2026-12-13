-- Checkpoint I4. Additive delivery recovery. Not BigieSupportReview.
-- Does not change BigieOffer_one_confirmed_per_task or BigieSupportReview_one_open_per_task_reason.
-- Does not drop courierApprovalStatus. Does not rewrite roles or accountStatus.
-- One OPEN recovery per gig. A resolved row does not block a later open row.
-- No street, phone, or email columns. Audit metadata stays ids only.

CREATE TYPE "DeliveryRecoveryStatus" AS ENUM ('OPEN', 'RESOLVED');

CREATE TABLE "DeliveryRecovery" (
  "id" TEXT NOT NULL,
  "gigId" TEXT NOT NULL,
  "courierUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "deliveryStatusSnapshot" "GigStatus" NOT NULL,
  "custodyKnown" BOOLEAN NOT NULL,
  "status" "DeliveryRecoveryStatus" NOT NULL DEFAULT 'OPEN',
  "assignedAdminId" TEXT,
  "openedByAdminId" TEXT,
  "internalNote" TEXT,
  "resolution" TEXT,
  "resolvedById" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryRecovery_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DeliveryRecovery_status_createdAt_idx" ON "DeliveryRecovery"("status", "createdAt");
CREATE INDEX "DeliveryRecovery_courierUserId_status_idx" ON "DeliveryRecovery"("courierUserId", "status");

CREATE UNIQUE INDEX "DeliveryRecovery_one_open_per_gig"
ON "DeliveryRecovery" ("gigId")
WHERE "status" = 'OPEN';

ALTER TABLE "DeliveryRecovery"
  ADD CONSTRAINT "DeliveryRecovery_gigId_fkey"
  FOREIGN KEY ("gigId") REFERENCES "Gig"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "DeliveryRecovery"
  ADD CONSTRAINT "DeliveryRecovery_courierUserId_fkey"
  FOREIGN KEY ("courierUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
