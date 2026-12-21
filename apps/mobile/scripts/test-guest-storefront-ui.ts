/**
 * Static checks for guest storefront + cart + WhatsApp handoff UI.
 * Run: npx tsx apps/mobile/scripts/test-guest-storefront-ui.ts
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

const app = readFileSync(join(root, "App.tsx"), "utf8");
assert.ok(app.includes("GuestAppNavigator"), "logged-out root uses GuestAppNavigator");
assert.ok(app.includes("guestLinking"), "guest linking present");
{
  const guestBlock = app.slice(app.indexOf("const guestLinking"), app.indexOf("const appLinking"));
  assert.ok(!guestBlock.includes("ShopLocation"), "guest deep links must not open exact location");
}
assert.ok(!app.includes("<AuthNavigator />"), "root must not force AuthNavigator");
assert.ok(app.includes("hydrateCommerceCart"), "cart hydrates for refresh persistence");
assert.ok(app.includes("claimCartAfterLogin"), "guest cart claimed after login");

const guestTabs = read("navigation/GuestTabs.tsx");
for (const name of ["Home", "Search", "Cart", "SignIn"]) {
  assert.ok(guestTabs.includes(`name="${name}"`), `GuestTabs missing ${name}`);
}
assert.ok(!guestTabs.includes('name="Orders"'), "guest nav must not expose Orders");
assert.ok(!guestTabs.includes('name="Account"'), "guest nav must not expose Account");

const guestNav = read("navigation/GuestAppNavigator.tsx");
assert.ok(!guestNav.includes("ShopLocation"), "guest stack must not open exact-location screen");
assert.ok(guestNav.includes("ShopArea"), "guest stack can open coarse location selection");

const home = read("screens/commerce/ShopHomeScreen.tsx");
assert.ok(home.includes("StoreHeader"), "uses storefront header");
assert.ok(!home.includes("Use my location"), "guest home must not request GPS");
assert.ok(home.includes("session") || home.includes("isGuest") || read("components/StoreHeader.tsx").includes("isGuest"), "home works without auth token");
assert.ok(!home.includes("session!.token"), "home must not require session");

const header = read("components/StoreHeader.tsx");
assert.ok(!header.includes("Shopping near"), "homepage does not show the area selector");
assert.ok(!header.includes("Change area"), "homepage does not show the area modal");
assert.ok(!home.includes("timezoneAreaHint"), "homepage does not auto-assign a city from timezone");
assert.ok(!home.includes("setArea"), "homepage does not persist an automatic city");
assert.ok(header.includes("Select location"), "homepage asks the customer to select a location");
assert.ok(header.includes('navigation.navigate("ShopArea")'), "guest location tap opens area selection");
assert.ok(!header.includes("disabled={browse.isGuest}"), "guest location control is not disabled");
assert.ok(header.includes("StoreSearchField"), "homepage search remains in the header");
assert.ok(read("components/StoreSearchField.tsx").includes("What are you looking for?"), "homepage search available");

const areaStore = read("stores/shop-area.store.ts");
assert.ok(areaStore.includes("duts.shop.area"), "persists coarse area only");
assert.ok(areaStore.includes("duts.shop.deliveryLocation"), "clears leftover exact GPS for guests");
assert.ok(areaStore.includes("Africa/Harare"), "timezone hint for default area");
assert.ok(!areaStore.includes("getCurrentCoordinates"), "area store must not request GPS");

const cart = read("screens/commerce/CartScreen.tsx");
assert.ok(cart.includes("commerceGuestHandoff"), "guest cart starts WhatsApp handoff");
assert.ok(cart.includes("Continue with WhatsApp"), "WhatsApp is the primary cart CTA");
assert.ok(cart.includes("Calculated at checkout"), "deferred delivery copy");
assert.ok(cart.includes("deferDelivery"), "guest quote defers delivery");
assert.ok(!cart.includes("Total") || cart.includes("deferred"), "guest cart must not treat deferred quote as final total");
assert.ok(!cart.includes("Find a shop"), "guest cart must not show Find Shop");

const choice = read("screens/commerce/GuestCheckoutChoiceScreen.tsx");
assert.ok(choice.includes("Continue with WhatsApp"), "WhatsApp CTA");
assert.ok(choice.includes("Sign in or create account"), "account path");
assert.ok(choice.includes("No account needed."), "WhatsApp is first-class");
assert.ok(choice.includes("Use your DUTS account and saved delivery details."), "account copy");
assert.ok(choice.includes("logo-whatsapp"), "WhatsApp icon");
assert.ok(choice.includes("person-outline"), "account icon");
assert.ok(choice.includes("commerceGuestHandoff"), "creates guest handoff");
assert.ok(!choice.includes("latitude"), "handoff must not send exact coordinates");
assert.ok(!choice.includes("Create an account to track orders"), "must not push account over WhatsApp");

const store = read("stores/commerce-cart.store.ts");
assert.ok(store.includes("duts.commerce.cart"), "persists cart");
assert.ok(store.includes("Different shop"), "one-store rule");
assert.ok(store.includes("Which basket should we keep"), "conflicting account cart");

const api = read("lib/api.ts");
assert.ok(api.includes("commerceGuestHandoff"), "handoff API");
assert.ok(api.includes("/commerce/guest/handoff"), "handoff path");
assert.ok(api.includes("/commerce/shopping-areas"), "shopping areas API");
assert.ok(api.includes("deferDelivery"), "deferred quote payload");

const checkout = read("screens/commerce/CommerceCheckoutScreen.tsx");
assert.ok(checkout.includes("YOUR DUTS ORDER"), "one review screen");
assert.ok(checkout.includes("commerceCheckoutPrepare"), "one checkout-prep call");
assert.ok(checkout.includes("PLACE ORDER"), "place order CTA");
assert.ok(checkout.includes("Deliver to"), "shows delivery address");

console.log(JSON.stringify({ ok: true }, null, 2));
