/**
 * Two-step delivery request UX across the shared web/iOS/Android screen.
 * Run: npx tsx scripts/test-bigie-request-two-step.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const request = read("src/screens/bigie/BigieProductRequestScreen.tsx");
const fee = read("src/components/bigie/DeliveryFeeCard.tsx");
const schedule = read("src/components/bigie/DeliveryScheduleFields.tsx");
const address = read("src/components/AddressAutocomplete.tsx");
const chat = read("src/screens/bigie/BigieChatScreen.tsx");
const requests = read("src/screens/bigie/BigieRequestsScreen.tsx");

assert.ok(request.includes("Step {step} of 2"));
assert.ok(request.includes('label="Continue"'));
assert.ok(request.includes('label={!session ? "Sign in to send request" : busy ? "Sending…" : scope === "international" ? "Submit request" : "Request delivery"}'));
assert.ok(request.includes("Submit your request and we'll help arrange your delivery."));
assert.ok(request.includes("function goToStep2()"));
assert.ok(request.includes("setStep(2)"));
assert.ok(request.includes('accessibilityLabel="Edit"'));
assert.ok(request.includes("setStep(1)"));
assert.equal(request.includes("bigieCreateDraft"), true);
assert.ok(request.indexOf("function goToStep2()") < request.indexOf("async function submit()"));
assert.ok(request.includes("Pickup location"));
assert.ok(request.includes("Delivery location"));
assert.ok(request.includes("AddressSheet"));
assert.ok(request.includes("Use current location"));
assert.ok(request.includes("Save location"));
assert.ok(request.includes("A map match is not required."));
assert.ok(request.includes("Meeting point"));
assert.ok(request.includes("Home or business"));
assert.ok(request.includes("Landmark or directions"));
assert.ok(address.includes("allowIncomplete: true"));
assert.ok(request.includes("A map match is not required."));
assert.ok(request.includes("label: pickup.area.trim()"));
assert.ok(request.includes("label: drop.area.trim()"));
assert.equal(request.includes("latitude: pickup"), false);
assert.equal(request.includes("latitude: drop"), false);
assert.ok(request.includes("What do you need?"));
assert.ok(request.includes("Collect and deliver"));
assert.ok(request.includes("Buy and deliver"));
assert.ok(request.includes("What are you sending?"));
assert.ok(request.includes("Estimated purchase budget"));
assert.ok(request.includes('kind === "BUY_AND_DELIVER" && buyOpen'));
assert.ok(request.includes("Package size"));
assert.ok(request.includes("Not sure"));
assert.ok(request.includes("+ Add exact weight"));
assert.ok(request.includes('label="Now"'));
assert.ok(request.includes('label="Schedule"'));
assert.ok(request.includes("DeliveryScheduleFields"));
assert.ok(schedule.includes("Select delivery date"));
assert.ok(schedule.includes("Delivery date"));
assert.ok(schedule.includes('type: "date"'));
assert.ok(request.includes("+ Add delivery instructions"));
assert.ok(request.includes("Shared with your delivery person after confirmation"));
assert.ok(fee.includes("Delivery fee"));
assert.ok(fee.includes("Change price"));
assert.equal(fee.includes("Offer this amount"), false);
assert.ok(request.includes("deliveryPriceGuidance"));
assert.ok(request.includes("customerOfferCents: feeCents"));
assert.ok(request.includes("bigieConfirmTask"));
assert.ok(request.includes("bigieCreatePurchase"));
assert.ok(request.includes("if (busy) return"));
assert.ok(request.includes("draftKey.current"));
assert.ok(request.includes("placeholderTextColor={DUTS.placeholder}"));
assert.ok(request.includes("buyAndDeliverRequests"));
assert.ok(request.includes("requestIntakeAvailable"));
assert.ok(request.includes("This country pair is not approved for delivery requests yet."));
assert.ok(request.includes('emptyPlace(requestedScope === "international" ? "" : "ZW")'));
assert.ok(request.includes("Choose the pickup country and the delivery country."));
assert.ok(request.includes("International delivery needs two different countries."));
assert.equal(request.includes("Should the Bigie buy the items?"), false);
assert.equal(request.includes("Find a Bigie"), false);
assert.ok(request.includes("Track delivery"));
assert.ok(chat.includes("Give the pickup code to your delivery person"));
assert.ok(requests.includes("Delivery people can accept your price"));
assert.ok(chat.includes("Bigie"));

console.log(JSON.stringify({ ok: true }));
