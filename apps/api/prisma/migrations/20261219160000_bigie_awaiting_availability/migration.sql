-- International demand intake. Requests can be saved while a corridor is not operational.
ALTER TABLE "BigieTask" ADD COLUMN "awaitingAvailability" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX "BigieTask_awaitingAvailability_idx" ON "BigieTask"("awaitingAvailability");
