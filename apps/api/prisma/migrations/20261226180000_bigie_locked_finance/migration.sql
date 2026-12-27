-- AlterTable
ALTER TABLE "BigieTask" ADD COLUMN "lockedFxRate" DECIMAL(18,8);
ALTER TABLE "BigieTask" ADD COLUMN "lockedFxAt" TIMESTAMP(3);
ALTER TABLE "BigieTask" ADD COLUMN "lockedCustomerTotalMinor" INTEGER;
ALTER TABLE "BigieTask" ADD COLUMN "lockedProviderEarningsMinor" INTEGER;
