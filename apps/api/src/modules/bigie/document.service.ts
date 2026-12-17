import {
  BigieDocumentKind,
  BigieTransportMethod,
  BigieVerificationStatus,
  Prisma
} from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { assertExpectedStamp } from "./admin-list.js";
import { bigieDocumentUploadsEnabled } from "@gigflow/shared";
import { isMotorizedMethod } from "./eligibility.service.js";
import {
  deleteBigiePrivateObject,
  parseBigieDocumentBuffer,
  readBigiePrivateObject,
  writeBigiePrivateObject
} from "./private-storage.js";

const DOC_KINDS = new Set<string>(["LICENCE", "REGISTRATION", "INSURANCE", "SUITABILITY_PHOTO"]);

function presentDocument(row: {
  id: string;
  transportProfileId: string;
  vehicleId: string | null;
  kind: BigieDocumentKind;
  contentType: string;
  byteSize: number;
  uploadedAt: Date;
  reviewStatus: BigieVerificationStatus;
  reviewedAt: Date | null;
  expiresAt: Date | null;
  rejectionReason: string | null;
}) {
  return {
    id: row.id,
    transportProfileId: row.transportProfileId,
    vehicleId: row.vehicleId,
    kind: row.kind,
    contentType: row.contentType,
    byteSize: row.byteSize,
    uploadedAt: row.uploadedAt.toISOString(),
    reviewStatus: row.reviewStatus,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    rejectionReason: row.rejectionReason,
    verificationClaim: "duts_operating_check_not_legal" as const,
    verificationNote:
      "This is a DUTS operating document check. Upload is not verification. It is not a legal or insurance conclusion."
  };
}

async function rollupProfileChecks(tx: Prisma.TransactionClient, transportProfileId: string) {
  const docs = await tx.bigieTransportDocument.findMany({
    where: { transportProfileId },
    select: { kind: true, reviewStatus: true }
  });
  function rollup(kind: BigieDocumentKind): BigieVerificationStatus {
    const rows = docs.filter((doc) => doc.kind === kind);
    if (!rows.length) return BigieVerificationStatus.NOT_SUBMITTED;
    if (rows.some((doc) => doc.reviewStatus === BigieVerificationStatus.VERIFIED)) {
      return BigieVerificationStatus.VERIFIED;
    }
    if (rows.some((doc) => doc.reviewStatus === BigieVerificationStatus.SUBMITTED)) {
      return BigieVerificationStatus.SUBMITTED;
    }
    if (rows.some((doc) => doc.reviewStatus === BigieVerificationStatus.REJECTED)) {
      return BigieVerificationStatus.REJECTED;
    }
    return BigieVerificationStatus.NOT_SUBMITTED;
  }
  await tx.bigieTransportProfile.update({
    where: { id: transportProfileId },
    data: {
      licenceStatus: rollup("LICENCE"),
      registrationStatus: rollup("REGISTRATION"),
      insuranceStatus: rollup("INSURANCE"),
      suitabilityStatus: rollup("SUITABILITY_PHOTO")
    }
  });
}

function parseExpiresAt(value: unknown): Date | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string") throw new AppError("Expiry date is not valid.", 422, "VALIDATION_ERROR");
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new AppError("Expiry date is not valid.", 422, "VALIDATION_ERROR");
  return date;
}

export async function uploadTransportDocument(
  userId: string,
  input: {
    method: string;
    kind: string;
    vehicleId?: string | null;
    file: unknown;
    claimedType?: string;
    expiresAt?: unknown;
  }
) {
  if (!isMotorizedMethod(input.method)) {
    throw new AppError(
      input.method === "WALKER" ? "Walker does not use motor vehicle documents." : "This way of travelling does not use a vehicle record.",
      422,
      "WALKER_NO_VEHICLE"
    );
  }
  if (!bigieDocumentUploadsEnabled(process.env)) {
    throw new AppError("Document uploads are not available yet.", 403, "DOCUMENT_UPLOADS_DISABLED");
  }
  if (!DOC_KINDS.has(input.kind)) {
    throw new AppError("Choose licence, registration, insurance, or a vehicle photo.", 422, "VALIDATION_ERROR");
  }
  const kind = input.kind as BigieDocumentKind;
  const profile = await prisma.bigieTransportProfile.findUnique({
    where: { userId_method: { userId, method: input.method as BigieTransportMethod } }
  });
  if (!profile) throw new AppError("Apply for that transport method first.", 404, "TRANSPORT_NOT_FOUND");

  let vehicleId: string | null = null;
  if (kind === "LICENCE") {
    if (input.vehicleId) {
      throw new AppError("A driver licence is attached to the method, not a vehicle.", 422, "VALIDATION_ERROR");
    }
  } else {
    if (!input.vehicleId) {
      throw new AppError("Choose the vehicle this document belongs to.", 422, "VALIDATION_ERROR");
    }
    const vehicle = await prisma.bigieTransportVehicle.findUnique({ where: { id: input.vehicleId } });
    if (!vehicle || vehicle.userId !== userId || vehicle.transportProfileId !== profile.id) {
      throw new AppError("Vehicle not found.", 404, "VEHICLE_NOT_FOUND");
    }
    vehicleId = vehicle.id;
  }

  const buffer = parseBigieDocumentBuffer(input.file);
  const stored = await writeBigiePrivateObject({
    userId,
    buffer,
    claimedType: typeof input.claimedType === "string" ? input.claimedType : undefined
  });

  try {
    const document = await prisma.$transaction(async (tx) => {
      const created = await tx.bigieTransportDocument.create({
        data: {
          id: stored.id,
          transportProfileId: profile.id,
          vehicleId,
          userId,
          kind,
          objectKey: stored.objectKey,
          contentType: stored.contentType,
          byteSize: stored.byteSize,
          sha256: stored.sha256,
          uploadedById: userId,
          reviewStatus: BigieVerificationStatus.SUBMITTED,
          expiresAt: parseExpiresAt(input.expiresAt)
        }
      });
      await rollupProfileChecks(tx, profile.id);
      await tx.auditLog.create({
        data: {
          actorId: userId,
          action: "bigie.document.upload",
          entity: "BigieTransportDocument",
          entityId: created.id,
          metadata: {
            documentId: created.id,
            kind,
            contentType: stored.contentType,
            byteSize: stored.byteSize,
            vehicleId
          }
        }
      });
      const user = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { roles: true, defaultRole: true, accountStatus: true }
      });
      if (user.roles.includes("WORKER") === false && user.defaultRole !== "CLIENT") {
        // no role grants
      }
      return created;
    });
    return { document: presentDocument(document) };
  } catch (error) {
    await deleteBigiePrivateObject(stored.objectKey);
    throw error;
  }
}

