/**
 * Temporary I8.11 Browser fixtures. Credentials go to the OS temp folder.
 * Does not print emails, phones, tokens, or connection strings.
 */
import "./local-regression-isolate.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "I8BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `i81b-${stamp}-${label}@example.com`;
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

const beforeNull = await nullStamp();
const category =
  (await prisma.serviceCategory.findFirst({
    where: { slug: "parcel-delivery", isActive: true },
    select: { id: true }
  })) ??
  (await prisma.serviceCategory.findFirst({
    where: { isActive: true },
    select: { id: true }
  }));
if (!category) throw new Error("No service category available for I8 fixtures");

const admin = await prisma.user.create({
  data: {
    email: email("admin"),
    fullName: "I81 Browser Admin",
    passwordHash,
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true
  },
  select: { id: true }
});

async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
  return prisma.user.create({ data: { ...data, email: email(label), passwordHash, emailVerified: true, profileCompleted: true }, select: { id: true } });
}

const pending = await person("pending", {
  fullName: "I81 Browser Pending",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "I8 pending",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      deliveryEligible: false,
      transportMode: "WALKING",
      courierApprovalStatus: "PENDING"
    }
  }
});

const eligible = await person("eligible", {
  fullName: "I81 Browser Eligible",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "I8 eligible",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      travelDistanceMiles: 10,
      deliveryEligible: true,
      transportMode: "BICYCLE",
      courierApprovalStatus: "APPROVED",
      availabilityStatus: "AVAILABLE",
      currentLatitude: -17.829,
      currentLongitude: 31.052,
      serviceCategories: { connect: [{ id: category.id }] }
    }
  }
});

const ineligible = await person("ineligible", {
  fullName: "I81 Browser Ineligible",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "I8 approved ineligible",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Local deliveries",
      deliveryEligible: false,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED"
    }
  }
});

