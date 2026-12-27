/**
 * Dedicated private document store.
 * Production boot still refuses this driver until a later approval.
 * Objects are private, encrypted, and never given a public URL.
 * Marketplace buckets and marketplace credentials are rejected.
 * Account-wide Spaces keys are rejected until a bucket-scoped key is declared.
 */
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client
} from "@aws-sdk/client-s3";
import { AppError } from "../../lib/errors.js";
import {
  decryptPrivateDocument,
  encryptPrivateDocument,
  isEncryptedDocument,
  readDocumentEncryptionConfig
} from "./private-document-crypto.js";
const PUBLIC_MEDIA_BUCKETS = new Set(["gigflow-uploads"]);

export type PrivateObjectHead = {
  serverSideEncryption?: string;
  contentLength?: number;
};

export type PrivateObjectStore = {
  put(input: { bucket: string; key: string; body: Buffer; contentType: string }): Promise<PrivateObjectHead>;
  get(input: { bucket: string; key: string }): Promise<Buffer>;
  delete(input: { bucket: string; key: string }): Promise<void>;
  copy(input: { sourceBucket: string; destBucket: string; fromKey: string; toKey: string }): Promise<PrivateObjectHead>;
};

export type PrivateSpacesConfig = {
  bucket: string;
  backupBucket: string;
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  keyScope: "bucket";
};

let testStore: PrivateObjectStore | null = null;

export function setPrivateObjectStoreForTests(store: PrivateObjectStore | null): void {
  testStore = store;
}

export function privateObjectPutFields(): { ACL: "private" } {
  return { ACL: "private" };
}

export function assertEncryptedEnvelope(body: Buffer): void {
  if (!isEncryptedDocument(body)) {
    throw new AppError("Private document storage did not confirm encryption at rest.", 503, "DOCUMENT_ENCRYPTION_UNCONFIRMED");
  }
}

function clean(value: string | undefined): string {
  return (value ?? "").trim();
}

export function readPrivateSpacesConfig(env: NodeJS.ProcessEnv = process.env): PrivateSpacesConfig {
  const bucket = clean(env.BIGIE_PRIVATE_SPACES_BUCKET);
  const endpoint = clean(env.BIGIE_PRIVATE_SPACES_ENDPOINT);
  const accessKeyId = clean(env.BIGIE_PRIVATE_SPACES_ACCESS_KEY_ID);
  const secretAccessKey = clean(env.BIGIE_PRIVATE_SPACES_SECRET_ACCESS_KEY);
  const marketplaceBucket = clean(env.SPACES_BUCKET || env.S3_BUCKET);
  const marketplaceKey = clean(env.SPACES_ACCESS_KEY_ID || env.AWS_ACCESS_KEY_ID);
  const marketplaceSecret = clean(env.SPACES_SECRET_ACCESS_KEY || env.AWS_SECRET_ACCESS_KEY);
  const backupBucket = clean(env.BIGIE_PRIVATE_SPACES_BACKUP_BUCKET);
  const scope = clean(env.BIGIE_PRIVATE_SPACES_KEY_SCOPE).toLowerCase();

  if (!bucket || !backupBucket || !endpoint.startsWith("https://") || !accessKeyId || !secretAccessKey) {
    throw new Error("[identity-storage] Private Spaces configuration is incomplete. Refusing to start.");
  }
  if (backupBucket === bucket) {
    throw new Error("[identity-storage] Identity backup storage must use a separate private bucket. Refusing to start.");
  }
  if (PUBLIC_MEDIA_BUCKETS.has(bucket) || PUBLIC_MEDIA_BUCKETS.has(backupBucket) || (marketplaceBucket && (bucket === marketplaceBucket || backupBucket === marketplaceBucket))) {
    throw new Error("[identity-storage] Identity documents require a dedicated private bucket. Refusing to start.");
  }
  if (scope !== "bucket") {
    throw new Error(
      "[identity-storage] Account-wide Spaces credentials are not accepted. Create a key limited to the private document bucket and set BIGIE_PRIVATE_SPACES_KEY_SCOPE=bucket. Refusing to start."
    );
  }
  if ((marketplaceKey && accessKeyId === marketplaceKey) || (marketplaceSecret && secretAccessKey === marketplaceSecret)) {
    throw new Error("[identity-storage] Marketplace storage credentials cannot be reused for identity documents. Refusing to start.");
  }
  return { bucket, backupBucket, endpoint, accessKeyId, secretAccessKey, keyScope: "bucket" };
}

export function privateSpacesReady(env: NodeJS.ProcessEnv = process.env): boolean {
  if (clean(env.BIGIE_PRIVATE_STORAGE_DRIVER).toLowerCase() !== "spaces") return false;
  try {
    readPrivateSpacesConfig(env);
    return true;
  } catch {
    return false;
  }
}

function requireConfig(): PrivateSpacesConfig {
  return readPrivateSpacesConfig();
}

let liveClient: S3Client | null = null;

