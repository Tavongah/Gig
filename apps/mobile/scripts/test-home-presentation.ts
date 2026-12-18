/**
 * Homepage presentation checks. Run: npx tsx scripts/test-home-presentation.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = join(__dirname, "..", "src");
const read = (rel: string) => readFileSync(join(src, rel), "utf8");

const home = read("screens/commerce/ShopHomeScreen.tsx");
const slides = read("components/home/home-slides.ts");
const carousel = read("components/home/HomePromoCarousel.tsx");
const cards = read("components/home/HomeServiceCards.tsx");
const nav = read("navigation/CustomerNavBar.tsx");
const header = read("components/StoreHeader.tsx");
const recruit = read("components/home/HomeRecruitBanner.tsx");
const photos = read("components/home/home-photos.ts");

for (const line of [
  "Shop local. Send anywhere.",
  "Send with Bigie.",
  "Can't find it? Request it.",
  "Shop in South Africa.",
  "Home is never too far away.",
  "Going somewhere? Earn along the way.",
  "Sending something to Zimbabwe?",
  "Need something from overseas?",
  "Travelling to or from Zimbabwe?",
  "Earn money delivering along your way.",
  "Explore international Bigie",
  "Become a Bigie"
]) {
  assert.ok(slides.includes(line), line);
}

assert.ok(home.includes("slidesForAudience"), "audience selects the banner set");
assert.ok(home.includes('scope: "international"'), "diaspora opens the existing international Bigie screen");
assert.ok(home.includes('navigate("HelperApply")'), "recruitment opens the existing application");
assert.ok(home.includes('navigate("BigieProductRequest")'), "product requests stay on the existing screen");
assert.ok(home.includes('navigate("ShopSouthAfrica")'), "imports stay on the existing screen");
assert.ok(home.includes("Discover products"), "product discovery remains");
assert.ok(home.includes("View all"), "discover products can open the catalog");
assert.ok(carousel.includes("ROTATE_MS = 5000"), "banner rotates every five seconds");
assert.ok(carousel.includes("isReduceMotionEnabled"), "reduced motion is respected");
assert.ok(carousel.includes("AppState"), "banner pauses in the background");
assert.ok(carousel.includes("Pause promotions"), "pause control");
assert.ok(carousel.includes("Resume promotions"), "resume control");
assert.ok(!photos.includes("http://") && !photos.includes("https://"), "promotional photos are local");
assert.ok(cards.includes("Shop on DUTS"));
assert.ok(cards.includes("Connecting Zimbabwe to the world."));
assert.ok(recruit.includes("Your next journey could earn you money."));
assert.ok(nav.includes('label: "Shop"'));
assert.ok(nav.includes('label: "Bigie"'));
assert.ok(nav.includes('label: "Orders"'));
assert.ok(nav.includes('label: "Account"'));
assert.ok(nav.includes('key: "Bigie"'));
assert.ok(!nav.includes('label: "Cart"'), "cart stays out of the bottom bar");
assert.ok(header.includes('accessibilityLabel="Diaspora"'));
assert.ok(header.includes('accessibilityLabel="Shop in South Africa"'));
assert.ok(header.includes('accessibilityLabel="Request It"'));
assert.ok(header.includes("{bigieControl}"), "existing Bigie header control remains");
assert.ok(header.includes("cartCount") || header.includes("cartControl"), "cart remains in the header");
assert.equal(read("navigation/GuestTabs.tsx").includes('name="Orders"'), false, "guest routes do not gain an orders tab");

console.log(JSON.stringify({ ok: true }));
