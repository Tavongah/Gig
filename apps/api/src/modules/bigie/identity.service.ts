import { BigieIdentityDocumentKind, BigieIdDocumentType, HelperStatus, type Prisma } from "@prisma/client";
import { BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION, bigieDocumentUploadsEnabled, normalizeCountryCode } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { activePrivateStore, backupObjectKey, identityRetentionUntil, readPrivateSpacesConfig } from "./private-spaces.js";
import {
  bigiePrivateStorageDriver,
  deleteBigiePrivateObject,
  parseBigieDocumentBuffer,
  readBigiePrivateObject,
  writeBigiePrivateObject
} from "./private-storage.js";
const IDENTITY_DISABLE_VALUES = new Set(["off", "false", "disabled", "0", "no", "none"]);

function deployedIdentityLane(): boolean {
  const node = (process.env.NODE_ENV ?? "").trim().toLowerCase();
  const app = (process.env.APP_ENV ?? "").trim().toLowerCase();
  return node === "production" || app === "production" || app === "pilot" || app === "staging";
}

/**
 * Production, pilot, and staging always require verified identity.
 * A disabling environment value never turns the check off.
 * Automated fixtures opt out only while NODE_ENV is test, the app lane is not deployed,
 * and BIGIE_IDENTITY_ENFORCEMENT is not "required".
 */
export function bigieIdentityGateRequired(): boolean {
  if (deployedIdentityLane()) return true;
  const raw = (process.env.BIGIE_IDENTITY_ENFORCEMENT ?? "").trim().toLowerCase();
  if (raw === "required" || IDENTITY_DISABLE_VALUES.has(raw)) return true;
  return process.env.NODE_ENV !== "test";
}

/** Refuses to start when an environment value would try to disable identity verification. */
export function assertBigieIdentityConfiguration(): void {
  const raw = (process.env.BIGIE_IDENTITY_ENFORCEMENT ?? "").trim().toLowerCase();
  if (!raw) return;
  if (raw === "required") return;
  throw new Error(
    "[identity] BIGIE_IDENTITY_ENFORCEMENT cannot disable Bigie identity verification. Refusing to start."
  );
}

export function ageOn(dateOfBirth: Date, now = new Date()): number {
  let age = now.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const month = now.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (month < 0 || (month === 0 && now.getUTCDate() < dateOfBirth.getUTCDate())) age -= 1;
  return age;
}

function parseDateOfBirth(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError("Enter a date of birth.", 422, "DATE_OF_BIRTH_REQUIRED");
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month! - 1 || date.getUTCDate() !== day) {
    throw new AppError("Enter a valid date of birth.", 422, "DATE_OF_BIRTH_REQUIRED");
  }
  if (date.getTime() > Date.now()) throw new AppError("Enter a valid date of birth.", 422, "DATE_OF_BIRTH_REQUIRED");
  return date;
}

export function assertAdult(dateOfBirth: Date): void {
  if (ageOn(dateOfBirth) < 18) {
    throw new AppError("A Bigie must be at least 18 years old.", 422, "AGE_BELOW_MINIMUM");
  }
}

type IdentityProfile = {
  id: string;
  userId: string;
  status: HelperStatus;
  legalName: string | null;
  dateOfBirth: Date | null;
  idDocumentType: BigieIdDocumentType | null;
  idIssuingCountry: string | null;
  accuracyConfirmedAt: Date | null;
  privacyAcknowledgedAt: Date | null;
  identityVerifiedAt: Date | null;
  publicProfilePhotoKey: string | null;
};

const profileSelect = {
  id: true,
  userId: true,
  status: true,
  legalName: true,
  dateOfBirth: true,
  idDocumentType: true,
  idIssuingCountry: true,
  accuracyConfirmedAt: true,
  privacyAcknowledgedAt: true,
  identityVerifiedAt: true,
  publicProfilePhotoKey: true
} satisfies Prisma.HelperProfileSelect;

function editable(status: HelperStatus): boolean {
  return status === "DRAFT" || status === "CORRECTIONS_REQUIRED" || status === "REJECTED";
}

async function currentDocuments(helperProfileId: string) {
  return prisma.bigieIdentityDocument.findMany({
    where: { helperProfileId, deletedAt: null },
    orderBy: { createdAt: "desc" }
  });
}