export async function listMyDocuments(userId: string) {
  const rows = await prisma.bigieTransportDocument.findMany({
    where: { userId },
    orderBy: { uploadedAt: "desc" }
  });
  return { documents: rows.map(presentDocument) };
}

export async function listAdminDocuments(profileId: string) {
  const profile = await prisma.bigieTransportProfile.findUnique({
    where: { id: profileId },
    select: { id: true }
  });
  if (!profile) throw new AppError("Transport application not found.", 404, "TRANSPORT_NOT_FOUND");
  const rows = await prisma.bigieTransportDocument.findMany({
    where: { transportProfileId: profileId },
    orderBy: { uploadedAt: "desc" }
  });
  return { documents: rows.map(presentDocument) };
}

export async function reviewDocument(
  documentId: string,
  adminId: string,
  nextStatus: "VERIFIED" | "REJECTED",
  reason?: string,
  expectedUpdatedAt?: string
) {
  const document = await prisma.bigieTransportDocument.findUnique({ where: { id: documentId } });
  if (!document) throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  if (document.userId === adminId) {
    throw new AppError("You can't review your own document.", 403, "SELF_APPROVAL");
  }
  assertExpectedStamp(
    (document.reviewedAt ?? document.uploadedAt).toISOString(),
    expectedUpdatedAt,
    "This document changed. Refresh and try again.",
    "DOCUMENT_STALE"
  );
  if (document.reviewStatus === nextStatus) return presentDocument(document);
  const allowRejectVerified =
    document.reviewStatus === BigieVerificationStatus.VERIFIED && nextStatus === "REJECTED";
  if (document.reviewStatus !== BigieVerificationStatus.SUBMITTED && !allowRejectVerified) {
    throw new AppError("Only a submitted document can take this review.", 409, "INVALID_STATUS_TRANSITION");
  }

  const presented = await prisma.$transaction(async (tx) => {
    const updated = await tx.bigieTransportDocument.update({
      where: { id: documentId },
      data: {
        reviewStatus: nextStatus,
        reviewedAt: new Date(),
        reviewedById: adminId,
        rejectionReason: nextStatus === "REJECTED" ? reason?.trim().slice(0, 500) || null : null
      }
    });
    await rollupProfileChecks(tx, document.transportProfileId);
    await tx.auditLog.create({
      data: {
        actorId: adminId,
        action: nextStatus === "VERIFIED" ? "bigie.document.verify" : "bigie.document.reject",
        entity: "BigieTransportDocument",
        entityId: documentId,
        metadata: { documentId, kind: document.kind, reviewStatus: nextStatus }
      }
    });
    await (await import("../notifications/participant-notify.js")).noticeDocumentCheck(tx, {
      helperUserId: document.userId,
      documentId,
      status: nextStatus
    });
    return presentDocument(updated);
  });
  const { afterOutboxCommit } = await import("../notifications/outbox.service.js");
  await afterOutboxCommit();
  return presented;
}

export async function streamDocument(input: {
  documentId: string;
  actorId: string;
  admin: boolean;
}): Promise<{ buffer: Buffer; contentType: string; documentId: string }> {
  const document = await prisma.bigieTransportDocument.findUnique({ where: { id: input.documentId } });
  if (!document) throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  if (!input.admin && document.userId !== input.actorId) {
    throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  }
  const buffer = await readBigiePrivateObject(document.objectKey);
  await prisma.auditLog.create({
    data: {
      actorId: input.actorId,
      action: "bigie.document.access",
      entity: "BigieTransportDocument",
      entityId: document.id,
      metadata: { documentId: document.id, admin: input.admin }
    }
  });
  return { buffer, contentType: document.contentType, documentId: document.id };
}

export async function deleteTestOwnedDocuments(userIds: string[]) {
  if (!userIds.length) return { documents: 0, files: 0 };
  const rows = await prisma.bigieTransportDocument.findMany({
    where: { userId: { in: userIds } },
    select: { objectKey: true }
  });
  await prisma.bigieTransportDocument.deleteMany({ where: { userId: { in: userIds } } });
  let files = 0;
  for (const row of rows) {
    await deleteBigiePrivateObject(row.objectKey);
    files += 1;
  }
  return { documents: rows.length, files };
}
