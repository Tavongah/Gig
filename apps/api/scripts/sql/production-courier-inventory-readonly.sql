-- READ ONLY production courier inventory. SELECT only.
-- Do not UPDATE/INSERT/DELETE. Do not run against duts_staging, duts_ia, or duts_whitelabel.
-- Protected dual-role user 1124c55d-61d2-47dd-b416-cdde46221712 is a local fixture; production inventory
-- on 2026-12-13 showed that user does not exist there. Do not create or modify it.

SELECT count(*) AS migration_count FROM "_prisma_migrations";
SELECT migration_name, finished_at FROM "_prisma_migrations" ORDER BY started_at;

SELECT EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'WorkerProfile' AND column_name = 'courierApprovalStatus'
) AS has_courier_approval_status;

SELECT count(*) AS users FROM "User";
SELECT count(*) AS worker_profiles FROM "WorkerProfile";
SELECT count(*) AS merchants FROM "Merchant";
SELECT count(*) AS commerce_orders FROM "CommerceOrder";
SELECT count(*) AS gigs FROM "Gig";
SELECT count(*) AS gig_assignments FROM "GigAssignment";

SELECT "status"::text, count(*) FROM "Gig" GROUP BY 1 ORDER BY 1;

SELECT
  u.roles::text AS roles,
  u."accountStatus"::text AS account_status,
  count(*) FILTER (WHERE wp."deliveryEligible" IS TRUE) AS delivery_eligible,
  count(*)::int AS n
FROM "WorkerProfile" wp
JOIN "User" u ON u.id = wp."userId"
GROUP BY 1, 2
ORDER BY 1, 2;

-- After 20261209120000_worker_courier_approval_status exists:
-- SELECT "courierApprovalStatus"::text, count(*) FROM "WorkerProfile" GROUP BY 1;

SELECT EXISTS(SELECT 1 FROM "User" WHERE id = '1124c55d-61d2-47dd-b416-cdde46221712') AS protected_user_exists;
SELECT EXISTS(SELECT 1 FROM "WorkerProfile" WHERE "userId" = '1124c55d-61d2-47dd-b416-cdde46221712') AS protected_profile_exists;
