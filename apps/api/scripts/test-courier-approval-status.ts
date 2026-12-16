/**
 * Checkpoint I2. Synthetic fixtures on 127.0.0.1:55432/duts_gig_dev.
 * The backfill runs inside a transaction that is rolled back.
 * Does not print emails, phones, documents, or connection strings.
 *
 * Run: npx tsx scripts/test-courier-approval-status.ts
 */
import "./local-regression-isolate.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AccountStatus, UserRole } from "@prisma/client";
import {
  assertLocalGigDevDatabase,
  authoritySnapshot,
  classifyCourierBackfill,
  countEligibleForBackfill,
  loadBackfillSql,
  reasonForUsers,
  runCourierApprovalBackfill
} from "./courier-approval-backfill.js";

const here = dirname(fileURLToPath(import.meta.url));
const passed: string[] = [];

function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

function read(rel: string) {
  return readFileSync(resolve(here, rel), "utf8");
}

class IntentionalRollback extends Error {
  constructor() {
    super("INTENTIONAL_ROLLBACK");
  }
}

function redact(message: string) {
  return message
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/\+\d{8,}/g, "[phone]");
}

function sqlBody(source: string) {
  return source.replace(/--.*$/gm, "");
}

const migrationSql = read("../prisma/migrations/20261209120000_worker_courier_approval_status/migration.sql");
const migrationBody = sqlBody(migrationSql);
assert.equal(migrationBody.includes("ADD COLUMN"), true);
assert.equal(/\bDROP\b|\bUPDATE\b|\bDELETE\b/i.test(migrationBody), false);
assert.equal(migrationBody.includes("CourierApprovalStatus"), true);
assert.equal(/DEFAULT/i.test(migrationBody), false);
check("migration is additive and does not backfill");

const backfillSql = loadBackfillSql();
const backfillBody = sqlBody(backfillSql);
assert.match(backfillBody, /courierApprovalStatus" IS NULL/);
assert.match(backfillBody, /ARRAY\['WORKER'\]/);
assert.match(backfillBody, /PENDING_APPROVAL/);
assert.match(backfillBody, /'PENDING'/);
assert.match(backfillBody, /'APPROVED'/);
assert.match(backfillBody, /'REJECTED'/);
assert.equal(backfillBody.includes("'SUSPENDED'"), false);
assert.equal(/reviewedAt|reviewedById|isVerified|rejectionReason|deliveryEligible|UPDATE "User"|SET "accountStatus"|SET "roles"/i.test(backfillBody), false);
assert.match(backfillSql, /deleted\\\+.+@deleted/);
assert.match(backfillSql, /Deleted User/);
assert.match(backfillSql, /FROM "Gig"/);
assert.match(backfillSql, /FROM "CommerceOrder"/);
assert.match(backfillSql, /FROM "Seller"/);
assert.match(backfillSql, /FROM "Merchant"/);
check("backfill sql is conditional, idempotent, and does not write review or account fields");

const schema = read("../prisma/schema.prisma");
assert.match(schema, /enum CourierApprovalStatus \{[^}]*PENDING[^}]*APPROVED[^}]*REJECTED[^}]*SUSPENDED/s);
assert.match(schema, /courierApprovalStatus\s+CourierApprovalStatus\?/);
assert.equal(schema.includes("courierApprovalStatus CourierApprovalStatus @default"), false);
assert.match(schema, /identityVerificationStatus String\s+@default\("PENDING"\)/);
check("schema adds a nullable enum and does not reuse identity verification or default APPROVED");

