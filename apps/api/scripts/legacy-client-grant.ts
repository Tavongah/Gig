/**
 * Checkpoint I5 CLIENT grant for eligible legacy courier accounts.
 * Local database only: 127.0.0.1:55432/duts_gig_dev.
 *
 * Dry-run is the default and writes nothing.
 * Execution requires an explicit account:
 *   npx tsx scripts/legacy-client-grant.ts --apply --user-id <uuid>
 *   npx tsx scripts/legacy-client-grant.ts --apply --reviewed-id <uuid>
 * --apply with no --user-id and no reviewed id list is refused.
 * Dry-run without ids still prints counts and writes nothing.
 *
 * Does not print emails, phones, or connection strings.
 * Does not run on API startup.
 *
 * Rollback after a grant:
 * Stop running this script. Do not delete CLIENT if the person has orders, checkouts,
 * gigs, or other customer history. Do not restore courier access by reverting to
 * User.accountStatus. Do not clear a global SUSPENDED. Do not drop courierApprovalStatus.
 */
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";

assertLocalRegressionDatabase();

const { runLegacyClientGrantCli } = await import("../src/modules/account/legacy-client-access.js");

function redact(message: string): string {
  return message
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]")
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[database]");
}

const entry = process.argv[1]?.replace(/\\/g, "/") ?? "";
if (entry.endsWith("legacy-client-grant.ts")) {
  void runLegacyClientGrantCli(process.argv.slice(2))
    .then((result) => {
      console.log(
        JSON.stringify({
          mode: result.mode,
          database: "127.0.0.1:55432/duts_gig_dev",
          eligible: result.report.eligible,
          alreadyClient: result.report.alreadyClient,
          needsReview: result.report.needsReview,
          excluded: result.report.excluded,
          nullCourier: result.report.nullCourier,
          conflicts: result.report.conflicts,
          proposedRoleChanges: result.mode === "dry-run" ? result.report.proposedRoleChanges : result.granted,
          dualRoleNullCourier: result.report.dualRoleNullCourier,
          dualRoleNullLegacyApproved: result.report.dualRoleNullLegacyApproved,
          reconcileCandidates: result.report.reconcileCandidates,
          writes: result.mode === "dry-run" ? 0 : result.granted,
          skipped: result.skipped
        })
      );
    })
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : "grant failed";
      console.error(redact(message));
      process.exit(1);
    })
    .finally(async () => {
      const { prisma } = await import("../src/config/prisma.js");
      await prisma.$disconnect();
    });
}
