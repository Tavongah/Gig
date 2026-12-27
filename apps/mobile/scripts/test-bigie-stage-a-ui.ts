/**
 * Source checks for Bigie Stage A UI.
 * Run: npx tsx scripts/test-bigie-stage-a-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..", "src");
const shared = join(__dirname, "..", "..", "..", "packages", "shared", "src", "bigie.ts");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const script = readFileSync(shared, "utf8");
const profile = read("screens/shared/ProfileScreen.tsx");
const account = read("screens/shared/CustomerAccountScreen.tsx");
const api = read("lib/api.ts");
const location = read("lib/location.ts");
const addresses = read("screens/profile/AddressesScreen.tsx");
const shopHome = read("screens/commerce/ShopHomeScreen.tsx");
const header = read("components/StoreHeader.tsx");
const chat = read("screens/bigie/BigieChatScreen.tsx");
const requests = read("screens/bigie/BigieRequestsScreen.tsx");
const flag = read("lib/bigie-flag.ts");
const clientTabs = read("navigation/ClientTabs.tsx");
const guestTabs = read("navigation/GuestTabs.tsx");
const workerTabs = read("navigation/WorkerTabs.tsx");
const appNav = read("navigation/AppNavigator.tsx");
const guestNav = read("navigation/GuestAppNavigator.tsx");

assert.ok(script.includes('export const BIGIE_OPENING = "Request a delivery. Add the pickup, the delivery place, and what needs to move."'));
assert.ok(script.includes('{ key: "PICKUP", label: "Request a delivery" }'));
assert.equal(script.includes("Send & Deliver"), false);
assert.equal(script.includes("Hey hey"), false);
for (const label of ["Run an errand", "Help me with a task", "Something else", "Wait in a queue", "A walking errand", "A small defined task"]) {
  assert.equal(script.includes(`label: "${label}"`), false, `new-request chip still offers ${label}`);
}
assert.ok(script.includes('ERRAND: "Run an errand"'));
assert.ok(script.includes('TASK: "Help me with a task"'));
assert.ok(script.includes('OTHER: "Something else"'));
assert.ok(script.includes('QUEUE: "Wait in a queue"'));
assert.ok(script.includes('WALKING_ERRAND: "A walking errand"'));
assert.ok(script.includes('SMALL_TASK: "A small defined task"'));

assert.ok(chat.includes("Send a package"), "customer page offers sending a package");
assert.ok(chat.includes("Post a trip"), "customer page offers posting a trip");
assert.ok(chat.includes("My deliveries"), "customer page offers my deliveries");
assert.ok(chat.includes("Go online"), "customer page keeps Go online reachable");
assert.equal(chat.includes("Publish a Trip"), false);
assert.equal(chat.includes("Buy & Deliver"), false);
assert.equal(chat.includes("Start over"), false);
assert.ok(chat.includes("BigieBubble"), "tracking still uses Bigie bubbles");
assert.ok(chat.includes("BigieErrorBanner"), "chat uses an error banner");
assert.ok(chat.includes('label="Confirm Request"') || read("components/bigie/BigieSummaryCard.tsx").includes('label="Confirm Request"'));
assert.ok(read("components/bigie/BigieSummaryCard.tsx").includes("BIGIE_SUMMARY_INTRO"));
assert.ok(chat.includes("customerOnly: true"), "guests go to customer sign-in");
assert.ok(!chat.includes("RegisterSelection"), "Bigie does not offer worker role selection");

assert.ok(profile.includes('if (activeRole === "WORKER") return <WorkerAccountScreen />'));
assert.ok(profile.includes("return <CustomerAccountScreen />"));
assert.equal(profile.includes("switch to client mode"), false);
assert.ok(account.includes("bigieCustomerReady"));
assert.equal(account.includes('activeRole === "CLIENT"'), false);
assert.ok(account.includes('label="Request a delivery"'), "Account can open Bigie");
assert.ok(account.includes('label="My deliveries"'), "Account can open My deliveries");
assert.ok(account.includes('navigate("BigieChat")'));
assert.ok(account.includes('navigate("BigieRequests")'));
assert.ok(api.includes("NO_BIGIE_AVAILABLE:"));
assert.ok(api.includes("LOCATION_CONFIRM_REQUIRED:"));
assert.ok(location.includes("Location permission was denied"));
assert.ok(addresses.includes("acceptFlexibleAddress"));
assert.ok(shopHome.includes("Shop anywhere in Zimbabwe"));
assert.ok(account.includes('label="Become a courier"'));
assert.ok(account.includes('label="Seller Center"'));

const desktopStart = header.indexOf('<View className="flex-row items-center gap-4">');
const compactStart = header.indexOf('<View className="flex-row items-center justify-between">');
assert.ok(desktopStart >= 0 && compactStart > desktopStart, "header has desktop and compact rows");
const desktop = header.slice(desktopStart, compactStart);
const compact = header.slice(compactStart);
assert.ok(desktop.includes("{bigieControl}"), "desktop header can show Ask Bigie");
assert.ok(header.includes('accessibilityLabel="Ask Bigie"'));
assert.ok(!compact.includes("{bigieControl}"), "Ask Bigie stays off the compact shop header");

assert.ok(flag.includes('if (!enabled) return {}'), "web routes stay unregistered when the flag is off");
assert.ok(flag.includes('BigieChat: "bigie"'));
assert.ok(flag.includes('BigieRequests: "requests"'));
assert.ok(flag.includes("query.data?.bigieEnabled === true"), "a missing flag stays off");

assert.ok(clientTabs.includes('name="Home"') && clientTabs.includes('title: "Home"'));
assert.ok(clientTabs.includes('name="Search"') && clientTabs.includes('title: "Search"'));
assert.ok(clientTabs.includes('name="Orders"') && clientTabs.includes('title: "Orders"'));
assert.ok(clientTabs.includes('name="Cart"') && clientTabs.includes('title: "Cart"'));
assert.ok(clientTabs.includes('name="Account"') && clientTabs.includes('title: "Account"'));
assert.ok(clientTabs.includes("CommerceOrdersScreen"), "Orders stays the shop orders screen");
assert.ok(!clientTabs.includes("Bigie"), "shop tabs do not gain a Bigie tab");

assert.ok(guestTabs.includes('name="Home"'));
assert.ok(guestTabs.includes('name="Search"'));
assert.ok(guestTabs.includes('name="Cart"'));
assert.ok(!guestTabs.includes("Bigie"));

assert.ok(workerTabs.includes('Home: { label: "Home"'));
assert.ok(workerTabs.includes('NearbyGigs: { label: "Nearby"'));
assert.ok(workerTabs.includes('Support: { label: "Support"'));
assert.ok(workerTabs.includes('Earnings: { label: "Earnings"'));
assert.ok(workerTabs.includes('Profile: { label: "Profile"'));
assert.ok(!workerTabs.includes("Bigie"));
assert.ok(!workerTabs.includes("Helper Jobs"));
assert.ok(appNav.includes('title: "Helper Jobs"'));
assert.ok(appNav.includes("HelperApplyScreen"));
assert.ok(!guestNav.includes("Helper Jobs"));
assert.ok(!guestNav.includes("HelperApply"));
assert.ok(!clientTabs.includes("Helper Jobs"));
assert.ok(profile.includes("Become a Bigie"));
assert.ok(profile.includes('navigate("BigieHelper")'));
assert.ok(profile.includes('navigate("HelperApply")'));
const helperJobs = read("screens/bigie/HelperJobsScreen.tsx");
const helperApply = read("screens/bigie/HelperApplyScreen.tsx");
assert.ok(helperJobs.includes("No helper jobs"));
assert.ok(!helperJobs.includes("BigieOffer"));
assert.ok(helperApply.includes("bigieApplyHelper"));
assert.ok(helperApply.includes("You can keep shopping"));

assert.ok(requests.includes("My deliveries"));
assert.ok(requests.includes("bigieListTasks"));
assert.ok(!requests.includes("CommerceOrder"));
assert.ok(appNav.includes("BigieChatScreen"));
assert.ok(appNav.includes('title: "My deliveries"'));

console.log(JSON.stringify({ ok: true }));
