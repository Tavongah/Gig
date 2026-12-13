/**
 * Temporary J1.1 browser fixtures. Credentials go to the OS temp folder.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Providers: A WALKER, B WALKER, C CAR only.
 * Customer is expected to select Walker + small + light in the browser.
 */
import "./local-regression-isolate.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import { GigStatus } from "@prisma/client";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "J11BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `j11b-${stamp}-${label}@example.com`;
}

async function nullStamp() {
  const rows = await prisma.workerProfile.findMany({
    where: { courierApprovalStatus: null },
    select: { userId: true, updatedAt: true, deliveryEligible: true }
  });
  return rows
    .map((row) => `${row.userId}:${row.updatedAt.toISOString()}:${row.deliveryEligible}`)
    .sort();
}

const PROTECTED_NULL = "1124c55d-61d2-47dd-b416-cdde46221712";
const beforeProtected = await prisma.workerProfile.findUnique({
  where: { userId: PROTECTED_NULL },
  select: { courierApprovalStatus: true, updatedAt: true }
});
const beforeNull = await nullStamp();
const category =
  (await prisma.serviceCategory.findFirst({
    where: { slug: "parcel-delivery", isActive: true },
    select: { id: true }
  })) ??
  (await prisma.serviceCategory.findFirst({ where: { isActive: true }, select: { id: true } }));
if (!category) throw new Error("No service category available for J1.1 fixtures");

async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
  return prisma.user.create({
    data: { ...data, email: email(label), passwordHash, emailVerified: true, profileCompleted: true },
    select: { id: true }
  });
}

const admin = await person("admin", {
  fullName: "J11 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});

const customer = await person("customer", {
  fullName: "J11 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const guestShopper = await person("guest-shopper", {
  fullName: "J11 Guest Shopper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

async function helper(label: string, methods: Array<"WALKER" | "MOTORBIKE" | "CAR">) {
  const row = await person(label, {
    fullName: `J11 Browser ${label}`,
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    helperProfile: { create: { status: "APPROVED" } }
  });
  const profile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: row.id } });
  await prisma.bigieTransportProfile.createMany({
    data: methods.map((method) => ({
      userId: row.id,
      helperProfileId: profile.id,
      method,
      status: "APPROVED"
    }))
  });
  return { ...row, helperProfileId: profile.id };
}

const providerA = await helper("provider-a", ["WALKER"]);
const providerB = await helper("provider-b", ["WALKER"]);
const providerC = await helper("provider-c", ["CAR"]);

const courierShopper = await person("courier-shopper", {
  fullName: "J11 Courier Shopper",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "J11 courier shopper",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED"
    }
  }
});

const helperShopper = await helper("helper-shopper", ["WALKER", "MOTORBIKE"]);
await prisma.workerProfile.create({
  data: {
    userId: helperShopper.id,
    bio: "J11 helper also courier",
    city: "Harare",
    serviceArea: "Harare",
    workExperience: "Local deliveries",
    deliveryEligible: true,
    transportMode: "WALKING",
    courierApprovalStatus: "APPROVED"
  }
});
await prisma.user.update({
  where: { id: helperShopper.id },
  data: { roles: ["CLIENT", "WORKER"] }
});

const methodHelper = await helper("method-helper", ["WALKER", "MOTORBIKE"]);

const globalUser = await person("global-user", {
  fullName: "J11 Global User",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "J11 global",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Courier",
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED"
    }
  },
  helperProfile: { create: { status: "APPROVED" } }
});
const globalHelper = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: globalUser.id } });
await prisma.bigieTransportProfile.create({
  data: {
    userId: globalUser.id,
    helperProfileId: globalHelper.id,
    method: "WALKER",
    status: "APPROVED"
  }
});

const recoveryClient = await person("recovery-client", {
  fullName: "J11 Recovery Client",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const recoveryCourier = await person("recovery-courier", {
  fullName: "J11 Recovery Courier",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "J11 recovery pre",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED"
    }
  }
});

const postCourier = await person("post-courier", {
  fullName: "J11 Post Courier",
  roles: ["WORKER"],
  defaultRole: "WORKER",
  accountStatus: "APPROVED",
  workerProfile: {
    create: {
      bio: "J11 recovery post",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      deliveryEligible: true,
      transportMode: "BICYCLE",
      courierApprovalStatus: "APPROVED"
    }
  }
});

