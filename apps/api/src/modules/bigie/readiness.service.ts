import { randomUUID } from "node:crypto";
import type { BigieTravellerReviewStatus, BigieVerificationStatus } from "@prisma/client";
import { INTERNATIONAL_BOOKING_AVAILABLE, bigieDocumentUploadsEnabled, currencyMinorExponent, normalizeCountryCode } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

const RETENTION_MS = 365 * 24 * 60 * 60 * 1000;

type VerificationRow = {
  id: string;
  userId: string;
  purpose: string;
  status: BigieTravellerReviewStatus;
  residenceCountryCode: string | null;
  identityStatus: BigieVerificationStatus;
  travelDocumentStatus: BigieVerificationStatus;
  proofOfTravelStatus: BigieVerificationStatus;
  departureCountryCode: string | null;
  destinationCountryCode: string | null;
  departureAt: Date | null;
  arrivalAt: Date | null;
  transportMethod: string | null;
  carrierRestrictionNote: string | null;
  expiresAt: Date | null;
  reviewedAt: Date | null;
  reviewedById: string | null;
  rejectionReason: string | null;
  manualReview: boolean;
  automatedIdentityVerification: boolean;
};

function effectiveStatus(row: { status: BigieTravellerReviewStatus; expiresAt: Date | null }): BigieTravellerReviewStatus {
  if (row.status === "APPROVED" && row.expiresAt && row.expiresAt.getTime() <= Date.now()) return "EXPIRED";
  return row.status;
}

function presentVerification(row: VerificationRow, includeReviewNotes: boolean) {
  return {
    id: row.id,
    purpose: row.purpose,
    status: effectiveStatus(row),
    manualReview: row.manualReview,
    automatedIdentityVerification: false,
    residenceCountryCode: row.residenceCountryCode,
    identityStatus: row.identityStatus,
    travelDocumentStatus: row.travelDocumentStatus,
    proofOfTravelStatus: row.proofOfTravelStatus,
    departureCountryCode: row.departureCountryCode,
    destinationCountryCode: row.destinationCountryCode,
    departureAt: row.departureAt?.toISOString() ?? null,
    arrivalAt: row.arrivalAt?.toISOString() ?? null,
    transportMethod: row.transportMethod,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    ...(includeReviewNotes
      ? { carrierRestrictionNote: row.carrierRestrictionNote, rejectionReason: row.rejectionReason, reviewedById: row.reviewedById }
      : {})
  };
}

async function loadVerification(userId: string) {
  const row = await prisma.bigieTravellerVerification.findUnique({ where: { userId } });
  if (row && effectiveStatus(row) === "EXPIRED" && row.status !== "EXPIRED") {
    return prisma.bigieTravellerVerification.update({ where: { id: row.id }, data: { status: "EXPIRED" } });
  }
  return row;
}

export async function submitTravellerVerification(
  userId: string,
  input: {
    residenceCountryCode?: string;
    departureCountryCode?: string;
    destinationCountryCode?: string;
    departureAt?: string;
    arrivalAt?: string;
    transportMethod?: string;
    carrierRestrictionNote?: string;
  }
) {
  const existing = await prisma.bigieTravellerVerification.findUnique({ where: { userId } });
  const data = {
    residenceCountryCode: input.residenceCountryCode ? normalizeCountryCode(input.residenceCountryCode) : undefined,
    departureCountryCode: input.departureCountryCode ? normalizeCountryCode(input.departureCountryCode) : undefined,
    destinationCountryCode: input.destinationCountryCode ? normalizeCountryCode(input.destinationCountryCode) : undefined,
    departureAt: input.departureAt ? new Date(input.departureAt) : undefined,
    arrivalAt: input.arrivalAt ? new Date(input.arrivalAt) : undefined,
    transportMethod: input.transportMethod,
    carrierRestrictionNote: input.carrierRestrictionNote,
    status: "PENDING" as const,
    manualReview: true,
    automatedIdentityVerification: false,
    reviewedAt: null,
    reviewedById: null
  };
  const row = existing
    ? await prisma.bigieTravellerVerification.update({ where: { id: existing.id }, data })
    : await prisma.bigieTravellerVerification.create({ data: { id: randomUUID(), userId, purpose: "INTERNATIONAL_TRAVELLER", ...data } });
  await prisma.auditLog.create({
    data: { actorId: userId, action: "bigie.verification.submit", entity: "BigieTravellerVerification", entityId: row.id, metadata: { status: "PENDING" } }
  });
  return { verification: presentVerification(row, false), internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE };
}

