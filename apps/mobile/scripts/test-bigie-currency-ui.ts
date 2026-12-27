/**
 * Source checks for currency-aware Bigie amounts.
 * Run: npx tsx scripts/test-bigie-currency-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..", "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");

const chat = read("screens/bigie/BigieChatScreen.tsx");
const job = read("screens/bigie/HelperJobScreen.tsx");
const offer = read("components/bigie/BigieOfferCard.tsx");
const earnings = read("screens/bigie/BigieEarningsScreen.tsx");
const request = read("screens/bigie/BigieProductRequestScreen.tsx");
const fee = read("components/bigie/DeliveryFeeCard.tsx");
const requests = read("screens/bigie/BigieRequestsScreen.tsx");
const ops = readFileSync(join(__dirname, "..", "..", "admin", "src", "DeliveryOperationsPanel.tsx"), "utf8");

assert.ok(chat.includes("formatCurrencyAmount(accepting.amountCents, accepting.currency)"));
assert.ok(chat.includes("electronicPaymentsAvailable"));
assert.ok(chat.includes("Indicative price"));
assert.ok(job.includes("customerCurrency: (detail.paymentCurrency ?? detail.currency ?? \"USD\").toUpperCase()"));
assert.ok(job.includes("formatCurrencyAmount(quote.providerEarningsMinor, quote.providerEarningsCurrency)"));
assert.ok(offer.includes("formatCurrencyAmount(amountCents, code)"));
assert.ok(earnings.includes("formatCurrencyAmount(row.netMinor, row.currency)"));
assert.ok(request.includes("paymentCurrency: international ? paymentCurrency : \"USD\""));
assert.ok(fee.includes("formatCurrencyAmount(shown, code)"));
assert.ok(requests.includes("Payment history"));
assert.ok(requests.includes("Refunded"));
assert.ok(ops.includes("Unmatched"));
assert.ok(ops.includes("Being arranged"));
assert.ok(ops.includes("Awaiting customer approval"));
assert.ok(ops.includes("In progress"));
assert.ok(ops.includes("Record delivery confirmation"));
assert.equal(ops.includes("countryCode: \"ZW\""), false);
console.log("currency and operations UI checks passed");
