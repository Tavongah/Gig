/**
 * Unified customer and Bigie delivery UX.
 * Run: npx tsx scripts/test-bigie-unified-ux.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const chat = read("src/screens/bigie/BigieChatScreen.tsx");
const request = read("src/screens/bigie/BigieProductRequestScreen.tsx");
const requests = read("src/screens/bigie/BigieRequestsScreen.tsx");
const home = read("src/screens/commerce/ShopHomeScreen.tsx");
const header = read("src/components/StoreHeader.tsx");
const helperHome = read("src/screens/bigie/helper/BigieHelperHomeScreen.tsx");
const helperAccount = read("src/screens/bigie/helper/BigieHelperAccountScreen.tsx");
const deliveries = read("src/screens/bigie/helper/BigieHelperDeliveriesScreen.tsx");
const trips = read("src/screens/bigie/BigieTripsScreen.tsx");
const tabs = read("src/navigation/BigieHelperTabs.tsx");

assert.ok(chat.includes("Send a package"));
assert.ok(chat.includes("Post a trip"));
assert.ok(chat.includes("My deliveries"));
assert.ok(chat.includes("Go online"));
assert.equal(chat.includes("Send & Deliver"), false);
assert.equal(chat.includes("Hey hey"), false);
assert.equal(chat.includes("Buy & Deliver"), false);
assert.equal(chat.includes("Publish a Trip"), false);
assert.equal(chat.includes("My Trips"), false);
assert.equal(chat.includes("Start over"), false);
assert.equal(chat.includes("Use this country"), false);
assert.ok(chat.includes("Accept Offer"));
assert.ok(chat.includes("bigieStartLocalEcoCash"));

assert.ok(request.includes("Step {step} of 2"));
assert.ok(request.includes('label="Continue"'));
assert.ok(request.includes("Local"));
assert.ok(request.includes("International"));
assert.ok(request.includes("Pickup location"));
assert.ok(request.includes("Delivery location"));
assert.ok(request.includes('countryLabel="Pickup country"'));
assert.ok(request.includes('countryLabel="Delivery country"'));
assert.equal(request.includes("South Africa"), false);
assert.equal(request.includes('placeholder="ZA"'), false);
assert.ok(request.includes('label="Sign in"'));
assert.ok(request.includes("What are you sending?"));
assert.ok(request.includes("What do you need?"));
assert.ok(request.includes("Collect and deliver"));
assert.ok(request.includes("Buy and deliver"));
assert.ok(request.includes("DeliveryFeeCard"));
assert.ok(request.includes('scope: "international"') || request.includes('requestedScope'));
assert.equal(request.includes("Use this country"), false);
assert.ok(request.includes("This country pair is not approved for delivery requests yet."));
assert.ok(request.includes("City-to-city delivery is part of Local."));
assert.equal(request.includes("Should the Bigie buy the items?"), false);

assert.ok(requests.includes("My deliveries"));
assert.ok(home.includes('navigate("BigieProductRequest", { scope: "international" })'));
assert.equal(home.includes("BigieTrips"), false);
assert.ok(header.includes('navigate("BigieProductRequest", { scope: "international" })'));
assert.ok(header.includes('navigate("ShopSouthAfrica")'));
assert.ok(header.includes('navigate("BigieProductRequest")'));

for (const label of ["Home", "Deliveries", "Earnings", "Account"]) {
  assert.ok(tabs.includes(`label: "${label}"`), label);
}
assert.ok(helperHome.includes("Go online"));
assert.ok(helperHome.includes("Any direction"));
assert.ok(helperHome.includes("Along my way"));
assert.ok(helperHome.includes("BigieRequestCard"));
assert.ok(deliveries.includes("Register this journey"));
assert.equal(deliveries.includes("Publish a Trip"), false);
assert.ok(helperAccount.includes("Private journeys"));
assert.ok(trips.includes("Identity verification is required before you can post a trip."));
assert.ok(trips.includes("Continue verification"));

console.log(JSON.stringify({ ok: true }));
