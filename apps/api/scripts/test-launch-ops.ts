/**
 * Operational launch preparation checks.
 * Synthetic documents only. Does not enable production uploads, live charges, or notification transport.
 *
 * Run: npx tsx scripts/test-launch-ops.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { bigieStripeChargePermitted } from "@gigflow/shared";

const here = dirname(fileURLToPath(import.meta.url));
const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

function memoryStore() {
  const objects = new Map<string, { body: Buffer; contentType: string; sse?: string }>();
  return {
    objects,
    async put(input: { bucket: string; key: string; body: Buffer; contentType: string; sse?: string }) {
      objects.set(`${input.bucket}/${input.key}`, {
        body: Buffer.from(input.body),
        contentType: input.contentType,
        sse: input.sse ?? "AES256"
      });
      return { serverSideEncryption: input.sse ?? "AES256", contentLength: input.body.length };
    },
    async get(input: { bucket: string; key: string }) {
      const found = objects.get(`${input.bucket}/${input.key}`);
      if (!found) throw new Error("missing");
      return Buffer.from(found.body);
    },
    async delete(input: { bucket: string; key: string }) {
      objects.delete(`${input.bucket}/${input.key}`);
    },
    async copy(input: { sourceBucket: string; destBucket: string; fromKey: string; toKey: string }) {
      const found = objects.get(`${input.sourceBucket}/${input.fromKey}`);
      if (!found) throw new Error("missing");
      objects.set(`${input.destBucket}/${input.toKey}`, { ...found, body: Buffer.from(found.body), sse: "AES256" });
      return { serverSideEncryption: "AES256", contentLength: found.body.length };
    }
  };
}

async function main() {
  const spaces = await import("../src/modules/bigie/private-spaces.js");
  const storage = await import("../src/modules/bigie/private-storage.js");
  const notices = await import("../src/modules/notifications/participant-notify.js");
  const checkout = await import("../src/modules/bigie/international-checkout.service.js");

  const saved = {
    node: process.env.NODE_ENV,
    app: process.env.APP_ENV,
    driver: process.env.BIGIE_PRIVATE_STORAGE_DRIVER,
    uploads: process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED,
    bucket: process.env.BIGIE_PRIVATE_SPACES_BUCKET,
    backup: process.env.BIGIE_PRIVATE_SPACES_BACKUP_BUCKET,
    endpoint: process.env.BIGIE_PRIVATE_SPACES_ENDPOINT,
    key: process.env.BIGIE_PRIVATE_SPACES_ACCESS_KEY_ID,
    secret: process.env.BIGIE_PRIVATE_SPACES_SECRET_ACCESS_KEY,
    scope: process.env.BIGIE_PRIVATE_SPACES_KEY_SCOPE,
    publicBucket: process.env.SPACES_BUCKET,
    publicKey: process.env.SPACES_ACCESS_KEY_ID,
    stripe: process.env.STRIPE_SECRET_KEY,
    publishable: process.env.STRIPE_PUBLISHABLE_KEY,
    webhook: process.env.STRIPE_WEBHOOK_SECRET,
    checkout: process.env.BIGIE_INTERNATIONAL_CHECKOUT,
    live: process.env.BIGIE_INTERNATIONAL_CHECKOUT_LIVE,
    sheet: process.env.STRIPE_PAYMENT_SHEET,
    retention: process.env.BIGIE_IDENTITY_RETENTION_DAYS,
    collection: process.env.BIGIE_DOCUMENT_COLLECTION,
    retentionEnforcement: process.env.BIGIE_IDENTITY_RETENTION_ENFORCEMENT
  };

  try {
    process.env.NODE_ENV = "production";
    process.env.APP_ENV = "production";
    process.env.BIGIE_PRIVATE_STORAGE_DRIVER = "spaces";
    process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = "true";
    assert.throws(() => storage.assertBigiePrivateStorageConfiguration(), /Refusing to start/);
    process.env.BIGIE_DOCUMENT_COLLECTION = "authorized";
    assert.throws(() => storage.assertBigiePrivateStorageConfiguration(), /Refusing to start/);
    process.env.BIGIE_PRIVATE_SPACES_BUCKET = "duts-identity-private";
    process.env.BIGIE_PRIVATE_SPACES_BACKUP_BUCKET = "duts-identity-backup";
    process.env.BIGIE_PRIVATE_SPACES_ENDPOINT = "https://nyc3.digitaloceanspaces.com";
    process.env.BIGIE_PRIVATE_SPACES_ACCESS_KEY_ID = "identity-bucket-key";
    process.env.BIGIE_PRIVATE_SPACES_SECRET_ACCESS_KEY = "identity-bucket-secret";
    process.env.BIGIE_PRIVATE_SPACES_KEY_SCOPE = "bucket";
    process.env.BIGIE_IDENTITY_RETENTION_ENFORCEMENT = "enabled";
    assert.throws(() => storage.assertBigiePrivateStorageConfiguration(), /encryption configuration is missing/);
    process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
    process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
    storage.assertBigiePrivateStorageConfiguration();
    delete process.env.BIGIE_DOCUMENT_COLLECTION;
    delete process.env.BIGIE_IDENTITY_RETENTION_ENFORCEMENT;
    process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED = "true";
    assert.throws(() => storage.assertBigiePrivateStorageConfiguration(), /Refusing to start/);
    check("production still refuses private document collection");

    process.env.NODE_ENV = "test";
    process.env.APP_ENV = "test";
    delete process.env.BIGIE_DOCUMENT_UPLOADS_ENABLED;
    process.env.BIGIE_PRIVATE_SPACES_BUCKET = "duts-identity-private";
    process.env.BIGIE_PRIVATE_SPACES_ENDPOINT = "https://nyc3.digitaloceanspaces.com";
    process.env.BIGIE_PRIVATE_SPACES_ACCESS_KEY_ID = "identity-bucket-key";
    process.env.BIGIE_PRIVATE_SPACES_SECRET_ACCESS_KEY = "identity-bucket-secret";
    delete process.env.BIGIE_PRIVATE_SPACES_KEY_SCOPE;
    assert.throws(() => spaces.readPrivateSpacesConfig(), /Account-wide Spaces credentials are not accepted/);
    process.env.BIGIE_PRIVATE_SPACES_KEY_SCOPE = "account";
    assert.throws(() => spaces.readPrivateSpacesConfig(), /Account-wide Spaces credentials are not accepted/);
    check("account-wide storage keys are rejected");

    process.env.BIGIE_PRIVATE_SPACES_KEY_SCOPE = "bucket";
    process.env.BIGIE_PRIVATE_SPACES_BUCKET = "gigflow-uploads";
    assert.throws(() => spaces.readPrivateSpacesConfig(), /dedicated private bucket/);
    process.env.SPACES_BUCKET = "shop-photos";
    process.env.BIGIE_PRIVATE_SPACES_BUCKET = "shop-photos";
    assert.throws(() => spaces.readPrivateSpacesConfig(), /dedicated private bucket/);
    process.env.SPACES_ACCESS_KEY_ID = "identity-bucket-key";
    process.env.BIGIE_PRIVATE_SPACES_BUCKET = "duts-identity-private";
    assert.throws(() => spaces.readPrivateSpacesConfig(), /Marketplace storage credentials/);
    delete process.env.SPACES_BUCKET;
    delete process.env.SPACES_ACCESS_KEY_ID;
    process.env.BIGIE_PRIVATE_SPACES_BACKUP_BUCKET = "duts-identity-private";
    assert.throws(() => spaces.readPrivateSpacesConfig(), /separate private bucket/);
    process.env.BIGIE_PRIVATE_SPACES_BACKUP_BUCKET = "duts-identity-backup";
    spaces.readPrivateSpacesConfig();
    check("marketplace bucket and credentials stay separate");

    const store = memoryStore();
    const userId = "11111111-1111-4111-8111-111111111111";
    const docId = "22222222-2222-4222-8222-222222222222";
    const objectKey = storage.makeBigieDocumentKey(userId, docId);
    await spaces.putPrivateDocument(store, {
      bucket: "duts-identity-private",
      key: objectKey,
      body: PNG,
      contentType: "image/png"
    });
    const read = await store.get({ bucket: "duts-identity-private", key: objectKey });
    assert.equal(read.equals(PNG), false);
    assert.equal(read.subarray(0, 8).toString("utf8"), "DUTSGCM1");
    const crypto = await import("../src/modules/bigie/private-document-crypto.js");
    assert.equal(crypto.decryptPrivateDocument(read, objectKey).equals(PNG), true);
    const backupKey = await spaces.backupPrivateDocument(store, "duts-identity-private", "duts-identity-backup", objectKey);
    assert.equal(backupKey.startsWith("bigie-docs-backup/"), true);
    assert.equal(backupKey.includes("http"), false);
    await store.delete({ bucket: "duts-identity-private", key: objectKey });
    await spaces.restorePrivateDocument(store, "duts-identity-private", "duts-identity-backup", objectKey);
    const restored = await store.get({ bucket: "duts-identity-private", key: objectKey });
    assert.equal(crypto.decryptPrivateDocument(restored, objectKey).equals(PNG), true);
    check("private upload, backup, and restore use no public URL");

    const savedKey = process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY;
    delete process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY;
    await assert.rejects(
      () => spaces.putPrivateDocument(store, { bucket: "duts-identity-private", key: objectKey, body: PNG, contentType: "image/png" }),
      /encryption configuration is missing/
    );
    process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = savedKey;
    const tampered = Buffer.from(await store.get({ bucket: "duts-identity-private", key: objectKey }));
    tampered[tampered.length - 1] = tampered[tampered.length - 1]! ^ 1;
    assert.throws(() => crypto.decryptPrivateDocument(tampered, objectKey), /could not be decrypted/);
    check("missing encryption configuration and modified ciphertext fail closed");

    const fields = spaces.privateObjectPutFields();
    assert.equal(fields.ACL, "private");
    assert.equal("ServerSideEncryption" in fields, false);
    assert.equal("url" in fields, false);
    check("stored objects are private and encrypted");

    const now = new Date("2026-12-18T00:00:00Z");
    const expired = await spaces.enforceIdentityRetention(
      store,
      "duts-identity-private",
      "duts-identity-backup",
      [
        { objectKey, retentionUntil: new Date("2026-01-01T00:00:00Z"), deletedAt: null },
        { objectKey: storage.makeBigieDocumentKey(userId, "33333333-3333-4333-8333-333333333333"), retentionUntil: new Date("2027-01-01T00:00:00Z"), deletedAt: null }
      ],
      now
    );
    assert.deepEqual(expired, [objectKey]);
    assert.equal(store.objects.has(`duts-identity-private/${objectKey}`), false);
    process.env.BIGIE_IDENTITY_RETENTION_DAYS = "30";
    const until = spaces.identityRetentionUntil(now);
    assert.equal(until.toISOString().slice(0, 10), "2027-01-17");
    check("retention is configurable and deletion removes expired private copies");

    const source = readFileSync(resolve(here, "../src/modules/bigie/private-spaces.ts"), "utf8");
    assert.equal(source.includes("console."), false);
    assert.equal(source.includes("public-read"), false);
    assert.equal(source.includes("getSignedUrl"), false);
    const identity = readFileSync(resolve(here, "../src/modules/bigie/identity.service.ts"), "utf8");
    assert.equal(identity.includes("bigie.identity.access"), true);
    assert.equal(identity.includes("bigie.identity.upload"), true);
    check("document logs and administrator access auditing stay free of file contents");

    const preview = [
      notices.deliveryRequestNotice().body,
      "@gigflow/shared"
    ];
    const shared = await import("@gigflow/shared");
    for (const body of [
      shared.NOTIFICATION_REQUEST_AVAILABLE_COPY,
      shared.NOTIFICATION_COUNTEROFFER_COPY,
      shared.NOTIFICATION_DELIVERY_STATUS_COPY,
      shared.NOTIFICATION_ORDER_STATUS_COPY,
      shared.NOTIFICATION_APPLICATION_APPROVED_COPY,
      shared.NOTIFICATION_APPLICATION_CORRECTIONS_COPY,
      shared.NOTIFICATION_OFFER_ACCEPTED_COPY
    ]) {
      assert.equal(/\b(street|road|avenue|lane)\b/i.test(body), false);
      assert.equal(/\+?\d[\d\s]{7,}/.test(body), false);
      preview.push(body);
    }
    assert.equal(notices.recipientCanReceiveRequest({ eligible: true, pushEnabled: true, socketConnected: false }), true);
    assert.equal(notices.recipientCanReceiveRequest({ eligible: true, pushEnabled: false, socketConnected: true }), true);
    assert.equal(notices.recipientCanReceiveRequest({ eligible: true, pushEnabled: false, socketConnected: false }), false);
    assert.equal(notices.recipientCanReceiveRequest({ eligible: false, pushEnabled: true, socketConnected: true }), false);
    assert.equal(preview.length > 0, true);
    check("notification previews stay private and follow eligibility, permission, and background delivery");

    delete process.env.STRIPE_SECRET_KEY;
    delete process.env.STRIPE_PUBLISHABLE_KEY;
    delete process.env.STRIPE_WEBHOOK_SECRET;
    delete process.env.BIGIE_INTERNATIONAL_CHECKOUT;
    delete process.env.BIGIE_INTERNATIONAL_CHECKOUT_LIVE;
    delete process.env.STRIPE_PAYMENT_SHEET;
    process.env.STRIPE_SECRET_KEY = "sk_live_abcdefghijklmnopqrstuvwxyz";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_live_abcdefghijklmnopqrstuvwxyz";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_testvalue123456";
    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "enabled";
    assert.equal(checkout.internationalLiveCheckoutArmed(), false);
    assert.equal(checkout.internationalCheckoutEnabled(), false);
    process.env.BIGIE_INTERNATIONAL_CHECKOUT_LIVE = "armed";
    assert.equal(checkout.internationalLiveCheckoutArmed(), true);
    process.env.STRIPE_PAYMENT_SHEET = "enabled";
    assert.equal(checkout.internationalLiveCheckoutArmed(), false);
    delete process.env.STRIPE_PAYMENT_SHEET;
    delete process.env.BIGIE_INTERNATIONAL_CHECKOUT_LIVE;
    process.env.STRIPE_SECRET_KEY = "sk_test_abcdefghijklmnopqrstuvwxyz";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_abcdefghijklmnopqrstuvwxyz";
    assert.equal(checkout.internationalCheckoutEnabled(), true);
    assert.equal(bigieStripeChargePermitted({ key: "sk_live_abcdefghijklmnopqrstuvwxyz", network: "test", charges: "enabled" }), false);
    const checkoutSource = readFileSync(resolve(here, "../src/modules/bigie/international-checkout.service.ts"), "utf8");
    assert.equal(checkoutSource.includes('event.type === "charge.refunded"'), true);
    assert.equal(checkoutSource.includes('event.type === "charge.dispute.created"'), true);
    assert.equal(checkoutSource.includes('event.type !== "checkout.session.completed"'), true);
    assert.equal(checkoutSource.includes("DELIVERY_FEE"), true);
    assert.equal(checkoutSource.includes("PRODUCT_BUDGET"), true);
    check("live Checkout stays disarmed and hosted test Checkout is unchanged");
  } finally {
    const restore = (name: string, value: string | undefined) => {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    };
    restore("NODE_ENV", saved.node);
    restore("APP_ENV", saved.app);
    restore("BIGIE_PRIVATE_STORAGE_DRIVER", saved.driver);
    restore("BIGIE_DOCUMENT_UPLOADS_ENABLED", saved.uploads);
    restore("BIGIE_PRIVATE_SPACES_BUCKET", saved.bucket);
    restore("BIGIE_PRIVATE_SPACES_BACKUP_BUCKET", saved.backup);
    restore("BIGIE_PRIVATE_SPACES_ENDPOINT", saved.endpoint);
    restore("BIGIE_PRIVATE_SPACES_ACCESS_KEY_ID", saved.key);
    restore("BIGIE_PRIVATE_SPACES_SECRET_ACCESS_KEY", saved.secret);
    restore("BIGIE_PRIVATE_SPACES_KEY_SCOPE", saved.scope);
    restore("SPACES_BUCKET", saved.publicBucket);
    restore("SPACES_ACCESS_KEY_ID", saved.publicKey);
    restore("STRIPE_SECRET_KEY", saved.stripe);
    restore("STRIPE_PUBLISHABLE_KEY", saved.publishable);
    restore("STRIPE_WEBHOOK_SECRET", saved.webhook);
    restore("BIGIE_INTERNATIONAL_CHECKOUT", saved.checkout);
    restore("BIGIE_INTERNATIONAL_CHECKOUT_LIVE", saved.live);
    restore("STRIPE_PAYMENT_SHEET", saved.sheet);
    restore("BIGIE_IDENTITY_RETENTION_DAYS", saved.retention);
    restore("BIGIE_DOCUMENT_COLLECTION", saved.collection);
    restore("BIGIE_IDENTITY_RETENTION_ENFORCEMENT", saved.retentionEnforcement);
    spaces.setPrivateObjectStoreForTests(null);
  }

  console.log(`launch ops ${passed.length} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