export async function getOwnVerification(userId: string) {
  const row = await loadVerification(userId);
  return {
    verification: row ? presentVerification(row, false) : null,
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    domesticWalkerDocumentRequired: false
  };
}

export async function addVerificationDocument(
  userId: string,
  input: { kind: "IDENTITY_REFERENCE" | "TRAVEL_DOCUMENT" | "PROOF_OF_TRAVEL"; file: unknown; claimedType?: string }
) {
  const verification = await prisma.bigieTravellerVerification.findUnique({ where: { userId } });
  if (!verification) throw new AppError("Submit a review request before adding a document.", 409, "VERIFICATION_REQUIRED");
  if (!bigieDocumentUploadsEnabled(process.env)) {
    throw new AppError("Document uploads are not available yet.", 403, "DOCUMENT_UPLOADS_DISABLED");
  }
  const { parseBigieDocumentBuffer, writeBigiePrivateObject } = await import("./private-storage.js");
  const stored = await writeBigiePrivateObject({
    userId,
    buffer: parseBigieDocumentBuffer(input.file),
    claimedType: input.claimedType
  });
  const document = await prisma.bigieVerificationDocument.create({
    data: {
      id: randomUUID(),
      verificationId: verification.id,
      userId,
      kind: input.kind,
      objectKey: stored.objectKey,
      contentType: stored.contentType,
      byteSize: stored.byteSize,
      retentionUntil: new Date(Date.now() + RETENTION_MS)
    }
  });
  await prisma.auditLog.create({
    data: { actorId: userId, action: "bigie.verification.document", entity: "BigieVerificationDocument", entityId: document.id, metadata: { kind: input.kind } }
  });
  return { document: presentDocument(document, false) };
}

function presentDocument(document: { id: string; kind: string; reviewStatus: string; retentionUntil: Date; deletedAt: Date | null; objectKey: string; contentType: string; byteSize: number }, includeKey: boolean) {
  return {
    id: document.id,
    kind: document.kind,
    reviewStatus: document.reviewStatus,
    contentType: document.contentType,
    byteSize: document.byteSize,
    retentionUntil: document.retentionUntil.toISOString(),
    deletedAt: document.deletedAt?.toISOString() ?? null,
    ...(includeKey ? { objectKey: document.objectKey } : {})
  };
}

export async function listOwnDocuments(userId: string) {
  const documents = await prisma.bigieVerificationDocument.findMany({
    where: { userId, deletedAt: null },
    orderBy: { createdAt: "desc" }
  });
  return { documents: documents.map((document) => presentDocument(document, false)) };
}

export async function getDocumentForActor(actorId: string, documentId: string, admin: boolean) {
  const document = await prisma.bigieVerificationDocument.findUnique({ where: { id: documentId } });
  if (!document || document.deletedAt || (!admin && document.userId !== actorId)) {
    throw new AppError("Document not found.", 404, "NOT_FOUND");
  }
  return { document: presentDocument(document, admin) };
}

export async function assertTravellerVerificationCurrent(userId: string): Promise<{ status: BigieTravellerReviewStatus }> {
  const row = await loadVerification(userId);
  const status = row ? effectiveStatus(row) : "PENDING";
  if (!row || status === "PENDING" || status === "INFORMATION_REQUIRED") {
    throw new AppError("International travel review is still pending.", 403, "VERIFICATION_REQUIRED");
  }
  if (status === "EXPIRED") throw new AppError("International travel review has expired.", 403, "VERIFICATION_EXPIRED");
  if (status !== "APPROVED") throw new AppError("International travel review is not approved.", 403, "VERIFICATION_NOT_APPROVED");
  return { status };
}

