/**
 * Visual redesign static checks.
 * Run: npx tsx scripts/test-storefront-visual.ts
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const src = join(__dirname, "..", "src");
function read(rel: string) {
  const p = join(src, rel);
  assert.ok(existsSync(p), `missing ${rel}`);
  return readFileSync(p, "utf8");
}

const ui = read("lib/storefront-ui.ts");
assert.ok(ui.includes("productCardMeta"), "brand/size helper");
assert.ok(ui.includes("STOREFRONT_MAX_WIDTH"), "desktop max width");
assert.ok(ui.includes("STOREFRONT_GUTTER"), "consistent gutters");
assert.ok(ui.includes("categoryIcon"), "category icons");

const card = read("components/ProductCard.tsx");
assert.ok(card.includes("Price coming soon"), "subdued unavailable copy");
assert.ok(!/\bVIEW\b/.test(card), "VIEW CTA removed");
assert.ok(card.includes("h-8 w-8"), "compact add");
assert.ok(card.includes("bg-brand"), "add fill visible on web");
assert.ok(card.includes("onError"), "image failure placeholder");
assert.ok(card.includes("numberOfLines={2}"), "name clamp");
assert.ok(card.includes("aspectRatio"), "stable image frame");

const header = read("components/StoreHeader.tsx");
assert.ok(header.includes("StoreSearchField"));
assert.ok(read("components/StoreSearchField.tsx").includes("What are you looking for?"));
assert.ok(!header.includes("Shopping near"));
assert.ok(header.includes("Deliver to"), "desktop header names the selected delivery area");
assert.ok(read("screens/commerce/CommerceCheckoutScreen.tsx").includes("Deliver to"));
assert.ok(header.includes("cartCount"));

const home = read("screens/commerce/ShopHomeScreen.tsx");
assert.ok(home.includes("ProductRail"), "category carousels");
assert.ok(home.indexOf("Discover products") < home.lastIndexOf("ProductRail"), "first product rows are purchasable");
assert.ok(!home.includes("Shop by category"));
assert.ok(home.includes("ServiceShortcuts"));
assert.ok(read("screens/commerce/AllCategoriesScreen.tsx").includes("Coming to DUTS"));
assert.ok(!home.includes("Best sellers"));
assert.ok(!home.includes("Trending"));
assert.ok(!home.includes("Recommended for you"));

const guestTabs = read("navigation/GuestTabs.tsx");
assert.ok(guestTabs.includes("isDesktopNav"));
assert.ok(guestTabs.includes("Home") && guestTabs.includes("Search") && guestTabs.includes("Cart"));

const guestNav = read("navigation/GuestAppNavigator.tsx");
assert.ok(guestNav.includes('name="ProductSearch"') && guestNav.includes("headerShown: false"));

console.log(JSON.stringify({ ok: true }, null, 2));
