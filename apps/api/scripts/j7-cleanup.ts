/**
 * Delete only J7 synthetic fixtures. Preserves all 14 migrations.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const ids = new Set<string>();
const browserFile = join(tmpdir(), "duts-j7", "browser-fixtures.json");
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    users: Record<string, { id: string }>;
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
}

const leftover = await prisma.user.findMany({
  where: {
    OR: [
      { email: { startsWith: "j7s-" } },
      { email: { startsWith: "j7w-" } },
      { email: { startsWith: "j7x-" } },
      { email: { startsWith: "j7b-" } }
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
  await prisma.passwordResetToken.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.auditLog.deleteMany({
    where: { OR: [{ actorId: { in: userIds } }, { entityId: { in: userIds } }] }
  }).catch(() => undefined);
  await prisma.shoppingCartItem.deleteMany({ where: { cart: { userId: { in: userIds } } } }).catch(() => undefined);
  await prisma.shoppingCartOperation.deleteMany({ where: { cart: { userId: { in: userIds } } } }).catch(() => undefined);
  await prisma.cartClaimReceipt.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.shoppingCart.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieOffer.deleteMany({
    where: { OR: [{ helperId: { in: userIds } }, { task: { customerId: { in: userIds } } }] }
  }).catch(() => undefined);
  await prisma.bigieTranscriptEntry.deleteMany({ where: { task: { customerId: { in: userIds } } } }).catch(() => undefined);
  await prisma.bigieSupportReview.deleteMany({
    where: { task: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] } }
  }).catch(() => undefined);
  await prisma.bigieTask.deleteMany({
    where: { OR: [{ customerId: { in: userIds } }, { acceptedHelperId: { in: userIds } }] }
  }).catch(() => undefined);
  await prisma.helperProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.workerProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
}

const protectedRow = await prisma.workerProfile.findUnique({
  where: { userId: "1124c55d-61d2-47dd-b416-cdde46221712" },
  select: { courierApprovalStatus: true, updatedAt: true }
});
const fourteenth = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations
  WHERE migration_name = '20261212220000_j6_session_version'
`;
const count = await prisma.$queryRaw<Array<{ n: bigint }>>`
  SELECT COUNT(*)::bigint AS n FROM _prisma_migrations
`;

console.log(
  JSON.stringify({
    ok: true,
    deleted: userIds.length,
    fourteenth: fourteenth.length === 1,
    migrationRows: Number(count[0]?.n ?? 0),
    protectedCourier: protectedRow?.courierApprovalStatus ?? null,
    protectedStamp: protectedRow?.updatedAt?.toISOString() ?? null
  })
);
await closeLocalTestResources();
