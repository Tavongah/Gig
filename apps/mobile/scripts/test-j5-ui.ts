/**
 * Source checks for J5 Notification Center and J4.1 handover/receipt buttons.
 * Run: npx tsx scripts/test-j5-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(root, "src", rel), "utf8");
const tabs = read("navigation/ClientTabs.tsx");
const inbox = read("screens/profile/NotificationsScreen.tsx");
const accepted = read("screens/bigie/HelperAcceptedScreen.tsx");
const progress = read("components/bigie/BigieProgressCard.tsx");
const helperJob = read("screens/bigie/HelperJobScreen.tsx");

assert.equal(tabs.includes("Home"), true);
assert.equal(tabs.includes("Search"), true);
assert.equal(tabs.includes("Orders"), true);
assert.equal(tabs.includes("Cart"), true);
assert.equal(tabs.includes("Account"), true);
assert.equal(/label: "Notifications"/.test(tabs), false);
assert.ok(inbox.includes("Inbox"));
assert.ok(inbox.includes("NOTIFICATION_NOT_NATIVE_PUSH_WEB_COPY"));
assert.ok(inbox.includes("listNotifications"));
assert.ok(accepted.includes("Report handover"));
assert.ok(progress.includes("Confirm receipt"));
assert.ok(helperJob.includes("selectedVehicleId"));
assert.ok(helperJob.includes("Choose the approved vehicle you will use."));
assert.equal(/6th tab|NotificationsTab/.test(tabs), false);

console.log(JSON.stringify({ ok: true }));
