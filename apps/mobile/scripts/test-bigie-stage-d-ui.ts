/**
 * Source checks for Bigie Stage D progress inside the customer shell.
 * Run: npx tsx scripts/test-bigie-stage-d-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const mobile = join(root, "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const shared = readFileSync(join(root, "..", "..", "packages", "shared", "src", "bigie.ts"), "utf8");

const accepted = read("screens/bigie/HelperAcceptedScreen.tsx");
const chat = read("screens/bigie/BigieChatScreen.tsx");
const progress = read("components/bigie/BigieProgressCard.tsx");
const requests = read("screens/bigie/BigieRequestsScreen.tsx");
const profile = read("screens/shared/ProfileScreen.tsx");
const clientTabs = read("navigation/ClientTabs.tsx");
const workerTabs = read("navigation/WorkerTabs.tsx");
const guestNav = read("navigation/GuestAppNavigator.tsx");
const jobs = read("screens/bigie/HelperJobsScreen.tsx");

assert.ok(shared.includes('BIGIE_HELPER_SELECTED_COPY = "Your helper has been selected. They\'ll let you know when they start."'));
assert.ok(shared.includes('BIGIE_IN_PROGRESS_COPY = "Your helper is working on your request."'));
assert.ok(shared.includes('BIGIE_AWAITING_CONFIRM_COPY = "Your helper says the task is finished. Can you confirm?"'));
assert.ok(shared.includes('BIGIE_COMPLETED_COPY = "All done! Your delivery is complete."'));
assert.ok(chat.includes("BIGIE_HELPER_SELECTED_COPY"));
assert.ok(chat.includes("BIGIE_IN_PROGRESS_COPY"));
assert.ok(chat.includes("BIGIE_AWAITING_CONFIRM_COPY"));
assert.ok(chat.includes("BIGIE_COMPLETED_COPY"));
assert.ok(chat.includes("BIGIE_OFFER_ACCEPTED_COPY"));
assert.ok(progress.includes("Confirm Completion"));
assert.ok(progress.includes("It's not finished"));
assert.ok(progress.includes("Cancel request"));
assert.ok(progress.includes("BIGIE_SUPPORT_REVIEW_COPY"));
assert.ok(accepted.includes("My Accepted Tasks"));
assert.ok(accepted.includes("Start Task"));
assert.ok(accepted.includes("Report Task Finished"));
assert.ok(accepted.includes("Keep shopping"));
assert.ok(requests.includes("The helper has not started."));
assert.ok(profile.includes('label="My Accepted Tasks"'));
assert.ok(profile.includes('navigate("HelperAccepted")'));
assert.ok(jobs.includes("My Accepted Tasks"));

for (const title of ["Home", "Search", "Orders", "Cart", "Account"]) {
  assert.ok(clientTabs.includes(`title: "${title}"`), `shop tab ${title} stays`);
}
assert.ok(!clientTabs.includes("My Accepted Tasks"));
assert.ok(!clientTabs.includes("HelperAccepted"));
assert.ok(!workerTabs.includes("HelperAccepted"));
assert.ok(!workerTabs.includes("Bigie"));
assert.ok(!guestNav.includes("HelperAccepted"));

for (const source of [accepted, chat, progress]) {
  assert.equal(source.includes("ProductCard"), false);
  assert.equal(source.includes("WorkerTabs"), false);
}
for (const source of [accepted, progress]) {
  assert.equal(source.includes("EcoCash"), false);
}

console.log(JSON.stringify({ ok: true }));
