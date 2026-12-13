/**
 * Courier-only suspend of the J1.3 courier shopper. Does not print emails.
 */
import "./local-regression-isolate.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prisma } from "../src/config/prisma.js";
import { suspendWorker } from "../src/modules/admin/worker-approval.service.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-j13", "browser-fixtures.json"), "utf8")) as {
  users: Record<string, { id: string }>;
};

const admin = await prisma.user.create({
  data: {
    email: `j13b-suspend-admin-${Date.now()}@example.test`,
    fullName: "J13 Suspend Admin",
    passwordHash: "x",
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true
  },
  select: { id: true }
});

const courierId = fixtures.users.courierShopper.id;
await suspendWorker(courierId, admin.id, "j13-courier-only-suspend");
const profile = await prisma.workerProfile.findUnique({
  where: { userId: courierId },
  select: { courierApprovalStatus: true }
});
const account = await prisma.user.findUnique({
  where: { id: courierId },
  select: { accountStatus: true, roles: true }
});
const cart = await prisma.shoppingCart.findUnique({
  where: { userId: courierId },
  include: { items: true }
});
await prisma.user.delete({ where: { id: admin.id } }).catch(() => undefined);

console.log(
  JSON.stringify({
    courierApprovalStatus: profile?.courierApprovalStatus,
    accountStatus: account?.accountStatus,
    roles: account?.roles,
    cartItems: cart?.items.length ?? 0
  })
);
await closeLocalTestResources();