export async function assertInternationalCommitment(userId: string): Promise<void> {
  if (!INTERNATIONAL_BOOKING_AVAILABLE) {
    throw new AppError("International Bigie booking is not available.", 409, "INTERNATIONAL_BOOKING_UNAVAILABLE");
  }
  await assertTravellerVerificationCurrent(userId);
}

export async function previewInternationalCommitment(userId: string) {
  const verification = await assertTravellerVerificationCurrent(userId);
  return {
    verificationStatus: verification.status,
    commitmentAuthorized: false,
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE
  };
}

export async function reviewTravellerVerification(
  adminId: string,
  verificationId: string,
  input: {
    decision: "APPROVED" | "REJECTED" | "INFORMATION_REQUIRED";
    expiresAt?: string;
    rejectionReason?: string;
    identityStatus?: BigieVerificationStatus;
    travelDocumentStatus?: BigieVerificationStatus;
    proofOfTravelStatus?: BigieVerificationStatus;
  }
) {
  const existing = await prisma.bigieTravellerVerification.findUnique({ where: { id: verificationId } });
  if (!existing) throw new AppError("Verification not found.", 404, "NOT_FOUND");
  if (existing.userId === adminId) throw new AppError("You cannot review your own verification.", 403, "VERIFICATION_SELF_APPROVAL");
  const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
  if (input.decision === "APPROVED" && (!expiresAt || expiresAt.getTime() <= Date.now())) {
    throw new AppError("An approval needs an expiry in the future.", 422, "VERIFICATION_EXPIRY_REQUIRED");
  }
  const status: BigieTravellerReviewStatus = input.decision === "APPROVED" && expiresAt && expiresAt.getTime() <= Date.now() ? "EXPIRED" : input.decision;
  const row = await prisma.bigieTravellerVerification.update({
    where: { id: verificationId },
    data: {
      status,
      expiresAt,
      rejectionReason: input.rejectionReason ?? null,
      identityStatus: input.identityStatus,
      travelDocumentStatus: input.travelDocumentStatus,
      proofOfTravelStatus: input.proofOfTravelStatus,
      reviewedAt: new Date(),
      reviewedById: adminId,
      manualReview: true,
      automatedIdentityVerification: false
    }
  });
  await prisma.auditLog.create({
    data: {
      actorId: adminId,
      action: "bigie.verification.review",
      entity: "BigieTravellerVerification",
      entityId: row.id,
      metadata: { decision: input.decision, subjectUserId: existing.userId }
    }
  });
  return { verification: presentVerification(row, true), internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE };
}

export async function listVerificationsForAdmin() {
  const rows = await prisma.bigieTravellerVerification.findMany({ orderBy: { updatedAt: "desc" }, take: 100 });
  return {
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE,
    verifications: rows.map((row) => presentVerification(row, true))
  };
}

export async function deleteVerificationDocument(adminId: string, documentId: string) {
  const document = await prisma.bigieVerificationDocument.findUnique({ where: { id: documentId } });
  if (!document || document.deletedAt) throw new AppError("Document not found.", 404, "NOT_FOUND");
  await prisma.bigieVerificationDocument.update({ where: { id: documentId }, data: { deletedAt: new Date() } });
  await prisma.auditLog.create({
    data: { actorId: adminId, action: "bigie.verification.document.delete", entity: "BigieVerificationDocument", entityId: documentId, metadata: { retentionUntil: document.retentionUntil.toISOString() } }
  });
  return { deleted: true };
}

function policyMatches(policy: { originCountryCode: string | null; destinationCountryCode: string | null; transportMethod: string | null }, origin?: string | null, destination?: string | null) {
  if (policy.originCountryCode && policy.originCountryCode !== origin) return false;
  if (policy.destinationCountryCode && policy.destinationCountryCode !== destination) return false;
  return true;
}

