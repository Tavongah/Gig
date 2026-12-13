/**
 * J6: apply the 14th sessionVersion migration only against 127.0.0.1:55432/duts_gig_dev.
 * Does not db push, reset, or rewrite prior migrations. Does not print credentials.
 */
import "./local-regression-isolate.js";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const here = dirname(fileURLToPath(import.meta.url));
const sqlPath = resolve(here, "../prisma/migrations/20261212220000_j6_session_version/migration.sql");
const sql = readFileSync(sqlPath, "utf8");

const url = new URL(process.env.DATABASE_URL!);
const db = await prisma.$queryRaw<
  Array<{ database: string; addr: string | null; port: number | null }>
>`SELECT current_database()::text AS database, inet_server_addr()::text AS addr, inet_server_port() AS port`;
const mig = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations ORDER BY finished_at
`;
const last = mig.at(-1)?.migration_name;
const already = mig.some((row) => row.migration_name === "20261212220000_j6_session_version");
const cols = await prisma.$queryRaw<Array<{ column_name: string }>>`
  SELECT column_name::text AS column_name
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'User' AND column_name = 'sessionVersion'
`;

console.log(
  JSON.stringify({
    connection: { host: url.hostname, port: url.port, database: url.pathname.replace(/^\//, "") },
    server: db,
    lastMigration: last,
    alreadyApplied: already,
    userHasSessionVersion: cols.length > 0,
    sqlStatements: sql
      .split(";")
      .map((part) => part.trim())
      .filter(Boolean)
      .map((part) => part.replace(/\s+/g, " ").slice(0, 180))
  })
);

if (url.hostname !== "127.0.0.1" || url.port !== "55432" || url.pathname.replace(/^\//, "") !== "duts_gig_dev") {
  throw new Error("REFUSED: migration target is not 127.0.0.1:55432/duts_gig_dev");
}
if (last !== "20261212200000_j51_outbox_delivery" && !already) {
  throw new Error(`REFUSED: expected last migration j51_outbox_delivery, found ${last ?? "none"}`);
}
if (sql.includes("DROP TABLE") || sql.includes("DROP COLUMN") || /ALTER TABLE "User" DROP/i.test(sql)) {
  throw new Error("REFUSED: migration SQL looks destructive");
}
if (!sql.includes('ADD COLUMN "sessionVersion"') || !sql.includes("User_sessionVersion_positive")) {
  throw new Error("REFUSED: migration SQL is not the sessionVersion additive change");
}

if (already && cols.length > 0) {
  console.log(JSON.stringify({ skipped: true, reason: "already applied" }));
  await closeLocalTestResources();
  process.exit(0);
}

const deployed = spawnSync("npx", ["prisma", "migrate", "deploy"], {
  cwd: resolve(here, ".."),
  encoding: "utf8",
  shell: true
});
if (deployed.status !== 0) {
  console.error(deployed.stderr || deployed.stdout);
  await closeLocalTestResources();
  process.exit(deployed.status ?? 1);
}
console.log(deployed.stdout.trim());

const after = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations ORDER BY finished_at
`;
const col = await prisma.$queryRaw<Array<{ column_name: string; column_default: string | null }>>`
  SELECT column_name::text AS column_name, column_default::text AS column_default
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'User' AND column_name = 'sessionVersion'
`;
const check = await prisma.$queryRaw<Array<{ conname: string }>>`
  SELECT conname::text AS conname FROM pg_constraint WHERE conname = 'User_sessionVersion_positive'
`;
const nullStamp = await prisma.$queryRaw<Array<{ stamp: Date | null; courier: string | null }>>`
  SELECT wp."updatedAt" AS stamp, wp."courierApprovalStatus"::text AS courier
  FROM "WorkerProfile" wp
  WHERE wp."userId" = '1124c55d-61d2-47dd-b416-cdde46221712'
`;
const thirteenth = after.some((row) => row.migration_name === "20261212200000_j51_outbox_delivery");
const fourteenth = after.some((row) => row.migration_name === "20261212220000_j6_session_version");

console.log(
  JSON.stringify({
    applied: true,
    migrationCount: after.length,
    last: after.at(-1)?.migration_name,
    thirteenthPresent: thirteenth,
    fourteenthPresent: fourteenth,
    sessionVersionDefault: col[0]?.column_default ?? null,
    checkConstraint: check[0]?.conname ?? null,
    nullProfile: {
      stamp: nullStamp[0]?.stamp?.toISOString() ?? null,
      courier: nullStamp[0]?.courier ?? null
    }
  })
);

if (!fourteenth || col.length !== 1 || !check.length) {
  await closeLocalTestResources();
  throw new Error("sessionVersion migration verification failed");
}

await closeLocalTestResources();
