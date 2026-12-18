/**
 * Private storage for Bigie documents.
 * The local driver is the default. The Spaces driver is implemented and stays
 * refused on production, pilot, and staging until a later explicit approval.
 * Documents are not served by Vite, Expo, or API static routes.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile, readFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "../../lib/errors.js";
import { malwareScanBlocksUpload, scanUploadedBytes } from "../../lib/malware-scan.js";
import {
  activePrivateStore,
  backupPrivateDocument,
  privateSpacesReady,
  putPrivateDocument,
  readPrivateSpacesConfig,
  restorePrivateDocument
} from "./private-spaces.js";
import {
  decryptPrivateDocument,
  encryptPrivateDocument,
  readDocumentEncryptionConfig
} from "./private-document-crypto.js";

export const BIGIE_DOC_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Operational retention written onto each private document.
 * This is not a legal determination. Compliance review must confirm the period
 * before production document collection is enabled.
 */
export const BIGIE_IDENTITY_RETENTION_DAYS = 365;

const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(here, "../../../.local-private-storage");

export function bigiePrivateStorageDriver(): "local" | "spaces" | "spaces-not-activated" {
  const driver = (process.env.BIGIE_PRIVATE_STORAGE_DRIVER ?? "local").trim().toLowerCase();
  if (driver === "spaces") return privateSpacesReady() ? "spaces" : "spaces-not-activated";
  return "local";
}

export function bigiePrivateStorageRoot(): string {
  const configured = process.env.BIGIE_PRIVATE_STORAGE_DIR?.trim();
  if (!configured) return DEFAULT_ROOT;
  const resolved = resolve(configured);
  if (resolved.includes("\0")) {
    throw new AppError("Private storage path is not valid.", 500, "STORAGE_PATH_INVALID");
  }
  return resolved;
}

function deployedLane(): boolean {
  const node = (process.env.NODE_ENV ?? "").trim().toLowerCase();
  const app = (process.env.APP_ENV ?? "").trim().toLowerCase();
  return node === "production" || app === "production" || app === "pilot" || app === "staging";
}

function uploadsRequested(): boolean {
  const value = (process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED ?? "").trim().toLowerCase();
  return value === "true" || value === "1" || value === "enabled";
}

/** Explicit production authorization. Any other value keeps collection closed. */
export function documentCollectionAuthorized(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.BIGIE_DOCUMENT_COLLECTION ?? "").trim() === "authorized";
}

/**
 * Production, pilot, and staging refuse to start when uploads or the Spaces
 * driver are requested, unless document collection is explicitly authorized
 * and every private-bucket requirement is present. Outside those lanes, Spaces
 * starts only with a dedicated bucket and a declared bucket-scoped key.
 * Credential values are not logged.
 */
export function assertBigiePrivateStorageConfiguration(): void {
  const driver = (process.env.BIGIE_PRIVATE_STORAGE_DRIVER ?? "local").trim().toLowerCase();
  const deployed = deployedLane();
  if (deployed && (driver === "spaces" || uploadsRequested())) {
    if (!documentCollectionAuthorized()) {
      throw new Error(
        "[identity-storage] Production document uploads are not approved. The Spaces driver stays inactive. Refusing to start."
      );
    }
    if (driver !== "spaces" || !uploadsRequested()) {
      throw new Error(
        "[identity-storage] Authorized collection requires the private Spaces driver and document uploads together. Refusing to start."
      );
    }
    if ((process.env.BIGIE_IDENTITY_RETENTION_ENFORCEMENT ?? "").trim() !== "enabled") {
      throw new Error(
        "[identity-storage] Authorized collection requires retention enforcement. Refusing to start."
      );
    }
    readPrivateSpacesConfig();
    readDocumentEncryptionConfig();
    return;
  }
  if (driver === "spaces") {
    readPrivateSpacesConfig();
    readDocumentEncryptionConfig();
  }
}

function assertLocalDriver() {
  if (bigiePrivateStorageDriver() !== "local") {
    throw new AppError(
      "Bigie private storage Spaces driver is prepared but not activated.",
      503,
      "BIGIE_SPACES_NOT_ACTIVATED"
    );
  }
}