export async function declareParcel(
  customerId: string,
  input: {
    bookingId?: string;
    taskId?: string;
    contentsDescription: string;
    quantity: number;
    weightGrams: number;
    lengthMm?: number;
    widthMm?: number;
    heightMm?: number;
    declaredValueMinor: number;
    currency: string;
    purpose?: string;
    originCountryCode?: string;
    destinationCountryCode?: string;
    recipientLabel?: string;
    handlingNotes?: string;
    itemCode?: string;
  }
) {
  const exponent = currencyMinorExponent(input.currency.toLowerCase());
  if (exponent == null) throw new AppError("Choose a supported currency.", 422, "CURRENCY_UNAVAILABLE");
  const origin = input.originCountryCode ? normalizeCountryCode(input.originCountryCode) : null;
  const destination = input.destinationCountryCode ? normalizeCountryCode(input.destinationCountryCode) : null;
  const international = Boolean(origin && destination && origin !== destination);
  if (international) {
    const requirement = await prisma.bigieRouteRequirement.findUnique({
      where: { originCountryCode_destinationCountryCode: { originCountryCode: origin!, destinationCountryCode: destination! } }
    });
    if (requirement?.requirePurpose && !input.purpose) throw new AppError("This route requires a shipment purpose.", 422, "DECLARATION_INCOMPLETE");
    if (requirement?.requireOriginCountry && !input.originCountryCode) throw new AppError("This route requires a country of origin.", 422, "DECLARATION_INCOMPLETE");
    if (requirement?.requireRecipient && !input.recipientLabel) throw new AppError("This route requires recipient information.", 422, "DECLARATION_INCOMPLETE");
    if (requirement?.requireDimensions && !(input.lengthMm && input.widthMm && input.heightMm)) {
      throw new AppError("This route requires parcel dimensions.", 422, "DECLARATION_INCOMPLETE");
    }
    const policies = await prisma.bigieParcelPolicy.findMany({ where: { active: true } });
    if (!policies.length) throw new AppError("This international route has no parcel policy yet.", 409, "ROUTE_POLICY_INCOMPLETE");
  }
  let status = "DECLARED";
  let policyId: string | null = null;
  if (input.itemCode) {
    const policies = await prisma.bigieParcelPolicy.findMany({ where: { active: true, itemCode: input.itemCode } });
    const match = policies.find((policy) => policyMatches(policy, origin, destination));
    if (match?.classification === "PROHIBITED") throw new AppError("That item is not accepted.", 409, "PARCEL_PROHIBITED");
    if (match && (match.classification === "RESTRICTED" || match.classification === "PERMIT_REQUIRED")) {
      status = "REVIEW_REQUIRED";
      policyId = match.id;
    }
  }
  const declaration = await prisma.bigieParcelDeclaration.create({
    data: {
      id: randomUUID(),
      customerId,
      bookingId: input.bookingId,
      taskId: input.taskId,
      contentsDescription: input.contentsDescription,
      quantity: input.quantity,
      weightGrams: input.weightGrams,
      lengthMm: input.lengthMm,
      widthMm: input.widthMm,
      heightMm: input.heightMm,
      declaredValueMinor: input.declaredValueMinor,
      currency: input.currency.toLowerCase(),
      currencyExponent: exponent,
      purpose: input.purpose,
      originCountryCode: origin,
      recipientLabel: input.recipientLabel,
      handlingNotes: input.handlingNotes,
      itemCode: input.itemCode,
      status,
      policyId,
      legallyCleared: false
    }
  });
  return { declaration: presentDeclaration(declaration), internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE };
}

