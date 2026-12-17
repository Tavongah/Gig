-- Phase 6 local readiness. Additive only. Do not apply to production from this phase.
-- Rollback on a disposable database: drop the new tables and enums, then drop the new InternationalRoute columns.
-- Existing routes, bookings, payments, and agreed prices are not rewritten.

ALTER TABLE "InternationalRoute" ADD COLUMN "transportMethods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "InternationalRoute" ADD COLUMN "verificationRequired" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "InternationalRoute" ADD COLUMN "parcelPolicyReady" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InternationalRoute" ADD COLUMN "customsReady" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InternationalRoute" ADD COLUMN "paymentProviderReady" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InternationalRoute" ADD COLUMN "payoutProviderReady" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InternationalRoute" ADD COLUMN "supportReady" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "InternationalRoute" ADD COLUMN "readinessNote" TEXT;

CREATE TYPE "BigieTravellerReviewStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'INFORMATION_REQUIRED');
CREATE TYPE "BigieVerificationDocumentKind" AS ENUM ('IDENTITY_REFERENCE', 'TRAVEL_DOCUMENT', 'PROOF_OF_TRAVEL');

CREATE TABLE "BigieTravellerVerification" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "purpose" TEXT NOT NULL DEFAULT 'INTERNATIONAL_TRAVELLER',
  "status" "BigieTravellerReviewStatus" NOT NULL DEFAULT 'PENDING',
  "residenceCountryCode" TEXT,
  "identityStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "travelDocumentStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "proofOfTravelStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
  "departureCountryCode" TEXT,
  "destinationCountryCode" TEXT,
  "departureAt" TIMESTAMP(3),
  "arrivalAt" TIMESTAMP(3),
  "transportMethod" TEXT,
  "carrierRestrictionNote" TEXT,
  "expiresAt" TIMESTAMP(3),
  "reviewedAt" TIMESTAMP(3),
  "reviewedById" TEXT,
  "rejectionReason" TEXT,
  "manualReview" BOOLEAN NOT NULL DEFAULT true,
  "automatedIdentityVerification" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieTravellerVerification_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieTravellerVerification_userId_key" ON "BigieTravellerVerification"("userId");