function latest(docs: Array<{ kind: BigieIdentityDocumentKind; reviewStatus: string; objectKey: string; id: string }>, kind: BigieIdentityDocumentKind) {
  return docs.find((doc) => doc.kind === kind && doc.reviewStatus !== "REJECTED");
}

export function missingIdentity(profile: IdentityProfile, docs: Array<{ kind: BigieIdentityDocumentKind; reviewStatus: string }>): string[] {
  const missing: string[] = [];
  if (!profile.legalName || profile.legalName.trim().length < 2) missing.push("legalName");
  if (!profile.dateOfBirth) missing.push("dateOfBirth");
  else if (ageOn(profile.dateOfBirth) < 18) missing.push("age");
  if (!profile.idDocumentType) missing.push("idDocumentType");
  if (!profile.idIssuingCountry) missing.push("idIssuingCountry");
  if (!profile.accuracyConfirmedAt) missing.push("accuracyConfirmed");
  if (!profile.privacyAcknowledgedAt) missing.push("privacyAcknowledged");
  const usable = docs.filter((doc) => doc.reviewStatus !== "REJECTED");
  if (!usable.some((doc) => doc.kind === "IDENTITY_FRONT")) missing.push("identityFront");
  if (profile.idDocumentType === "NATIONAL_ID" && !usable.some((doc) => doc.kind === "IDENTITY_BACK")) missing.push("identityBack");
  if (!usable.some((doc) => doc.kind === "PROFILE_PHOTO")) missing.push("profilePhoto");
  return missing;
}

export async function saveIdentityDraft(
  userId: string,
  input: {
    legalName?: string;
    dateOfBirth?: string;
    idDocumentType?: "NATIONAL_ID" | "PASSPORT";
    idIssuingCountry?: string;
    accuracyConfirmed?: boolean;
    privacyAcknowledged?: boolean;
    privacyNoticeVersion?: string;
  }
) {
  const profile = await prisma.helperProfile.findUnique({ where: { userId } });
  if (!profile) throw new AppError("Start a Bigie application first.", 404, "HELPER_NOT_FOUND");
  if (!editable(profile.status)) {
    throw new AppError("This application is with DUTS and cannot be edited.", 409, "APPLICATION_LOCKED");
  }
  const country = input.idIssuingCountry ? normalizeCountryCode(input.idIssuingCountry) : undefined;
  if (input.idIssuingCountry && !country) throw new AppError("Choose the document's country.", 422, "COUNTRY_REQUIRED");
  if (input.privacyAcknowledged && input.privacyNoticeVersion !== BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION) {
    throw new AppError("Acknowledge the current identity privacy notice, including storage in the United States.", 422, "PRIVACY_NOTICE_REQUIRED");
  }
  const dateOfBirth = input.dateOfBirth ? parseDateOfBirth(input.dateOfBirth) : undefined;
  if (dateOfBirth) assertAdult(dateOfBirth);
  const saved = await prisma.helperProfile.update({
    where: { id: profile.id },
    data: {
      legalName: input.legalName?.trim() || undefined,
      dateOfBirth,
      idDocumentType: input.idDocumentType,
      idIssuingCountry: country ?? undefined,
      accuracyConfirmedAt: input.accuracyConfirmed ? new Date() : undefined,
      privacyAcknowledgedAt: input.privacyAcknowledged ? new Date() : undefined
    },
    select: profileSelect
  });
  return saved;
}

