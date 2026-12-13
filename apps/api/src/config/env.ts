import "dotenv/config";
import { z } from "zod";
import { selectCorsOrigin } from "./cors-origin.js";

function emptyToUndefined(value: unknown): unknown {
  if (value === "" || value === undefined) {
    return undefined;
  }
  return value;
}

const optionalUrl = z.preprocess(emptyToUndefined, z.string().url().optional());
const optionalString = z.preprocess(emptyToUndefined, z.string().optional());

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  /** Gig deployment lane: development | test | pilot | staging | production */
  APP_ENV: z
    .enum(["development", "test", "pilot", "staging", "production"])
    .optional(),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url().default("redis://localhost:6379"),
  JWT_SECRET: z.string().min(24),
  API_PUBLIC_URL: optionalUrl,
  CORS_ORIGINS: z.string().default("*"),
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((value) => value === "true" || value === "1"),
  /** Set to "false" to disable DUTS Delivery quote/create in this environment. */
  DELIVERY_ENABLED: optionalString,
  /** Seconds before auto-approve after delivery PIN (default 60). */
  DELIVERY_AUTO_APPROVE_SECONDS: optionalString,
  FIREBASE_PROJECT_ID: optionalString,
  FIREBASE_CLIENT_EMAIL: optionalString,
  FIREBASE_PRIVATE_KEY: optionalString,
  STRIPE_SECRET_KEY: optionalString,
  STRIPE_PUBLISHABLE_KEY: optionalString,
  STRIPE_WEBHOOK_SECRET: optionalString,
  STRIPE_CONNECT_CLIENT_ID: optionalString,
  MOBILE_PUBLIC_URL: z.string().url().default("http://localhost:8081"),
  GOOGLE_MAPS_API_KEY: optionalString,
  S3_BUCKET: optionalString,
  S3_ENDPOINT: optionalUrl,
  AWS_REGION: optionalString,
  AWS_ACCESS_KEY_ID: optionalString,
  AWS_SECRET_ACCESS_KEY: optionalString,
  SPACES_ENDPOINT: optionalUrl,
  SPACES_REGION: optionalString,
  SPACES_BUCKET: optionalString,
  SPACES_ACCESS_KEY_ID: optionalString,
  SPACES_SECRET_ACCESS_KEY: optionalString,
  SPACES_CDN_URL: optionalUrl,
  /** Local durable catalog photos when Spaces is not configured. */
  CATALOG_MEDIA_DIR: optionalString,
  /** Preferred free email provider: https://resend.com (100 emails/day free). */
  RESEND_API_KEY: optionalString,
  /** Optional legacy provider. Used only if RESEND_API_KEY is unset. */
  SENDGRID_API_KEY: optionalString,
  EMAIL_FROM: optionalString,
  TWILIO_ACCOUNT_SID: optionalString,
  TWILIO_AUTH_TOKEN: optionalString,
  TWILIO_FROM_NUMBER: optionalString,
  /** WhatsApp sender for WHATSAPP_PROVIDER=twilio, e.g. whatsapp:+14155238886 */
  TWILIO_WHATSAPP_FROM: optionalString,
  /** Exact public URL Twilio signs (defaults to {API_PUBLIC_URL}/v1/whatsapp/twilio). */
  TWILIO_WHATSAPP_WEBHOOK_URL: optionalString,
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),
  SENTRY_DSN: optionalUrl,
  /** Log verification / reset links to API stdout when no email provider is configured (beta). */
  LOG_VERIFICATION_TO_CONSOLE: z
    .string()
    .optional()
    .transform((value) => value === "true" || value === "1"),
  /** Alcohol purchasing stays off until compliance work is explicitly enabled. */
  ALCOHOL_COMMERCE_ENABLED: z
    .string()
    .optional()
    .transform((value) => value === "true" || value === "1"),
  /**
   * Catalog-first Smart Basket (one merchant per order).
   * Default on; set SMART_BASKET_ENABLED=false to disable without reverting code.
   */
  SMART_BASKET_ENABLED: z.string().optional(),
  /**
   * Merchant-silence fallback + persistent courier search.
   * Off unless GUARANTEED_ORDER_INTAKE_ENABLED=true.
   */
  GUARANTEED_ORDER_INTAKE_ENABLED: z.string().optional(),
  /**
   * Catalog-missing item search. Default OFF until physical E2E.
   */
  UNLISTED_ITEM_REQUEST_ENABLED: z.string().optional(),
  /** Optional catalog flavor preferences. Default OFF until physical E2E. */
  PRODUCT_FLAVOR_OPTIONS_ENABLED: z.string().optional(),
  /**
   * Independent seller customer fulfillment. Default OFF until controlled E2E.
   * Admin seller onboarding does not require this flag.
   */
  SELLER_MARKETPLACE_ENABLED: z.string().optional(),
  /** COD for unlisted items. Default OFF — courier has no purchase float. */
  UNLISTED_ITEM_COD_ENABLED: z.string().optional(),
  UNLISTED_ITEM_MIN_PRICE_CENTS: z.string().optional(),
  UNLISTED_ITEM_MAX_PRICE_CENTS: z.string().optional(),
  UNLISTED_ITEM_SEARCH_TTL_SECONDS: z.string().optional(),
  /**
   * Customer Bigie errand chat. Master kill switch. Default OFF.
   * Public customers still require BIGIE_ACCESS=public or BIGIE_PUBLIC_CUSTOMERS=true.
   */
  BIGIE_ENABLED: z.string().optional(),
  /** Restricted allowlist (default) vs public authenticated customers: pilot | public */
  BIGIE_ACCESS: optionalString,
  /** When true with BIGIE_ENABLED, authenticated customers skip the pilot allowlist. */
  BIGIE_PUBLIC_CUSTOMERS: optionalString,
  /** Motorized Bigie methods. Default off in production. */
  BIGIE_MOTORIZED_ENABLED: optionalString,
  /** Real Bigie document uploads. Default off in production. */
  BIGIE_DOCUMENT_UPLOADS_ENABLED: optionalString,
  /**
   * Hours after a helper accepts before an admin scan opens ACCEPTED_NOT_STARTED.
   * Read at scan time. Safe default is 24. Missing, blank, zero, negative, and non-numeric values use 24.
   */
  BIGIE_ACCEPTED_NOT_STARTED_HOURS: z.string().optional(),
  /**
   * Hours after a helper starts before an admin scan opens IN_PROGRESS_OVERDUE.
   * Read at scan time. Safe default is 24. There is no production cron.
   */
  BIGIE_IN_PROGRESS_OVERDUE_HOURS: z.string().optional(),
  /**
   * Comma-separated user ids for restricted Bigie pilot mode.
   * Default empty denies those routes unless public customer access is on.
   * Admin /v1/admin/bigie does not use this list.
   * Never commit real customer ids. Read from process.env at request time.
   */
  BIGIE_PILOT_USER_IDS: optionalString,
  /**
   * Per-user hourly Bigie limits. Missing or invalid values keep the defaults in bigie-guard.ts:
   * helper apply 5, task confirm 30, offer submit 60.
   */
  BIGIE_RATE_HELPER_APPLY: optionalString,
  BIGIE_RATE_TASK_CONFIRM: optionalString,
  BIGIE_RATE_OFFER_SUBMIT: optionalString,
  /** Open Bigie drafts per customer. Default 20. Missing or invalid values keep 20. */
  BIGIE_MAX_OPEN_DRAFTS: optionalString,
  /** Transcript rows per Bigie task. Default 200. Missing or invalid values keep 200. */
  BIGIE_MAX_TRANSCRIPT_ENTRIES: optionalString,
  /**
   * Server-authoritative authenticated shopping cart. Default OFF.
   * Do not set this true in shared .env or production.
   */
  AUTHENTICATED_CART_ENABLED: optionalString,
  /** Drain outbox into in-app inbox. Default OFF. Explicit true required in every lane. */
  OUTBOX_WORKER_ENABLED: optionalString,
  /** Document-reminder scheduler. Default OFF. */
  NOTIFICATION_SCHEDULER_ENABLED: optionalString,
  /** mock (default) | live. Do not set live in git. */
  NOTIFICATION_TRANSPORT: optionalString,
  /** Public Android APK HTTPS URL. Empty keeps the website download button as coming soon. */
  ANDROID_APK_URL: optionalString,
  ANDROID_APK_SHA256: optionalString,
  ANDROID_APP_VERSION: optionalString
});

