/**
 * Synthetic encrypted-storage checks against duts-identity-private.
 * Loads Spaces credentials from the gitignored local file.
 * Generates an ephemeral encryption key in memory. Does not print secrets.
 *
 * Run from apps/api: npx tsx scripts/test-private-spaces-live.ts
 */
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import {
  decryptPrivateDocument,
  encryptedNonce
} from "../src/modules/bigie/private-document-crypto.js";
import {
  activePrivateStore,
  backupObjectKey,
  backupPrivateDocument,
  enforceIdentityRetention,
  putPrivateDocument,
  readPrivateSpacesConfig,
  restorePrivateDocument
} from "../src/modules/bigie/private-spaces.js";
import { assertBigiePrivateStorageConfiguration } from "../src/modules/bigie/private-storage.js";

const here = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(here, "../.env.identity-private.local");
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);
const REPLACEMENT = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64"
);

function loadLocalEnv(path: string): void {
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const split = line.indexOf("=");
    if (split < 1) continue;
    process.env[line.slice(0, split).trim()] = line.slice(split + 1).trim();
  }
}

function denied(error: unknown): boolean {
  const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode;
  const name = (error as { name?: string }).name ?? "";
  return status === 403 || status === 401 || name === "AccessDenied" || name === "Forbidden";
}

async function anonymousStatus(url: string): Promise<number> {
  const response = await fetch(url, { method: "GET", redirect: "manual" });
  return response.status;
}

