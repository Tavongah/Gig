/**
 * Delete only I7 synthetic fixtures created for transport and browser checks.
 */
import "./local-regression-guard-autorun.js";
import { existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const ids = new Set<string>();
const transportFile = join(tmpdir(), "duts-i7", "transport-fixtures.json");
const browserFile = join(tmpdir(), "duts-i7", "browser-fixtures.json");

if (existsSync(transportFile)) {
  const transport = JSON.parse(readFileSync(transportFile, "utf8")) as { users: Array<{ id: string }> };
  for (const row of transport.users) ids.add(row.id);
}
if (existsSync(browserFile)) {
  const browser = JSON.parse(readFileSync(browserFile, "utf8")) as {
    users: Record<string, { id: string }>;
    gigs?: { assignedId?: string; openId?: string };
  };
  for (const row of Object.values(browser.users)) ids.add(row.id);
}

const userIds = [...ids];
if (userIds.length) {
  await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } });
  await prisma.deliveryRecovery.deleteMany({ where: { courierUserId: { in: userIds } } });
  await prisma.gigAssignment.deleteMany({ where: { workerId: { in: userIds } } });
  await prisma.gigInterest.deleteMany({ where: { workerId: { in: userIds } } }).catch(() => undefined);
  await prisma.payment.deleteMany({ where: { gig: { clientId: { in: userIds } } } }).catch(() => undefined);
  await prisma.gig.deleteMany({
    where: { OR: [{ clientId: { in: userIds } }, { assignedWorkerId: { in: userIds } }] }
  });
  await prisma.helperProfile.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
  await prisma.workerProfile.deleteMany({ where: { userId: { in: userIds } } });
  await prisma.user.deleteMany({ where: { id: { in: userIds } } });
}

console.log(JSON.stringify({ ok: true, deletedUsers: userIds.length }));
await prisma.$disconnect();
