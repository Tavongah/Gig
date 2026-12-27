/**
 * Local regression helper. Attaches a reviewable passport and face photo
 * to an existing helper application. Does not change the application status.
 */
import { randomBytes } from "node:crypto";
import { prisma } from "../src/config/prisma.js";
import { writeBigiePrivateObject } from "../src/modules/bigie/private-storage.js";

if (!process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY) {
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

export async function attachReviewableIdentity(userId: string) {
  const profile = await prisma.helperProfile.findUnique({ where: { userId } });
  if (!profile) throw new Error("Helper application is missing.");
  const front = await writeBigiePrivateObject({ userId, buffer: PNG, claimedType: "image/png" });
  const photo = await writeBigiePrivateObject({ userId, buffer: PNG, claimedType: "image/png" });
  await prisma.helperProfile.update({
    where: { id: profile.id },
    data: {
      legalName: "Test Applicant",
      dateOfBirth: new Date("1990-01-01T00:00:00.000Z"),
      idDocumentType: "PASSPORT",
      idIssuingCountry: "GB",
      residenceCountryCode: "GB",
      idExpiresOn: new Date("2032-01-01T00:00:00.000Z"),
      accuracyConfirmedAt: new Date(),
      privacyAcknowledgedAt: new Date()
    }
  });
  await prisma.bigieIdentityDocument.createMany({
    data: [
      {
        helperProfileId: profile.id,
        userId,
        kind: "IDENTITY_FRONT",
        objectKey: front.objectKey,
        contentType: front.contentType,
        byteSize: front.byteSize,
        sha256: front.sha256,
        retentionUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      },
      {
        helperProfileId: profile.id,
        userId,
        kind: "PROFILE_PHOTO",
        objectKey: photo.objectKey,
        contentType: photo.contentType,
        byteSize: photo.byteSize,
        sha256: photo.sha256,
        retentionUntil: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
      }
    ]
  });
  return profile.id;
}
