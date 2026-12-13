/**
 * Temporary J2 browser fixtures. Credentials go to the OS temp folder.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Walker tasks are paired with Walker methods. Motorbike suspension uses Motorbike tasks.
 */
import "./local-regression-isolate.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "J2BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `j2b-${stamp}-${label}@example.com`;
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

async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
  return prisma.user.create({
    data: { ...data, email: email(label), passwordHash, emailVerified: true, profileCompleted: true },
    select: { id: true }
  });
}

const admin = await person("admin", {
  fullName: "J2 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});
const customer = await person("customer", {
  fullName: "J2 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});
const pendingHelper = await person("pending-helper", {
  fullName: "J2 Pending Applicant",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "PENDING" } }
});
const approvedHelper = await person("approved-helper", {
  fullName: "J2 Approved Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});
const rejectedHelper = await person("rejected-helper", {
  fullName: "J2 Rejected Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "REJECTED" } }
});
const suspendedHelper = await person("suspended-helper", {
  fullName: "J2 Suspended Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "SUSPENDED" } }
});
const multiHelper = await person("multi-helper", {
  fullName: "J2 Multi Method Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});
const courier = await person("courier", {
  fullName: "J2 Browser Courier",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "J2 courier",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED"
    }
  }
});

const pendingProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: pendingHelper.id } });
const approvedProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: approvedHelper.id } });
const multiProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: multiHelper.id } });
const suspendedProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: suspendedHelper.id } });

const pendingWalker = await prisma.bigieTransportProfile.create({
  data: {
    userId: approvedHelper.id,
    helperProfileId: approvedProfile.id,
    method: "WALKER",
    status: "PENDING"
  }
});
const multiWalker = await prisma.bigieTransportProfile.create({
  data: {
    userId: multiHelper.id,
    helperProfileId: multiProfile.id,
    method: "WALKER",
    status: "APPROVED"
  }
});
const multiBike = await prisma.bigieTransportProfile.create({
  data: {
    userId: multiHelper.id,
    helperProfileId: multiProfile.id,
    method: "MOTORBIKE",
    status: "APPROVED"
  }
});
await prisma.bigieTransportProfile.create({
  data: {
    userId: suspendedHelper.id,
    helperProfileId: suspendedProfile.id,
    method: "WALKER",
    status: "APPROVED"
  }
});

async function seedTask(
  key: string,
  status: "IN_PROGRESS" | "AWAITING_CUSTOMER_CONFIRMATION",
  helperId: string,
  method: "WALKER" | "MOTORBIKE",
  amount: number
) {
  const task = await prisma.bigieTask.create({
    data: {
      customerId: customer.id,
      idempotencyKey: `j2b-${stamp}-${key}`,
      status,
      category: "ERRAND",
      description: "J2 browser task",
      publicDescription: "Collect a sealed parcel",
      confirmedPriceCents: amount,
      confirmedAt: new Date(),
      acceptedHelperId: helperId,
      acceptedTransportMethod: method,
      startedAt: new Date(),
      helperFinishedAt: status === "AWAITING_CUSTOMER_CONFIRMATION" ? new Date() : null
    }
  });
  const offer = await prisma.bigieOffer.create({
    data: {
      taskId: task.id,
      helperId,
      amountCents: amount,
      currency: "usd",
      status: "CONFIRMED",
      transportMethod: method,
      kind: "MATCH",
      revision: 1
    }
  });
  await prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offer.id } });
  return task;
}

const activeTask = await seedTask("active", "IN_PROGRESS", multiHelper.id, "WALKER", 2400);
const disagreeTask = await seedTask("disagree", "AWAITING_CUSTOMER_CONFIRMATION", multiHelper.id, "WALKER", 2600);
const cancelTask = await seedTask("cancel", "IN_PROGRESS", multiHelper.id, "WALKER", 2200);
const providerTask = await seedTask("provider", "IN_PROGRESS", suspendedHelper.id, "WALKER", 1800);
const transportTask = await seedTask("transport", "IN_PROGRESS", multiHelper.id, "MOTORBIKE", 1900);

const disagreeReview = await prisma.bigieSupportReview.create({
  data: { taskId: disagreeTask.id, reason: "COMPLETION_DISAGREEMENT", status: "OPEN", openedByUserId: customer.id }
});
const cancelReview = await prisma.bigieSupportReview.create({
  data: { taskId: cancelTask.id, reason: "CANCEL_AFTER_START", status: "OPEN", openedByUserId: customer.id }
});
const providerReview = await prisma.bigieSupportReview.create({
  data: { taskId: providerTask.id, reason: "PROVIDER_SUSPENDED", status: "OPEN" }
});
const transportReview = await prisma.bigieSupportReview.create({
  data: { taskId: transportTask.id, reason: "TRANSPORT_SUSPENDED", status: "OPEN" }
});

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("J2 browser fixtures changed a real null courier profile");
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
  throw new Error("J2 browser fixtures changed the protected null courier profile");
}

const dir = join(tmpdir(), "duts-j2");
mkdirSync(dir, { recursive: true });
mkdirSync(join(dir, "screenshots"), { recursive: true });
const file = join(dir, "browser-fixtures.json");
writeFileSync(
  file,
  JSON.stringify(
    {
      password,
      stamp,
      users: {
        admin: { id: admin.id, email: email("admin"), label: "admin" },
        customer: { id: customer.id, email: email("customer"), label: "customer" },
        pendingHelper: {
          id: pendingHelper.id,
          email: email("pending-helper"),
          helperProfileId: pendingProfile.id
        },
        approvedHelper: {
          id: approvedHelper.id,
          helperProfileId: approvedProfile.id
        },
        rejectedHelper: { id: rejectedHelper.id },
        suspendedHelper: { id: suspendedHelper.id, helperProfileId: suspendedProfile.id },
        multiHelper: { id: multiHelper.id, helperProfileId: multiProfile.id },
        courier: { id: courier.id, email: email("courier") }
      },
      transports: {
        pendingWalker: { id: pendingWalker.id, method: "WALKER" },
        multiWalker: { id: multiWalker.id, method: "WALKER" },
        multiBike: { id: multiBike.id, method: "MOTORBIKE" }
      },
      tasks: {
        active: { id: activeTask.id, method: "WALKER" },
        disagree: { id: disagreeTask.id, method: "WALKER" },
        cancel: { id: cancelTask.id, method: "WALKER" },
        provider: { id: providerTask.id, method: "WALKER" },
        transport: { id: transportTask.id, method: "MOTORBIKE" }
      },
      reviews: {
        disagree: { id: disagreeReview.id, reason: "COMPLETION_DISAGREEMENT" },
        cancel: { id: cancelReview.id, reason: "CANCEL_AFTER_START" },
        provider: { id: providerReview.id, reason: "PROVIDER_SUSPENDED" },
        transport: { id: transportReview.id, reason: "TRANSPORT_SUSPENDED" }
      }
    },
    null,
    2
  )
);

console.log(
  JSON.stringify({
    ok: true,
    file,
    pendingHelperId: pendingProfile.id,
    pendingWalkerId: pendingWalker.id,
    multiBikeId: multiBike.id,
    cancelReviewId: cancelReview.id,
    disagreeReviewId: disagreeReview.id,
    activeTaskId: activeTask.id
  })
);
await prisma.$disconnect();
