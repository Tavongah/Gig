-- App Store review isolation. Existing users, merchants, and tasks stay ordinary.
-- Does not create an account, an order, or a payment.
-- Rollback on a disposable database only: drop the three columns.
-- Do not apply this migration to production from this phase.

ALTER TABLE "User" ADD COLUMN "appStoreReviewer" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "Merchant" ADD COLUMN "demonstration" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "BigieTask" ADD COLUMN "demonstration" BOOLEAN NOT NULL DEFAULT false;