function presentDeclaration(row: {
  id: string;
  contentsDescription: string;
  quantity: number;
  weightGrams: number;
  declaredValueMinor: number;
  currency: string;
  currencyExponent: number;
  status: string;
  purpose: string | null;
  legallyCleared: boolean;
  itemCode: string | null;
}) {
  return {
    id: row.id,
    contentsDescription: row.contentsDescription,
    quantity: row.quantity,
    weightGrams: row.weightGrams,
    declaredValueMinor: row.declaredValueMinor,
    currency: row.currency,
    currencyExponent: row.currencyExponent,
    purpose: row.purpose,
    itemCode: row.itemCode,
    status: row.status,
    legallyCleared: false
  };
}

export async function acknowledgeCustoms(
  userId: string,
  input: { role: string; originCountryCode: string; destinationCountryCode: string; bookingId?: string }
) {
  const origin = normalizeCountryCode(input.originCountryCode);
  const destination = normalizeCountryCode(input.destinationCountryCode);
  if (!origin || !destination || origin === destination) {
    throw new AppError("Customs acknowledgement applies to an international route.", 422, "LOCAL_NOT_A_ROUTE");
  }
  const row = await prisma.bigieCustomsAcknowledgement.create({
    data: {
      id: randomUUID(),
      userId,
      role: input.role,
      originCountryCode: origin,
      destinationCountryCode: destination,
      bookingId: input.bookingId,
      dutiesCollected: false,
      brokerClaim: false,
      clearanceGuaranteed: false
    }
  });
  return {
    acknowledgement: {
      id: row.id,
      role: row.role,
      originCountryCode: row.originCountryCode,
      destinationCountryCode: row.destinationCountryCode,
      dutiesCollected: false,
      brokerClaim: false,
      clearanceGuaranteed: false,
      message: "DUTS is not a customs broker. This acknowledgement does not clear the parcel or collect duties."
    },
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE
  };
}

export async function recordRouteReadiness(
  adminId: string,
  input: {
    originCountryCode: string;
    destinationCountryCode: string;
    transportMethods?: string[];
    verificationRequired?: boolean;
    parcelPolicyReady?: boolean;
    customsReady?: boolean;
    paymentProviderReady?: boolean;
    payoutProviderReady?: boolean;
    supportReady?: boolean;
    readinessNote?: string;
  }
) {
  const origin = normalizeCountryCode(input.originCountryCode);
  const destination = normalizeCountryCode(input.destinationCountryCode);
  if (!origin || !destination || origin === destination) throw new AppError("Choose two different countries.", 422, "LOCAL_NOT_A_ROUTE");
  const currencies = ["usd"];
  const saved = await prisma.internationalRoute.upsert({
    where: { originCountry_destinationCountry: { originCountry: origin, destinationCountry: destination } },
    create: {
      originCountry: origin,
      destinationCountry: destination,
      activated: false,
      operational: false,
      currencies,
      transportMethods: input.transportMethods ?? [],
      verificationRequired: input.verificationRequired ?? true,
      parcelPolicyReady: input.parcelPolicyReady ?? false,
      customsReady: input.customsReady ?? false,
      fundingProviderReady: input.paymentProviderReady ?? false,
      payoutProviderReady: input.payoutProviderReady ?? false,
      supportReady: input.supportReady ?? false,
      readinessNote: input.readinessNote
    },
    update: {
      transportMethods: input.transportMethods,
      verificationRequired: input.verificationRequired,
      parcelPolicyReady: input.parcelPolicyReady,
      customsReady: input.customsReady,
      fundingProviderReady: input.paymentProviderReady,
      payoutProviderReady: input.payoutProviderReady,
      supportReady: input.supportReady,
      readinessNote: input.readinessNote
    }
  });
  await prisma.auditLog.create({
    data: { actorId: adminId, action: "bigie.route.readiness", entity: "InternationalRoute", entityId: saved.id, metadata: { origin, destination, liveBookingEnabled: false } }
  });
  return presentRoute(saved);
}

export async function listRouteReadinessForAdmin() {
  const routes = await prisma.internationalRoute.findMany({ orderBy: { updatedAt: "desc" }, take: 100 });
  return { internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE, routes: routes.map(presentRoute) };
}

