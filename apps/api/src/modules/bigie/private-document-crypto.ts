/**
 * Application-level encryption for private Bigie documents.
 * Keys stay in process environment. They are never written beside ciphertext.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { AppError } from "../../lib/errors.js";

const MAGIC = Buffer.from("DUTSGCM1");
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

export type DocumentEncryptionConfig = {
  version: string;
  current: Buffer;
  previous: Map<string, Buffer>;
};

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

function decodeKey(raw: string): Buffer | null {
  if (!raw) return null;
  let key: Buffer;
  try {
    key = Buffer.from(raw, "base64");
  } catch {
    return null;
  }
  if (key.length !== KEY_BYTES) return null;
  if (key.toString("base64") !== raw && key.toString("base64").replace(/=+$/, "") !== raw.replace(/=+$/, "")) {
    return null;
  }
  return key;
}

function parsePrevious(raw: string): Map<string, Buffer> {
  const previous = new Map<string, Buffer>();
  if (!raw) return previous;
  for (const part of raw.split(",")) {
    const split = part.indexOf(":");
    if (split < 1) {
      throw new Error("[identity-storage] Previous document encryption keys are invalid. Refusing to start.");
    }
    const version = part.slice(0, split).trim();
    const key = decodeKey(part.slice(split + 1).trim());
    if (!/^[A-Za-z0-9._-]{1,32}$/.test(version) || !key) {
      throw new Error("[identity-storage] Previous document encryption keys are invalid. Refusing to start.");
    }
    previous.set(version, key);
  }
  return previous;
}

export function readDocumentEncryptionConfig(env: NodeJS.ProcessEnv = process.env): DocumentEncryptionConfig {
  const version = clean(env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION);
  const raw = clean(env.BIGIE_DOCUMENT_ENCRYPTION_KEY);
  const current = decodeKey(raw);
  if (!/^[A-Za-z0-9._-]{1,32}$/.test(version) || !current) {
    throw new Error("[identity-storage] Document encryption configuration is missing or invalid. Refusing to start.");
  }
  const spacesKey = clean(env.BIGIE_PRIVATE_SPACES_ACCESS_KEY_ID);
  const spacesSecret = clean(env.BIGIE_PRIVATE_SPACES_SECRET_ACCESS_KEY);
  if ((spacesKey && raw === spacesKey) || (spacesSecret && raw === spacesSecret)) {
    throw new Error("[identity-storage] Document encryption key must be separate from Spaces credentials. Refusing to start.");
  }
  return { version, current, previous: parsePrevious(clean(env.BIGIE_DOCUMENT_ENCRYPTION_PREVIOUS_KEYS)) };
}

export function documentEncryptionReady(env: NodeJS.ProcessEnv = process.env): boolean {
  try {
    readDocumentEncryptionConfig(env);
    return true;
  } catch {
    return false;
  }
}

function keyForVersion(config: DocumentEncryptionConfig, version: string): Buffer {
  if (version === config.version) return config.current;
  const previous = config.previous.get(version);
  if (!previous) {
    throw new AppError("Document could not be decrypted.", 503, "DOCUMENT_DECRYPT_FAILED");
  }
  return previous;
}

export function isEncryptedDocument(body: Buffer): boolean {
  return body.length >= MAGIC.length + 1 + NONCE_BYTES + TAG_BYTES && body.subarray(0, MAGIC.length).equals(MAGIC);
}

export function encryptPrivateDocument(plaintext: Buffer, objectKey: string, env: NodeJS.ProcessEnv = process.env): Buffer {
  const config = readDocumentEncryptionConfig(env);
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", config.current, nonce);
  cipher.setAAD(Buffer.from(objectKey, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  const version = Buffer.from(config.version, "utf8");
  return Buffer.concat([MAGIC, Buffer.from([version.length]), version, nonce, tag, ciphertext]);
}

export function decryptPrivateDocument(envelope: Buffer, objectKey: string, env: NodeJS.ProcessEnv = process.env): Buffer {
  const config = readDocumentEncryptionConfig(env);
  if (!isEncryptedDocument(envelope)) {
    throw new AppError("Document could not be decrypted.", 503, "DOCUMENT_DECRYPT_FAILED");
  }
  const versionLength = envelope[MAGIC.length] ?? 0;
  const versionStart = MAGIC.length + 1;
  const versionEnd = versionStart + versionLength;
  const nonceStart = versionEnd;
  const tagStart = nonceStart + NONCE_BYTES;
  const dataStart = tagStart + TAG_BYTES;
  if (versionLength < 1 || dataStart > envelope.length) {
    throw new AppError("Document could not be decrypted.", 503, "DOCUMENT_DECRYPT_FAILED");
  }
  const version = envelope.subarray(versionStart, versionEnd).toString("utf8");
  const nonce = envelope.subarray(nonceStart, tagStart);
  const tag = envelope.subarray(tagStart, dataStart);
  const ciphertext = envelope.subarray(dataStart);
  try {
    const decipher = createDecipheriv("aes-256-gcm", keyForVersion(config, version), nonce);
    decipher.setAAD(Buffer.from(objectKey, "utf8"));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("Document could not be decrypted.", 503, "DOCUMENT_DECRYPT_FAILED");
  }
}

export function encryptedNonce(envelope: Buffer): Buffer {
  if (!isEncryptedDocument(envelope)) {
    throw new AppError("Document could not be decrypted.", 503, "DOCUMENT_DECRYPT_FAILED");
  }
  const versionLength = envelope[MAGIC.length] ?? 0;
  const nonceStart = MAGIC.length + 1 + versionLength;
  return Buffer.from(envelope.subarray(nonceStart, nonceStart + NONCE_BYTES));
}
