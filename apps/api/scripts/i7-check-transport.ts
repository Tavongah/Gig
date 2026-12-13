import "./local-regression-guard-autorun.js";
import { prisma } from "../src/config/prisma.js";

const ids = [
  "6482b298-b97b-48d4-b960-5b87762b5ec8",
  "cf53ff0d-a3d6-41f6-8d44-5199e7516759",
  "be6092a7-9c40-4e34-a8a7-f6abb3682225"
];
const rows = await prisma.workerProfile.findMany({
  where: { userId: { in: ids } },
  select: {
    userId: true,
    transportMode: true,
    courierApprovalStatus: true,
    deliveryEligible: true,
    identityVerificationStatus: true,
    governmentIdFrontKey: true
  }
});
console.log(JSON.stringify(rows));
await prisma.$disconnect();
