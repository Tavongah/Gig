/**
 * Temporary I7 browser scenario fixtures. Credentials go to the OS temp folder.
 * Does not print emails, phones, tokens, or connection strings.
 */
import "./local-regression-guard-autorun.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";

const password = "I7BrowserPass1";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `i7b-${stamp}-${label}@example.com`;
}

async function nullStamp() {
  const rows = await prisma.user.findMany({
    where: {
      roles: { hasEvery: ["CLIENT", "WORKER"] },
      workerProfile: { courierApprovalStatus: null }
    },
    select: {
      id: true,
      defaultRole: true,
      accountStatus: true,
      roles: true,
      workerProfile: {
        select: {
          courierApprovalStatus: true,
          deliveryEligible: true,
          transportMode: true,
          updatedAt: true
        }
      }
    },
    orderBy: { id: "asc" }
  });
  return rows.map((row) => ({
    id: row.id,
    defaultRole: row.defaultRole,
    accountStatus: row.accountStatus,
    roles: [...row.roles].sort(),
    courierApprovalStatus: row.workerProfile?.courierApprovalStatus ?? null,
    deliveryEligible: row.workerProfile?.deliveryEligible ?? null,
    transportMode: row.workerProfile?.transportMode ?? null,
    updatedAt: row.workerProfile?.updatedAt.toISOString() ?? null
  }));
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
if (!category) {
  throw new Error("No service category available for I7 fixtures");
}

const admin = await prisma.user.create({
  data: {
    email: email("admin"),
    fullName: "I7 Browser Admin",
    passwordHash,
    roles: ["ADMIN"],
    defaultRole: "ADMIN",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true
  },
  select: { id: true }
});

const bPending = await prisma.user.create({
  data: {
    email: email("b-pending"),
    fullName: "I7 Browser Pending",
    passwordHash,
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true,
    workerProfile: {
      create: {
        bio: "I7 pending courier",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Local deliveries",
        travelDistanceMiles: 8,
        minJobAmountCents: 5000,
        deliveryEligible: false,
        transportMode: "WALKING",
        courierApprovalStatus: "PENDING",
        governmentIdAcknowledged: true,
        proofOfAddressAcknowledged: true,
        platformRulesAgreed: true,
        backgroundCheckConsent: true,
        serviceCategories: { connect: [{ id: category.id }] }
      }
    }
  },
  select: { id: true }
});

const bEligible = await prisma.user.create({
  data: {
    email: email("b-eligible"),
    fullName: "I7 Browser Eligible",
    passwordHash,
    roles: ["CLIENT", "WORKER"],
    defaultRole: "WORKER",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true,
    workerProfile: {
      create: {
        bio: "I7 eligible courier",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Local deliveries",
        travelDistanceMiles: 10,
        minJobAmountCents: 5000,
        hourlyRateCents: 3500,
        deliveryEligible: true,
        transportMode: "BICYCLE",
        courierApprovalStatus: "APPROVED",
        availabilityStatus: "AVAILABLE",
        currentLatitude: -17.829,
        currentLongitude: 31.052,
        availableBalanceCents: 2400,
        governmentIdAcknowledged: true,
        proofOfAddressAcknowledged: true,
        platformRulesAgreed: true,
        backgroundCheckConsent: true,
        serviceCategories: { connect: [{ id: category.id }] }
      }
    }
  },
  select: { id: true }
});

const gigClient = await prisma.user.create({
  data: {
    email: email("gig-client"),
    fullName: "I7 Browser Gig Client",
    passwordHash,
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true
  },
  select: { id: true }
});

const assignedGig = await prisma.gig.create({
  data: {
    clientId: gigClient.id,
    serviceCategoryId: category.id,
    title: "I7 active delivery",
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
    priceBreakdown: { note: "i7-browser" },
    paymentStatus: "PAYMENT_AUTHORIZED",
    assignedWorkerId: bEligible.id,
    assignments: { create: { workerId: bEligible.id } }
  },
  select: { id: true }
});

const openGig = await prisma.gig.create({
  data: {
    clientId: gigClient.id,
    serviceCategoryId: category.id,
    title: "I7 available delivery",
    description: "Synthetic open DUTS delivery",
    status: "SEARCHING_FOR_WORKER",
    fulfillmentType: "DELIVERY",
    pricingType: "FIXED",
    urgency: "STANDARD",
    size: "SMALL",
    estimatedHours: 1,
    distanceMiles: 2,
    demandMultiplier: 1,
    startsAt: new Date(),
    addressLine1: "8 Open Rd",
    city: "Harare",
    region: "Harare",
    postalCode: "0000",
    country: "ZW",
    latitude: -17.83,
    longitude: 31.05,
    dropoffAddressLine1: "19 Open Drop",
    dropoffCity: "Harare",
    dropoffRegion: "Harare",
    dropoffPostalCode: "0000",
    dropoffCountry: "ZW",
    dropoffLatitude: -17.84,
    dropoffLongitude: 31.07,
    taxCents: 0,
    totalCents: 1600,
    platformFeeCents: 300,
    workerPayoutCents: 1300,
    authorizationBufferCents: 0,
    maximumAuthorizedAmountCents: 1600,
    priceBreakdown: { note: "i7-browser-open" },
    paymentStatus: "PAYMENT_AUTHORIZED"
  },
  select: { id: true }
});

const workerOnly = await prisma.user.create({
  data: {
    email: email("worker-only"),
    fullName: "I7 Browser Worker Only",
    passwordHash,
    roles: ["WORKER"],
    defaultRole: "WORKER",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true,
    workerProfile: {
      create: {
        bio: "I7 worker-only courier",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Existing courier",
        travelDistanceMiles: 10,
        deliveryEligible: true,
        transportMode: "WALKING",
        courierApprovalStatus: "APPROVED",
        governmentIdAcknowledged: true,
        proofOfAddressAcknowledged: true,
        platformRulesAgreed: true,
        backgroundCheckConsent: true,
        serviceCategories: { connect: [{ id: category.id }] }
      }
    }
  },
  select: { id: true }
});

const rejected = await prisma.user.create({
  data: {
    email: email("rejected"),
    fullName: "I7 Browser Rejected",
    passwordHash,
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true,
    workerProfile: {
      create: {
        bio: "I7 rejected courier",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Application",
        deliveryEligible: false,
        transportMode: "BICYCLE",
        courierApprovalStatus: "REJECTED",
        rejectionReason: "Synthetic rejection"
      }
    }
  },
  select: { id: true }
});

const suspended = await prisma.user.create({
  data: {
    email: email("suspended"),
    fullName: "I7 Browser Suspended",
    passwordHash,
    roles: ["CLIENT", "WORKER"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true,
    workerProfile: {
      create: {
        bio: "I7 suspended courier",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Application",
        deliveryEligible: true,
        transportMode: "WALKING",
        courierApprovalStatus: "SUSPENDED"
      }
    }
  },
  select: { id: true }
});

const needsReview = await prisma.user.create({
  data: {
    email: email("needs-review"),
    fullName: "I7 Browser Needs Review",
    passwordHash,
    roles: ["CLIENT", "WORKER"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true,
    workerProfile: {
      create: {
        bio: "I7 null courier",
        city: "Harare",
        serviceArea: "Harare",
        workExperience: "Existing profile",
        deliveryEligible: false
      }
    }
  },
  select: { id: true }
});

const helperOnly = await prisma.user.create({
  data: {
    email: email("helper"),
    fullName: "I7 Browser Helper",
    passwordHash,
    roles: ["CLIENT"],
    defaultRole: "CLIENT",
    accountStatus: "ACTIVE",
    emailVerified: true,
    profileCompleted: true,
    helperProfile: {
      create: { status: "SUSPENDED" }
    }
  },
  select: { id: true }
});

const products = await prisma.product.findMany({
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

const dir = join(tmpdir(), "duts-i7");
mkdirSync(dir, { recursive: true });
const file = join(dir, "browser-fixtures.json");
const payload = {
  password,
  stamp,
  adminId: admin.id,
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
  gigs: { assignedId: assignedGig.id, openId: openGig.id },
  users: {
    admin: { id: admin.id, email: email("admin"), label: "admin" },
    bPending: { id: bPending.id, email: email("b-pending"), label: "b-pending" },
    bEligible: { id: bEligible.id, email: email("b-eligible"), label: "b-eligible" },
    gigClient: { id: gigClient.id, email: email("gig-client"), label: "gig-client" },
    workerOnly: { id: workerOnly.id, email: email("worker-only"), label: "worker-only" },
    rejected: { id: rejected.id, email: email("rejected"), label: "rejected" },
    suspended: { id: suspended.id, email: email("suspended"), label: "suspended" },
    needsReview: { id: needsReview.id, email: email("needs-review"), label: "needs-review" },
    helperOnly: { id: helperOnly.id, email: email("helper"), label: "helper" }
  }
};
writeFileSync(file, JSON.stringify(payload, null, 2), { encoding: "utf8" });

console.log(
  JSON.stringify({
    ok: true,
    fixtureFile: file,
    ids: {
      admin: admin.id,
      bPending: bPending.id,
      bEligible: bEligible.id,
      workerOnly: workerOnly.id,
      rejected: rejected.id,
      suspended: suspended.id,
      needsReview: needsReview.id,
      helperOnly: helperOnly.id,
      assignedGig: assignedGig.id,
      openGig: openGig.id
    },
    productCount: products.length,
    nullProfileCount: beforeNull.length
  })
);

await prisma.$disconnect();