const gigClient = await person("gig-client", {
  fullName: "I81 Browser Gig Client",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const assignedGig = await prisma.gig.create({
  data: {
    clientId: gigClient.id,
    serviceCategoryId: category.id,
    title: "I8 active delivery",
    description: "Synthetic assigned DUTS delivery",
    status: "WORKER_ASSIGNED",
    fulfillmentType: "DELIVERY",
    pricingType: "FIXED",
    urgency: "STANDARD",
    size: "SMALL",
    estimatedHours: 1,
    distanceMiles: 3,
    demandMultiplier: 1,
    startsAt: new Date(),
    addressLine1: "12 Pickup Rd",
    city: "Harare",
    region: "Harare",
    postalCode: "0000",
    country: "ZW",
    latitude: -17.829,
    longitude: 31.052,
    dropoffAddressLine1: "44 Dropoff Ave",
    dropoffCity: "Harare",
    dropoffRegion: "Harare",
    dropoffPostalCode: "0000",
    dropoffCountry: "ZW",
    dropoffLatitude: -17.835,
    dropoffLongitude: 31.06,
    taxCents: 0,
    totalCents: 1800,
    platformFeeCents: 300,
    workerPayoutCents: 1500,
    authorizationBufferCents: 0,
    maximumAuthorizedAmountCents: 1800,
    priceBreakdown: { note: "i81-browser" },
    paymentStatus: "PAYMENT_AUTHORIZED",
    assignedWorkerId: eligible.id,
    assignments: { create: { workerId: eligible.id } }
  },
  select: { id: true }
});

const workerOnly = await person("worker-only", {
  fullName: "I81 Browser Worker Only",
  roles: ["WORKER"],
  defaultRole: "WORKER",
  accountStatus: "APPROVED",
  workerProfile: {
    create: {
      bio: "I8 worker-only",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Existing courier",
      travelDistanceMiles: 10,
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED",
      serviceCategories: { connect: [{ id: category.id }] }
    }
  }
});

const courierSuspended = await person("courier-suspend", {
  fullName: "I81 Browser Courier Suspend",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  workerProfile: {
    create: {
      bio: "I8 courier suspend",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Courier",
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "SUSPENDED"
    }
  }
});

const globalSuspended = await person("global-suspend", {
  fullName: "I81 Browser Global Suspend",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "SUSPENDED",
  workerProfile: {
    create: {
      bio: "I8 global",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Courier",
      deliveryEligible: true,
      transportMode: "WALKING",
      courierApprovalStatus: "APPROVED"
    }
  }
});

const customer = await person("customer", {
  fullName: "I81 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});

const provider = await person("provider", {
  fullName: "I81 Browser Provider",
  roles: ["CLIENT", "WORKER"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } },
  workerProfile: {
    create: {
      bio: "I8 provider courier",
      city: "Harare",
      serviceArea: "Harare",
      workExperience: "Helper and courier",
      deliveryEligible: true,
      transportMode: "BICYCLE",
      courierApprovalStatus: "APPROVED"
    }
  }
});

await prisma.bigieTransportProfile.createMany({
  data: [
    { userId: provider.id, helperProfileId: (await prisma.helperProfile.findUniqueOrThrow({ where: { userId: provider.id } })).id, method: "WALKER", status: "APPROVED" },
    { userId: provider.id, helperProfileId: (await prisma.helperProfile.findUniqueOrThrow({ where: { userId: provider.id } })).id, method: "MOTORBIKE", status: "APPROVED" }
  ]
});

const sourdough = await prisma.product.findFirst({
  where: { available: true, archived: false, name: { contains: "Sourdough", mode: "insensitive" } },
  select: {
    id: true,
    name: true,
    imageUrl: true,
    priceCents: true,
    merchantId: true,
    catalogProductId: true,
    merchant: { select: { name: true } }
  }
});
const products = sourdough
  ? [sourdough]
  : await prisma.product.findMany({
  where: { available: true, archived: false },
  take: 2,
  select: {
    id: true,
    name: true,
    imageUrl: true,
    priceCents: true,
    merchantId: true,
    catalogProductId: true,
    merchant: { select: { name: true } }
  }
});

const afterNull = await nullStamp();
if (JSON.stringify(afterNull) !== JSON.stringify(beforeNull)) {
  throw new Error("I81 Browser fixtures changed a real null courier profile");
}

const dir = join(tmpdir(), "duts-i81");
mkdirSync(dir, { recursive: true });
mkdirSync(join(dir, "screenshots"), { recursive: true });
const file = join(dir, "browser-fixtures.json");
const payload = {
  password,
  stamp,
  beforeNull,
  categoryId: category.id,
  products: products.map((row) => ({
    productId: row.id,
    catalogProductId: row.catalogProductId,
    name: row.name,
    imageUrl: row.imageUrl,
    unitPriceCents: row.priceCents,
    merchantId: row.merchantId,
    merchantName: row.merchant.name
  })),
  gigs: { assignedId: assignedGig.id },
  users: {
    admin: { id: admin.id, email: email("admin"), label: "admin" },
    pending: { id: pending.id, email: email("pending"), label: "pending" },
    eligible: { id: eligible.id, email: email("eligible"), label: "eligible" },
    ineligible: { id: ineligible.id, email: email("ineligible"), label: "ineligible" },
    gigClient: { id: gigClient.id, email: email("gig-client"), label: "gig-client" },
    workerOnly: { id: workerOnly.id, email: email("worker-only"), label: "worker-only" },
    courierSuspended: { id: courierSuspended.id, email: email("courier-suspend"), label: "courier-suspend" },
    globalSuspended: { id: globalSuspended.id, email: email("global-suspend"), label: "global-suspend" },
    customer: { id: customer.id, email: email("customer"), label: "customer" },
    provider: { id: provider.id, email: email("provider"), label: "provider" }
  }
};
writeFileSync(file, JSON.stringify(payload, null, 2), { encoding: "utf8" });
console.log(
  JSON.stringify({
    ok: true,
    fixtureFile: file,
    ids: {
      admin: admin.id,
      pending: pending.id,
      eligible: eligible.id,
      ineligible: ineligible.id,
      workerOnly: workerOnly.id,
      assignedGig: assignedGig.id,
      productCount: products.length
    },
    nullUnchanged: true
  })
);
await prisma.$disconnect();

