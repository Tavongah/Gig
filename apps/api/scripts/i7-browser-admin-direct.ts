/**
 * Direct local admin actions when the loopback HTTP login is rate-limited.
 * Same worker-approval.service as /v1/admin. Does not print secrets.
 */
import "./local-regression-guard-autorun.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";
import { approveWorker, suspendAccountGlobally, suspendWorker } from "../src/modules/admin/worker-approval.service.js";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-i7", "browser-fixtures.json"), "utf8")) as {
  adminId: string;
};
const action = process.argv[2];
const targetId = process.argv[3];
if (!action || !targetId) {
  console.error("Usage: npx tsx scripts/i7-browser-admin-direct.ts --approve|--suspend-courier|--suspend-global <user-id>");
  process.exit(1);
}

try {
  if (action === "--approve") {
    await approveWorker(targetId, fixtures.adminId);
  } else if (action === "--suspend-courier") {
    await suspendWorker(targetId, fixtures.adminId, "I7 synthetic suspend");
  } else if (action === "--suspend-global") {
    await suspendAccountGlobally(targetId, fixtures.adminId, "i7 browser global suspension");
  } else {
    throw new Error("Unknown action");
  }
  const row = await prisma.user.findUniqueOrThrow({
    where: { id: targetId },
    select: {
      accountStatus: true,
      defaultRole: true,
      roles: true,
      workerProfile: { select: { courierApprovalStatus: true, deliveryEligible: true, availabilityStatus: true } }
    }
  });
  const recoveryOpen = await prisma.deliveryRecovery.count({
    where: { courierUserId: targetId, status: "OPEN" }
  });
  console.log(
    JSON.stringify({
      ok: true,
      action,
      targetId,
      accountStatus: row.accountStatus,
      defaultRole: row.defaultRole,
      roles: row.roles,
      courierApprovalStatus: row.workerProfile?.courierApprovalStatus ?? null,
      deliveryEligible: row.workerProfile?.deliveryEligible ?? null,
      availabilityStatus: row.workerProfile?.availabilityStatus ?? null,
      openRecoveries: recoveryOpen
    })
  );
} finally {
  await prisma.$disconnect();
}