const authMiddleware = read("../src/middleware/auth.ts");
const authService = read("../src/modules/auth/auth.service.ts");
const commerceRoutes = read("../src/modules/commerce/customer-commerce.routes.ts");
const gigService = read("../src/modules/gigs/gig.service.ts");
const workflow = read("../src/modules/gigs/gig-workflow.service.ts");
const realtime = read("../src/modules/realtime/realtime.service.ts");
const approval = read("../src/modules/admin/worker-approval.service.ts");
const capabilities = read("../src/modules/account/capabilities.service.ts");
const social = read("../src/modules/auth/social-auth.service.ts");
const onboarding = read("../src/modules/onboarding/onboarding.routes.ts");
assert.match(commerceRoutes, /const requireCustomer = \[requireAuth, requireCustomerAccess\]/);
assert.match(commerceRoutes, /Any live account can shop/);
assert.equal(commerceRoutes.includes("requireRole(UserRole.CLIENT, UserRole.ADMIN)"), false);
assert.match(authMiddleware, /accountStatus === AccountStatus.SUSPENDED/);
assert.match(authService, /accountStatus === AccountStatus.SUSPENDED/);
assert.match(authService, /accountStatus: user.accountStatus/);
assert.match(authMiddleware, /courierApprovalStatus/);
assert.match(gigService, /courierApprovalStatus/);
assert.match(workflow, /courierApprovalStatus/);
assert.match(realtime, /courierApprovalStatus/);
assert.match(capabilities, /courierApprovalStatus/);
assert.equal(gigService.includes("worker.accountStatus !== AccountStatus.APPROVED"), false);
assert.equal(workflow.includes("worker.accountStatus !== AccountStatus.APPROVED"), false);
assert.equal(realtime.includes('accountStatus: "APPROVED"'), false);
assert.match(approval, /courierApprovalStatus/);
assert.match(social, /courierApprovalStatus: "PENDING"/);
assert.match(onboarding, /courierApprovalStatus: "PENDING"/);
assert.match(authService, /deleted\+\$\{userId\}@deleted\.local/);
assert.match(authService, /fullName: "Deleted User"/);
assert.match(authService, /passwordHash: null/);
check("login still uses global accountStatus, and courier routes read courierApprovalStatus");

const bigieDirs = [
  "20261122120000_bigie_stage_a",
  "20261122143000_bigie_helper_profile",
  "20261122170000_bigie_offer",
  "20261122220000_bigie_task_lifecycle",
  "20261208120000_bigie_task_privacy",
  "20261208160000_bigie_support_review",
  "20261208180000_bigie_transport",
  "20261208200000_bigie_customer_pricing"
];
const migrationRoot = resolve(here, "../prisma/migrations");
for (const dir of bigieDirs) {
  assert.equal(readdirSync(resolve(migrationRoot, dir)).includes("migration.sql"), true);
}
assert.match(read("../prisma/migrations/20261122170000_bigie_offer/migration.sql"), /BigieOffer_one_confirmed_per_task/);
assert.match(
  read("../prisma/migrations/20261208160000_bigie_support_review/migration.sql"),
  /BigieSupportReview_one_open_per_task_reason/
);
check("eight Bigie migration files and both partial unique indexes are still present on disk");

