/**
 * Temporary I7.1 synthetic customers for browser transport checks.
 * Credentials are written to the OS temp folder, not printed.
 */
import "./local-regression-guard-autorun.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "I7TransportPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();
const modes = ["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"] as const;

const users = [];
for (const mode of modes) {
  const label = mode.toLowerCase();
  const row = await prisma.user.create({
    data: {
      email: `i7t-${stamp}-${label}@example.com`,
      fullName: `I7 Transport ${mode}`,
      passwordHash,
      roles: ["CLIENT"],
      defaultRole: "CLIENT",
      accountStatus: "ACTIVE",
      emailVerified: true,
      profileCompleted: true
    },
    select: { id: true, email: true, fullName: true }
  });
  users.push({ id: row.id, email: row.email, fullName: row.fullName, mode, label });
}

const dir = join(tmpdir(), "duts-i7");
mkdirSync(dir, { recursive: true });
const file = join(dir, "transport-fixtures.json");
writeFileSync(
  file,
  JSON.stringify({ password, stamp, users }, null, 2),
  { encoding: "utf8" }
);

console.log(
  JSON.stringify({
    ok: true,
    count: users.length,
    ids: users.map((row) => row.id),
    modes: users.map((row) => row.mode),
    fixtureFile: file
  })
);

await prisma.$disconnect();
