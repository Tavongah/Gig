/**
 * Source checks for Stage J4 no-schema transport, safety, and custody UX.
 * Run: npx tsx scripts/test-j4-ui.ts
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
const job = read("screens/bigie/HelperJobScreen.tsx");
const progress = read("components/bigie/BigieProgressCard.tsx");

assert.ok(shared.includes("BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY"));
assert.ok(shared.includes("BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY"));
assert.ok(shared.includes("BIGIE_WALKER_POLICY_COPY"));
assert.ok(shared.includes("BIGIE_MOTORIZED_POLICY_COPY"));
assert.ok(shared.includes("platform policy, not a verified legal conclusion"));
assert.ok(shared.includes("BIGIE_NO_INSURANCE_GUARANTEE_COPY"));
assert.ok(shared.includes("does not guarantee insurance"));
assert.ok(shared.includes("BIGIE_CUSTODY_UNKNOWN_GOODS_COPY"));
assert.ok(shared.includes("Starting this task is not collection"));
assert.ok(shared.includes("BIGIE_CANCEL_FINISH_FREEZE_COPY"));
assert.ok(shared.includes("BIGIE_CANCEL_CONFIRM_FREEZE_COPY"));
assert.ok(shared.includes("DUTS is not an emergency service"));
assert.equal(/upload identity|upload licence|upload license/i.test(apply), false);

assert.ok(apply.includes("BIGIE_TRANSPORT_DOCS_UNAVAILABLE_COPY"));
assert.ok(apply.includes("BIGIE_DOCUMENT_UPLOAD_POLICY_COPY"));
assert.ok(apply.includes("Register car vehicle"));
assert.ok(apply.includes("BIGIE_DOCUMENT_RECORDED_NOT_VERIFIED_COPY"));
assert.ok(apply.includes("BIGIE_WALKER_POLICY_COPY"));
assert.ok(apply.includes("BIGIE_MOTORIZED_POLICY_COPY"));
assert.ok(apply.includes("Recorded checks, not verified"));
assert.ok(accepted.includes("BIGIE_CANCEL_FINISH_FREEZE_COPY"));
assert.ok(accepted.includes("bigieHasOpenCancelAfterStart"));
assert.ok(accepted.includes("BIGIE_NO_INSURANCE_GUARANTEE_COPY"));
assert.ok(job.includes("BIGIE_NO_INSURANCE_GUARANTEE_COPY"));
assert.ok(progress.includes("BIGIE_CANCEL_CONFIRM_FREEZE_COPY"));
assert.ok(progress.includes("disabled={busy || cancelOpen}"));
assert.ok(progress.includes("packageCustodyNote"));

console.log(JSON.stringify({ ok: true }));
