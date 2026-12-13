/**
 * Delete only I8.1 synthetic fixtures.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const ids = new Set<string>();
const browserFile = join(tmpdir(), "duts-i81", "browser-fixtures.json");
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    users: Record<string, { id: string }>;
    gigs?: { assignedId?: string };
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
}

const leftover = await prisma.user.findMany({
  where: { email: { startsWith: "i81b-" } },
  select: { id: true }
});
for (const row of leftover) ids.add(row.id);
const leftoverX = await prisma.user.findMany({
  where: { OR: [{ email: { startsWith: "i81-" } }, { email: { startsWith: "i81x-" } }] },
  select: { id: true }
});
for (const row of leftoverX) ids.add(row.id);

const userIds = [...ids];
if (userIds.length) {
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.deliveryRecovery.deleteMany({ where: { courierUserId: { in: userIds } } });
  await prisma.gigAssignment.deleteMany({ where: { workerId: { in: userIds } } });
  await prisma.gigInterest.deleteMany({ where: { workerId: { in: userIds } } }).catch(() => undefined);
  await prisma.payment.deleteMany({ where: { gig: { clientId: { in: userIds } } } }).catch(() => undefined);
  await prisma.commerceOrder.deleteMany({ where: { customerId: { in: userIds } } }).catch(() => undefined);
  await prisma.gig.deleteMany({
    where: { OR: [{ clientId: { in: userIds } }, { assignedWorkerId: { in: userIds } }] }
  });
  await prisma.bigieOffer.deleteMany({ where: { helperId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieTask.deleteMany({ where: { customerId: { in: userIds } } }).catch(() => undefined);
  await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.helperProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.workerProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

console.log(JSON.stringify({ ok: true, deletedUsers: userIds.length }));
await prisma.$disconnect();

