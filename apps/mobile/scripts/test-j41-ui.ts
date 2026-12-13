/**
 * Source checks for J4.1 vehicle, document, custody, and provider support UX.
 * Run: npx tsx scripts/test-j41-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const mobile = join(root, "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const shared = readFileSync(join(root, "..", "..", "packages", "shared", "src", "bigie.ts"), "utf8");

const apply = read("screens/bigie/HelperApplyScreen.tsx");
const accepted = read("screens/bigie/HelperAcceptedScreen.tsx");

assert.ok(shared.includes("BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY"));
assert.ok(shared.includes("BIGIE_DOCUMENT_UPLOAD_POLICY_COPY"));
assert.ok(shared.includes("PROVIDER_CUSTOMER_UNAVAILABLE"));
assert.ok(apply.includes("Register car vehicle"));
assert.ok(apply.includes("Add synthetic car document check"));
assert.ok(apply.includes("Walker does not need a vehicle record"));
assert.ok(accepted.includes("Report customer unavailable"));
assert.ok(accepted.includes("Report collection"));
assert.ok(accepted.includes("Report handover"));
assert.ok(accepted.includes("BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY"));
assert.equal(/malware scan/i.test(apply), false);
assert.equal(/emergency dispatch/i.test(accepted), false);

console.log(JSON.stringify({ ok: true }));
