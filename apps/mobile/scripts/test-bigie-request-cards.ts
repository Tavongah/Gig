/**
 * Phase 2 request cards bid through the existing offer API and hide only on this phone.
 * Run: npx tsx scripts/test-bigie-request-cards.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  counterAmountError,
  nextHiddenIds,
  offerNeedsVehicle,
  parseHiddenIds,
  placeLine,
  requestTimings,
  visibleJobIds
} from "../src/lib/bigie-request-card";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const card = read("src/screens/bigie/helper/BigieRequestCard.tsx");
const deliveries = read("src/screens/bigie/helper/BigieHelperDeliveriesScreen.tsx");
const hidden = read("src/stores/bigie-hidden-requests.store.ts");
const chat = read("src/screens/bigie/BigieChatScreen.tsx");
const account = read("src/screens/shared/CustomerAccountScreen.tsx");
const workerTabs = read("src/navigation/WorkerTabs.tsx");
const courier = read("src/screens/shared/CourierCenterScreen.tsx");
const home = read("src/screens/bigie/helper/BigieHelperHomeScreen.tsx");

assert.ok(card.includes("Accept "));
assert.ok(card.includes('label="Counteroffer"'));
assert.ok(card.includes(">Decline<"));
assert.ok(card.includes("The customer is not notified."));
assert.ok(card.includes('submit("MATCH"'));
assert.ok(card.includes('submit("COUNTER"'));
assert.ok(card.includes("bigieSubmitOffer"));
assert.equal(card.includes("/decline"), false);
assert.equal(card.includes("distance"), false);
assert.equal(card.includes("Along my way"), false);
assert.equal(card.includes("latitude"), false);
assert.equal(card.includes("handlingNotes"), false);
assert.ok(card.includes("Exact address stays private"));
assert.ok(card.includes("Cash"));
assert.ok(deliveries.includes("BigieRequestCard"));
assert.ok(deliveries.includes('navigate("HelperJob"'));
assert.ok(deliveries.includes("No local requests"));
assert.ok(deliveries.includes("This phone is offline"));
assert.equal(deliveries.includes("distance"), false);
assert.ok(hidden.includes("AsyncStorage"));
assert.ok(hidden.includes("Nothing is sent to the customer"));
assert.ok(home.includes("Along my way"));
assert.ok(chat.includes("Bigies read this before they bid."));
assert.ok(chat.includes("Buying products for a customer is not available."));
assert.ok(chat.includes("Public summary"));
assert.ok(chat.includes('navigate("BigieRequests")'));
assert.ok(account.includes('label="Send a parcel"'));
assert.ok(account.includes('label="Request a product"'));
assert.ok(account.includes("Describe a delivery for Bigies"));
assert.ok(account.includes('navigate("BigieRequests")'));
assert.equal(workerTabs.includes("BigieRequestCard"), false);
assert.equal(courier.includes("BigieRequestCard"), false);

assert.equal(placeLine("Avondale", "Harare"), "Avondale, Harare");
assert.equal(placeLine("  ", null), null);
assert.deepEqual(requestTimings({ timingMode: "ASAP", preferredTime: "This afternoon" }), [
  { kind: "asap" },
  { kind: "note", text: "This afternoon" }
]);
assert.deepEqual(requestTimings({ timingMode: "SCHEDULED", scheduledStart: "2026-12-18T08:00:00.000Z", scheduledEnd: null }), [
  { kind: "scheduled", start: "2026-12-18T08:00:00.000Z", end: null }
]);
assert.deepEqual(requestTimings({}), []);
assert.equal(offerNeedsVehicle("WALKER"), false);
assert.equal(offerNeedsVehicle("BICYCLE"), false);
assert.equal(offerNeedsVehicle("BUS"), false);
assert.equal(offerNeedsVehicle("CAR"), true);
assert.equal(counterAmountError("12.00", 1200), "A counteroffer has to be a different amount.");
assert.equal(counterAmountError("nope", 1200), "Enter a price in dollars and cents, like 12.00.");
assert.equal(counterAmountError("8.50", 1200), null);
assert.deepEqual(parseHiddenIds(null), []);
assert.deepEqual(parseHiddenIds("{"), []);
assert.deepEqual(parseHiddenIds(JSON.stringify(["a", 1, ""])), ["a"]);
assert.deepEqual(nextHiddenIds(["a", "b"], "b"), ["b", "a"]);
assert.equal(nextHiddenIds(Array.from({ length: 200 }, (_, index) => `id-${index}`), "new")[0], "new");
assert.equal(nextHiddenIds(Array.from({ length: 200 }, (_, index) => `id-${index}`), "new").length, 200);
assert.deepEqual(
  visibleJobIds([{ id: "a" }, { id: "b" }], ["b"]).map((job) => job.id),
  ["a"]
);

console.log(JSON.stringify({ ok: true }));