function presentRoute(route: {
  id: string;
  originCountry: string;
  destinationCountry: string;
  activated: boolean;
  operational: boolean;
  transportMethods: string[];
  verificationRequired: boolean;
  parcelPolicyReady: boolean;
  customsReady: boolean;
  fundingProviderReady: boolean;
  payoutProviderReady: boolean;
  supportReady: boolean;
  readinessNote: string | null;
}) {
  return {
    id: route.id,
    originCountry: route.originCountry,
    destinationCountry: route.destinationCountry,
    configured: true,
    transportMethods: route.transportMethods,
    verificationRequired: route.verificationRequired,
    parcelPolicyReady: route.parcelPolicyReady,
    customsReady: route.customsReady,
    paymentProviderReady: route.fundingProviderReady,
    payoutProviderReady: route.payoutProviderReady,
    supportReady: route.supportReady,
    readinessNote: route.readinessNote,
    liveBookingEnabled: INTERNATIONAL_BOOKING_AVAILABLE,
    purchaseFundingEnabled: false,
    legallyCleared: false
  };
}

export async function createParcelPolicy(
  adminId: string,
  input: {
    scope: string;
    itemCode: string;
    classification: string;
    originCountryCode?: string;
    destinationCountryCode?: string;
    transportMethod?: string;
    description: string;
  }
) {
  const policy = await prisma.bigieParcelPolicy.create({
    data: {
      id: randomUUID(),
      scope: input.scope,
      itemCode: input.itemCode,
      classification: input.classification,
      originCountryCode: input.originCountryCode ? normalizeCountryCode(input.originCountryCode) : null,
      destinationCountryCode: input.destinationCountryCode ? normalizeCountryCode(input.destinationCountryCode) : null,
      transportMethod: input.transportMethod,
      description: input.description
    }
  });
  await prisma.auditLog.create({
    data: { actorId: adminId, action: "bigie.parcel-policy.create", entity: "BigieParcelPolicy", entityId: policy.id, metadata: { itemCode: policy.itemCode, classification: policy.classification } }
  });
  return { policy, legallyCleared: false };
}

export async function createRouteRequirement(adminId: string, input: {
  originCountryCode: string;
  destinationCountryCode: string;
  requirePurpose?: boolean;
  requireOriginCountry?: boolean;
  requireRecipient?: boolean;
  requireDimensions?: boolean;
}) {
  const origin = normalizeCountryCode(input.originCountryCode);
  const destination = normalizeCountryCode(input.destinationCountryCode);
  if (!origin || !destination || origin === destination) throw new AppError("Choose two different countries.", 422, "LOCAL_NOT_A_ROUTE");
  const requirement = await prisma.bigieRouteRequirement.upsert({
    where: { originCountryCode_destinationCountryCode: { originCountryCode: origin, destinationCountryCode: destination } },
    create: {
      id: randomUUID(),
      originCountryCode: origin,
      destinationCountryCode: destination,
      requirePurpose: input.requirePurpose ?? false,
      requireOriginCountry: input.requireOriginCountry ?? false,
      requireRecipient: input.requireRecipient ?? false,
      requireDimensions: input.requireDimensions ?? false
    },
    update: {
      requirePurpose: input.requirePurpose,
      requireOriginCountry: input.requireOriginCountry,
      requireRecipient: input.requireRecipient,
      requireDimensions: input.requireDimensions
    }
  });
  await prisma.auditLog.create({
    data: { actorId: adminId, action: "bigie.route.requirement", entity: "BigieRouteRequirement", entityId: requirement.id, metadata: { origin, destination } }
  });
  return { requirement, internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE };
}

