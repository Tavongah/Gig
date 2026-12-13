/**
 * Temporary J1 browser fixtures. Credentials go to the OS temp folder.
 * Does not print emails, phones, tokens, or connection strings.
 */
import "./local-regression-isolate.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import crypto from "node:crypto";
import { GigStatus } from "@prisma/client";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "J1BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `j1b-${stamp}-${label}@example.com`;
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
if (!category) throw new Error("No service category available for J1 fixtures");

async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
  return prisma.user.create({
    data: { ...data, email: email(label), passwordHash, emailVerified: true, profileCompleted: true },
    select: { id: true }
  });
}

const admin = await person("admin", {
  fullName: "J1 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});

const client = await person("client", {
  fullName: "J1 Browser Client",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const courier = await person("courier", {
  fullName: "J1 Browser Courier",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "J1 courier",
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
  fullName: "J1 Browser Post Courier",
  roles: ["WORKER"],
  defaultRole: "WORKER",
  accountStatus: "APPROVED",
  workerProfile: {
    create: {
      bio: "J1 post",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      deliveryEligible: true,
      transportMode: "BICYCLE",
      courierApprovalStatus: "APPROVED"
    }
  }
});

const workerOnly = await person("worker-only", {
  fullName: "J1 Browser Worker Only",
  roles: ["WORKER"],
  defaultRole: "WORKER",
  accountStatus: "APPROVED",
  workerProfile: {
    create: {
      bio: "J1 worker only",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Courier",
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED"
    }
  }
});

async function gig(input: { clientId: string; workerId: string; status: GigStatus }) {
  const id = crypto.randomUUID();
  const row = await prisma.gig.create({
    data: {
      id,
      clientId: input.clientId,
      serviceCategoryId: category.id,
      title: "J1 browser delivery",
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

const preGig = await gig({ clientId: client.id, workerId: courier.id, status: GigStatus.WORKER_ASSIGNED });
const postGig = await gig({
  clientId: client.id,
  workerId: postCourier.id,
  status: GigStatus.PACKAGE_COLLECTED
});

const { suspendWorker } = await import("../src/modules/admin/worker-approval.service.js");
await suspendWorker(courier.id, admin.id, "j1-browser-pre");
await suspendWorker(postCourier.id, admin.id, "j1-browser-post");

const customer = await person("customer", {
  fullName: "J1 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

async function helper(label: string, methods: Array<"WALKER" | "MOTORBIKE" | "CAR">) {
  const row = await person(label, {
    fullName: `J1 Browser ${label}`,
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
  return row;
}

const matchHelper = await helper("match", ["WALKER", "MOTORBIKE"]);
const counterHelper = await helper("counter", ["WALKER", "MOTORBIKE"]);
const carHelper = await helper("car", ["CAR"]);

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("J1 browser fixtures changed a real null courier profile");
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
  throw new Error("J1 browser fixtures changed the protected null courier profile");
}

const dir = join(tmpdir(), "duts-j1");
mkdirSync(dir, { recursive: true });
mkdirSync(join(dir, "screenshots"), { recursive: true });
const file = join(dir, "browser-fixtures.json");
writeFileSync(
  file,
  JSON.stringify(
    {
      password,
      stamp,
      beforeNull,
      protectedNull: {
        userId: PROTECTED_NULL,
        updatedAt: beforeProtected?.updatedAt.toISOString() ?? null,
        courierApprovalStatus: beforeProtected?.courierApprovalStatus ?? null
      },
      gigs: { preId: preGig.id, postId: postGig.id },
      users: {
        admin: { id: admin.id, email: email("admin"), label: "admin" },
        client: { id: client.id, email: email("client"), label: "client" },
        courier: { id: courier.id, email: email("courier"), label: "courier" },
        postCourier: { id: postCourier.id, email: email("post-courier"), label: "post-courier" },
        workerOnly: { id: workerOnly.id, email: email("worker-only"), label: "worker-only" },
        customer: { id: customer.id, email: email("customer"), label: "customer" },
        matchHelper: { id: matchHelper.id, email: email("match"), label: "match" },
        counterHelper: { id: counterHelper.id, email: email("counter"), label: "counter" },
        carHelper: { id: carHelper.id, email: email("car"), label: "car" }
      }
    },
    null,
    2
  ),
  { encoding: "utf8" }
);
console.log(
  JSON.stringify({
    ok: true,
    fixtureFile: file,
    ids: {
      admin: admin.id,
      workerOnly: workerOnly.id,
      preGig: preGig.id,
      postGig: postGig.id
    },
    nullUnchanged: true
  })
);
await prisma.$disconnect();