export const env = envSchema.parse(process.env);

function looksLikePlaceholderSecret(value: string): boolean {
  const v = value.trim();
  if (!v) return true;
  return /replace|changeme|your-|xxx|example|placeholder|dummy/i.test(v);
}

export function isSpacesConfigured(): boolean {
  const bucket = (env.SPACES_BUCKET ?? env.S3_BUCKET ?? "").trim();
  const key = (env.SPACES_ACCESS_KEY_ID ?? env.AWS_ACCESS_KEY_ID ?? "").trim();
  const secret = (env.SPACES_SECRET_ACCESS_KEY ?? env.AWS_SECRET_ACCESS_KEY ?? "").trim();
  const endpoint = (env.SPACES_ENDPOINT ?? env.S3_ENDPOINT ?? "").trim();
  if (!bucket || !key || !secret || !endpoint) return false;
  if (looksLikePlaceholderSecret(key) || looksLikePlaceholderSecret(secret)) return false;
  return true;
}

export function getCorsOrigins(): string[] | true {
  return selectCorsOrigin({
    corsOrigins: env.CORS_ORIGINS,
    nodeEnv: env.NODE_ENV,
    appEnv: env.APP_ENV
  });
}

export function resolveCorsOrigin(): string[] | boolean {
  return getCorsOrigins();
}
