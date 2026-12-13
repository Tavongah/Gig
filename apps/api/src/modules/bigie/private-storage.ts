/**
 * Local private storage for Bigie documents.
 * Not served by Vite, Expo, or API static routes. Not DigitalOcean Spaces.
 * Production Spaces compatibility is prepared but not activated.
 */
import { createHash, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile, readFile } from "node:fs/promises";
import { dirname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { AppError } from "../../lib/errors.js";
import { malwareScanBlocksUpload, scanUploadedBytes } from "../../lib/malware-scan.js";

export const BIGIE_DOC_MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const here = dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT = resolve(here, "../../../.local-private-storage");

export function bigiePrivateStorageDriver(): "local" | "spaces-not-activated" {
  const driver = (process.env.BIGIE_PRIVATE_STORAGE_DRIVER ?? "local").trim().toLowerCase();
  if (driver === "spaces") return "spaces-not-activated";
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
  assertLocalDriver();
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
  const objectKey = makeBigieDocumentKey(input.userId, id);
  const absolute = absolutePathForKey(objectKey);
  await mkdir(dirname(absolute), { recursive: true });
  try {
    await writeFile(absolute, input.buffer, { flag: "wx" });
  } catch {
    throw new AppError("That document could not be stored.", 500, "DOCUMENT_STORE_FAILED");
  }
  return {
    id,
    objectKey,
    contentType: sniffed.contentType,
    byteSize: input.buffer.length,
    sha256: createHash("sha256").update(input.buffer).digest("hex")
  };
}

export async function readBigiePrivateObject(objectKey: string): Promise<Buffer> {
  assertLocalDriver();
  assertSafeObjectKey(objectKey);
  try {
    return await readFile(absolutePathForKey(objectKey));
  } catch {
    throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
  }
}

export async function deleteBigiePrivateObject(objectKey: string): Promise<void> {
  assertSafeObjectKey(objectKey);
  try {
    await unlink(absolutePathForKey(objectKey));
  } catch {
    // Missing file after a failed DB write is already cleaned up.
  }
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
