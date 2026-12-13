-- Bigie Stage C price offers. No Gig, commerce, payment, or WhatsApp changes.
-- Prisma 6.19 cannot express the partial unique index, so it lives here and in the accept transaction.

ALTER TABLE "BigieTask" ADD COLUMN "confirmedPriceCents" INTEGER;
ALTER TABLE "BigieTask" ADD COLUMN "acceptedOfferId" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "acceptedHelperId" TEXT;

CREATE UNIQUE INDEX "BigieTask_acceptedOfferId_key" ON "BigieTask"("acceptedOfferId");
CREATE INDEX "BigieTask_status_createdAt_idx" ON "BigieTask"("status", "createdAt");
CREATE INDEX "BigieTask_acceptedHelperId_idx" ON "BigieTask"("acceptedHelperId");

CREATE TYPE "BigieOfferStatus" AS ENUM ('PROPOSED', 'REJECTED', 'CONFIRMED', 'SUPERSEDED', 'WITHDRAWN');

CREATE TABLE "BigieOffer" (
  "id" TEXT NOT NULL,
  "taskId" TEXT NOT NULL,
  "helperId" TEXT NOT NULL,
  "amountCents" INTEGER NOT NULL,
  "currency" TEXT NOT NULL DEFAULT 'usd',
  "status" "BigieOfferStatus" NOT NULL DEFAULT 'PROPOSED',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieOffer_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieOffer_taskId_helperId_key" ON "BigieOffer"("taskId", "helperId");
CREATE INDEX "BigieOffer_helperId_createdAt_idx" ON "BigieOffer"("helperId", "createdAt");
CREATE INDEX "BigieOffer_taskId_status_idx" ON "BigieOffer"("taskId", "status");

CREATE UNIQUE INDEX "BigieOffer_one_confirmed_per_task"
ON "BigieOffer" ("taskId")
WHERE "status" = 'CONFIRMED';

ALTER TABLE "BigieTask"
  ADD CONSTRAINT "BigieTask_acceptedHelperId_fkey"
  FOREIGN KEY ("acceptedHelperId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "BigieOffer"
  ADD CONSTRAINT "BigieOffer_taskId_fkey"
  FOREIGN KEY ("taskId") REFERENCES "BigieTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "BigieOffer"
  ADD CONSTRAINT "BigieOffer_helperId_fkey"
  FOREIGN KEY ("helperId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
