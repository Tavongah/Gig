/**
 * Source checks for Bigie Stage C helper jobs, offers, and accept.
 * Run: npx tsx scripts/test-bigie-stage-c-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..", "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const jobs = read("screens/bigie/HelperJobsScreen.tsx");
const job = read("screens/bigie/HelperJobScreen.tsx");
const offers = read("screens/bigie/HelperOffersScreen.tsx");
const chat = read("screens/bigie/BigieChatScreen.tsx");
const requests = read("screens/bigie/BigieRequestsScreen.tsx");
const profile = read("screens/shared/ProfileScreen.tsx");
const clientTabs = read("navigation/ClientTabs.tsx");
const workerTabs = read("navigation/WorkerTabs.tsx");
const guestNav = read("navigation/GuestAppNavigator.tsx");
const flag = read("lib/bigie-flag.ts");

assert.ok(jobs.includes("No helper jobs"), "empty helper jobs copy remains");
assert.ok(jobs.includes("Open for offers"), "helper jobs render open requests");
assert.ok(jobs.includes("My Offers"));
assert.ok(job.includes("Submit Offer"));
assert.ok(offers.includes("My Offers"));
assert.ok(chat.includes("Accept Offer"));
assert.ok(chat.includes("BIGIE_OFFERS_WAITING_COPY"));
assert.ok(chat.includes("BIGIE_OFFER_ACCEPTED_COPY"));
assert.ok(requests.includes("The helper has not started."));
assert.ok(profile.includes('label="My Offers"'));
assert.ok(profile.includes('navigate("HelperOffers")'));
assert.ok(flag.includes("if (!enabled) return {}"));

for (const title of ["Home", "Search", "Orders", "Cart", "Account"]) {
  assert.ok(clientTabs.includes(`title: "${title}"`), `shop tab ${title} stays`);
}
assert.ok(!clientTabs.includes("Helper Jobs"));
assert.ok(!clientTabs.includes("My Offers"));
assert.ok(workerTabs.includes('NearbyGigs: { label: "Nearby"'));
assert.ok(!workerTabs.includes("Helper Jobs"));
assert.ok(!workerTabs.includes("Bigie"));
assert.ok(!guestNav.includes("HelperOffers"));
assert.ok(!guestNav.includes("HelperJob"));

for (const source of [jobs, job, offers, chat]) {
  assert.equal(source.includes("ProductCard"), false);
  assert.equal(source.includes("WorkerTabs"), false);
}
for (const source of [jobs, job, offers]) {
  assert.equal(source.includes("EcoCash"), false);
}

assert.ok(!job.includes("started the job") && !offers.includes("finished"));
console.log(JSON.stringify({ ok: true }));
