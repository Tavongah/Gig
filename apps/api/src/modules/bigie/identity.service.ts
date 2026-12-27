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

function parseExpiryDate(value: string): Date {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new AppError("Enter the document expiry date.", 422, "DOCUMENT_EXPIRY_REQUIRED");
  }
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month! - 1 || date.getUTCDate() !== day) {
    throw new AppError("Enter a valid document expiry date.", 422, "DOCUMENT_EXPIRY_REQUIRED");
  }
  return date;
}

export function documentExpired(expiresOn: Date | null | undefined, now = new Date()): boolean {
  if (!expiresOn) return false;
  return expiresOn.getTime() < Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
}

export function needsDocumentBack(type: BigieIdDocumentType | string | null | undefined): boolean {
  return type === "NATIONAL_ID" || type === "DRIVER_LICENSE";
}

export function hasPassportDocument(
  profile: { idDocumentType: BigieIdDocumentType | null },
  docs: Array<{ kind: BigieIdentityDocumentKind; reviewStatus: string }>
): boolean {
  const usable = docs.filter((doc) => doc.reviewStatus !== "REJECTED");
  if (usable.some((doc) => doc.kind === "PASSPORT_PAGE")) return true;
  return profile.idDocumentType === "PASSPORT" && usable.some((doc) => doc.kind === "IDENTITY_FRONT");
}

