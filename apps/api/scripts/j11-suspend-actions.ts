/**
 * J1.1 in-process suspend actions. Avoids HTTP login rate limits.
 * Does not print emails, phones, or tokens.
 */
import "./local-regression-isolate.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";
import { suspendAccountGlobally, suspendWorker } from "../src/modules/admin/worker-approval.service.js";
import { suspendHelper } from "../src/modules/bigie/helper.service.js";
import { suspendTransport } from "../src/modules/bigie/transport.service.js";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-j11", "browser-fixtures.json"), "utf8")) as {
  users: Record<string, { id: string; helperProfileId?: string }>;
  gigs: { courierShopperGigId: string; preId: string; postId: string };
};

const phase = process.env.J11_SUSPEND_PHASE ?? "courier";
const adminId = fixtures.users.admin.id;

if (phase === "courier") {
  await suspendWorker(fixtures.users.courierShopper.id, adminId, "j11-courier-suspend-a");
  const recoveries = await prisma.deliveryRecovery.findMany({
    where: { gigId: fixtures.gigs.courierShopperGigId },
    select: { id: true, reason: true, status: true }
  });
  const profile = await prisma.workerProfile.findUnique({
    where: { userId: fixtures.users.courierShopper.id },
    select: { courierApprovalStatus: true }
  });
  const account = await prisma.user.findUnique({
    where: { id: fixtures.users.courierShopper.id },
    select: { accountStatus: true }
  });
  console.log(
    JSON.stringify({
      phase,
      courierApprovalStatus: profile?.courierApprovalStatus,
      accountStatus: account?.accountStatus,
      recoveryCount: recoveries.length,
      recoveryReasons: recoveries.map((row) => row.reason)
    })
  );
} else if (phase === "method") {
  const walker = await prisma.bigieTransportProfile.findFirst({
    where: { userId: fixtures.users.methodHelper.id, method: "WALKER" },
    select: { id: true, status: true }
  });
  if (!walker) throw new Error("methodHelper WALKER profile missing");
  await suspendTransport(walker.id, adminId, "j11-method-suspend");
  const methods = await prisma.bigieTransportProfile.findMany({
    where: { userId: fixtures.users.methodHelper.id },
    select: { method: true, status: true }
  });
  console.log(JSON.stringify({ phase, methods }));
} else if (phase === "helper") {
  const helperId = fixtures.users.helperShopper.helperProfileId;
  if (!helperId) throw new Error("helperShopper helperProfileId missing");
  await suspendHelper(helperId, adminId, "j11-helper-suspend");
  const reviews = await prisma.bigieSupportReview.findMany({
    where: { helperId },
    select: { reason: true, status: true }
  });
  console.log(JSON.stringify({ phase, reviewCount: reviews.length, reasons: reviews.map((row) => row.reason) }));
} else if (phase === "global") {
  await suspendAccountGlobally(fixtures.users.globalUser.id, adminId, "j11 global suspension");
  const account = await prisma.user.findUnique({
    where: { id: fixtures.users.globalUser.id },
    select: { accountStatus: true }
  });
  const courier = await prisma.workerProfile.findUnique({
    where: { userId: fixtures.users.globalUser.id },
    select: { courierApprovalStatus: true }
  });
  console.log(JSON.stringify({ phase, accountStatus: account?.accountStatus, courierApprovalStatus: courier?.courierApprovalStatus }));
} else {
  throw new Error(`unknown phase ${phase}`);
}

await prisma.$disconnect();