export function sniffBigieDocument(buffer: Buffer): { contentType: string; extension: string } {
  if (buffer.length < 12) {
    throw new AppError("That file type is not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  if (buffer[0] === 0x4d && buffer[1] === 0x5a) {
    throw new AppError("Executable files are not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  if (buffer[0] === 0x7f && buffer[1] === 0x45 && buffer[2] === 0x4c && buffer[3] === 0x46) {
    throw new AppError("Executable files are not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  if (buffer[0] === 0x23 && buffer[1] === 0x21) {
    throw new AppError("Active content files are not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  const head = buffer.subarray(0, 16).toString("latin1");
  if (/^\s*<(html|script|svg|iframe)/i.test(head)) {
    throw new AppError("Active content files are not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { contentType: "image/png", extension: "png" };
  }
  if (head.startsWith("RIFF") && buffer.subarray(8, 12).toString("latin1") === "WEBP") {
    return { contentType: "image/webp", extension: "webp" };
  }
  if (head.startsWith("%PDF")) {
    return { contentType: "application/pdf", extension: "pdf" };
  }
  throw new AppError("That file type is not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
}

export function parseBigieDocumentBuffer(raw: unknown): Buffer {
  if (Buffer.isBuffer(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) {
    throw new AppError("Attach a document file.", 422, "DOCUMENT_REQUIRED");
  }
  const trimmed = raw.trim();
  const comma = trimmed.indexOf(",");
  const payload = trimmed.startsWith("data:") && comma >= 0 ? trimmed.slice(comma + 1) : trimmed;
  let buffer: Buffer;
  try {
    buffer = Buffer.from(payload, "base64");
  } catch {
    throw new AppError("That file could not be read.", 422, "DOCUMENT_INVALID");
  }
  if (!buffer.length) throw new AppError("Attach a document file.", 422, "DOCUMENT_REQUIRED");
  if (buffer.length > BIGIE_DOC_MAX_BYTES) {
    throw new AppError("This document is too large.", 413, "DOCUMENT_TOO_LARGE");
  }
  return buffer;
}

export function assertAllowedContentType(contentType: string) {
  if (!ALLOWED.has(contentType)) {
    throw new AppError("That file type is not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
}

export function makeBigieDocumentKey(userId: string, docId: string): string {
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !/^[0-9a-f-]{36}$/i.test(docId)) {
    throw new AppError("Document key is not valid.", 400, "DOCUMENT_KEY_INVALID");
  }
  return `bigie-docs/${userId}/${docId}`;
}

export function assertSafeObjectKey(objectKey: string, userId?: string) {
  if (objectKey.includes("\0") || objectKey.includes("..") || objectKey.includes("\\") || objectKey.startsWith("/")) {
    throw new AppError("Document key is not valid.", 400, "DOCUMENT_KEY_INVALID");
  }
  if (!/^bigie-docs\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(objectKey)) {
    throw new AppError("Document key is not valid.", 400, "DOCUMENT_KEY_INVALID");
  }
  if (userId && !objectKey.startsWith(`bigie-docs/${userId}/`)) {
    throw new AppError("Document key is not valid.", 400, "DOCUMENT_KEY_INVALID");
  }
}

function absolutePathForKey(objectKey: string): string {
  assertSafeObjectKey(objectKey);
  const root = bigiePrivateStorageRoot();
  const absolute = resolve(root, objectKey.split("/").join(sep));
  const normalizedRoot = normalize(root + sep);
  const normalizedFile = normalize(absolute);
  if (!normalizedFile.startsWith(normalizedRoot) && normalizedFile !== normalize(root)) {
    throw new AppError("Document key is not valid.", 400, "DOCUMENT_KEY_INVALID");
  }
  return absolute;
}

async function validatedDocument(input: { userId: string; buffer: Buffer; claimedType?: string }) {
  if (input.buffer.length > BIGIE_DOC_MAX_BYTES) {
    throw new AppError("This document is too large.", 413, "DOCUMENT_TOO_LARGE");
  }
  const sniffed = sniffBigieDocument(input.buffer);
  if (input.claimedType && input.claimedType !== sniffed.contentType) {
    throw new AppError("That file type is not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  assertAllowedContentType(sniffed.contentType);
  const scan = await scanUploadedBytes(input.buffer);
  if (malwareScanBlocksUpload(scan)) {
    throw new AppError(
      scan.status === "rejected" ? "That file was rejected by the malware scanner." : "Document scanning is unavailable.",
      422,
      scan.status === "rejected" ? "DOCUMENT_MALWARE_REJECTED" : "DOCUMENT_SCAN_UNAVAILABLE"
    );
  }
  const id = randomUUID();
  return {
    id,
    objectKey: makeBigieDocumentKey(input.userId, id),
    contentType: sniffed.contentType,
    byteSize: input.buffer.length,
    sha256: createHash("sha256").update(input.buffer).digest("hex")
  };
}

export async function writeBigiePrivateObject(input: {
  userId: string;
  buffer: Buffer;
  claimedType?: string;
}): Promise<{
  id: string;
  objectKey: string;
  contentType: string;
  byteSize: number;
  sha256: string;
}> {
  const stored = await validatedDocument(input);
  if (bigiePrivateStorageDriver() === "spaces") {
    const config = readPrivateSpacesConfig();
    const store = activePrivateStore();
    await putPrivateDocument(store, {
      bucket: config.bucket,
      key: stored.objectKey,
      body: input.buffer,
      contentType: stored.contentType
    });
    try {
      await backupPrivateDocument(store, config.bucket, config.backupBucket, stored.objectKey);
    } catch (error) {
      await store.delete({ bucket: config.bucket, key: stored.objectKey }).catch(() => undefined);
      throw error;
    }
    return stored;
  }
  assertLocalDriver();
  const envelope = encryptPrivateDocument(input.buffer, stored.objectKey);
  const absolute = absolutePathForKey(stored.objectKey);
  await mkdir(dirname(absolute), { recursive: true });
  try {
    await writeFile(absolute, envelope, { flag: "wx" });
  } catch {
    throw new AppError("That document could not be stored.", 500, "DOCUMENT_STORE_FAILED");
  }
  return stored;
}

export async function readBigiePrivateObject(objectKey: string): Promise<Buffer> {
  assertSafeObjectKey(objectKey);
  if (bigiePrivateStorageDriver() === "spaces") {
    const config = readPrivateSpacesConfig();
    try {
      const stored = await activePrivateStore().get({ bucket: config.bucket, key: objectKey });
      return decryptPrivateDocument(stored, objectKey);
    } catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
    }
  }
  assertLocalDriver();
  try {
    const stored = await readFile(absolutePathForKey(objectKey));
    return decryptPrivateDocument(stored, objectKey);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  }
}

export async function deleteBigiePrivateObject(objectKey: string): Promise<void> {
  assertSafeObjectKey(objectKey);
  if (bigiePrivateStorageDriver() === "spaces") {
    const config = readPrivateSpacesConfig();
    const store = activePrivateStore();
    await store.delete({ bucket: config.bucket, key: objectKey }).catch(() => undefined);
    return;
  }
  try {
    await unlink(absolutePathForKey(objectKey));
  } catch {
    // Missing file after a failed DB write is already cleaned up.
  }
}

export async function restoreBigiePrivateObject(objectKey: string): Promise<void> {
  assertSafeObjectKey(objectKey);
  if (bigiePrivateStorageDriver() !== "spaces") {
    throw new AppError("Private backup restoration is available for the dedicated Spaces bucket.", 503, "DOCUMENT_BACKUP_UNAVAILABLE");
  }
  const config = readPrivateSpacesConfig();
  await restorePrivateDocument(activePrivateStore(), config.bucket, config.backupBucket, objectKey);
}

export async function deleteBigiePrivateObjects(keys: string[]): Promise<number> {
  let removed = 0;
  for (const key of keys) {
    try {
      await deleteBigiePrivateObject(key);
      removed += 1;
    } catch {
      // keep going
    }
  }
  return removed;
}

export { join };
