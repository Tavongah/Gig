/**
 * Compare the real dual-role null courier stamp after I7 browser work.
 */
import "./local-regression-guard-autorun.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-i7", "browser-fixtures.json"), "utf8")) as {
  beforeNull: Array<{
    id: string;
    defaultRole: string;
    accountStatus: string;
    roles: string[];
    courierApprovalStatus: string | null;
    deliveryEligible: boolean | null;
    transportMode: string | null;
    updatedAt: string | null;
  }>;
  users: Record<string, { id: string }>;
};

const syntheticIds = new Set(Object.values(fixtures.users).map((row) => row.id));
const rows = await prisma.user.findMany({
  where: {
    roles: { hasEvery: ["CLIENT", "WORKER"] },
    workerProfile: { courierApprovalStatus: null }
  },
  select: {
    id: true,
    defaultRole: true,
    accountStatus: true,
    roles: true,
    workerProfile: {
      select: {
        courierApprovalStatus: true,
        deliveryEligible: true,
        transportMode: true,
        updatedAt: true
      }
    }
  },
  orderBy: { id: "asc" }
});
const after = rows
  .filter((row) => !syntheticIds.has(row.id))
  .map((row) => ({
    id: row.id,
    defaultRole: row.defaultRole,
    accountStatus: row.accountStatus,
    roles: [...row.roles].sort(),
    courierApprovalStatus: row.workerProfile?.courierApprovalStatus ?? null,
    deliveryEligible: row.workerProfile?.deliveryEligible ?? null,
    transportMode: row.workerProfile?.transportMode ?? null,
    updatedAt: row.workerProfile?.updatedAt.toISOString() ?? null
  }));
const workerOnly = await prisma.user.findUniqueOrThrow({
  where: { id: fixtures.users.workerOnly.id },
  select: { roles: true, defaultRole: true, accountStatus: true }
});
console.log(
  JSON.stringify({
    realNullUnchanged: JSON.stringify(after) === JSON.stringify(fixtures.beforeNull),
    realNullCountBefore: fixtures.beforeNull.length,
    realNullCountAfter: after.length,
    workerOnlyRoles: workerOnly.roles,
    workerOnlyDefaultRole: workerOnly.defaultRole,
    workerOnlyAccountStatus: workerOnly.accountStatus
  })
);
await prisma.$disconnect();