ALTER TABLE "BigieTravellerVerification" ADD CONSTRAINT "BigieTravellerVerification_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieVerificationDocument" (
  "id" TEXT NOT NULL,
  "verificationId" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" "BigieVerificationDocumentKind" NOT NULL,
  "objectKey" TEXT NOT NULL,
  "contentType" TEXT NOT NULL,
  "byteSize" INTEGER NOT NULL,
  "reviewStatus" "BigieVerificationStatus" NOT NULL DEFAULT 'SUBMITTED',
  "retentionUntil" TIMESTAMP(3) NOT NULL,
  "deletedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieVerificationDocument_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieVerificationDocument_objectKey_key" ON "BigieVerificationDocument"("objectKey");
CREATE INDEX "BigieVerificationDocument_userId_createdAt_idx" ON "BigieVerificationDocument"("userId", "createdAt");
ALTER TABLE "BigieVerificationDocument" ADD CONSTRAINT "BigieVerificationDocument_verificationId_fkey" FOREIGN KEY ("verificationId") REFERENCES "BigieTravellerVerification"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "BigieVerificationDocument" ADD CONSTRAINT "BigieVerificationDocument_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieParcelPolicy" (
  "id" TEXT NOT NULL,
  "scope" TEXT NOT NULL,
  "itemCode" TEXT NOT NULL,
  "classification" TEXT NOT NULL,
  "originCountryCode" TEXT,
  "destinationCountryCode" TEXT,
  "transportMethod" TEXT,
  "description" TEXT NOT NULL,
  "active" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieParcelPolicy_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieParcelPolicy_itemCode_active_idx" ON "BigieParcelPolicy"("itemCode", "active");
CREATE INDEX "BigieParcelPolicy_originCountryCode_destinationCountryCode_idx" ON "BigieParcelPolicy"("originCountryCode", "destinationCountryCode");

CREATE TABLE "BigieRouteRequirement" (
  "id" TEXT NOT NULL,
  "originCountryCode" TEXT NOT NULL,
  "destinationCountryCode" TEXT NOT NULL,
  "requirePurpose" BOOLEAN NOT NULL DEFAULT false,
  "requireOriginCountry" BOOLEAN NOT NULL DEFAULT false,
  "requireRecipient" BOOLEAN NOT NULL DEFAULT false,
  "requireDimensions" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieRouteRequirement_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "BigieRouteRequirement_originCountryCode_destinationCountryCode_key" ON "BigieRouteRequirement"("originCountryCode", "destinationCountryCode");

CREATE TABLE "BigieParcelDeclaration" (
  "id" TEXT NOT NULL,
  "customerId" TEXT NOT NULL,
  "bookingId" TEXT,
  "taskId" TEXT,
  "contentsDescription" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "weightGrams" INTEGER NOT NULL,
  "lengthMm" INTEGER,
  "widthMm" INTEGER,
  "heightMm" INTEGER,
  "declaredValueMinor" INTEGER NOT NULL,
  "currency" TEXT NOT NULL,
  "currencyExponent" INTEGER NOT NULL,
  "purpose" TEXT,
  "originCountryCode" TEXT,
  "recipientLabel" TEXT,
  "handlingNotes" TEXT,
  "itemCode" TEXT,
  "status" TEXT NOT NULL,
  "policyId" TEXT,
  "legallyCleared" BOOLEAN NOT NULL DEFAULT false,
  "senderDeclaredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "BigieParcelDeclaration_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieParcelDeclaration_customerId_createdAt_idx" ON "BigieParcelDeclaration"("customerId", "createdAt");
CREATE INDEX "BigieParcelDeclaration_bookingId_idx" ON "BigieParcelDeclaration"("bookingId");
ALTER TABLE "BigieParcelDeclaration" ADD CONSTRAINT "BigieParcelDeclaration_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieCustomsAcknowledgement" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "originCountryCode" TEXT NOT NULL,
  "destinationCountryCode" TEXT NOT NULL,
  "bookingId" TEXT,
  "dutiesCollected" BOOLEAN NOT NULL DEFAULT false,
  "brokerClaim" BOOLEAN NOT NULL DEFAULT false,
  "clearanceGuaranteed" BOOLEAN NOT NULL DEFAULT false,
  "acknowledgedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieCustomsAcknowledgement_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieCustomsAcknowledgement_userId_originCountryCode_destinationCountryCode_idx" ON "BigieCustomsAcknowledgement"("userId", "originCountryCode", "destinationCountryCode");
ALTER TABLE "BigieCustomsAcknowledgement" ADD CONSTRAINT "BigieCustomsAcknowledgement_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "BigieSafetyRefusal" (
  "id" TEXT NOT NULL,
  "bookingId" TEXT NOT NULL,
  "tripId" TEXT NOT NULL,
  "travellerId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "previousStatus" TEXT NOT NULL,
  "capacityReleased" BOOLEAN NOT NULL,
  "penaltyApplied" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieSafetyRefusal_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieSafetyRefusal_bookingId_idx" ON "BigieSafetyRefusal"("bookingId");

CREATE TABLE "BigieSafetyIncident" (
  "id" TEXT NOT NULL,
  "reporterUserId" TEXT NOT NULL,
  "bookingId" TEXT,
  "taskId" TEXT,
  "kind" TEXT NOT NULL,
  "note" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "BigieSafetyIncident_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "BigieSafetyIncident_reporterUserId_createdAt_idx" ON "BigieSafetyIncident"("reporterUserId", "createdAt");
CREATE INDEX "BigieSafetyIncident_taskId_idx" ON "BigieSafetyIncident"("taskId");
