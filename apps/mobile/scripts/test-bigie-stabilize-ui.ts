/**
 * Stabilization checks for Bigie deep links, empty trip search, and privacy copy.
 * Run: npx tsx scripts/test-bigie-stabilize-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const linking = read("src/lib/bigie-flag.ts");
const trips = read("src/screens/bigie/BigieTripsScreen.tsx");
const request = read("src/screens/bigie/BigieProductRequestScreen.tsx");
const app = read("App.tsx");
const privacy = read("src/screens/support/PrivacyPolicyScreen.tsx");
const marketing = readFileSync(join(mobile, "../marketing/src/pages/privacy.astro"), "utf8");
const config = read("app.config.ts");

assert.ok(linking.includes('BigieTrips:'));
assert.ok(linking.includes('path: "BigieTrips"'));
assert.ok(linking.includes('BigieRequests: "requests"'));
assert.ok(linking.includes("if (!enabled) return {}"));
assert.ok(linking.includes('BigieEarnings: "BigieEarnings"'));
assert.ok(linking.includes('BigieProductRequest:'));
assert.ok(linking.includes('BigieBuy: "BigieBuy"'));
assert.ok(app.includes("helperScreens: true"));
assert.ok(app.includes("rememberAuthReturnPath"));
assert.ok(app.includes("getRestoredInitialURL"));
assert.ok(app.includes("consumeAuthReturnPath"));
assert.ok(app.includes("resetRoot"));
assert.ok(app.includes('key="app"'));
assert.ok(app.includes('key="guest"'));
assert.ok(trips.includes("No trips available for this route yet."));
assert.ok(trips.includes("Send a package request and we'll help find someone for you."));
assert.ok(trips.includes('accessibilityLabel="Send a package"'));
assert.ok(request.includes("route.params?.originCountry"));
assert.equal(request.includes("if (!route.params?.tripId) return;"), false);
assert.ok(privacy.includes("are not being collected yet"));
assert.ok(privacy.includes("separate private backup bucket"));
assert.ok(privacy.includes("Manual review does not guarantee"));
assert.ok(marketing.includes("DUTS is not collecting identity documents yet"));
assert.ok(marketing.includes("separate private backup bucket"));
assert.ok(marketing.includes("Manual review does not guarantee"));
assert.ok(config.includes("SYSTEM_ALERT_WINDOW"));

console.log(JSON.stringify({ ok: true }));
