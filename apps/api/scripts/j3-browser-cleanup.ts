/**
 * Delete only J3 synthetic fixtures.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const ids = new Set<string>();
const browserFile = join(tmpdir(), "duts-j3", "browser-fixtures.json");
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    users: Record<string, { id: string }>;
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
}

const leftover = await prisma.user.findMany({
  where: {
    OR: [{ email: { startsWith: "j3b-" } }, { email: { startsWith: "j3-" } }, { email: { startsWith: "j3a-" } }]
  },
  select: { id: true }
});
for (const row of leftover) ids.add(row.id);

const userIds = [...ids];
if (userIds.length) {
  await prisma.auditLog.deleteMany({
    where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: userIds } }] }
  });
  await prisma.bigieSupportReview.deleteMany({
    where: { task: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] } }
  });
  await prisma.bigieOffer.deleteMany({
    where: { OR: [{ helperId: { in: userIds } }, { task: { customerId: { in: userIds } } }] }
  });
  await prisma.bigieTranscriptEntry
    .deleteMany({ where: { task: { customerId: { in: userIds } } } })
    .catch(() => undefined);
  await prisma.bigieTask.deleteMany({
    where: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] }
  });
  await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.helperProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.merchant.deleteMany({ where: { ownerUserId: { in: userIds } } }).catch(() => undefined);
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
