/**
 * Source checks for the Stage H customer Account dashboard.
 * Run: npx tsx scripts/test-account-dashboard-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..", "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const account = read("screens/shared/CustomerAccountScreen.tsx");
const api = read("lib/api.ts");
const location = read("lib/location.ts");
const addresses = read("screens/profile/AddressesScreen.tsx");
const shopHome = read("screens/commerce/ShopHomeScreen.tsx");
const profile = read("screens/shared/ProfileScreen.tsx");
const clientTabs = read("navigation/ClientTabs.tsx");
const workerTabs = read("navigation/WorkerTabs.tsx");
const cart = read("stores/commerce-cart.store.ts");

assert.ok(account.includes("Shop, sell and earn with DUTS."));
assert.ok(account.includes('label="Shop DUTS"'));
assert.ok(account.includes('label="My Orders"'));
assert.ok(account.includes('label="Request a delivery"'));
assert.ok(account.includes('label="My deliveries"'));
assert.ok(account.includes('navigate("BigieChat")'));
assert.ok(account.includes('navigate("BigieRequests")'));
assert.ok(account.includes('label="Seller Center"'));
assert.ok(account.includes('label="Bigie Provider Center"'));
assert.ok(account.includes('label="Courier Center"'));
assert.ok(account.includes('label="Affiliate Center"'));
assert.ok(account.includes('label="Earnings Center"'));
assert.ok(account.includes("Coming soon"));
assert.ok(account.includes('label="Personal information"'));
assert.ok(account.includes('label="Verification"'));
assert.ok(account.includes('label="Notification Center"'));
assert.ok(account.includes('label="Get the app"') || account.includes("shouldOfferWebAppDownload"));
assert.ok(account.includes('label="Help and support"'));
assert.ok(account.includes('label="Settings"'));
assert.ok(account.includes('label="Become a Bigie"'));
assert.ok(account.includes('navigate("HelperApply")'));
assert.ok(account.includes('navigate("HelperJobs")'));
assert.ok(account.includes('label="My Offers"'));
assert.ok(account.includes('navigate("HelperOffers")'));
assert.ok(account.includes('label="My Accepted Tasks"'));
assert.ok(account.includes('navigate("HelperAccepted")'));
assert.ok(account.includes('accessibilityLabel="Back to Account"'));
assert.ok(account.includes('accessibilityLabel="Refresh account"'));
assert.ok(account.includes("useFocusEffect"));
assert.equal(account.includes("refetchInterval"), false);
assert.ok(account.includes("sessionEpoch"));
assert.ok(account.includes("AUTH_REQUIRED"));
assert.ok(account.includes("INVALID_TOKEN"));
assert.ok(account.includes("summaryFailed"));
assert.ok(account.includes("providerApproved"));
assert.ok(account.includes("bigieCustomerReady"));
assert.equal(account.includes("switch to client mode"), false);
assert.equal(account.includes('activeRole === "CLIENT"'), false);
assert.ok(api.includes("NO_BIGIE_AVAILABLE:"));
assert.ok(api.includes("No Bigie is available near you right now. Please try again later."));
assert.ok(api.includes("LOCATION_CONFIRM_REQUIRED:"));
assert.ok(api.includes("Confirm this place on the map before we assign a Bigie."));
assert.ok(location.includes("Location permission was denied. Enable it in Settings to continue."));
assert.ok(addresses.includes("acceptFlexibleAddress"));
assert.ok(shopHome.includes("Shop anywhere in Zimbabwe. Get it delivered by a Bigie near you."));
assert.ok(account.includes('label="Seller Center"'));
assert.ok(account.includes('label="Courier Center"'));
assert.ok(account.includes("Approved couriers can earn by delivering DUTS orders."));
assert.ok(account.includes('label="Become a courier"'));
assert.ok(account.includes('navigate("CourierApply")'));
assert.ok(account.includes("Your courier application is under review. Shopping remains available."));
assert.ok(account.includes("This existing courier profile needs review. Nothing will be overwritten."));
assert.ok(account.includes("This courier application was not approved."));
assert.ok(account.includes("Courier access is restricted. Shopping remains available."));
assert.equal(account.includes("registerWorker"), false);
assert.ok(account.includes("Shop management isn't available in the app."));
assert.equal(account.includes("registerWorker"), false);
assert.equal(account.includes("WorkerRegister"), false);
assert.equal(account.includes("commerce-cart"), false);
assert.equal(account.includes("saveAccountCartSnapshot"), false);
assert.equal(account.includes("replaceCart"), false);
assert.equal(account.includes(".clear("), false);
assert.ok(account.includes("min-h-[48px]"));
assert.ok(account.includes("maxWidth: 640"));
assert.equal(account.includes('">CLIENT<'), false);
assert.equal(account.includes("Customer & Worker"), false);
assert.ok(account.includes("does not log you out or clear your cart"));
assert.ok(account.includes('navigate("CourierCenter")'));
assert.ok(account.includes('label="Open Courier Center"'));
assert.equal(account.includes("Open courier home"), false);
assert.ok(profile.includes("if (activeRole === \"WORKER\") return <WorkerAccountScreen />"));
assert.ok(profile.includes("CustomerAccountScreen"));
assert.equal(profile.includes("commerce-cart"), false);
assert.ok(clientTabs.includes('name="Account"') && clientTabs.includes("AccountStack"));
assert.ok(workerTabs.includes('name="Profile"') && workerTabs.includes("ProfileScreen"));
for (const title of ["Home", "Search", "Orders", "Cart", "Account"]) {
  assert.ok(clientTabs.includes(`title: "${title}"`), `shop tab ${title} stays`);
}
assert.ok(cart.includes("lines"));
assert.equal(account.includes("useCommerceCartStore"), false);

console.log(JSON.stringify({ ok: true }));
