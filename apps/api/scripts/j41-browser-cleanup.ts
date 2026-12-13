/**
 * Delete only J4.1 synthetic fixtures and test-owned synthetic documents.
 * Preserves the 12th local migration.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";
import { deleteTestOwnedDocuments } from "../src/modules/bigie/document.service.js";

const here = dirname(fileURLToPath(import.meta.url));
process.env.BIGIE_PRIVATE_STORAGE_DIR = resolve(here, "../.local-private-storage");

const ids = new Set<string>();
const browserFile = join(tmpdir(), "duts-j41", "browser-fixtures.json");
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    users: Record<string, { id: string }>;
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
}

const leftover = await prisma.user.findMany({
  where: {
    OR: [
      { email: { startsWith: "j41b-" } },
      { email: { startsWith: "j41-" } },
      { email: { startsWith: "j41a-" } }
    ]
  },
  select: { id: true }
});
for (const row of leftover) ids.add(row.id);

const userIds = [...ids];
if (userIds.length) {
  await prisma.auditLog.deleteMany({
    where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: userIds } }] }
  });
  await deleteTestOwnedDocuments(userIds).catch(() => undefined);
  await prisma.bigieSupportParticipantReport.deleteMany({
    where: { reporterUserId: { in: userIds } }
  }).catch(() => undefined);
  await prisma.bigieCustodyEvent.deleteMany({
    where: { task: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] } }
  }).catch(() => undefined);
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
  await prisma.bigieTransportDocument.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieTransportVehicle.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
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
const twelfth = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations
  WHERE migration_name = '20261212180000_bigie_j41_vehicles_custody'
`;

console.log(
  JSON.stringify({
    ok: true,
    deletedUsers: userIds.length,
    twelfthMigrationPreserved: twelfth.length === 1,
    protectedNullUnchanged: protectedRow
      ? {
          status: protectedRow.courierApprovalStatus,
          stamp: protectedRow.updatedAt.toISOString()
        }
      : null
  })
);
await prisma.$disconnect();
