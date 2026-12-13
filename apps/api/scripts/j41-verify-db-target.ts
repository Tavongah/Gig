/**
 * J4.1: print host/port/database and last migrations only. No credentials.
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
console.log(
  JSON.stringify({
    connection: { host: url.hostname, port: url.port, database: url.pathname.replace(/^\//, "") },
    server: db,
    migrationCount: mig.length,
    last12: mig.slice(-12).map((row) => row.migration_name)
  })
);
await closeLocalTestResources();
