/**
 * Static checks for customer ecommerce Phase 2 UI wiring (no device/DB).
 * Run: npx tsx apps/mobile/scripts/test-customer-ecommerce-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const src = join(root, "src");

function read(rel: string) {
  const p = join(src, rel);
  assert.ok(existsSync(p), `missing ${rel}`);
  return readFileSync(p, "utf8");
}

const files = [
  "navigation/ClientTabs.tsx",
  "navigation/AppNavigator.tsx",
  "navigation/types.ts",
  "screens/commerce/ShopHomeScreen.tsx",
  "screens/commerce/ProductSearchScreen.tsx",
  "screens/commerce/MarketplaceCategoryScreen.tsx",
  "screens/commerce/AllCategoriesScreen.tsx",
  "screens/commerce/ProductDetailScreen.tsx",
  "screens/commerce/ShopDetailScreen.tsx",
  "screens/commerce/CartScreen.tsx",
  "screens/commerce/CommerceCheckoutScreen.tsx",
  "screens/commerce/CommerceOrdersScreen.tsx",
  "screens/commerce/CommerceOrderDetailScreen.tsx",
  "components/ProductCard.tsx",
  "components/StoreHeader.tsx",
  "stores/commerce-cart.store.ts",
  "stores/shop-location.store.ts",
  "lib/api.ts"
];

for (const f of files) read(f);

const tabs = read("navigation/ClientTabs.tsx");
for (const name of ["Home", "Search", "Orders", "Cart", "Account"]) {
  assert.ok(tabs.includes(`name="${name}"`), `ClientTabs missing ${name}`);
}
assert.ok(!tabs.includes('name="MyGigs"'), "MyGigs tab must not be primary shop nav");
assert.ok(!tabs.includes("Workers"), "Workers tab must not appear");

const card = read("components/ProductCard.tsx");
assert.ok(card.includes("onError"), "image fallback on error");
assert.ok(card.includes("loading"), "lazy loading hint");
assert.ok(card.includes("accessibilityLabel"), "a11y labels");

const cart = read("stores/commerce-cart.store.ts");
assert.ok(cart.includes("Different shop"), "one-store rule alert");
assert.ok(cart.includes("Keep current basket"), "native cancel keeps the current basket");
assert.ok(cart.includes("replaceConfirmed"), "website confirmation uses the existing replace");
assert.ok(cart.includes("productId"), "uses Product offer ids");

const webConfirm = read("components/WebCartConfirm.tsx");
assert.ok(webConfirm.includes("Start a new cart?"), "website shop switch title");
assert.ok(webConfirm.includes("Your cart contains items from another shop."), "website shop switch message");
assert.ok(webConfirm.includes(">Cancel<"), "website cancel action");
assert.ok(webConfirm.includes(">Continue<"), "website continue action");
assert.ok(!webConfirm.includes("window.confirm"), "website prompt is not the browser dialog");
assert.ok(read("lib/storefront-cart.ts").includes('Platform.OS === "web"'), "shop switch prompt is website-only");
assert.ok(read("../App.tsx").includes('Platform.OS === "web" ? <WebCartConfirm />'), "prompt is mounted on the website only");

const home = read("screens/commerce/ShopHomeScreen.tsx");
assert.ok(read("screens/commerce/CommerceCheckoutScreen.tsx").includes("Deliver to"), "delivery location remains at checkout");
assert.ok(!read("components/StoreHeader.tsx").includes("Shopping near"), "homepage area selector stays removed");
assert.ok(home.includes("Discover products") || home.includes("Available now") || home.includes("Explore products") || home.includes("Shop DUTS") || home.includes("Products near you"), "product section heading");
assert.ok(!home.includes("Nearby shops"), "nearby shops not on customer homepage");
assert.ok(!home.includes("commerceNearbyShops"), "homepage does not fetch nearby shops for discovery");
assert.ok(!/\bGig\b/.test(home.replace(/PostGig|MyGigsActivity/g, "")), "no Gig terminology on home");

const orders = read("screens/commerce/CommerceOrdersScreen.tsx");
assert.ok(orders.includes("Orders"), "orders screen");
assert.ok(!orders.includes("My Gigs"), "no My Gigs label");

const api = read("lib/api.ts");
for (const m of [
  "commerceNearbyProducts",
  "commerceProductDetail",
  "commerceShop",
  "commerceCartQuote",
  "commerceCheckout",
  "commerceOrders",
  "commerceBasketMatch"
]) {
  assert.ok(api.includes(m), `api missing ${m}`);
}

const checkout = read("screens/commerce/CommerceCheckoutScreen.tsx");
assert.ok(checkout.includes("ECOCASH"), "EcoCash option");
assert.ok(checkout.includes("EcoCash USD"), "EcoCash USD label");
assert.ok(checkout.includes("Cash on delivery"), "COD option");
assert.ok(!checkout.includes("ONEMONEY"), "OneMoney hidden");
assert.ok(checkout.includes("CASH"), "Cash option");
assert.ok(read("screens/shared/DeliveryJobScreen.tsx").includes("Shopping list"), "courier shopping list");
assert.ok(read("screens/shared/DeliveryJobScreen.tsx").includes("Report a problem"), "courier report problem");
assert.ok(!read("screens/shared/DeliveryJobScreen.tsx").includes("ASSISTED_FULFILLMENT"), "no raw assisted enum");
assert.ok(read("navigation/AppNavigator.tsx").includes("GuestCheckoutChoice"), "account stack can return to checkout choice");
assert.ok(read("navigation/GuestAppNavigator.tsx").includes("headerShown: false"), "guest order choice uses storefront chrome");

console.log(JSON.stringify({ ok: true, filesChecked: files.length }, null, 2));
