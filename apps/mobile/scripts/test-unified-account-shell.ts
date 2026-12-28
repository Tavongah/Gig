/**
 * Unified customer shell: ordinary users never auto-open WorkerTabs.
 * Run: npx tsx scripts/test-unified-account-shell.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const auth = read("src/lib/auth.ts");
const app = read("App.tsx");
const appNav = read("src/navigation/AppNavigator.tsx");
const session = read("src/stores/session.store.ts");
const account = read("src/screens/shared/CustomerAccountScreen.tsx");
const header = read("src/components/StoreHeader.tsx");
const home = read("src/screens/commerce/ShopHomeScreen.tsx");
const native = read("src/lib/native-app.ts");

assert.ok(auth.includes("return \"CLIENT\""));
assert.ok(auth.includes("WorkerTabs is not the default homepage"));
assert.equal(auth.includes("user.defaultRole === \"WORKER\" && isWorkerUser(user))\n    return \"WORKER\""), false);
assert.ok(appNav.includes("<ClientTabs key=\"client\" />"));
assert.equal(appNav.includes("activeRole === \"WORKER\""), false);
assert.ok(appNav.includes("GetAppScreen"));
assert.equal(app.includes("PendingApprovalScreen"), false, "courier pending does not replace shopping");
assert.equal(app.includes("RejectedScreen"), false, "courier rejected does not replace shopping");
assert.ok(app.includes('accountStatus === "SUSPENDED"'));
assert.ok(app.includes('accountStatus === "DELETED"'));
assert.ok(app.includes('GetApp: "get-app"'));
assert.ok(session.includes("defaultActiveRole(user)"));
assert.ok(account.includes('navigate("CourierCenter")'));
assert.equal(account.includes('setActiveRole("WORKER")'), false);
assert.ok(header.includes("shouldOfferWebAppDownload"));
assert.ok(header.includes("Get the App"));
assert.ok(header.includes("notifications-outline"));
assert.equal(home.includes("AndroidAppDownload"), false);
assert.equal(home.includes("Shop by category"), false);
assert.ok(home.includes("ServiceShortcuts"));
assert.ok(native.includes("isNativeAppRuntime"));

console.log(JSON.stringify({ ok: true }));