async function main() {
  const target = assertLocalGigDevDatabase();
  console.log(`CONFIRMED ${target.host}:${target.port}/${target.database}`);
  const { prisma } = await import("../src/config/prisma.js");
  const stamp = Date.now();
  let label = 0;
  const createdIds: string[] = [];

  try {
    const column = await prisma.$queryRaw<Array<{ is_nullable: string; column_default: string | null }>>`
      SELECT is_nullable, column_default
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'WorkerProfile'
        AND column_name = 'courierApprovalStatus'
    `;
    assert.equal(column[0]?.is_nullable, "YES");
    assert.equal(column[0]?.column_default, null);
    const labels = await prisma.$queryRaw<Array<{ enumlabel: string }>>`
      SELECT e.enumlabel::text AS enumlabel
      FROM pg_type t
      JOIN pg_enum e ON e.enumtypid = t.oid
      WHERE t.typname = 'CourierApprovalStatus'
      ORDER BY e.enumsortorder
    `;
    assert.deepEqual(
      labels.map((row) => row.enumlabel),
      ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"]
    );
    check("database column is nullable, has no default, and has the four enum values");

    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname::text AS indexname
      FROM pg_indexes
      WHERE indexname IN ('BigieOffer_one_confirmed_per_task', 'BigieSupportReview_one_open_per_task_reason')
      ORDER BY indexname
    `;
    assert.deepEqual(
      indexes.map((row) => row.indexname),
      ["BigieOffer_one_confirmed_per_task", "BigieSupportReview_one_open_per_task_reason"]
    );
    check("Bigie partial unique indexes are still installed");

    const bigieBefore = await authoritySnapshot(prisma);

    await prisma.$transaction(
      async (tx) => {
        async function make(spec: {
          label: string;
          roles: UserRole[];
          accountStatus: AccountStatus;
          profile?: boolean;
          fullName?: string;
          passwordHash?: string | null;
          tombstoneEmail?: boolean;
          courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
          identity?: string;
          reviewedAt?: Date | null;
          reviewedById?: string | null;
          rejectionReason?: string | null;
          isVerified?: boolean;
          seller?: boolean;
          helper?: boolean;
        }) {
          label += 1;
          const email = `i2-${stamp}-${label}@example.test`;
          const user = await tx.user.create({
            data: {
              email,
              fullName: spec.fullName ?? `I2 ${spec.label}`,
              passwordHash: spec.passwordHash === undefined ? "i2-fixture-hash" : spec.passwordHash,
              roles: spec.roles,
              defaultRole: spec.roles[0]!,
              accountStatus: spec.accountStatus,
              isVerified: spec.isVerified ?? false,
              ...(spec.profile === false
                ? {}
                : {
                    workerProfile: {
                      create: {
                        bio: "i2 fixture",
                        identityVerificationStatus: spec.identity ?? "PENDING",
                        ...(spec.courier ? { courierApprovalStatus: spec.courier } : {}),
                        reviewedAt: spec.reviewedAt ?? null,
                        reviewedById: spec.reviewedById ?? null,
                        rejectionReason: spec.rejectionReason ?? null
                      }
                    }
                  })
            },
            include: { workerProfile: true }
          });
          if (spec.tombstoneEmail) {
            await tx.user.update({
              where: { id: user.id },
              data: { email: `deleted+${user.id}@deleted.local` }
            });
          }
          if (spec.seller) {
            await tx.seller.create({
              data: {
                ownerUserId: user.id,
                displayName: `I2 ${spec.label}`,
                phone: `i2-${stamp}-${label}`,
                pickupLocationLabel: "Local fixture",
                pickupLatitude: -17.8,
                pickupLongitude: 31.05,
                pickupContactName: "Counter"
              }
            });
          }
          if (spec.helper) {
            await tx.helperProfile.create({ data: { userId: user.id } });
          }
          createdIds.push(user.id);
          return { ...spec, id: user.id };
        }

        const reviewedAt = new Date("2020-01-01T00:00:00.000Z");
        const fixtures = [
          await make({ label: "pending", roles: ["WORKER"], accountStatus: "PENDING_APPROVAL", reviewedAt, reviewedById: "reviewer-fixture", rejectionReason: "keep-pending" }),
          await make({ label: "approved", roles: ["WORKER"], accountStatus: "APPROVED", identity: "REJECTED", isVerified: false, helper: true, reviewedAt, rejectionReason: "keep-approved" }),
          await make({ label: "rejected", roles: ["WORKER"], accountStatus: "REJECTED", rejectionReason: "keep-rejected", reviewedById: "reviewer-fixture" }),
          await make({ label: "suspended", roles: ["WORKER"], accountStatus: "SUSPENDED" }),
          await make({ label: "active", roles: ["WORKER"], accountStatus: "ACTIVE" }),
          await make({ label: "missing-profile", roles: ["WORKER"], accountStatus: "APPROVED", profile: false }),
          await make({ label: "dual-client", roles: ["WORKER", "CLIENT"], accountStatus: "APPROVED" }),
          await make({ label: "dual-admin", roles: ["ADMIN", "WORKER"], accountStatus: "APPROVED" }),
          await make({ label: "admin", roles: ["ADMIN"], accountStatus: "ACTIVE" }),
          await make({ label: "customer-profile", roles: ["CLIENT"], accountStatus: "ACTIVE" }),
          await make({ label: "customer-none", roles: ["CLIENT"], accountStatus: "ACTIVE", profile: false }),
          await make({ label: "preset-suspended", roles: ["WORKER"], accountStatus: "APPROVED", courier: "SUSPENDED", reviewedAt }),
          await make({ label: "preset-approved", roles: ["WORKER"], accountStatus: "REJECTED", courier: "APPROVED" }),
          await make({
            label: "tombstone-approved",
            roles: ["WORKER"],
            accountStatus: "APPROVED",
            passwordHash: null,
            fullName: "Deleted User",
            tombstoneEmail: true
          }),
          await make({
            label: "tombstone-suspended",
            roles: ["WORKER"],
            accountStatus: "SUSPENDED",
            passwordHash: null,
            fullName: "Deleted User",
            tombstoneEmail: true
          }),
          await make({
            label: "partial-email",
            roles: ["WORKER"],
            accountStatus: "APPROVED",
            tombstoneEmail: true
          }),
          await make({
            label: "partial-name",
            roles: ["WORKER"],
            accountStatus: "APPROVED",
            fullName: "Deleted User"
          }),
          await make({ label: "seller-owner", roles: ["WORKER"], accountStatus: "APPROVED", seller: true }),
          await make({ label: "omitted-create", roles: ["WORKER"], accountStatus: "PENDING_APPROVAL" })
        ];

        const omitted = fixtures.find((fixture) => fixture.label === "omitted-create");
        const omittedProfile = await tx.workerProfile.findUniqueOrThrow({ where: { userId: omitted!.id } });
        assert.equal(omittedProfile.courierApprovalStatus, null);
        const direct = await tx.workerProfile.create({
          data: { userId: (await make({ label: "direct-create", roles: ["CLIENT"], accountStatus: "ACTIVE", profile: false })).id, bio: "direct omit" }
        });
        assert.equal(direct.courierApprovalStatus, null);
        check("create paths that omit the field leave courierApprovalStatus null");

        const ids = fixtures.map((fixture) => fixture.id).concat(direct.userId);
        const reasons = await reasonForUsers(tx, ids);
        const expectedReason: Record<string, string> = {
          pending: "eligible",
          approved: "eligible",
          rejected: "eligible",
          suspended: "suspended",
          active: "inconsistent_status",
          "missing-profile": "missing_profile",
          "dual-client": "dual_role",
          "dual-admin": "dual_role",
          admin: "admin",
          "customer-profile": "inconsistent_status",
          "customer-none": "out_of_scope",
          "preset-suspended": "already_set",
          "preset-approved": "already_set",
          "tombstone-approved": "tombstone",
          "tombstone-suspended": "tombstone",
          "partial-email": "partial_tombstone",
          "partial-name": "partial_tombstone",
          "seller-owner": "contradictory",
          "omitted-create": "eligible",
          "direct-create": "inconsistent_status"
        };
        for (const fixture of fixtures) {
          assert.equal(reasons.get(fixture.id), expectedReason[fixture.label], fixture.label);
        }
        assert.equal(reasons.get(direct.userId), "inconsistent_status");
        const fixtureClass = await classifyCourierBackfill(
          tx,
          fixtures.map((fixture) => fixture.id)
        );
        assert.equal(fixtureClass.exclusive.eligible, 4);
        assert.equal(fixtureClass.exclusive.suspended, 1);
        assert.equal(fixtureClass.exclusive.tombstone, 2);
        assert.equal(fixtureClass.exclusive.dualRole, 2);
        assert.equal(fixtureClass.exclusive.admin, 1);
        assert.equal(fixtureClass.exclusive.missingProfile, 1);
        assert.equal(fixtureClass.exclusive.alreadySet, 2);
        assert.equal(fixtureClass.exclusive.partialTombstone, 2);
        assert.equal(fixtureClass.exclusive.contradictory, 1);
        assert.equal(fixtureClass.manualReview, 3);
        check("classifier skips suspended, tombstone, dual-role, admin, missing profile, active, and contradictory rows");

        const eligibleBefore = await countEligibleForBackfill(tx);
        const changed = await runCourierApprovalBackfill(tx);
        assert.equal(changed, eligibleBefore);
        const changedAgain = await runCourierApprovalBackfill(tx);
        assert.equal(changedAgain, 0);
        const eligibleAfter = await countEligibleForBackfill(tx);
        assert.equal(eligibleAfter, 0);
        check("backfill row count matches eligible rows and a second run changes nothing");

        async function profileOf(userId: string) {
          return tx.workerProfile.findUnique({ where: { userId } });
        }
        async function userOf(userId: string) {
          return tx.user.findUniqueOrThrow({
            where: { id: userId },
            select: { roles: true, accountStatus: true, isVerified: true, passwordHash: true, fullName: true }
          });
        }

        const byLabel = new Map(fixtures.map((fixture) => [fixture.label, fixture]));
        const pending = await profileOf(byLabel.get("pending")!.id);
        const approved = await profileOf(byLabel.get("approved")!.id);
        const rejected = await profileOf(byLabel.get("rejected")!.id);
        assert.equal(pending?.courierApprovalStatus, "PENDING");
        assert.equal(approved?.courierApprovalStatus, "APPROVED");
        assert.equal(rejected?.courierApprovalStatus, "REJECTED");
        assert.equal((await profileOf(byLabel.get("omitted-create")!.id))?.courierApprovalStatus, "PENDING");
        assert.equal(approved?.identityVerificationStatus, "REJECTED");
        assert.equal(pending?.reviewedAt?.toISOString(), reviewedAt.toISOString());
        assert.equal(pending?.reviewedById, "reviewer-fixture");
        assert.equal(pending?.rejectionReason, "keep-pending");
        assert.equal(approved?.reviewedAt?.toISOString(), reviewedAt.toISOString());
        assert.equal(approved?.rejectionReason, "keep-approved");
        assert.equal(rejected?.reviewedById, "reviewer-fixture");
        assert.equal(rejected?.rejectionReason, "keep-rejected");
        assert.equal((await userOf(byLabel.get("approved")!.id)).isVerified, false);
        assert.equal((await userOf(byLabel.get("pending")!.id)).isVerified, false);
        check("eligible worker-only profiles copy pending, approved, and rejected without review fields");

        for (const name of ["suspended", "active", "partial-email", "partial-name", "seller-owner", "tombstone-approved", "tombstone-suspended", "dual-client", "dual-admin", "admin", "customer-profile"]) {
          const row = await profileOf(byLabel.get(name)!.id);
          assert.equal(row?.courierApprovalStatus ?? null, null, name);
        }
        assert.equal((await profileOf(byLabel.get("preset-suspended")!.id))?.courierApprovalStatus, "SUSPENDED");
        assert.equal((await profileOf(byLabel.get("preset-approved")!.id))?.courierApprovalStatus, "APPROVED");
        assert.equal((await profileOf(byLabel.get("preset-suspended")!.id))?.reviewedAt?.toISOString(), reviewedAt.toISOString());
        assert.equal(await profileOf(byLabel.get("missing-profile")!.id), null);
        assert.equal((await profileOf(direct.userId))?.courierApprovalStatus, null);
        check("non-null values, tombstones, partial tombstones, suspended, active, and non-worker roles are not overwritten");

        for (const fixture of fixtures) {
          const user = await userOf(fixture.id);
          assert.deepEqual(user.roles, fixture.roles, fixture.label);
          assert.equal(user.accountStatus, fixture.accountStatus, fixture.label);
        }
        const helper = await tx.helperProfile.findUniqueOrThrow({ where: { userId: byLabel.get("approved")!.id } });
        assert.equal(helper.status, "PENDING");
        const bigieAfter = await authoritySnapshot(tx);
        assert.equal(bigieAfter.bigie?.tasks, bigieBefore.bigie?.tasks);
        assert.equal(bigieAfter.bigie?.offers, bigieBefore.bigie?.offers);
        assert.equal(bigieAfter.bigie?.reviews, bigieBefore.bigie?.reviews);
        assert.equal(bigieAfter.bigie?.transports, bigieBefore.bigie?.transports);
        assert.equal((bigieAfter.bigie?.helpers ?? 0) - (bigieBefore.bigie?.helpers ?? 0), 1);
        check("fixture roles, accountStatus, helper status, and existing Bigie rows stay unchanged");

        throw new IntentionalRollback();
      },
      { timeout: 120_000 }
    );
  } catch (error) {
    if (error instanceof IntentionalRollback) {
      const leftover = await prisma.user.count({ where: { id: { in: createdIds } } });
      assert.equal(leftover, 0);
      check("fixture transaction rolled back and left no synthetic users");
    } else {
      throw error;
    }
  } finally {
    await prisma.$disconnect();
  }

  console.log(JSON.stringify({ ok: true, passed }));
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(redact(message));
  process.exit(1);
});
