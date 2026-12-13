/**
 * Source checks: website Android download stays coming-soon without an HTTPS APK URL.
 * Run: npx tsx scripts/test-android-download-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");

const card = read("src/components/AndroidAppDownload.tsx");
const home = read("src/screens/commerce/ShopHomeScreen.tsx");
const header = read("src/components/StoreHeader.tsx");
const getApp = read("src/screens/commerce/GetAppScreen.tsx");
const profile = read("src/screens/shared/ProfileScreen.tsx");
const native = read("src/lib/native-app.ts");
const routes = readFileSync(join(root, "..", "api", "src", "modules", "commerce", "customer-commerce.routes.ts"), "utf8");

assert.ok(card.includes("Coming soon"));
assert.ok(card.includes("Download Android App"));
assert.ok(card.includes("info@duts.tech"));
assert.ok(card.includes("Checksum will be published with the APK."));
assert.ok(card.includes("shouldOfferWebAppDownload"));
assert.equal(card.includes("https://app.duts.tech/downloads/"), false);
assert.equal(home.includes("AndroidAppDownload"), false, "homepage does not host the APK card");
assert.ok(header.includes("Get App") || header.includes("GetApp"), "compact Get App stays in the header");
assert.ok(header.includes("shouldOfferWebAppDownload"), "Get App is hidden in the native app");
assert.ok(getApp.includes("AndroidAppDownload"));
assert.ok(getApp.includes("info@duts.tech"));
assert.ok(getApp.includes("Android-only"));
assert.ok(getApp.includes("Add to Home Screen"));
assert.ok(native.includes("isNativeAppRuntime"));
assert.ok(profile.includes("AndroidAppDownload"));
assert.ok(routes.includes("comingSoon: !available"));
assert.ok(routes.includes("/^https:\\/\\//i.test(url)"));

console.log(JSON.stringify({ ok: true }));
