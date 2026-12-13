/**
 * Align the synthetic worker-only fixture to I5 eligible accountStatus without
 * touching the real dual-role null profile.
 */
import "./local-regression-guard-autorun.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-i7", "browser-fixtures.json"), "utf8")) as {
  users: { workerOnly: { id: string } };
  beforeNull: Array<{ id: string }>;
};
const realNullIds = new Set(fixtures.beforeNull.map((row) => row.id));
if (realNullIds.has(fixtures.users.workerOnly.id)) {
  throw new Error("Refusing to edit a real null dual-role profile");
}

const before = await prisma.user.findUniqueOrThrow({
  where: { id: fixtures.users.workerOnly.id },
  select: { accountStatus: true, roles: true, defaultRole: true }
});
await prisma.user.update({
  where: { id: fixtures.users.workerOnly.id },
  data: { accountStatus: "APPROVED" }
});
const after = await prisma.user.findUniqueOrThrow({
  where: { id: fixtures.users.workerOnly.id },
  select: { accountStatus: true, roles: true, defaultRole: true }
});
console.log(
  JSON.stringify({
    ok: true,
    id: fixtures.users.workerOnly.id,
    beforeStatus: before.accountStatus,
    afterStatus: after.accountStatus,
    roles: after.roles,
    defaultRole: after.defaultRole
  })
);
await prisma.$disconnect();
