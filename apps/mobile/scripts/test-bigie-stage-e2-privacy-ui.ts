/**
 * Source checks for Bigie Stage E2.3 privacy prompts and contact consent.
 * Run: npx tsx scripts/test-bigie-stage-e2-privacy-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const mobile = join(root, "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const shared = readFileSync(join(root, "..", "..", "packages", "shared", "src", "bigie.ts"), "utf8");

const noChat =
  "Bigie does not currently provide built-in customer-provider chat, so the number is only for the customer and the selected provider to coordinate directly during the active task.";

assert.ok(shared.includes(noChat));
assert.ok(shared.includes("Helpers see this on the open board"));
assert.ok(shared.includes("Private note for the helper you choose"));
assert.ok(shared.includes("Bigie will not copy your account phone"));
assert.ok(shared.includes('key: "contact_no"'));
assert.ok(shared.includes("BIGIE_UNRECOGNIZED"));
for (const code of ["CASH", "MEDICINE", "ALCOHOL", "DOCUMENTS", "CHILDCARE", "ENTER_HOME", "HEAVY_MOVING", "VEHICLE", "SHOP_PURCHASE", "ILLEGAL"]) {
  assert.ok(shared.includes(`${code}:`), code);
}
assert.ok(shared.includes("BIGIE_PILOT_PAYMENT_DISCLOSURE"));
assert.ok(shared.includes("customerOfferCents"));
assert.ok(shared.includes("What's your proposed delivery price?"));
assert.equal(shared.includes("transportMode"), false);

const chat = read("screens/bigie/BigieChatScreen.tsx");
const summary = read("components/bigie/BigieSummaryCard.tsx");
const jobs = read("screens/bigie/HelperJobsScreen.tsx");
const job = read("screens/bigie/HelperJobScreen.tsx");
const accepted = read("screens/bigie/HelperAcceptedScreen.tsx");

assert.ok(chat.includes("publicDescription"));
assert.ok(chat.includes("privateInstructions"));
assert.ok(chat.includes("contactShareConsent"));
assert.ok(chat.includes("Public summary"));
assert.ok(chat.includes("Private note"));
assert.ok(chat.includes("Contact number"));
assert.ok(summary.includes("BIGIE_NO_BUILTIN_CHAT_COPY"));
assert.equal(jobs.includes("job.instructions"), false);
assert.equal(jobs.includes("contactNumber"), false);
assert.ok(job.includes("privateInstructions"));
assert.ok(job.includes("BIGIE_NO_BUILTIN_CHAT_COPY"));
assert.ok(job.includes('detail.disclosure === "fulfillment"') || job.includes("fulfillment"));
assert.ok(accepted.includes("BIGIE_NO_BUILTIN_CHAT_COPY"));
assert.ok(accepted.includes('task.disclosure === "fulfillment" && task.contactNumber'));
assert.ok(job.includes("BIGIE_PILOT_PAYMENT_DISCLOSURE"));
assert.ok(accepted.includes("BIGIE_AGREED_AMOUNT_COPY"));
assert.equal(chat.includes("WhatsApp"), false);
assert.equal(job.includes("WhatsApp"), false);
assert.equal(accepted.includes("sms:"), false);

console.log("PASS bigie privacy prompts keep the private note and contact number off the open board");