export async function uploadIdentityDocument(
  userId: string,
  input: { kind: "IDENTITY_FRONT" | "IDENTITY_BACK" | "PROFILE_PHOTO"; file: unknown; claimedType?: string }
) {
  if (!bigieDocumentUploadsEnabled(process.env)) {
    throw new AppError("Document uploads are not available yet.", 403, "DOCUMENT_UPLOADS_DISABLED");
  }
  const profile = await prisma.helperProfile.findUnique({ where: { userId } });
  if (!profile) throw new AppError("Start a Bigie application first.", 404, "HELPER_NOT_FOUND");
  if (!editable(profile.status)) throw new AppError("This application is with DUTS and cannot be edited.", 409, "APPLICATION_LOCKED");
  if (!profile.privacyAcknowledgedAt) {
    throw new AppError("Acknowledge the identity privacy notice before uploading documents.", 409, "PRIVACY_ACKNOWLEDGEMENT_REQUIRED");
  }
  const buffer = parseBigieDocumentBuffer(input.file);
  const stored = await writeBigiePrivateObject({ userId, buffer, claimedType: input.claimedType });
  if (input.kind === "PROFILE_PHOTO" && stored.contentType === "application/pdf") {
    await deleteBigiePrivateObject(stored.objectKey);
    throw new AppError("The profile photograph must be a picture of your face.", 422, "PROFILE_PHOTO_REQUIRED");
  }
  const previous = await prisma.bigieIdentityDocument.findMany({
    where: { helperProfileId: profile.id, kind: input.kind, deletedAt: null }
  });
  const document = await prisma.bigieIdentityDocument.create({
    data: {
      helperProfileId: profile.id,
      userId,
      kind: input.kind,
      objectKey: stored.objectKey,
      contentType: stored.contentType,
      byteSize: stored.byteSize,
      sha256: stored.sha256,
      retentionUntil: identityRetentionUntil()
    }
  });
  for (const row of previous) {
    await prisma.bigieIdentityDocument.update({ where: { id: row.id }, data: { deletedAt: new Date() } });
    await deleteBigiePrivateObject(row.objectKey);
  }
  await prisma.auditLog.create({
    data: {
      actorId: userId,
      action: "bigie.identity.upload",
      entity: "BigieIdentityDocument",
      entityId: document.id,
      metadata: { kind: input.kind }
    }
  });
  return {
    id: document.id,
    kind: document.kind,
    reviewStatus: document.reviewStatus,
    contentType: document.contentType,
    byteSize: document.byteSize
  };
}

export async function assertIdentityReady(profileId: string) {
  const profile = await prisma.helperProfile.findUnique({ where: { id: profileId }, select: profileSelect });
  if (!profile) throw new AppError("Helper application not found.", 404, "HELPER_NOT_FOUND");
  const docs = await currentDocuments(profile.id);
  const missing = missingIdentity(profile, docs);
  if (missing.length) {
    throw new AppError("The application is missing required identity information.", 409, "IDENTITY_INCOMPLETE");
  }
  for (const doc of docs.filter((row) => row.reviewStatus !== "REJECTED")) {
    if (!/^bigie-docs\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(doc.objectKey) || doc.objectKey.includes("..")) {
      throw new AppError("An identity document is not in private storage.", 409, "IDENTITY_DOCUMENT_INVALID");
    }
    await readBigiePrivateObject(doc.objectKey);
  }
  return { profile, docs };
}

export async function submitIdentityApplication(userId: string) {
  const profile = await prisma.helperProfile.findUnique({ where: { userId } });
  if (!profile) throw new AppError("Start a Bigie application first.", 404, "HELPER_NOT_FOUND");
  if (profile.status === "PENDING") {
    await assertIdentityReady(profile.id);
    return profile;
  }
  if (profile.status === "APPROVED" || profile.status === "SUSPENDED") {
    throw new AppError("This application cannot be submitted.", 409, "APPLICATION_LOCKED");
  }
  await assertIdentityReady(profile.id);
  return prisma.helperProfile.update({
    where: { id: profile.id },
    data: {
      status: "PENDING",
      submittedAt: new Date(),
      identityVerifiedAt: null,
      publicProfilePhotoKey: null,
      reviewedAt: null,
      reviewedById: null,
      rejectionReason: null
    }
  });
}

