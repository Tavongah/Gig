-- Checkpoint J5.1. Additive 13th I/J-era migration.
-- Does not rewrite 20261210210000_authenticated_shopping_cart or
-- 20261212180000_bigie_j41_vehicles_custody.
-- Does not rewrite BigieOffer_one_confirmed_per_task,
-- BigieSupportReview_one_open_per_task_reason, DeliveryRecovery_one_open_per_gig,
-- or J4.1 confirmed custody uniqueness.
--
-- No OutboxEvent rows are invented for historical notifications.
-- Notification.taskId is not backfilled.
-- Notification.idempotencyKey is copied from existing JSON payload keys only
-- when present, so new unique uniqueness can coexist with old inbox rows.
-- Vehicle FKs change SET NULL → RESTRICT. acceptedVehicleNote already exists.
-- Do not delete historical tasks or vehicles to satisfy Restrict.

CREATE TYPE "OutboxEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'DELIVERED', 'FAILED', 'DEAD');
CREATE TYPE "OutboxErrorClass" AS ENUM ('TEMPORARY', 'INVALID_RECIPIENT', 'INVALID_TOKEN', 'PERMANENT', 'UNKNOWN');
CREATE TYPE "DeliveryAttemptChannel" AS ENUM ('IN_APP', 'PUSH', 'SOCKET');
CREATE TYPE "DeliveryAttemptStatus" AS ENUM ('SUCCESS', 'FAILED', 'SKIPPED');

ALTER TABLE "DevicePushToken" ADD COLUMN "disabledAt" TIMESTAMP(3);
UPDATE "DevicePushToken"
SET "disabledAt" = "updatedAt"
WHERE "enabled" = false AND "disabledAt" IS NULL;

ALTER TABLE "Notification" ADD COLUMN "taskId" TEXT;
ALTER TABLE "Notification" ADD COLUMN "idempotencyKey" TEXT;

UPDATE "Notification"
SET "idempotencyKey" = payload->>'idempotencyKey'
WHERE payload->>'idempotencyKey' IS NOT NULL
  AND btrim(payload->>'idempotencyKey') <> ''
  AND "idempotencyKey" IS NULL;

CREATE UNIQUE INDEX "Notification_idempotencyKey_key" ON "Notification"("idempotencyKey");
CREATE INDEX "Notification_taskId_idx" ON "Notification"("taskId");

ALTER TABLE "Notification"
  ADD CONSTRAINT "Notification_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "OutboxEvent" (
  "id" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "recipientUserId" TEXT NOT NULL,
  "taskId" TEXT,
  "title" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "screen" TEXT,
  "boundPush" BOOLEAN NOT NULL DEFAULT true,
  "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
  "attemptCount" INTEGER NOT NULL DEFAULT 0,
  "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "leasedUntil" TIMESTAMP(3),
  "leasedBy" TEXT,
  "lastError" TEXT,
  "lastErrorClass" "OutboxErrorClass",
  "processedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OutboxEvent_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "OutboxEvent_status_nextAttemptAt_idx" ON "OutboxEvent"("status", "nextAttemptAt");
CREATE INDEX "OutboxEvent_recipientUserId_createdAt_idx" ON "OutboxEvent"("recipientUserId", "createdAt");
CREATE INDEX "OutboxEvent_taskId_idx" ON "OutboxEvent"("taskId");

ALTER TABLE "OutboxEvent"
  ADD CONSTRAINT "OutboxEvent_recipientUserId_fkey"
  FOREIGN KEY ("recipientUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "DeliveryAttempt" (
  "id" TEXT NOT NULL,
  "outboxEventId" TEXT NOT NULL,
  "channel" "DeliveryAttemptChannel" NOT NULL,
  "status" "DeliveryAttemptStatus" NOT NULL,
  "errorClass" "OutboxErrorClass",
  "errorMessage" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "DeliveryAttempt_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "DeliveryAttempt_outboxEventId_createdAt_idx" ON "DeliveryAttempt"("outboxEventId", "createdAt");

ALTER TABLE "DeliveryAttempt"
  ADD CONSTRAINT "DeliveryAttempt_outboxEventId_fkey"
  FOREIGN KEY ("outboxEventId") REFERENCES "OutboxEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "OperationalProcessor" (
  "id" TEXT NOT NULL,
  "leasedUntil" TIMESTAMP(3),
  "leasedBy" TEXT,
  "lastSuccessAt" TIMESTAMP(3),
  "lastError" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "OperationalProcessor_pkey" PRIMARY KEY ("id")
);

INSERT INTO "OperationalProcessor" ("id", "createdAt", "updatedAt")
VALUES
  ('outbox-worker', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('notification-scheduler', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);

ALTER TABLE "BigieTask" DROP CONSTRAINT "BigieTask_acceptedVehicleId_fkey";
ALTER TABLE "BigieTask"
  ADD CONSTRAINT "BigieTask_acceptedVehicleId_fkey"
  FOREIGN KEY ("acceptedVehicleId") REFERENCES "BigieTransportVehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "BigieOffer" DROP CONSTRAINT "BigieOffer_selectedVehicleId_fkey";
ALTER TABLE "BigieOffer"
  ADD CONSTRAINT "BigieOffer_selectedVehicleId_fkey"
  FOREIGN KEY ("selectedVehicleId") REFERENCES "BigieTransportVehicle"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
