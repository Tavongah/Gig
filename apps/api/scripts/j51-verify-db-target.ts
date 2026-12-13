/**
 * J5.1: print host/port/database and last migrations only. No credentials.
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
const duplicateKeys = await prisma.$queryRaw<Array<{ k: string; c: bigint }>>`
  SELECT payload->>'idempotencyKey' AS k, COUNT(*)::bigint AS c
  FROM "Notification"
  WHERE payload->>'idempotencyKey' IS NOT NULL AND payload->>'idempotencyKey' <> ''
  GROUP BY 1
  HAVING COUNT(*) > 1
`;
const vehicleFks = await prisma.$queryRaw<Array<{ conname: string; confdeltype: string }>>`
  SELECT c.conname::text AS conname, c.confdeltype::text AS confdeltype
  FROM pg_constraint c
  JOIN pg_class t ON t.oid = c.conrelid
  WHERE c.contype = 'f'
    AND t.relname IN ('BigieTask', 'BigieOffer')
    AND c.conname::text IN ('BigieTask_acceptedVehicleId_fkey', 'BigieOffer_selectedVehicleId_fkey')
`;
console.log(
  JSON.stringify({
    connection: { host: url.hostname, port: url.port, database: url.pathname.replace(/^\//, "") },
    server: db,
    migrationCount: mig.length,
    migrations: mig.map((row) => row.migration_name),
    last12: mig.slice(-12).map((row) => row.migration_name),
    duplicateIdempotencyKeys: duplicateKeys.length,
    vehicleFkDelete: vehicleFks
  })
);
await closeLocalTestResources();