async function main(): Promise<void> {
  loadLocalEnv(envPath);
  if (!(process.env.BIGIE_PRIVATE_SPACES_ACCESS_KEY_ID ?? "").trim() || !(process.env.BIGIE_PRIVATE_SPACES_SECRET_ACCESS_KEY ?? "").trim()) {
    throw new Error("Private Spaces credentials are not configured in the local file.");
  }
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "live1";
  delete process.env.BIGIE_DOCUMENT_ENCRYPTION_PREVIOUS_KEYS;

  const config = readPrivateSpacesConfig();
  if (config.bucket !== "duts-identity-private" || config.endpoint !== "https://sfo3.digitaloceanspaces.com") {
    throw new Error("Live test is limited to the approved private bucket.");
  }

  const savedKey = process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY;
  delete process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY;
  process.env.NODE_ENV = "test";
  process.env.APP_ENV = "test";
  process.env.BIGIE_PRIVATE_STORAGE_DRIVER = "spaces";
  let missingBlocked = false;
  try {
    assertBigiePrivateStorageConfiguration();
  } catch (error) {
    missingBlocked = error instanceof Error && error.message.includes("encryption configuration is missing");
  }
  if (!missingBlocked) throw new Error("Missing encryption configuration did not prevent collection.");
  console.log("PASS missing encryption configuration prevents collection");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = savedKey;
  assertBigiePrivateStorageConfiguration();

  const store = activePrivateStore();
  const objectKey = `bigie-docs/${randomUUID()}/${randomUUID()}`;
  const secondKey = `bigie-docs/${randomUUID()}/${randomUUID()}`;
  const replacementKey = `bigie-docs/${randomUUID()}/${randomUUID()}`;
  const backupKey = backupObjectKey(objectKey);
  const client = new S3Client({
    region: "us-east-1",
    endpoint: config.endpoint,
    credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey }
  });

  try {
    await putPrivateDocument(store, { bucket: config.bucket, key: objectKey, body: PNG, contentType: "image/png" });
    const raw = await store.get({ bucket: config.bucket, key: objectKey });
    if (raw.equals(PNG) || raw.includes(PNG)) throw new Error("Stored object contains the original image.");
    if (raw.subarray(0, 8).toString("utf8") !== "DUTSGCM1") throw new Error("Stored object is not an encrypted envelope.");
    console.log("PASS raw stored object contains ciphertext, not the original image");

    const opened = decryptPrivateDocument(raw, objectKey);
    if (!opened.equals(PNG)) throw new Error("Authorized retrieval did not return the original bytes.");
    console.log("PASS authorized retrieval decrypts to the exact original bytes");

    const wrong = process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY;
    delete process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY;
    let missingKeyBlocked = false;
    try {
      decryptPrivateDocument(raw, objectKey);
    } catch {
      missingKeyBlocked = true;
    }
    process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    let wrongKeyBlocked = false;
    try {
      decryptPrivateDocument(raw, objectKey);
    } catch {
      wrongKeyBlocked = true;
    }
    process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = wrong;
    if (!missingKeyBlocked || !wrongKeyBlocked) throw new Error("A missing or incorrect key still decrypted the document.");
    console.log("PASS missing or incorrect encryption keys prevent retrieval");

    const tampered = Buffer.from(raw);
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
    let tamperBlocked = false;
    try {
      decryptPrivateDocument(tampered, objectKey);
    } catch {
      tamperBlocked = true;
    }
    if (!tamperBlocked) throw new Error("Modified ciphertext passed authentication.");
    console.log("PASS modified ciphertext fails authentication");

    await putPrivateDocument(store, { bucket: config.bucket, key: secondKey, body: PNG, contentType: "image/png" });
    const second = await store.get({ bucket: config.bucket, key: secondKey });
    if (encryptedNonce(raw).equals(encryptedNonce(second))) throw new Error("Repeated uploads reused a nonce.");
    console.log("PASS repeated uploads use different nonces");

    for (const url of [
      `https://${config.bucket}.sfo3.digitaloceanspaces.com/${objectKey}`,
      `https://sfo3.digitaloceanspaces.com/${config.bucket}/${objectKey}`,
      `https://${config.bucket}.sfo3.digitaloceanspaces.com/`,
      `https://sfo3.digitaloceanspaces.com/${config.bucket}?list-type=2`
    ]) {
      const status = await anonymousStatus(url);
      if (status !== 403 && status !== 401) throw new Error(`Anonymous request was not denied (${status}).`);
    }
    console.log("PASS anonymous retrieval and listing remain denied");

    let isolated = false;
    try {
      await client.send(new ListObjectsV2Command({ Bucket: "gigflowuploads", MaxKeys: 1 }));
    } catch (error) {
      isolated = denied(error);
    }
    if (!isolated) throw new Error("Bucket credential reached gigflowuploads.");
    console.log("PASS bucket credential isolation remains intact");

    await backupPrivateDocument(store, config.bucket, config.backupBucket, objectKey);
    const backup = await store.get({ bucket: config.backupBucket, key: backupKey });
    if (backup.equals(PNG) || backup.includes(PNG) || !backup.equals(raw)) {
      throw new Error("Backup copy is not the encrypted object.");
    }
    console.log("PASS backup copy contains encrypted data only");

    await store.delete({ bucket: config.bucket, key: objectKey });
    await restorePrivateDocument(store, config.bucket, config.backupBucket, objectKey);
    const restored = decryptPrivateDocument(await store.get({ bucket: config.bucket, key: objectKey }), objectKey);
    if (!restored.equals(PNG)) throw new Error("Backup restoration did not decrypt to the original bytes.");
    console.log("PASS backup restoration decrypts with the authorized key");

    await putPrivateDocument(store, { bucket: config.bucket, key: replacementKey, body: REPLACEMENT, contentType: "image/png" });
    await store.delete({ bucket: config.bucket, key: objectKey });
    const replaced = decryptPrivateDocument(await store.get({ bucket: config.bucket, key: replacementKey }), replacementKey);
    if (!replaced.equals(REPLACEMENT)) throw new Error("Replacement did not store the new document.");
    let originalGone = false;
    try {
      await store.get({ bucket: config.bucket, key: objectKey });
    } catch {
      originalGone = true;
    }
    if (!originalGone) throw new Error("Replaced document remained.");
    const expired = await enforceIdentityRetention(
      store,
      config.bucket,
      config.backupBucket,
      [{ objectKey: replacementKey, retentionUntil: new Date("2020-01-01T00:00:00Z"), deletedAt: null }],
      new Date("2026-12-18T00:00:00Z")
    );
    if (expired[0] !== replacementKey) throw new Error("Retention did not select the expired document.");
    let retainedGone = false;
    try {
      await store.get({ bucket: config.bucket, key: replacementKey });
    } catch {
      retainedGone = true;
    }
    if (!retainedGone) throw new Error("Retention did not delete the expired document.");
    console.log("PASS replacement, deletion, and retention remain functional");

    const marketplace = await anonymousStatus("https://gigflowuploads.sfo3.digitaloceanspaces.com/");
    if (marketplace !== 403) throw new Error("Marketplace or backup bucket response changed.");
    console.log("PASS existing marketplace media bucket remains denied to anonymous listing");
  } finally {
    for (const key of [objectKey, secondKey, replacementKey, backupKey]) {
      await store.delete({ bucket: config.bucket, key }).catch(() => undefined);
    }
    client.destroy();
  }
}

main().catch((error) => {
  const message = error instanceof Error ? error.message : "Private storage test failed.";
  console.error(message.replace(/[A-Za-z0-9/+]{20,}/g, "[redacted]"));
  process.exitCode = 1;
});
