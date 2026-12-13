/**
 * J6: print host/port/database and last migrations only. No credentials.
 */
import "./local-regression-isolate.js";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const db = await prisma.$queryRaw<
  Array<{ database: string; addr: string | null; port: number | null }>
>`SELECT current_database()::text AS database, inet_server_addr()::text AS addr, inet_server_port() AS port`;
const url = new URL(process.env.DATABASE_URL!);
const mig = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations ORDER BY finished_at
`;
const userCols = await prisma.$queryRaw<Array<{ column_name: string; data_type: string; column_default: string | null }>>`
  SELECT column_name::text AS column_name, data_type::text AS data_type, column_default::text AS column_default
  FROM information_schema.columns
  WHERE table_schema = 'public' AND table_name = 'User'
  ORDER BY ordinal_position
`;
const nullStamp = await prisma.$queryRaw<Array<{ id: string; stamp: Date | null; courier: string | null }>>`
  SELECT u.id, wp."updatedAt" AS stamp, wp."courierApprovalStatus"::text AS courier
  FROM "User" u
  LEFT JOIN "WorkerProfile" wp ON wp."userId" = u.id
  WHERE u.id = '1124c55d-61d2-47dd-b416-cdde46221712'
`;
const partialUniques = await prisma.$queryRaw<Array<{ indexname: string }>>`
  SELECT indexname::text
  FROM pg_indexes
  WHERE schemaname = 'public'
    AND indexname IN (
      'BigieOffer_one_confirmed_per_task',
      'BigieSupportReview_one_open_per_task_reason',
      'DeliveryRecovery_one_open_per_gig'
    )
`;
console.log(
  JSON.stringify({
    connection: { host: url.hostname, port: url.port, database: url.pathname.replace(/^\//, "") },
    server: db,
    migrationCount: mig.length,
    migrations: mig.map((row) => row.migration_name),
    last13: mig.slice(-13).map((row) => row.migration_name),
    userHasSessionVersion: userCols.some((c) => c.column_name === "sessionVersion"),
    userColumnCount: userCols.length,
    nullProfile: nullStamp.map((row) => ({
      idPrefix: row.id.slice(0, 8),
      stamp: row.stamp?.toISOString() ?? null,
      courier: row.courier
    })),
    partialUniques: partialUniques.map((r) => r.indexname)
  })
);
await closeLocalTestResources();
