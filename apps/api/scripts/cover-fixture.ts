import type { PrismaClient } from "@prisma/client";

/**
 * One approved bicycle courier at a known pin.
 * Bicycle uses the 15 km service radius. Walking stays at 3 km.
 * Tests that confirm a delivery call this so a clean database can cover the journey.
 */
export async function removeCoverPeople(prisma: PrismaClient): Promise<void> {
  const rows = await prisma.user.findMany({
    where: { email: { startsWith: "cover-" } },
    select: { id: true }
  });
  const ids = rows.map((row) => row.id);
  if (!ids.length) return;
  await prisma.gig.updateMany({
    where: { assignedWorkerId: { in: ids } },
    data: { assignedWorkerId: null }
  });
  await prisma.workerProfile.deleteMany({ where: { userId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
}

export async function coverWithBicycle(
  prisma: PrismaClient,
  latitude: number,
  longitude: number,
  tag: string
): Promise<void> {
  const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`.slice(-7);
  await prisma.user.create({
    data: {
      email: `cover-${tag}-${suffix}@duts.test`,
      fullName: `Cover ${tag}`,
      phoneNumber: `+26373${suffix}`,
      accountStatus: "ACTIVE",
      roles: ["WORKER"],
      passwordHash: "test",
      emailVerified: true,
      profileCompleted: true,
      latitude,
      longitude,
      workerProfile: {
        create: {
          bio: "cover",
          deliveryEligible: true,
          transportMode: "BICYCLE",
          courierApprovalStatus: "APPROVED",
          availabilityStatus: "AVAILABLE",
          currentLatitude: latitude,
          currentLongitude: longitude,
          locationUpdatedAt: new Date()
        }
      }
    }
  });
}
