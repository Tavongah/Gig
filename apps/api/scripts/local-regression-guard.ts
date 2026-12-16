/**
 * Fail-closed target check for local regression scripts.
 * Requires postgresql://127.0.0.1:55432/duts_gig_dev (or an isolated compare DB) before any connection.
 * Does not log credentials and does not change production runtime configuration.
 */
import http from "node:http";
import https from "node:https";
import type { Server as HttpServer } from "node:http";
import { config as loadEnv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const APPROVED_HOST = "127.0.0.1";
const APPROVED_PORT = "55432";
const APPROVED_DATABASES = new Set([
  "duts_gig_dev",
  "duts_gig_dev_rc",
  "duts_gig_dev_baseline_a0d9"
]);
const APPROVED_REDIS_PORT = "56379";

/** Disposable Postgres targets used only by cross-border verification scripts. */
const ISOLATED_COMPARE_TARGETS = [
  { host: APPROVED_HOST, port: "5436", database: "duts_cb18" },
  { host: APPROVED_HOST, port: "5437", database: "duts_cb22" }
] as const;

const FORBIDDEN_DATABASES = new Set([
  "socialpilot",
  "duts_staging",
  "duts_ia",
  "duts_whitelabel",
  "postgres",
  "gigflow",
  "duts_cb17",
  "template0",
  "template1"
]);

const PRODUCTION_HOST =
  /duts\.tech|amazonaws|digitalocean|neon\.tech|supabase|render\.com|railway\.app|googleapis|azure\.com/i;

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "::1"]);

export type ExternalDestinationCategory =
  | "duts-production"
  | "twilio"
  | "whatsapp"
  | "sms"
  | "stripe"
  | "ecocash"
  | "resend"
  | "object-storage"
  | "geocoding"
  | "expo-push"
  | "fcm"
  | "apns"
  | "other-external";

export class LocalDatabaseRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalDatabaseRefusedError";
  }
}

function loadLocalEnvIfNeeded(): void {
  if (process.env.DATABASE_URL?.trim()) return;
  const here = dirname(fileURLToPath(import.meta.url));
  loadEnv({ path: resolve(here, "../../../.env") });
  loadEnv({ path: resolve(here, "../.env") });
}

