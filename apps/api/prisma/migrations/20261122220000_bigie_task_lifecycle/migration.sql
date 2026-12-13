-- Bigie Stage D task progress. No Gig, commerce, or courier changes.

ALTER TABLE "BigieTask" ADD COLUMN "startedAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "helperFinishedAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "customerConfirmedAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "cancelledAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "cancellationReason" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "cancelledByUserId" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "completionDisagreementAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "completionDisagreementNote" TEXT;
