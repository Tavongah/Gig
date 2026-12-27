/**
 * Source checks for Bigie Stage E2.2 pilot payment disclosure.
 * Run: npx tsx scripts/test-bigie-stage-e2-payment-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const mobile = join(root, "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const shared = readFileSync(join(root, "..", "..", "packages", "shared", "src", "bigie.ts"), "utf8");
const sharedIndex = readFileSync(join(root, "..", "..", "packages", "shared", "src", "index.ts"), "utf8");

const payDirect = "Local cash is paid directly to the delivery person.";
const doesNotCollect = "DUTS collects EcoCash for local deliveries and card payments for international deliveries after you accept an offer.";
const noFee = "Commission is taken from the delivery person's earnings and is not added to the customer's price.";
const acceptDoesNotCharge = "Accepting an offer does not by itself charge a card, EcoCash, wallet, or other payment method.";
const agreed =
  "The agreed amount is the delivery price. Local cash is paid to the delivery person. EcoCash and international card payments are collected by DUTS. Commission comes from the delivery person's earnings.";

for (const sentence of [payDirect, doesNotCollect, noFee, acceptDoesNotCharge, agreed]) {
  assert.ok(shared.includes(sentence), sentence);
}
assert.ok(shared.includes("BIGIE_PILOT_PAYMENT_DISCLOSURE"));
assert.ok(shared.includes("BIGIE_AGREED_AMOUNT_COPY"));
for (const name of [
  "BIGIE_PILOT_PAY_DIRECT_COPY",
  "BIGIE_PILOT_DUTS_DOES_NOT_COLLECT_COPY",
  "BIGIE_PILOT_NO_PLATFORM_FEE_COPY",
  "BIGIE_PILOT_ACCEPT_DOES_NOT_CHARGE_COPY",
  "BIGIE_PILOT_PAYMENT_DISCLOSURE",
  "BIGIE_AGREED_AMOUNT_COPY"
]) {
  assert.ok(sharedIndex.includes(name), name);
}

const offerCard = read("components/bigie/BigieOfferCard.tsx");
const job = read("screens/bigie/HelperJobScreen.tsx");
const offers = read("screens/bigie/HelperOffersScreen.tsx");
const chat = read("screens/bigie/BigieChatScreen.tsx");
const progress = read("components/bigie/BigieProgressCard.tsx");
const accepted = read("screens/bigie/HelperAcceptedScreen.tsx");
const requests = read("screens/bigie/BigieRequestsScreen.tsx");

assert.ok(offerCard.includes("BIGIE_PILOT_PAYMENT_DISCLOSURE"), "customer offer card");
assert.ok(job.includes("BIGIE_PILOT_PAYMENT_DISCLOSURE"), "provider offer detail");
assert.ok(offers.includes("BIGIE_PILOT_PAYMENT_DISCLOSURE"), "provider offer list");
assert.ok(chat.includes("BIGIE_PILOT_PAYMENT_DISCLOSURE"), "accept confirmation");
assert.ok(chat.includes("formatCurrencyAmount(accepting.amountCents, accepting.currency)"), "accept confirmation stays next to the amount");
assert.ok(chat.includes("the collection and delivery arrangements"));
assert.ok(chat.includes("BIGIE_OFFER_ACCEPTED_COPY"));
assert.equal(chat.includes("This is not a payment"), false);
assert.equal(chat.includes("helper's price"), false);
assert.equal(offers.includes("Nothing here is a payment"), false);

assert.ok(progress.includes("BIGIE_AGREED_AMOUNT_COPY"), "agreed-price summary");
assert.ok(progress.includes("Agreed price"));
assert.ok(progress.includes('task.status === "AWAITING_CUSTOMER_CONFIRMATION"'), "customer confirm");
assert.ok(progress.includes('task.status === "COMPLETED"'), "customer completed");
assert.ok(progress.includes("Confirm Completion"));
assert.ok(job.includes("BIGIE_AGREED_AMOUNT_COPY"));
assert.ok(job.includes("Agreed price"));
assert.ok(accepted.includes("BIGIE_AGREED_AMOUNT_COPY"));
assert.ok(accepted.includes("Agreed price"));
assert.ok(accepted.includes("Report Task Finished"), "helper finished");
assert.ok(accepted.includes('task.status === "AWAITING_CUSTOMER_CONFIRMATION"'));
assert.ok(accepted.includes('task.status === "COMPLETED"'));
assert.ok(requests.includes("BIGIE_AGREED_AMOUNT_COPY"));
assert.ok(requests.includes("The helper has not started."));
assert.ok(requests.includes("Your helper says the task is finished. Can you confirm?"));
assert.ok(requests.includes("All done! Your delivery is complete."));

function hasPaymentReceiptWording(source: string): boolean {
  return /payment receipt|downloadable receipt|share receipt|email a receipt/i.test(source);
}

for (const source of [offerCard, job, offers, progress, accepted, requests]) {
  assert.equal(source.includes("EcoCash"), false, "charge wording stays in shared copy");
  assert.equal(source.includes("the helper set the price"), false);
  assert.equal(source.includes("DUTS processed"), false);
  assert.equal(source.includes("DUTS captured"), false);
  assert.equal(source.includes("DUTS received"), false);
  assert.equal(hasPaymentReceiptWording(source), false, "Bigie UI must not describe a DUTS payment receipt");
}

assert.ok(progress.includes("Confirm receipt"), "goods receipt confirmation is operating policy");
assert.ok(shared.includes("Customer receipt confirmation"), "goods receipt is not a DUTS payment");
assert.equal(shared.includes("DUTS processed"), false);
assert.equal(shared.includes("DUTS captured"), false);
assert.equal(shared.includes("DUTS received"), false);
assert.equal(hasPaymentReceiptWording(shared), false);
assert.equal(chat.split("BIGIE_PILOT_PAYMENT_DISCLOSURE").length - 1, 2);

console.log(JSON.stringify({ ok: true }));