export function assertLocalRegressionDatabase(raw: string | undefined = process.env.DATABASE_URL): void {
  loadLocalEnvIfNeeded();
  const value = raw?.trim() ? raw : process.env.DATABASE_URL;
  if (!value?.trim()) {
    throw new LocalDatabaseRefusedError(
      "REFUSED: DATABASE_URL is missing. Local regression tests require 127.0.0.1:55432/duts_gig_dev."
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new LocalDatabaseRefusedError("REFUSED: DATABASE_URL could not be parsed. Credentials were not logged.");
  }

  const host = parsed.hostname;
  const port = parsed.port;
  const database = decodeURIComponent((parsed.pathname.replace(/^\//, "").split("/")[0] ?? "").trim());
  const isolatedCompare = ISOLATED_COMPARE_TARGETS.some(
    (target) => target.host === host && target.port === port && target.database === database
  );
  if (isolatedCompare) return;

  const forbidden =
    PRODUCTION_HOST.test(host) || PRODUCTION_HOST.test(database) || FORBIDDEN_DATABASES.has(database);
  if (forbidden || host !== APPROVED_HOST || port !== APPROVED_PORT || !APPROVED_DATABASES.has(database)) {
    throw new LocalDatabaseRefusedError(
      `REFUSED: local regression database must be 127.0.0.1:55432/duts_gig_dev or an isolated compare DB (host=${host || "missing"}, port=${port || "missing"}, database=${database || "missing"}).`
    );
  }
}

/** Process-env snapshot taken before dotenv so .env cannot enable Bigie. */
export function snapshotProcessBigieFlags(): { enabled: string; pilotIds: string } {
  return {
    enabled: process.env.BIGIE_ENABLED ?? "",
    pilotIds: process.env.BIGIE_PILOT_USER_IDS ?? ""
  };
}

/** Process-env snapshot taken before dotenv so .env cannot enable the durable cart. */
export function snapshotProcessCartFlags(): { enabled: string } {
  return { enabled: process.env.AUTHENTICATED_CART_ENABLED ?? "" };
}

export function restoreProcessOnlyCartFlags(snapshot: { enabled: string }): void {
  if (snapshot.enabled) process.env.AUTHENTICATED_CART_ENABLED = snapshot.enabled;
  else delete process.env.AUTHENTICATED_CART_ENABLED;
}

/**
 * Keep BIGIE_ENABLED / BIGIE_PILOT_USER_IDS only when they were already in the
 * process environment. Values that appeared from dotenv files are removed.
 */
export function restoreProcessOnlyBigieFlags(snapshot: { enabled: string; pilotIds: string }): void {
  if (snapshot.enabled) process.env.BIGIE_ENABLED = snapshot.enabled;
  else delete process.env.BIGIE_ENABLED;
  if (snapshot.pilotIds) process.env.BIGIE_PILOT_USER_IDS = snapshot.pilotIds;
  else delete process.env.BIGIE_PILOT_USER_IDS;
}

/** Isolated Redis for local tests: 127.0.0.1:56379. Remote Redis is refused. */
export function pinIsolatedLocalRedis(): void {
  const fallback = "redis://127.0.0.1:56379";
  const raw = process.env.REDIS_URL?.trim();
  if (!raw) {
    process.env.REDIS_URL = fallback;
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new LocalDatabaseRefusedError("REFUSED: REDIS_URL could not be parsed. Credentials were not logged.");
  }
  const host = parsed.hostname;
  if (!LOOPBACK_HOSTS.has(host) || PRODUCTION_HOST.test(host)) {
    throw new LocalDatabaseRefusedError(
      `REFUSED: local regression Redis must be loopback (host=${host || "missing"}).`
    );
  }
  if (parsed.port && parsed.port !== APPROVED_REDIS_PORT) {
    process.env.REDIS_URL = fallback;
    return;
  }
  parsed.hostname = "127.0.0.1";
  parsed.port = APPROVED_REDIS_PORT;
  process.env.REDIS_URL = parsed.toString();
}

function requestHost(input: unknown): string {
  if (typeof input === "string") {
    try {
      return new URL(input).hostname;
    } catch {
      return input;
    }
  }
  if (input instanceof URL) return input.hostname;
  if (input && typeof input === "object") {
    const record = input as { hostname?: string; host?: string; href?: string; protocol?: string };
    if (record.href) {
      try {
        return new URL(record.href).hostname;
      } catch {
        return record.hostname || "";
      }
    }
    if (record.hostname) return record.hostname;
    if (record.host) return record.host.split(":")[0] ?? "";
  }
  return "";
}

export function classifyExternalHost(host: string): ExternalDestinationCategory {
  const h = host.toLowerCase();
  if (h === "api.duts.tech" || h === "duts.tech" || h.endsWith(".duts.tech")) return "duts-production";
  if (h.includes("twilio.com")) return "twilio";
  if (h.includes("nexmo.com") || h.includes("vonage.com") || h.includes("messagebird.com")) return "sms";
  if (h.includes("whatsapp") || h.includes("graph.facebook.com") || h === "facebook.com" || h.endsWith(".facebook.com")) {
    return "whatsapp";
  }
  if (h === "exp.host" || h.endsWith(".exp.host") || h.includes("expo.dev") || h.includes("expo.io")) return "expo-push";
  if (h.includes("fcm.googleapis.com") || h.includes("firebase.googleapis.com") || h.includes("firebaseinstallations")) {
    return "fcm";
  }
  if (h.includes("push.apple.com") || h === "api.push.apple.com") return "apns";
  if (h.includes("stripe.com")) return "stripe";
  if (h.includes("ecocash") || h.includes("econet")) return "ecocash";
  if (h.includes("resend.com") || h.includes("sendgrid.")) return "resend";
  if (
    h.includes("nominatim.openstreetmap.org") ||
    h.includes("maps.googleapis.com") ||
    h.includes("maps.google.com") ||
    h.includes("openstreetmap.org")
  ) {
    return "geocoding";
  }
  if (h.includes("digitaloceanspaces") || h.includes("amazonaws") || h.includes("s3.")) return "object-storage";
  return "other-external";
}

const blockedAttempts: Array<{ category: ExternalDestinationCategory; host: string }> = [];
let transmittedAfterGuard = 0;

export function takeBlockedExternalAttempts(): Array<{ category: ExternalDestinationCategory; host: string }> {
  return blockedAttempts.splice(0, blockedAttempts.length);
}

export function takeTransmittedAfterGuardCount(): number {
  const n = transmittedAfterGuard;
  transmittedAfterGuard = 0;
  return n;
}

let networkGuardInstalled = false;

function refuseHost(host: string): never {
  const category = classifyExternalHost(host);
  blockedAttempts.push({ category, host: host || "missing" });
  throw new Error(
    `REFUSED external network request during local regression test (category=${category} host=${host || "missing"}).`
  );
}

/** Blocks HTTP(S) and fetch leaving the machine. Postgres and Redis TCP are unchanged. */
export function installLocalTestNetworkGuard(): void {
  if (networkGuardInstalled) return;
  networkGuardInstalled = true;

  const wrap =
    (original: typeof http.request) =>
    (...args: Parameters<typeof http.request>) => {
      const host = requestHost(args[0]);
      if (!LOOPBACK_HOSTS.has(host)) refuseHost(host);
      transmittedAfterGuard += 1;
      return original(...args);
    };

  http.request = wrap(http.request.bind(http)) as typeof http.request;
  https.request = wrap(https.request.bind(https)) as typeof https.request;
  http.get = wrap(http.get.bind(http)) as typeof http.get;
  https.get = wrap(https.get.bind(https)) as typeof https.get;

  const originalFetch = globalThis.fetch?.bind(globalThis);
  if (originalFetch) {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url =
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      let host = "";
      try {
        host = new URL(url).hostname;
      } catch {
        host = "";
      }
      if (!LOOPBACK_HOSTS.has(host)) refuseHost(host);
      transmittedAfterGuard += 1;
      return originalFetch(input, init);
    }) as typeof fetch;
  }
}

const OUTBOUND_KEYS = [
  "STRIPE_SECRET_KEY",
  "STRIPE_PUBLISHABLE_KEY",
  "STRIPE_WEBHOOK_SECRET",
  "STRIPE_CONNECT_CLIENT_ID",
  "RESEND_API_KEY",
  "SENDGRID_API_KEY",
  "TWILIO_ACCOUNT_SID",
  "TWILIO_AUTH_TOKEN",
  "TWILIO_FROM_NUMBER",
  "TWILIO_WHATSAPP_FROM",
  "TWILIO_WHATSAPP_WEBHOOK_URL",
  "WHATSAPP_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_APP_SECRET",
  "SPACES_ACCESS_KEY_ID",
  "SPACES_SECRET_ACCESS_KEY",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "S3_BUCKET",
  "SPACES_BUCKET",
  "GOOGLE_MAPS_API_KEY",
  "FIREBASE_PRIVATE_KEY",
  "SENTRY_DSN",
  "PAYNOW_INTEGRATION_ID",
  "PAYNOW_INTEGRATION_KEY",
  "ECOCASH_API_KEY",
  "ECOCASH_MERCHANT_CODE",
  "OPENAI_API_KEY",
  "EXPO_ACCESS_TOKEN",
  "EXPO_PUSH_ACCESS_TOKEN",
  "FCM_SERVER_KEY",
  "FIREBASE_SERVER_KEY",
  "APNS_KEY",
  "APNS_KEY_ID"
] as const;

export function blankOutboundCredentials(): void {
  for (const key of OUTBOUND_KEYS) {
    process.env[key] = "";
  }
  process.env.WHATSAPP_PROVIDER = "mock";
}

export function outboundCredentialKeysBlanked(): readonly string[] {
  return OUTBOUND_KEYS;
}

/** Non-production test identity so isolated suites do not share the 127.0.0.1 rate-limit bucket. */
export function localTestNamespaceHeaders(ns: string): Record<string, string> {
  const trimmed = ns.replace(/[^a-zA-Z0-9:_-]/g, "").slice(0, 80);
  return trimmed ? { "x-duts-test-ns": trimmed } : {};
}

/**
 * Delete keys that this test created. Refuses anything outside test-owned prefixes.
 * Does not flush the shared isolated Redis.
 */
export async function deleteTestOwnedRedisKeys(matchPrefix: string): Promise<number> {
  if (!/^(rl:i[0-9]|rl:testns:|cart:claim:[0-9a-f-]{8}|auth:denylist:i81)/.test(matchPrefix)) {
    throw new Error("REFUSED: will not delete Redis keys outside test-owned prefixes.");
  }
  try {
    const { redis } = await import("../src/config/redis.js");
    if (redis.status === "wait") await redis.connect();
    let deleted = 0;
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${matchPrefix}*`, "COUNT", 100);
      cursor = next;
      if (keys.length) deleted += await redis.del(...keys);
    } while (cursor !== "0");
    return deleted;
  } catch {
    return 0;
  }
}

export async function closeLocalTestResources(input?: {
  server?: HttpServer;
  io?: { close: (cb?: (err?: Error) => void) => void };
}): Promise<void> {
  if (input?.io) {
    await new Promise<void>((done) => {
      try {
        input.io!.close(() => done());
      } catch {
        done();
      }
    });
  }
  if (input?.server) {
    await new Promise<void>((done) => {
      input.server!.close(() => done());
    }).catch(() => undefined);
  }
  try {
    const { closeRealtimeAdapterClients } = await import("../src/modules/realtime/realtime.service.js");
    await closeRealtimeAdapterClients();
  } catch {
    // realtime adapter may not have been installed
  }
  try {
    const { redis } = await import("../src/config/redis.js");
    if (redis.status === "wait" || redis.status === "end") {
      redis.disconnect();
    } else {
      await Promise.race([
        redis.quit().catch(() => redis.disconnect()),
        new Promise<void>((done) => setTimeout(done, 1500))
      ]);
      if (redis.status !== "end") redis.disconnect();
    }
  } catch {
    // redis module may not have been imported
  }
  try {
    const { prisma } = await import("../src/config/prisma.js");
    await Promise.race([
      prisma.$disconnect(),
      new Promise<void>((done) => setTimeout(done, 1500))
    ]);
  } catch {
    // prisma may not have been imported
  }
}
