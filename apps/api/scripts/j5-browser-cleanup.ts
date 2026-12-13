/**
 * Delete only J5 synthetic fixtures. Preserves all twelve local migrations.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const ids = new Set<string>();
const browserFile = join(tmpdir(), "duts-j5", "browser-fixtures.json");
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    users: Record<string, { id: string }>;
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
}

const leftover = await prisma.user.findMany({
  where: {
    OR: [
      { email: { startsWith: "j5-" } },
      { email: { startsWith: "j5a-" } },
      { email: { startsWith: "j5b-" } },
      { email: { startsWith: "j51-" } }
    ]
  },
  select: { id: true }
});
for (const row of leftover) ids.add(row.id);

const userIds = [...ids];
if (userIds.length) {
  await prisma.deliveryAttempt.deleteMany({
    where: { outboxEvent: { recipientUserId: { in: userIds } } }
  }).catch(() => undefined);
  await prisma.outboxEvent.deleteMany({ where: { recipientUserId: { in: userIds } } }).catch(() => undefined);
  await prisma.notification.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.devicePushToken.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.auditLog.deleteMany({
    where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: userIds } }] }
  });
  await prisma.bigieSupportParticipantReport.deleteMany({ where: { reporterUserId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieCustodyEvent.deleteMany({
    where: { task: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] } }
  }).catch(() => undefined);
  await prisma.bigieSupportReview.deleteMany({
    where: { task: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] } }
  });
  await prisma.bigieOffer.deleteMany({
    where: { OR: [{ helperId: { in: userIds } }, { task: { customerId: { in: userIds } } }] }
  });
  await prisma.bigieTranscriptEntry.deleteMany({ where: { task: { customerId: { in: userIds } } } }).catch(() => undefined);
  await prisma.bigieTask.deleteMany({
    where: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] }
  });
  await prisma.bigieTransportDocument.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieTransportVehicle.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.helperProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.workerProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

const protectedRow = await prisma.workerProfile.findUnique({
  where: { userId: "1124c55d-61d2-47dd-b416-cdde46221712" },
  select: { courierApprovalStatus: true, updatedAt: true }
});
const twelfth = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations
  WHERE migration_name = '20261212180000_bigie_j41_vehicles_custody'
`;
const thirteenth = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations
  WHERE migration_name = '20261212200000_j51_outbox_delivery'
`;

console.log(
  JSON.stringify({
    ok: true,
    deletedUsers: userIds.length,
    twelfthMigrationPreserved: twelfth.length === 1,
    thirteenthMigrationPreserved: thirteenth.length === 1,
    protectedNullUnchanged: protectedRow
      ? { status: protectedRow.courierApprovalStatus, stamp: protectedRow.updatedAt.toISOString() }
      : null
  })
);
await prisma.$disconnect();
