/**
 * Customers no longer discover another Bigie's registered trip from the app.
 * Run: npx tsx scripts/test-bigie-trip-privacy-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const trips = read("src/screens/bigie/BigieTripsScreen.tsx");
const chat = read("src/screens/bigie/BigieChatScreen.tsx");
const home = read("src/screens/commerce/ShopHomeScreen.tsx");
const header = read("src/components/StoreHeader.tsx");
const request = read("src/screens/bigie/BigieProductRequestScreen.tsx");
const routes = readFileSync(join(mobile, "../../apps/api/src/modules/bigie/trip.routes.ts"), "utf8");

assert.equal(trips.includes("bigieSearchTrips"), false);
assert.equal(trips.includes("Find a Trip"), false);
assert.ok(trips.includes("does not list another person's journey"));
assert.ok(trips.includes('accessibilityLabel="Trip description"'));
assert.ok(trips.includes('accessibilityLabel="Collection conditions"'));
assert.ok(trips.includes('mode === "mine"'));
assert.equal(chat.includes("Publish a Trip"), false);
assert.equal(chat.includes("My Trips"), false);
assert.equal(chat.includes("Find a Trip"), false);
assert.ok(chat.includes("Post a trip"));
assert.ok(chat.includes("Send a package"));
assert.equal(home.includes("BigieTrips"), false);
assert.equal(header.includes("BigieTrips"), false);
assert.ok(request.includes("Step {step} of 2"));
assert.ok(request.includes("Pickup location"));
assert.ok(routes.includes('res.status(404).json({ error: "Trip not found.", code: "NOT_FOUND" })'));
assert.equal(routes.includes("searchTrips("), false);

console.log(JSON.stringify({ ok: true }));
