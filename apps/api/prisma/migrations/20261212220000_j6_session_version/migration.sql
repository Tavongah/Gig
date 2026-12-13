-- Stage J6. Additive 14th I/J-era migration.
-- User.sessionVersion only, plus a non-decreasing CHECK.
-- Does not rewrite 20261210210000_authenticated_shopping_cart,
-- 20261212180000_bigie_j41_vehicles_custody, or 20261212200000_j51_outbox_delivery.
-- Does not rewrite BigieOffer_one_confirmed_per_task,
-- BigieSupportReview_one_open_per_task_reason, DeliveryRecovery_one_open_per_gig,
-- J4.1 confirmed custody uniqueness, cart uniqueness, outbox uniqueness,
-- notification idempotency, delivery attempt constraints, or vehicle RESTRICT.
--
-- Compatibility: DEFAULT 1. Existing JWTs without a sessionVersion claim remain
-- valid only while this column stays at bootstrap 1. Production migrate must
-- not increment the column (that would mass-logout). After JWT max lifetime
-- (7 days) post-deploy, missing-claim acceptance can be removed.

ALTER TABLE "User" ADD COLUMN "sessionVersion" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "User" ADD CONSTRAINT "User_sessionVersion_positive" CHECK ("sessionVersion" >= 1);
