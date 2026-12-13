/**
 * Checkpoint I5 reviewed copy of a null courierApprovalStatus from legacy accountStatus.
 * Local database only. Dry-run is the default and writes nothing.
 *
 * Apply names the account and a reviewed reason. It does not scan every null row.
 *   npx tsx scripts/legacy-courier-null-reconcile.ts --apply --user-id <uuid> --reason <code>
 *
 * Copies only PENDING_APPROVAL -> PENDING, APPROVED -> APPROVED, REJECTED -> REJECTED.
 * Refuses tombstones, partial tombstones, global SUSPENDED, admins, and non-null values.
 * Does not set reviewedAt or reviewedById. Does not change roles or accountStatus.
 * Does not print emails, phones, or connection strings.
 */
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";

assertLocalRegressionDatabase();

const { runLegacyCourierNullReconcileCli } = await import("../src/modules/account/legacy-client-access.js");

function redact(message: string): string {
  return message
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]");
}

const entry = process.argv[1]?.replace(/\\/g, "/") ?? "";
if (entry.endsWith("legacy-courier-null-reconcile.ts")) {
  void runLegacyCourierNullReconcileCli(process.argv.slice(2))
    .then((result) => {
      console.log(
        JSON.stringify({
          mode: result.mode,
          database: "127.0.0.1:55432/duts_gig_dev",
          nullCourier: result.report.nullCourier,
          dualRoleNullCourier: result.report.dualRoleNullCourier,
          dualRoleNullLegacyApproved: result.report.dualRoleNullLegacyApproved,
          reconcileCandidates: result.report.reconcileCandidates,
          reconcileByTarget: result.report.reconcileByTarget,
          writes: result.mode === "dry-run" ? 0 : result.updated,
          skipped: result.skipped
        })
      );
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "reconcile failed";
      console.error(redact(message));
      process.exit(1);
    })
    .finally(async () => {
      const { prisma } = await import("../src/config/prisma.js");
      await prisma.$disconnect();
    });
}
