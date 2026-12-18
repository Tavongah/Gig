/**
 * Phase 1 Bigie helper shell stays on the device and does not replace shopping or courier tools.
 * Run: npx tsx scripts/test-bigie-helper-shell.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { courierMatchingLabel, todayConfirmedNet } from "../src/lib/bigie-helper-earnings";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const tabs = read("src/navigation/BigieHelperTabs.tsx");
const home = read("src/screens/bigie/helper/BigieHelperHomeScreen.tsx");
const deliveries = read("src/screens/bigie/helper/BigieHelperDeliveriesScreen.tsx");
const earnings = read("src/screens/bigie/helper/BigieHelperEarningsScreen.tsx");
const account = read("src/screens/bigie/helper/BigieHelperAccountScreen.tsx");
const appNav = read("src/navigation/AppNavigator.tsx");
const customer = read("src/screens/shared/CustomerAccountScreen.tsx");
const workerTabs = read("src/navigation/WorkerTabs.tsx");
const courier = read("src/screens/shared/CourierCenterScreen.tsx");
const search = read("src/hooks/useBigieLocalSearch.ts");

for (const label of ["Home", "Deliveries", "Earnings", "Account"]) {
  assert.ok(tabs.includes(`label: "${label}"`), label);
}
assert.ok(home.includes("Go Online"));
assert.ok(home.includes("Stop searching"));
assert.ok(home.includes("Any direction"));
assert.ok(home.includes("Switch to Shopping"));
assert.ok(home.includes("Courier matching"));
assert.ok(home.includes("This phone"));
assert.equal(home.includes("Along my way"), false);
assert.equal(home.includes("useWorkerOnline"), false);
assert.ok(deliveries.includes("This phone is offline"));
assert.ok(deliveries.includes("Helper Jobs"));
assert.ok(deliveries.includes('navigate("HelperJob"'));
assert.equal(deliveries.includes("distance"), false);
assert.ok(account.includes("Switch to Shopping"));
assert.ok(account.includes('navigate("HelperJobs")'));
assert.ok(account.includes('navigate("HelperOffers")'));
assert.ok(account.includes('navigate("HelperAccepted")'));
assert.ok(earnings.includes("Not available from these receipts"));
assert.ok(search.includes("bigieHelperJobs"));
assert.equal(search.includes("goOnline"), false);
assert.ok(appNav.includes('name="BigieHelper"'));
assert.ok(appNav.includes('name="HelperJobs"'));
assert.ok(customer.includes('navigate("BigieHelper")'));
assert.ok(customer.includes('navigate("HelperJobs")'));
assert.ok(customer.includes('navigate("CourierCenter")'));
assert.equal(customer.includes('setActiveRole("WORKER")'), false);
assert.equal(workerTabs.includes("BigieHelper"), false);
assert.equal(courier.includes("BigieHelper"), false);
assert.ok(appNav.includes("<ClientTabs key=\"client\" />"));

const now = new Date("2026-12-17T15:00:00");
assert.deepEqual(todayConfirmedNet([]), { supported: true, netMinor: 0 });
assert.deepEqual(todayConfirmedNet(undefined), { supported: false, reason: "missing-receipts" });
assert.deepEqual(
  todayConfirmedNet(
    [{ confirmed: true, agreedServiceMinor: 1000, applicableCommissionMinor: 100, bigieConfirmedAt: "2026-12-17T12:00:00" }],
    now
  ),
  { supported: true, netMinor: 900 }
);
assert.deepEqual(
  todayConfirmedNet(
    [{ confirmed: true, agreedServiceMinor: 1000, applicableCommissionMinor: 100, bigieConfirmedAt: "2026-12-16T12:00:00" }],
    now
  ),
  { supported: true, netMinor: 0 }
);
assert.equal(
  todayConfirmedNet([{ confirmed: true, agreedServiceMinor: 1000, applicableCommissionMinor: null, bigieConfirmedAt: "2026-12-17T12:00:00" }], now)
    .supported,
  false
);
assert.equal(todayConfirmedNet([{ status: "CONFIRMED", agreedServiceMinor: 500 }]).supported, false);
assert.equal(courierMatchingLabel({ failed: true }), "Couldn't load");
assert.equal(courierMatchingLabel({ failed: false, state: "APPROVED", deliveryEligible: true }), "On");
assert.equal(courierMatchingLabel({ failed: false, state: "APPROVED", deliveryEligible: false }), "Off");
assert.equal(courierMatchingLabel({ failed: false, state: "NOT_APPLIED" }), "Not a courier");

console.log(JSON.stringify({ ok: true }));
