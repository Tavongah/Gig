-- One Bigie task for a new marketplace order or multi-shop checkout.
-- Null on every existing row. Historical delivery gigs are not moved.
-- Rollback on a disposable database only: drop the columns.
-- Do not apply this migration to production from this phase.

ALTER TABLE "CommerceOrder" ADD COLUMN "proposedDeliveryFeeCents" INTEGER;
ALTER TABLE "CommerceCheckout" ADD COLUMN "proposedDeliveryFeeCents" INTEGER;

ALTER TABLE "BigieTask" ADD COLUMN "commerceOrderId" TEXT;
ALTER TABLE "BigieTask" ADD COLUMN "commerceCheckoutId" TEXT;

CREATE UNIQUE INDEX "BigieTask_commerceOrderId_key" ON "BigieTask"("commerceOrderId");
CREATE UNIQUE INDEX "BigieTask_commerceCheckoutId_key" ON "BigieTask"("commerceCheckoutId");

ALTER TABLE "BigieTask" ADD CONSTRAINT "BigieTask_commerceOrderId_fkey" FOREIGN KEY ("commerceOrderId") REFERENCES "CommerceOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieTask" ADD CONSTRAINT "BigieTask_commerceCheckoutId_fkey" FOREIGN KEY ("commerceCheckoutId") REFERENCES "CommerceCheckout"("id") ON DELETE CASCADE ON UPDATE CASCADE;