function liveStore(): PrivateObjectStore {
  const config = requireConfig();
  if (!liveClient) {
    liveClient = new S3Client({
      region: "us-east-1",
      endpoint: config.endpoint,
      credentials: {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey
      },
      forcePathStyle: false
    });
  }
  const client = liveClient;
  return {
    async put(input) {
      await client.send(
        new PutObjectCommand({
          Bucket: input.bucket,
          Key: input.key,
          Body: input.body,
          ContentType: input.contentType,
          ...privateObjectPutFields()
        })
      );
      const head = await client.send(new HeadObjectCommand({ Bucket: input.bucket, Key: input.key }));
      return {
        serverSideEncryption: head.ServerSideEncryption,
        contentLength: head.ContentLength
      };
    },
    async get(input) {
      const result = await client.send(new GetObjectCommand({ Bucket: input.bucket, Key: input.key }));
      const bytes = await result.Body?.transformToByteArray();
      if (!bytes) throw new AppError("Document not found.", 404, "DOCUMENT_NOT_FOUND");
      return Buffer.from(bytes);
    },
    async delete(input) {
      await client.send(new DeleteObjectCommand({ Bucket: input.bucket, Key: input.key }));
    },
    async copy(input) {
      await client.send(
        new CopyObjectCommand({
          Bucket: input.destBucket,
          Key: input.toKey,
          CopySource: `${input.sourceBucket}/${input.fromKey}`,
          ACL: "private",
          MetadataDirective: "REPLACE"
        })
      );
      const head = await client.send(new HeadObjectCommand({ Bucket: input.destBucket, Key: input.toKey }));
      return { serverSideEncryption: head.ServerSideEncryption, contentLength: head.ContentLength };
    }
  };
}

export function activePrivateStore(): PrivateObjectStore {
  return testStore ?? liveStore();
}

export function backupObjectKey(objectKey: string): string {
  if (!/^bigie-docs\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(objectKey)) {
    throw new AppError("Document key is not valid.", 400, "DOCUMENT_KEY_INVALID");
  }
  return objectKey.replace(/^bigie-docs\//, "bigie-docs-backup/");
}

export async function putPrivateDocument(
  store: PrivateObjectStore,
  input: { bucket: string; key: string; body: Buffer; contentType: string }
): Promise<void> {
  readDocumentEncryptionConfig();
  const envelope = encryptPrivateDocument(input.body, input.key);
  await store.put({ ...input, body: envelope, contentType: "application/octet-stream" });
  try {
    const stored = await store.get({ bucket: input.bucket, key: input.key });
    assertEncryptedEnvelope(stored);
    const opened = decryptPrivateDocument(stored, input.key);
    if (!opened.equals(input.body)) {
      throw new AppError("Private document storage did not confirm encryption at rest.", 503, "DOCUMENT_ENCRYPTION_UNCONFIRMED");
    }
  } catch (error) {
    await store.delete({ bucket: input.bucket, key: input.key }).catch(() => undefined);
    throw error;
  }
}

export async function backupPrivateDocument(
  store: PrivateObjectStore,
  sourceBucket: string,
  destBucket: string,
  objectKey: string
): Promise<string> {
  const backupKey = backupObjectKey(objectKey);
  await store.copy({ sourceBucket, destBucket, fromKey: objectKey, toKey: backupKey });
  try {
    const stored = await store.get({ bucket: destBucket, key: backupKey });
    assertEncryptedEnvelope(stored);
    decryptPrivateDocument(stored, objectKey);
  } catch (error) {
    await store.delete({ bucket: destBucket, key: backupKey }).catch(() => undefined);
    throw error;
  }
  return backupKey;
}

export async function restorePrivateDocument(
  store: PrivateObjectStore,
  sourceBucket: string,
  destBucket: string,
  objectKey: string
): Promise<void> {
  const backupKey = backupObjectKey(objectKey);
  await store.copy({ sourceBucket: destBucket, destBucket: sourceBucket, fromKey: backupKey, toKey: objectKey });
  const stored = await store.get({ bucket: sourceBucket, key: objectKey });
  assertEncryptedEnvelope(stored);
  decryptPrivateDocument(stored, objectKey);
}

export type RetentionRecord = {
  objectKey: string;
  retentionUntil: Date;
  deletedAt: Date | null;
};

export function expiredIdentityKeys(records: RetentionRecord[], now: Date): string[] {
  return records.filter((row) => row.deletedAt == null && row.retentionUntil.getTime() < now.getTime()).map((row) => row.objectKey);
}

export function identityRetentionUntil(from = new Date(), env: NodeJS.ProcessEnv = process.env): Date {
  const raw = Number.parseInt(env.BIGIE_IDENTITY_RETENTION_DAYS ?? "", 10);
  const days = Number.isInteger(raw) && raw >= 1 && raw <= 3650 ? raw : 365;
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
}

export async function enforceIdentityRetention(
  store: PrivateObjectStore,
  bucket: string,
  backupBucket: string,
  records: RetentionRecord[],
  now: Date
): Promise<string[]> {
  const expired = expiredIdentityKeys(records, now);
  for (const objectKey of expired) {
    await store.delete({ bucket, key: objectKey });
    await store.delete({ bucket: backupBucket, key: backupObjectKey(objectKey) }).catch(() => undefined);
  }
  return expired;
}
