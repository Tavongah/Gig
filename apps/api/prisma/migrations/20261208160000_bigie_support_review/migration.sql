-- Bigie Stage E2.4 support reviews. Additive table only.
-- Does not change BigieOffer_one_confirmed_per_task.
-- Deleting a review row does not delete the task. Deleting a task removes its review rows.
-- The review row has no street, phone, email, or private-instruction columns.

CREATE TYPE "BigieSupportReviewReason" AS ENUM (
  'COMPLETION_DISAGREEMENT',
  'CANCEL_AFTER_START',
  'ACCEPTED_NOT_STARTED',
  'IN_PROGRESS_OVERDUE',
  'PROVIDER_SUSPENDED'
);

CREATE TYPE "BigieSupportReviewStatus" AS ENUM ('OPEN', 'RESOLVED');

CREATE TABLE "BigieSupportReview" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "reason" "BigieSupportReviewReason" NOT NULL,
  "status" "BigieSupportReviewStatus" NOT NULL DEFAULT 'OPEN',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "resolvedAt" TIMESTAMP(3),
  "openedByUserId" TEXT,
  "assignedAdminId" TEXT,
  "resolvedById" TEXT,
  "internalNote" TEXT,
  "resolutionNote" TEXT,
  CONSTRAINT "BigieSupportReview_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieSupportReview_status_createdAt_idx" ON "BigieSupportReview"("status", "createdAt");
CREATE INDEX "BigieSupportReview_taskId_reason_idx" ON "BigieSupportReview"("taskId", "reason");

-- One open review per task and reason. A resolved row does not block a later open row.
CREATE UNIQUE INDEX "BigieSupportReview_one_open_per_task_reason"
ON "BigieSupportReview" ("taskId", "reason")
WHERE "status" = 'OPEN';

ALTER TABLE "BigieSupportReview"
  ADD CONSTRAINT "BigieSupportReview_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
