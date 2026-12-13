/**
 * J1.2: print host/port/database and applied migration names only.
 * Does not print credentials. Does not write.
 */
import "./local-regression-isolate.js";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const db = await prisma.$queryRaw<
  Array<{ database: string; addr: string | null; port: number | null }>
>`SELECT current_database()::text AS database, inet_server_addr()::text AS addr, inet_server_port() AS port`;
const mig = await prisma.$queryRaw<Array<{ migration_name: string }>>`
  SELECT migration_name FROM _prisma_migrations ORDER BY finished_at
`;
const idx = await prisma.$queryRaw<Array<{ indexname: string }>>`
  SELECT indexname::text AS indexname FROM pg_indexes
  WHERE indexname IN (
    'BigieOffer_one_confirmed_per_task',
    'BigieSupportReview_one_open_per_task_reason',
    'DeliveryRecovery_one_open_per_gig'
  )
  ORDER BY indexname
`;
const tables = await prisma.$queryRaw<Array<{ tablename: string }>>`
  SELECT tablename::text AS tablename FROM pg_tables
  WHERE schemaname = 'public'
    AND tablename IN ('ShoppingCart', 'ShoppingCartItem', 'CartClaimReceipt', 'ShoppingCartOperation')
  ORDER BY tablename
`;
const stamp = await prisma.workerProfile.findUnique({
  where: { userId: "1124c55d-61d2-47dd-b416-cdde46221712" },
  select: { courierApprovalStatus: true, updatedAt: true }
});

console.log(
  JSON.stringify({
    db,
    migrationCount: mig.length,
    last12: mig.slice(-12).map((row) => row.migration_name),
    indexes: idx.map((row) => row.indexname),
    cartTables: tables.map((row) => row.tablename),
    nullProfileStamp: stamp
      ? {
          courierApprovalStatus: stamp.courierApprovalStatus,
          updatedAt: stamp.updatedAt.toISOString()
        }
      : null
  })
);

await closeLocalTestResources();
