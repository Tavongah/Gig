/**
 * Source checks for Checkpoint I7 Courier Center navigation.
 * Run: npx tsx scripts/test-courier-center-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..", "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const auth = read("lib/auth.ts");
const account = read("screens/shared/CustomerAccountScreen.tsx");
const apply = read("screens/shared/CourierApplyScreen.tsx");
const center = read("screens/shared/CourierCenterScreen.tsx");
const stack = read("navigation/AccountStack.tsx");
const clientTabs = read("navigation/ClientTabs.tsx");
const webNav = read("navigation/CustomerNavBar.tsx");
const appNav = read("navigation/AppNavigator.tsx");
const app = read("../App.tsx");
const types = read("navigation/types.ts");
const deliveryJob = read("screens/shared/DeliveryJobScreen.tsx");
const bridge = read("hooks/useAuthorizedDeliveryBridge.ts");
const lib = read("lib/courier-center.ts");

assert.ok(auth.includes("isCustomerUser(user)"), "customer role helper remains");
assert.ok(auth.includes("always enter the customer shopping shell"), "legacy couriers use the shopping shell");
assert.ok(auth.includes("return \"CLIENT\""), "defaultActiveRole does not use stored defaultRole");
assert.ok(auth.includes("Does not write User.defaultRole"), "bootstrap does not write defaultRole");
assert.ok(clientTabs.includes("AccountStack"));
assert.ok(webNav.includes('key: "Orders"'), "web phone tab bar includes Orders");
assert.equal(webNav.includes('current === "Orders" ? "Account"'), false, "Orders is not remapped to Account");
assert.ok(clientTabs.includes("useAuthorizedDeliveryBridge"));
assert.equal(clientTabs.includes("ProfileScreen"), false, "Account tab is nested stack, not ProfileScreen");
assert.ok(stack.includes("CourierCenter"));
assert.ok(stack.includes("CourierNearby"));
assert.ok(stack.includes("CourierEarnings"));
assert.ok(stack.includes("WorkerNearbyGigsScreen"));
assert.ok(stack.includes("requireEligible"));
assert.ok(stack.includes("WorkerEarningsScreen"));
assert.ok(stack.includes("CustomerAccountScreen"));
assert.ok(types.includes("AccountStackParamList"));
assert.ok(app.includes('CourierCenter: "courier"'));
assert.ok(app.includes('CourierNearby: "courier/nearby"'));
assert.ok(account.includes('navigate("CourierCenter")'));
assert.equal(account.includes('setActiveRole("WORKER")'), false, "customer Account does not switch WorkerTabs");
assert.ok(account.includes('label="Become a courier"'));
assert.ok(account.includes('label="Open Courier Center"'));
assert.ok(account.includes("does not log you out or clear your cart"));
assert.ok(account.includes("Delivery matching is off"));
assert.ok(center.includes("testID=\"courier-center-home\""));
assert.ok(center.includes("testID=\"courier-center-restricted\""));
assert.ok(center.includes("testID=\"courier-center-loading\""));
assert.ok(center.includes("testID=\"courier-center-load-failed\""));
assert.ok(center.includes("capQuery.isError && !capQuery.data"), "cached capabilities survive a failed refetch");
assert.ok(lib.includes('profileCourierStatus !== "APPROVED"'), "stale cached approval cannot open Center after profile suspend");
assert.ok(account.includes("courierFailed = capQuery.isError && !summary"), "Account fail-closes courier only when isError && !data");
assert.ok(account.includes("user.workerProfile?.courierApprovalStatus"), "Account overlay uses live profile courier status");
assert.ok(center.includes("profile?.workerProfile?.courierApprovalStatus"), "Center consults live profile courier status");
assert.ok(center.includes("testID=\"courier-tools-load-failed\""));
assert.ok(center.includes("testID=\"courier-tools-loading\""));
assert.ok(center.includes("testID=\"courier-center-status\""));
assert.ok(center.includes("testID=\"courier-center-ineligible\""));
assert.ok(center.includes("Not ready for assignments"));
assert.ok(center.includes("Go online stays closed"));
assert.ok(center.includes("testID=\"courier-tools-denied\""));
assert.equal(center.includes("setActiveRole"), false);
assert.ok(apply.includes("transportMode: selectedMode"));
assert.ok(apply.includes("Choose Walking, Bicycle, or Public Transport."));
assert.equal(apply.includes("transportMode ? { transportMode }"), false);
assert.ok(apply.includes("Selected transport:"));
assert.ok(deliveryJob.includes("roleView === \"WORKER\""));
assert.ok(deliveryJob.includes("RESTRICTED"));
assert.ok(bridge.includes("Does not start location tracking"));
assert.ok(bridge.includes('courierApprovalStatus === "APPROVED"'));
assert.ok(lib.includes("openCenter: approved"));
assert.ok(lib.includes("goOnline: eligible"));
assert.ok(appNav.includes("WorkerTabs is not the default homepage"));
assert.ok(appNav.includes("<ClientTabs key=\"client\" />"));
assert.equal(appNav.includes("activeRole === \"WORKER\""), false);
assert.ok(center.includes("navigate(\"AccountHome\")"));
assert.ok(center.includes("openGigForRole(navigation, recovery.activeGig!, \"WORKER\")"));

console.log(JSON.stringify({ ok: true }));