export function assertIdentityReviewer(adminId: string): void {
  const raw = (process.env.BIGIE_IDENTITY_REVIEWER_IDS ?? "").trim();
  if (!raw) return;
  const allowed = new Set(raw.split(",").map((value) => value.trim()).filter(Boolean));
  if (!allowed.has(adminId)) {
    throw new AppError("Identity document access is restricted.", 403, "IDENTITY_ACCESS_DENIED");
  }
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
  residenceCountryCode: string | null;
  idExpiresOn: Date | null;
  accuracyConfirmedAt: Date | null;
  privacyAcknowledgedAt: Date | null;
  identityVerifiedAt: Date | null;
  internationalEligibleAt: Date | null;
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
  residenceCountryCode: true,
  idExpiresOn: true,
  accuracyConfirmedAt: true,
  privacyAcknowledgedAt: true,
  identityVerifiedAt: true,
  internationalEligibleAt: true,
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

export function missingIdentityDetails(profile: IdentityProfile): string[] {
  const missing: string[] = [];
  if (!profile.legalName || profile.legalName.trim().length < 2) missing.push("legalName");
  if (!profile.dateOfBirth) missing.push("dateOfBirth");
  else if (ageOn(profile.dateOfBirth) < 18) missing.push("age");
  if (!profile.idDocumentType) missing.push("idDocumentType");
  if (!profile.idIssuingCountry) missing.push("idIssuingCountry");
  if (!profile.residenceCountryCode) missing.push("residenceCountry");
  if (!profile.idExpiresOn) missing.push("idExpiresOn");
  else if (documentExpired(profile.idExpiresOn)) missing.push("idExpired");
  if (!profile.accuracyConfirmedAt) missing.push("accuracyConfirmed");
  if (!profile.privacyAcknowledgedAt) missing.push("privacyAcknowledged");
  return missing;
}

export function identityDocumentsComplete(
  profile: { idDocumentType: BigieIdDocumentType | string | null },
  docs: Array<{ kind: BigieIdentityDocumentKind | string; reviewStatus: string }>
): boolean {
  const usable = docs.filter((doc) => doc.reviewStatus !== "REJECTED");
  if (!usable.some((doc) => doc.kind === "IDENTITY_FRONT")) return false;
  if (needsDocumentBack(profile.idDocumentType) && !usable.some((doc) => doc.kind === "IDENTITY_BACK")) return false;
  if (!usable.some((doc) => doc.kind === "PROFILE_PHOTO")) return false;
  return true;
}

export function missingIdentity(profile: IdentityProfile, docs: Array<{ kind: BigieIdentityDocumentKind; reviewStatus: string }>): string[] {
  const missing = missingIdentityDetails(profile);
  const usable = docs.filter((doc) => doc.reviewStatus !== "REJECTED");
  if (!usable.some((doc) => doc.kind === "IDENTITY_FRONT")) missing.push("identityFront");
  if (needsDocumentBack(profile.idDocumentType) && !usable.some((doc) => doc.kind === "IDENTITY_BACK")) missing.push("identityBack");
  if (!usable.some((doc) => doc.kind === "PROFILE_PHOTO")) missing.push("profilePhoto");
  return missing;
}

function documentsRequiredToSubmit(): boolean {
  return bigieDocumentUploadsEnabled(process.env);
}

export async function saveIdentityDraft(
  userId: string,
  input: {
    legalName?: string;
    dateOfBirth?: string;
    idDocumentType?: "NATIONAL_ID" | "PASSPORT" | "DRIVER_LICENSE";
    idIssuingCountry?: string;
    residenceCountry?: string;
    idExpiresOn?: string;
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
  const residence = input.residenceCountry ? normalizeCountryCode(input.residenceCountry) : undefined;
  if (input.residenceCountry && !residence) throw new AppError("Choose your country of residence.", 422, "COUNTRY_REQUIRED");
  if (input.privacyAcknowledged && input.privacyNoticeVersion !== BIGIE_IDENTITY_PRIVACY_NOTICE_VERSION) {
    throw new AppError("Acknowledge the current identity privacy notice, including storage in the United States.", 422, "PRIVACY_NOTICE_REQUIRED");
  }
  const dateOfBirth = input.dateOfBirth ? parseDateOfBirth(input.dateOfBirth) : undefined;
  if (dateOfBirth) assertAdult(dateOfBirth);
  const idExpiresOn = input.idExpiresOn ? parseExpiryDate(input.idExpiresOn) : undefined;
  if (idExpiresOn && documentExpired(idExpiresOn)) {
    throw new AppError("The identity document has expired.", 422, "DOCUMENT_EXPIRED");
  }
  const saved = await prisma.helperProfile.update({
    where: { id: profile.id },
    data: {
      legalName: input.legalName?.trim() || undefined,
      dateOfBirth,
      idDocumentType: input.idDocumentType,
      idIssuingCountry: country ?? undefined,
      residenceCountryCode: residence ?? undefined,
      idExpiresOn,
      accuracyConfirmedAt: input.accuracyConfirmed ? new Date() : undefined,
      privacyAcknowledgedAt: input.privacyAcknowledged ? new Date() : undefined
    },
    select: profileSelect
  });
  return saved;
}

export async function uploadIdentityDocument(
  userId: string,
  input: { kind: "IDENTITY_FRONT" | "IDENTITY_BACK" | "PROFILE_PHOTO" | "PASSPORT_PAGE"; file: unknown; claimedType?: string }
) {
  if (!bigieDocumentUploadsEnabled(process.env)) {
    throw new AppError("Document uploads are not available yet.", 403, "DOCUMENT_UPLOADS_DISABLED");
  }
  const profile = await prisma.helperProfile.findUnique({ where: { userId } });
  if (!profile) throw new AppError("Start a Bigie application first.", 404, "HELPER_NOT_FOUND");
  const passportAddon = input.kind === "PASSPORT_PAGE" && profile.status === "APPROVED";
  const pendingDocs = await currentDocuments(profile.id);
  const pendingIncomplete = profile.status === "PENDING" && !identityDocumentsComplete(profile, pendingDocs);
  if (!editable(profile.status) && !passportAddon && !pendingIncomplete) {
    throw new AppError("This application is with DUTS and cannot be edited.", 409, "APPLICATION_LOCKED");
  }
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
  if (profile.status === "APPROVED" || profile.status === "SUSPENDED") {
    throw new AppError("This application cannot be submitted.", 409, "APPLICATION_LOCKED");
  }
  const docs = await currentDocuments(profile.id);
  const missingDetails = missingIdentityDetails(profile);
  if (missingDetails.length) {
    throw new AppError("The application is missing required identity information.", 409, "IDENTITY_INCOMPLETE");
  }
  if (documentsRequiredToSubmit()) {
    await assertIdentityReady(profile.id);
  }
  if (profile.status === "PENDING") {
    return profile;
  }
  const saved = await prisma.helperProfile.update({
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
  await prisma.auditLog.create({
    data: {
      actorId: userId,
      action: "bigie.helper.submit",
      entity: "HelperProfile",
      entityId: profile.id,
      metadata: {
        from: profile.status,
        to: "PENDING",
        documentsComplete: identityDocumentsComplete(profile, docs)
      }
    }
  });
  await (await import("../notifications/participant-notify.js")).noticeHelperDecision(prisma, {
    helperUserId: userId,
    profileId: profile.id,
    decision: "submitted"
  });
  return saved;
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
    select: { status: true, identityVerifiedAt: true, dateOfBirth: true, idExpiresOn: true }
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
  if (documentExpired(profile.idExpiresOn)) {
    throw new AppError("The identity document has expired.", 403, "DOCUMENT_EXPIRED");
  }
  return profile;
}

export function workEligible(profile: { status: HelperStatus; identityVerifiedAt: Date | null; dateOfBirth: Date | null; idExpiresOn?: Date | null } | null): boolean {
  if (!profile || profile.status !== "APPROVED") return false;
  if (!bigieIdentityGateRequired()) return true;
  if (documentExpired(profile.idExpiresOn ?? null)) return false;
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
  const profile = await prisma.helperProfile.findUnique({
    where: { userId },
    select: { id: true, idDocumentType: true, internationalEligibleAt: true, idExpiresOn: true }
  });
  if (!profile?.internationalEligibleAt) {
    throw new AppError("International identity verification is required before this journey.", 403, "TRAVEL_REVIEW_REQUIRED");
  }
  if (documentExpired(profile.idExpiresOn) || (profile.idExpiresOn && profile.idExpiresOn.getTime() < trip.departureAt.getTime())) {
    throw new AppError("The identity document has expired.", 403, "DOCUMENT_EXPIRED");
  }
  const docs = await currentDocuments(profile.id);
  if (!hasPassportDocument(profile, docs)) {
    throw new AppError("A valid passport is required for international delivery.", 403, "PASSPORT_REQUIRED");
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
  if (input.admin) assertIdentityReviewer(input.actorId);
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
    residenceCountry: profile.residenceCountryCode,
    idExpiresOn: profile.idExpiresOn?.toISOString().slice(0, 10) ?? null,
    idExpired: documentExpired(profile.idExpiresOn),
    identityVerifiedAt: profile.identityVerifiedAt?.toISOString() ?? null,
    internationalEligibleAt: profile.internationalEligibleAt?.toISOString() ?? null,
    documentsComplete: identityDocumentsComplete(profile, docs),
    documents: docs
      .filter((doc) => doc.kind !== "PUBLIC_PROFILE_PHOTO")
      .map((doc) => ({ id: doc.id, kind: doc.kind, reviewStatus: doc.reviewStatus, contentType: doc.contentType, byteSize: doc.byteSize }))
  };
}

export { latest };