const outsider = await person("outsider", {
  fullName: "J11 Outsider Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

async function gig(input: { clientId: string; workerId: string; status: GigStatus }) {
  const id = crypto.randomUUID();
  const row = await prisma.gig.create({
    data: {
      id,
      clientId: input.clientId,
      serviceCategoryId: category.id,
      title: "J11 browser delivery",
      description: "Synthetic",
      status: input.status,
      fulfillmentType: "DELIVERY",
      assignedWorkerId: input.workerId,
      urgency: "STANDARD",
      size: "SMALL",
      estimatedHours: 1,
      distanceMiles: 1,
      startsAt: new Date(),
      addressLine1: "Fixture",
      city: "Harare",
      region: "Harare",
      postalCode: "0000",
      latitude: -17.8292,
      longitude: 31.0522,
      totalCents: 1000,
      platformFeeCents: 200,
      workerPayoutCents: 800,
      priceBreakdown: { totalCents: 1000 }
    }
  });
  await prisma.gigAssignment.create({ data: { gigId: row.id, workerId: input.workerId } });
  return row;
}

const preGig = await gig({
  clientId: recoveryClient.id,
  workerId: recoveryCourier.id,
  status: GigStatus.WORKER_ASSIGNED
});
const postGig = await gig({
  clientId: recoveryClient.id,
  workerId: postCourier.id,
  status: GigStatus.PACKAGE_COLLECTED
});
const courierShopperGig = await gig({
  clientId: recoveryClient.id,
  workerId: courierShopper.id,
  status: GigStatus.WORKER_ASSIGNED
});

const { suspendWorker } = await import("../src/modules/admin/worker-approval.service.js");
await suspendWorker(recoveryCourier.id, admin.id, "j11-browser-pre");
await suspendWorker(postCourier.id, admin.id, "j11-browser-post");

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("J1.1 browser fixtures changed a real null courier profile");
}
const afterProtected = await prisma.workerProfile.findUnique({
  where: { userId: PROTECTED_NULL },
  select: { courierApprovalStatus: true, updatedAt: true }
});
if (
  beforeProtected &&
  afterProtected &&
  (beforeProtected.courierApprovalStatus !== afterProtected.courierApprovalStatus ||
    beforeProtected.updatedAt.toISOString() !== afterProtected.updatedAt.toISOString())
) {
  throw new Error("J1.1 browser fixtures changed the protected null courier profile");
}

const dir = join(tmpdir(), "duts-j11");
mkdirSync(dir, { recursive: true });
mkdirSync(join(dir, "screenshots"), { recursive: true });
const file = join(dir, "browser-fixtures.json");
const users = {
  admin: { id: admin.id, email: email("admin"), label: "admin" },
  customer: { id: customer.id, email: email("customer"), label: "customer" },
  guestShopper: { id: guestShopper.id, email: email("guest-shopper"), label: "guest-shopper" },
  providerA: { id: providerA.id, email: email("provider-a"), label: "provider-a", helperProfileId: providerA.helperProfileId },
  providerB: { id: providerB.id, email: email("provider-b"), label: "provider-b", helperProfileId: providerB.helperProfileId },
  providerC: { id: providerC.id, email: email("provider-c"), label: "provider-c", helperProfileId: providerC.helperProfileId },
  courierShopper: { id: courierShopper.id, email: email("courier-shopper"), label: "courier-shopper" },
  helperShopper: { id: helperShopper.id, email: email("helper-shopper"), label: "helper-shopper", helperProfileId: helperShopper.helperProfileId },
  methodHelper: { id: methodHelper.id, email: email("method-helper"), label: "method-helper", helperProfileId: methodHelper.helperProfileId },
  globalUser: { id: globalUser.id, email: email("global-user"), label: "global-user", helperProfileId: globalHelper.id },
  recoveryClient: { id: recoveryClient.id, email: email("recovery-client"), label: "recovery-client" },
  recoveryCourier: { id: recoveryCourier.id, email: email("recovery-courier"), label: "recovery-courier" },
  postCourier: { id: postCourier.id, email: email("post-courier"), label: "post-courier" },
  outsider: { id: outsider.id, email: email("outsider"), label: "outsider" }
};

writeFileSync(
  file,
  JSON.stringify(
    {
      password,
      stamp,
      expectedCustomerTransport: "WALKER",
      expectedPackage: { itemCategory: "PACKAGE", parcelSize: "SMALL", weightBand: "LIGHT" },
      providers: {
        A: { method: "WALKER", qualifies: true },
        B: { method: "WALKER", qualifies: true },
        C: { method: "CAR", qualifies: false }
      },
      beforeNull,
      protectedNull: {
        userId: PROTECTED_NULL,
        updatedAt: beforeProtected?.updatedAt.toISOString() ?? null,
        courierApprovalStatus: beforeProtected?.courierApprovalStatus ?? null
      },
      gigs: { preId: preGig.id, postId: postGig.id, courierShopperGigId: courierShopperGig.id },
      users
    },
    null,
    2
  ),
  { encoding: "utf8" }
);

const pilotIds = [
  customer.id,
  guestShopper.id,
  providerA.id,
  providerB.id,
  providerC.id,
  helperShopper.id,
  methodHelper.id,
  globalUser.id
];

console.log(
  JSON.stringify({
    ok: true,
    fixtureFile: file,
    ids: {
      admin: admin.id,
      customer: customer.id,
      providerA: providerA.id,
      providerB: providerB.id,
      providerC: providerC.id,
      preGig: preGig.id,
      postGig: postGig.id
    },
    pilotUserIdCount: pilotIds.length,
    nullUnchanged: true
  })
);
await prisma.$disconnect();
