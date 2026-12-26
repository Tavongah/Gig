/**
 * The delivery price step confirms a selected amount and does not mention commission.
 * Run: npx tsx scripts/test-bigie-price-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const offer = readFileSync(resolve(here, "../src/components/bigie/DeliveryPriceOffer.tsx"), "utf8");
const chat = readFileSync(resolve(here, "../src/screens/bigie/BigieProductRequestScreen.tsx"), "utf8");
const card = readFileSync(resolve(here, "../src/screens/bigie/helper/BigieRequestCard.tsx"), "utf8");
const shared = readFileSync(resolve(here, "../../../packages/shared/src/bigie.ts"), "utf8");

assert.ok(offer.includes("onConfirm"));
assert.ok(offer.includes("Your delivery price"));
assert.ok(offer.includes("Suggested range"));
assert.equal(offer.includes("commission"), false);
assert.equal(offer.includes("onConfirm(formatBigieUsd(choice.cents))"), false);
const fee = readFileSync(resolve(here, "../src/components/bigie/DeliveryFeeCard.tsx"), "utf8");
assert.ok(chat.includes("DeliveryFeeCard"));
assert.ok(fee.includes("Delivery fee"));
assert.ok(fee.includes("Change price"));
assert.equal(fee.includes("Offer this amount"), false);
assert.ok(chat.includes("City-to-city"));
assert.ok(card.includes("capacity limit, not a measured weight"));
assert.ok(card.includes("City-to-city"));
assert.equal(card.includes("Along my way"), false);
assert.ok(shared.includes("capacity limits, not a weight from a scale"));
assert.ok(shared.includes("What's the delivery fee?"));

console.log("PASS delivery price confirmation");
