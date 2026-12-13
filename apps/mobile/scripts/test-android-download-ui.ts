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
const profile = read("src/screens/shared/ProfileScreen.tsx");
const routes = readFileSync(join(root, "..", "api", "src", "modules", "commerce", "customer-commerce.routes.ts"), "utf8");

assert.ok(card.includes("Coming soon"));
assert.ok(card.includes("Download Android App"));
assert.ok(card.includes("info@duts.tech"));
assert.ok(card.includes("Checksum will be published with the APK."));
assert.equal(card.includes("https://app.duts.tech/downloads/"), false);
assert.ok(home.includes("AndroidAppDownload"));
assert.ok(profile.includes("AndroidAppDownload"));
assert.ok(routes.includes("comingSoon: !available"));
assert.ok(routes.includes("/^https:\\/\\//i.test(url)"));

console.log(JSON.stringify({ ok: true }));
