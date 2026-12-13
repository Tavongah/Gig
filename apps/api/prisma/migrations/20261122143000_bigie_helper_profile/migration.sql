-- Additive Bigie helper profile. Does not change User roles, courier eligibility, gigs, or payments.

CREATE TYPE "HelperStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');

CREATE TABLE "HelperProfile" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "status" "HelperStatus" NOT NULL DEFAULT 'PENDING',
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "rejectionReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "HelperProfile_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "HelperProfile_userId_key" ON "HelperProfile"("userId");
CREATE INDEX "HelperProfile_status_idx" ON "HelperProfile"("status");

ALTER TABLE "HelperProfile"
  ADD CONSTRAINT "HelperProfile_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