export async function releasePublicProfilePhoto(
  tx: Prisma.TransactionClient,
  profile: { id: string; userId: string },
  adminId: string
) {
  const photo = await tx.bigieIdentityDocument.findFirst({
    where: { helperProfileId: profile.id, kind: "PROFILE_PHOTO", deletedAt: null, reviewStatus: { not: "REJECTED" } },
    orderBy: { createdAt: "desc" }
  });
  if (!photo) throw new AppError("A profile photograph is required.", 409, "PROFILE_PHOTO_REQUIRED");
  const bytes = await readBigiePrivateObject(photo.objectKey);
  const copy = await writeBigiePrivateObject({ userId: profile.userId, buffer: bytes, claimedType: photo.contentType });
  await tx.bigieIdentityDocument.updateMany({
    where: { helperProfileId: profile.id, kind: { in: ["IDENTITY_FRONT", "IDENTITY_BACK", "PROFILE_PHOTO"] }, deletedAt: null, reviewStatus: "SUBMITTED" },
    data: { reviewStatus: "VERIFIED", reviewedAt: new Date(), reviewedById: adminId }
  });
  await tx.bigieIdentityDocument.create({
    data: {
      helperProfileId: profile.id,
      userId: profile.userId,
      kind: "PUBLIC_PROFILE_PHOTO",
      objectKey: copy.objectKey,
      contentType: copy.contentType,
      byteSize: copy.byteSize,
      sha256: copy.sha256,
      reviewStatus: "VERIFIED",
      reviewedAt: new Date(),
      reviewedById: adminId,
      retentionUntil: identityRetentionUntil()
    }
  });
  return copy.objectKey;
}

export async function assertBigieWorkEligible(userId: string) {
  const profile = await prisma.helperProfile.findUnique({
    where: { userId },
    select: { status: true, identityVerifiedAt: true, dateOfBirth: true }
  });
  if (profile?.status === "SUSPENDED") {
    throw new AppError("This helper profile is suspended.", 403, "HELPER_SUSPENDED");
  }
  if (profile?.status !== "APPROVED") {
    throw new AppError("Helper approval is required.", 403, "HELPER_NOT_APPROVED");
  }
  if (!bigieIdentityGateRequired()) return profile;
  if (!profile.identityVerifiedAt || !profile.dateOfBirth || ageOn(profile.dateOfBirth) < 18) {
    throw new AppError("Identity verification is required before Bigie work.", 403, "IDENTITY_NOT_VERIFIED");
  }
  return profile;
}

export function workEligible(profile: { status: HelperStatus; identityVerifiedAt: Date | null; dateOfBirth: Date | null } | null): boolean {
  if (!profile || profile.status !== "APPROVED") return false;
  if (!bigieIdentityGateRequired()) return true;
  return Boolean(profile.identityVerifiedAt && profile.dateOfBirth && ageOn(profile.dateOfBirth) >= 18);
}

export async function internationalBoardReady(userId: string, origin: string, destination: string): Promise<boolean> {
  try {
    const now = new Date();
    await assertInternationalWork(userId, {
      originCountryCode: origin,
      destinationCountryCode: destination,
      departureAt: now,
      arrivalAt: now
    });
    return true;
  } catch {
    return false;
  }
}

export async function assertInternationalWork(
  userId: string,
  trip: { originCountryCode: string; destinationCountryCode: string; departureAt: Date; arrivalAt: Date }
) {
  await assertBigieWorkEligible(userId);
  if (!bigieIdentityGateRequired()) return;
  if (trip.originCountryCode === trip.destinationCountryCode) return;
  const review = await prisma.bigieTravellerVerification.findUnique({ where: { userId } });
  const expired = !review?.expiresAt || review.expiresAt.getTime() <= trip.arrivalAt.getTime() || review.expiresAt.getTime() <= Date.now();
  if (!review || review.status !== "APPROVED" || expired || review.travelDocumentStatus !== "VERIFIED" || review.proofOfTravelStatus !== "VERIFIED") {
    throw new AppError("International travel review is required before this journey.", 403, "TRAVEL_REVIEW_REQUIRED");
  }
  if (review.departureCountryCode && review.departureCountryCode !== trip.originCountryCode) {
    throw new AppError("Travel review does not cover this journey.", 403, "TRAVEL_REVIEW_REQUIRED");
  }
  if (review.destinationCountryCode && review.destinationCountryCode !== trip.destinationCountryCode) {
    throw new AppError("Travel review does not cover this journey.", 403, "TRAVEL_REVIEW_REQUIRED");
  }
  const documents = await prisma.bigieVerificationDocument.findMany({
    where: { verificationId: review.id, deletedAt: null, kind: { in: ["TRAVEL_DOCUMENT", "PROOF_OF_TRAVEL"] } }
  });
  const travel = documents.find((doc) => doc.kind === "TRAVEL_DOCUMENT");
  const proof = documents.find((doc) => doc.kind === "PROOF_OF_TRAVEL");
  if (!travel || !proof || !/^bigie-docs\//.test(travel.objectKey) || !/^bigie-docs\//.test(proof.objectKey)) {
    throw new AppError("Verified travel documents are required.", 403, "TRAVEL_REVIEW_REQUIRED");
  }
}