export async function refuseParcelForSafety(travellerId: string, bookingId: string, reason: string) {
  const outcome = await prisma.$transaction(async (tx) => {
    const booking = await tx.bigieTripBooking.findUnique({ where: { id: bookingId }, include: { trip: true } });
    if (!booking || booking.trip.travellerId !== travellerId) throw new AppError("Booking not found.", 404, "NOT_FOUND");
    const task = booking.taskId
      ? await tx.bigieTask.findUnique({ where: { id: booking.taskId }, select: { pickupConfirmedAt: true, status: true } })
      : null;
    await tx.$queryRaw`SELECT "id" FROM "BigiePublishedTrip" WHERE "id" = ${booking.tripId} FOR UPDATE`;
    if (booking.status === "COLLECTED" || booking.status === "COMPLETED" || task?.pickupConfirmedAt) {
      throw new AppError("A collected parcel stays on this trip.", 409, "PARCEL_ALREADY_COLLECTED");
    }
    if (booking.status !== "ACCEPTED") throw new AppError("That action doesn't match this booking.", 409, "INVALID_STATUS_TRANSITION");
    const helperBefore = await tx.helperProfile.findUnique({ where: { userId: travellerId }, select: { status: true } });
    if (booking.taskId) {
      await tx.bigieTask.updateMany({
        where: { id: booking.taskId, status: "OFFER_ACCEPTED", pickupConfirmedAt: null },
        data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: "Traveller safety refusal", cancelledByUserId: travellerId }
      });
    }
    await tx.bigieTripBooking.update({
      where: { id: bookingId },
      data: { status: "REJECTED", reservedWeightGrams: 0, reservedParcels: 0 }
    });
    const refusal = await tx.bigieSafetyRefusal.create({
      data: {
        id: randomUUID(),
        bookingId,
        tripId: booking.tripId,
        travellerId,
        reason,
        previousStatus: "ACCEPTED",
        capacityReleased: true,
        penaltyApplied: false
      }
    });
    if (booking.taskId) {
      await tx.bigieSupportReview.create({
        data: {
          id: randomUUID(),
          taskId: booking.taskId,
          reason: "PROVIDER_UNSAFE",
          openedByUserId: travellerId,
          openedByRole: "HELPER",
          participantNote: `Safety refusal: ${reason}`.slice(0, 500)
        }
      });
    }
    await tx.auditLog.create({
      data: { actorId: travellerId, action: "bigie.safety.refusal", entity: "BigieTripBooking", entityId: bookingId, metadata: { reason, penaltyApplied: false } }
    });
    return { refusalId: refusal.id, helperStatus: helperBefore?.status ?? null };
  });
  const helperAfter = await prisma.helperProfile.findUnique({ where: { userId: travellerId }, select: { status: true } });
  return {
    refusalId: outcome.refusalId,
    bookingRetained: true,
    penaltyApplied: false,
    helperStatus: helperAfter?.status ?? outcome.helperStatus,
    internationalBookingAvailable: INTERNATIONAL_BOOKING_AVAILABLE
  };
}

export async function reportSafetyIncident(reporterUserId: string, input: { kind: string; note: string; bookingId?: string; taskId?: string }) {
  const incident = await prisma.bigieSafetyIncident.create({
    data: {
      id: randomUUID(),
      reporterUserId,
      bookingId: input.bookingId,
      taskId: input.taskId,
      kind: input.kind,
      note: input.note
    }
  });
  await prisma.auditLog.create({
    data: { actorId: reporterUserId, action: "bigie.safety.incident", entity: "BigieSafetyIncident", entityId: incident.id, metadata: { kind: input.kind } }
  });
  return { incident: { id: incident.id, kind: incident.kind }, fundsReleased: false, refundExecuted: false };
}

export async function listOwnIncidents(userId: string) {
  const incidents = await prisma.bigieSafetyIncident.findMany({
    where: { reporterUserId: userId },
    orderBy: { createdAt: "desc" },
    take: 50
  });
  return { incidents: incidents.map((incident) => ({ id: incident.id, kind: incident.kind, note: incident.note })) };
}

export async function listIncidentsForAdmin() {
  const incidents = await prisma.bigieSafetyIncident.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return { incidents };
}

export async function listDeclarationsForAdmin() {
  const declarations = await prisma.bigieParcelDeclaration.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return { declarations: declarations.map(presentDeclaration), legallyCleared: false };
}
