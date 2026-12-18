/**
 * Along my way is a separate mode and does not publish another Bigie's trip.
 * Run: npx tsx scripts/test-bigie-route-match-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const deliveries = read("src/screens/bigie/helper/BigieHelperDeliveriesScreen.tsx");
const home = read("src/screens/bigie/helper/BigieHelperHomeScreen.tsx");
const card = read("src/screens/bigie/helper/BigieRequestCard.tsx");
const hook = read("src/hooks/useBigieLocalSearch.ts");

assert.ok(deliveries.includes("Any direction"));
assert.ok(deliveries.includes("Along my way"));
assert.ok(deliveries.includes("Register this journey"));
assert.equal(deliveries.includes("Publish a Trip"), false);
assert.ok(deliveries.includes("trip.description"));
assert.ok(deliveries.includes("trip.collectionConditions"));
assert.ok(home.includes("Any direction"));
assert.ok(home.includes("Along my way"));
assert.ok(card.includes("tripId: tripId"));
assert.ok(hook.includes('mode === "along"'));
assert.equal(deliveries.includes("bigieSearchTrips"), false);

console.log(JSON.stringify({ ok: true }));
