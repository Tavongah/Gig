/**
 * Checkpoint I8.1 fail-closed isolation.
 * Proves blocked provider destinations never reach transmission.
 * Does not print secrets. Does not contact live providers.
 *
 * Run: npx tsx scripts/test-i8-isolation.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import https from "node:https";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  classifyExternalHost,
  outboundCredentialKeysBlanked,
  takeBlockedExternalAttempts,
  takeTransmittedAfterGuardCount
} from "./local-regression-guard.js";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function expectBlocked(url: string, category: string) {
  takeBlockedExternalAttempts();
  takeTransmittedAfterGuardCount();
  let blocked = false;
  let message = "";
  try {
    await fetch(url, { method: "GET" });
  } catch (error) {
    message = error instanceof Error ? error.message : String(error);
    blocked = message.includes("REFUSED external network request");
  }
  assert.equal(blocked, true, `expected refuse for ${category}`);
  assert.equal(message.includes(`category=${category}`), true, `category in refuse for ${category}`);
  assert.equal(takeTransmittedAfterGuardCount(), 0, `no transmit for ${category}`);
  const attempts = takeBlockedExternalAttempts();
  assert.equal(attempts.length, 1);
  assert.equal(attempts[0]?.category, category);
}

async function main() {
  const here = dirname(fileURLToPath(import.meta.url));
  const appSource = readFileSync(resolve(here, "../src/app.ts"), "utf8");
  assert.ok(appSource.includes('env.NODE_ENV === "production" ? "rl:"'));
  assert.ok(appSource.includes('env.NODE_ENV !== "production"'));
  assert.ok(appSource.includes("x-duts-test-ns"));
  check("production rate-limit prefix ignores RATE_LIMIT_KEY_PREFIX and x-duts-test-ns");

  assert.equal(process.env.WHATSAPP_PROVIDER, "mock");
  for (const key of outboundCredentialKeysBlanked()) {
    assert.equal(process.env[key], "", `${key} blanked`);
  }
  check("outbound provider credentials blanked; WhatsApp provider is mock");

  const redis = process.env.REDIS_URL ?? "";
  assert.match(redis, /127\.0\.0\.1:56379/);
  check("isolated Redis pinned to 127.0.0.1:56379");

  assert.equal(classifyExternalHost("content.twilio.com"), "twilio");
  assert.equal(classifyExternalHost("api.twilio.com"), "twilio");
  assert.equal(classifyExternalHost("graph.facebook.com"), "whatsapp");
  assert.equal(classifyExternalHost("api.stripe.com"), "stripe");
  assert.equal(classifyExternalHost("api.resend.com"), "resend");
  assert.equal(classifyExternalHost("api.duts.tech"), "duts-production");
  assert.equal(classifyExternalHost("sfo3.digitaloceanspaces.com"), "object-storage");
  assert.equal(classifyExternalHost("nominatim.openstreetmap.org"), "geocoding");
  assert.equal(classifyExternalHost("maps.googleapis.com"), "geocoding");
  assert.equal(classifyExternalHost("exp.host"), "expo-push");
  assert.equal(classifyExternalHost("fcm.googleapis.com"), "fcm");
  assert.equal(classifyExternalHost("api.push.apple.com"), "apns");
  check("destination categories classified without contacting hosts");

  await expectBlocked("https://content.twilio.com/v1/Content", "twilio");
  await expectBlocked("https://api.twilio.com/2010-04-01/Accounts.json", "twilio");
  await expectBlocked("https://graph.facebook.com/v19.0/me/messages", "whatsapp");
  await expectBlocked("https://api.stripe.com/v1/charges", "stripe");
  await expectBlocked("https://api.resend.com/emails", "resend");
  await expectBlocked("https://api.duts.tech/v1/health", "duts-production");
  await expectBlocked("https://sfo3.digitaloceanspaces.com/bucket/object", "object-storage");
  await expectBlocked("https://pay.ecocash.co.zw/transaction", "ecocash");
  await expectBlocked("https://nominatim.openstreetmap.org/search?q=harare", "geocoding");
  await expectBlocked("https://maps.googleapis.com/maps/api/geocode/json", "geocoding");
  await expectBlocked("https://exp.host/--/api/v2/push/send", "expo-push");
  await expectBlocked("https://fcm.googleapis.com/fcm/send", "fcm");
  await expectBlocked("https://api.push.apple.com/3/device/token", "apns");
  check("blocked destinations throw before transmission");

  takeBlockedExternalAttempts();
  takeTransmittedAfterGuardCount();
  let httpsBlocked = false;
  try {
    await new Promise<void>((resolve, reject) => {
      const req = https.request("https://content.twilio.com/v1/Content", () => resolve());
      req.on("error", reject);
      req.end();
    });
  } catch (error) {
    httpsBlocked = error instanceof Error && error.message.includes("category=twilio");
  }
  assert.equal(httpsBlocked, true);
  assert.equal(takeTransmittedAfterGuardCount(), 0);
  check("https.request to Twilio is stopped before transmission");

  takeTransmittedAfterGuardCount();
  let loopbackAllowed = false;
  try {
    await fetch("http://127.0.0.1:9/", { method: "GET" });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    loopbackAllowed = !message.includes("REFUSED external network request");
  }
  assert.equal(loopbackAllowed, true);
  check("loopback HTTP is not classified as an external refuse");

  console.log(`I8 isolation passed ${passed.length} checks`);
}

void main()
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : "isolation failed";
    console.error(message);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  });