export async function streamIdentityDocument(input: { documentId: string; actorId: string; admin: boolean; helperProfileId?: string }) {
  const document = await prisma.bigieIdentityDocument.findUnique({ where: { id: input.documentId } });
  if (!document || document.deletedAt || document.kind === "PUBLIC_PROFILE_PHOTO") {
    throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  }
  if (input.helperProfileId && document.helperProfileId !== input.helperProfileId) {
    throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  }
  if (input.admin && document.userId === input.actorId) {
    throw new AppError("You can't review your own document.", 403, "SELF_APPROVAL");
  }
  if (!input.admin && document.userId !== input.actorId) {
    throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  }
  const buffer = await readBigiePrivateObject(document.objectKey);
  await prisma.auditLog.create({
    data: {
      actorId: input.actorId,
      action: "bigie.identity.access",
      entity: "BigieIdentityDocument",
      entityId: document.id,
      metadata: { admin: input.admin, kind: document.kind }
    }
  });
  return { buffer, contentType: document.contentType };
}

export async function streamPublicProfilePhoto(helperUserId: string) {
  const profile = await prisma.helperProfile.findUnique({
    where: { userId: helperUserId },
    select: { status: true, identityVerifiedAt: true, publicProfilePhotoKey: true }
  });
  if (!profile || profile.status !== "APPROVED" || !profile.identityVerifiedAt || !profile.publicProfilePhotoKey) {
    throw new AppError("Profile photo not found.", 404, "NOT_FOUND");
  }
  if (!/^bigie-docs\//.test(profile.publicProfilePhotoKey)) {
    throw new AppError("Profile photo not found.", 404, "NOT_FOUND");
  }
  const buffer = await readBigiePrivateObject(profile.publicProfilePhotoKey);
  const stored = await prisma.bigieIdentityDocument.findFirst({
    where: { objectKey: profile.publicProfilePhotoKey, deletedAt: null },
    select: { contentType: true }
  });
  return { buffer, contentType: stored?.contentType ?? "image/jpeg" };
}

export async function sweepExpiredIdentityDocuments(now = new Date()): Promise<number> {
  if ((process.env.BIGIE_IDENTITY_RETENTION_ENFORCEMENT ?? "") !== "enabled") return 0;
  const rows = await prisma.bigieIdentityDocument.findMany({
    where: { deletedAt: null, retentionUntil: { lt: now } },
    select: { id: true, objectKey: true }
  });
  const spaces = bigiePrivateStorageDriver() === "spaces";
  let removed = 0;
  for (const row of rows) {
    await deleteBigiePrivateObject(row.objectKey);
    if (spaces) {
      const config = readPrivateSpacesConfig();
      await activePrivateStore()
        .delete({ bucket: config.backupBucket, key: backupObjectKey(row.objectKey) })
        .catch(() => undefined);
    }
    await prisma.bigieIdentityDocument.update({ where: { id: row.id }, data: { deletedAt: now } });
    removed += 1;
  }
  return removed;
}

export function presentIdentityForAdmin(profile: IdentityProfile, docs: Array<{ id: string; kind: string; reviewStatus: string; contentType: string; byteSize: number }>) {
  return {
    legalName: profile.legalName,
    dateOfBirth: profile.dateOfBirth?.toISOString().slice(0, 10) ?? null,
    age: profile.dateOfBirth ? ageOn(profile.dateOfBirth) : null,
    ageEligible: Boolean(profile.dateOfBirth && ageOn(profile.dateOfBirth) >= 18),
    idDocumentType: profile.idDocumentType,
    idIssuingCountry: profile.idIssuingCountry,
    identityVerifiedAt: profile.identityVerifiedAt?.toISOString() ?? null,
    documents: docs
      .filter((doc) => doc.kind !== "PUBLIC_PROFILE_PHOTO")
      .map((doc) => ({ id: doc.id, kind: doc.kind, reviewStatus: doc.reviewStatus, contentType: doc.contentType, byteSize: doc.byteSize }))
  };
}

export { latest };
