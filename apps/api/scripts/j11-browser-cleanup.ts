/**
 * Delete only J1.1 synthetic fixtures.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const ids = new Set<string>();
const browserFile = join(tmpdir(), "duts-j11", "browser-fixtures.json");
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    users: Record<string, { id: string }>;
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
}

const leftover = await prisma.user.findMany({
  where: {
    OR: [{ email: { startsWith: "j11b-" } }, { email: { startsWith: "j11-" } }]
  },
  select: { id: true }
});
for (const row of leftover) ids.add(row.id);

const userIds = [...ids];
if (userIds.length) {
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.deliveryRecovery.deleteMany({ where: { courierUserId: { in: userIds } } });
  await prisma.gigAssignment.deleteMany({ where: { workerId: { in: userIds } } });
  await prisma.gigInterest.deleteMany({ where: { workerId: { in: userIds } } }).catch(() => undefined);
  await prisma.payment.deleteMany({ where: { gig: { clientId: { in: userIds } } } }).catch(() => undefined);
  await prisma.merchant.deleteMany({ where: { ownerUserId: { in: userIds } } }).catch(() => undefined);
  await prisma.gig.deleteMany({
    where: { OR: [{ clientId: { in: userIds } }, { assignedWorkerId: { in: userIds } }] }
  });
  await prisma.bigieOffer.deleteMany({ where: { helperId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieTask.deleteMany({ where: { customerId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieSupportReview.deleteMany({ where: { assignedAdminId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.helperProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.workerProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

const protectedRow = await prisma.workerProfile.findUnique({
  where: { userId: "1124c55d-61d2-47dd-b416-cdde46221712" },
  select: { courierApprovalStatus: true, updatedAt: true }
});

console.log(
  JSON.stringify({
    ok: true,
    deletedUsers: userIds.length,
    protectedNullUnchanged: protectedRow
      ? {
          status: protectedRow.courierApprovalStatus,
          stamp: protectedRow.updatedAt.toISOString()
        }
      : null
  })
);
await prisma.$disconnect();
