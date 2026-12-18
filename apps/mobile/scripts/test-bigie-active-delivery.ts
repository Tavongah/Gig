/**
 * Phase 3 active delivery follows the task status the server already returns.
 * Run: npx tsx scripts/test-bigie-active-delivery.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { activeDeliveryStage, cashConfirmationApplies, completedStepLabels, isActiveDelivery } from "../src/lib/bigie-active-delivery";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const screen = read("src/screens/bigie/helper/BigieActiveDeliveryScreen.tsx");
const deliveries = read("src/screens/bigie/helper/BigieHelperDeliveriesScreen.tsx");
const nav = read("src/navigation/AppNavigator.tsx");
const workerTabs = read("src/navigation/WorkerTabs.tsx");
const courier = read("src/screens/shared/CourierCenterScreen.tsx");

assert.equal(activeDeliveryStage({ status: "OFFER_ACCEPTED", pickupConfirmation: "required" }), "pickup-code");
assert.equal(activeDeliveryStage({ status: "OFFER_ACCEPTED", pickupConfirmation: "not_required" }), "collect");
assert.equal(activeDeliveryStage({ status: "IN_PROGRESS", deliveryConfirmation: "required" }), "delivery-code");
assert.equal(activeDeliveryStage({ status: "IN_PROGRESS", deliveryConfirmation: "not_required" }), "mark-delivered");
assert.equal(
  activeDeliveryStage({
    status: "IN_PROGRESS",
    deliveryConfirmation: "required",
    supportReviews: [{ reason: "CANCEL_AFTER_START", status: "OPEN" }]
  }),
  "frozen"
);
assert.equal(activeDeliveryStage({ status: "AWAITING_CUSTOMER_CONFIRMATION" }), "waiting-customer");
assert.equal(activeDeliveryStage({ status: "COMPLETED" }), "completed");
assert.equal(activeDeliveryStage({ status: "CANCELLED" }), "cancelled");
assert.equal(activeDeliveryStage({ availability: "unavailable", status: "OFFER_ACCEPTED" }), "unavailable");
assert.deepEqual(completedStepLabels("delivery-code"), ["Accepted", "Collected"]);
assert.equal(isActiveDelivery({ status: "COMPLETED" }), false);
assert.equal(isActiveDelivery({ status: "IN_PROGRESS" }), true);
assert.equal(cashConfirmationApplies({ status: "IN_PROGRESS", confirmedPriceCents: 500, deliveryScope: "LOCAL" }), true);
assert.equal(cashConfirmationApplies({ status: "IN_PROGRESS", confirmedPriceCents: 500, deliveryScope: "INTERNATIONAL" }), false);
assert.equal(cashConfirmationApplies({ status: "OPEN_FOR_OFFERS", confirmedPriceCents: 500 }), false);
assert.equal(cashConfirmationApplies({ status: "COMPLETED", confirmedPriceCents: null }), false);

assert.ok(screen.includes("Confirm pickup"));
assert.ok(screen.includes("Confirm delivery"));
assert.ok(screen.includes('label="Collect"'));
assert.ok(screen.includes("Mark delivered"));
assert.ok(screen.includes("I received the cash"));
assert.ok(screen.includes("Cash confirmation"));
assert.ok(screen.includes("This does not replace the delivery code."));
assert.ok(screen.includes("bigieConfirmPickup"));
assert.ok(screen.includes("bigieConfirmDelivery"));
assert.ok(screen.includes("bigieStartTask"));
assert.ok(screen.includes("bigieFinishTask"));
assert.ok(screen.includes("bigieConfirmCash"));
assert.equal(screen.includes("distance"), false);
assert.equal(screen.includes("Along my way"), false);
assert.ok(deliveries.includes("No active deliveries"));
assert.ok(deliveries.includes('navigate("BigieActiveDelivery"'));
assert.ok(deliveries.includes('navigate("HelperAccepted")'));
assert.ok(nav.includes('name="BigieActiveDelivery"'));
assert.ok(nav.includes('name="HelperAccepted"'));
assert.equal(workerTabs.includes("BigieActiveDelivery"), false);
assert.equal(courier.includes("BigieActiveDelivery"), false);

console.log(JSON.stringify({ ok: true }));
