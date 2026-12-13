-- Additive Bigie Stage A tables. No Gig, commerce, payment, or WhatsApp changes.

CREATE TYPE "BigieTaskStatus" AS ENUM (
  'DRAFT',
  'OPEN_FOR_OFFERS',
  'OFFER_ACCEPTED',
  'IN_PROGRESS',
  'AWAITING_CUSTOMER_CONFIRMATION',
  'COMPLETED',
  'CANCELLED'
);

CREATE TYPE "BigieSpeaker" AS ENUM ('SCRIPT', 'CUSTOMER');

CREATE TABLE "BigieTask" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "status" "BigieTaskStatus" NOT NULL DEFAULT 'DRAFT',
  "category" TEXT,
  "otherKind" TEXT,
  "description" TEXT,
  "instructions" TEXT,
  "preferredTime" TEXT,
  "handoff" BOOLEAN,
  "locationLabel" TEXT,
  "locationArea" TEXT,
  "locationLine" TEXT,
  "locationCity" TEXT,
  "locationRegion" TEXT,
  "locationCountry" TEXT DEFAULT 'ZW',
  "locationLat" DECIMAL(9,6),
  "locationLng" DECIMAL(9,6),
  "destinationLabel" TEXT,
  "destinationArea" TEXT,
  "destinationLine" TEXT,
  "destinationCity" TEXT,
  "destinationRegion" TEXT,
  "destinationCountry" TEXT,
  "destinationLat" DECIMAL(9,6),
  "destinationLng" DECIMAL(9,6),
  "idempotencyKey" TEXT NOT NULL,
  "confirmedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieTask_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "BigieTranscriptEntry" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "step" TEXT NOT NULL,
  "speaker" "BigieSpeaker" NOT NULL,
  "body" TEXT NOT NULL,
  "optionKey" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieTranscriptEntry_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieTask_customerId_idempotencyKey_key" ON "BigieTask"("customerId", "idempotencyKey");
CREATE INDEX "BigieTask_customerId_status_idx" ON "BigieTask"("customerId", "status");
CREATE INDEX "BigieTranscriptEntry_taskId_createdAt_idx" ON "BigieTranscriptEntry"("taskId", "createdAt");

ALTER TABLE "BigieTask"
  ADD CONSTRAINT "BigieTask_customerId_fkey"
  FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BigieTranscriptEntry"
  ADD CONSTRAINT "BigieTranscriptEntry_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;
