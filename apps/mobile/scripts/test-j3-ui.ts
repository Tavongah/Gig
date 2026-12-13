/**
 * Source checks for Stage J3 customer and provider support UX.
 * Run: npx tsx scripts/test-j3-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..");
const mobile = join(root, "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const shared = readFileSync(join(root, "..", "..", "packages", "shared", "src", "bigie.ts"), "utf8");

const progress = read("components/bigie/BigieProgressCard.tsx");
const status = read("components/bigie/BigieSupportStatus.tsx");
const chat = read("screens/bigie/BigieChatScreen.tsx");
const accepted = read("screens/bigie/HelperAcceptedScreen.tsx");
const job = read("screens/bigie/HelperJobScreen.tsx");

assert.ok(shared.includes("BIGIE_CANCEL_AFTER_START_COPY"));
assert.ok(shared.includes("Your task has already started. Tell us why you need to cancel, and our support team will review your request."));
assert.ok(shared.includes("BIGIE_CANCEL_REQUEST_RECEIVED_COPY"));
assert.ok(shared.includes("Your cancellation request has been received. Your task is not cancelled yet. You can check the request status here."));
assert.ok(shared.includes("BIGIE_SAFETY_COPY"));
assert.ok(shared.includes("DUTS is not an emergency service"));
assert.ok(shared.includes("BIGIE_SUPPORT_NO_REFUND_COPY"));
assert.ok(shared.includes("does not refund a direct payment"));
assert.ok(shared.includes("BIGIE_PROVIDER_PROBLEM_UNAVAILABLE_COPY"));
assert.ok(shared.includes("BIGIE_PROVIDER_PROBLEM_COPY"));
assert.ok(shared.includes("PROVIDER_CUSTOMER_UNAVAILABLE"));
assert.equal(/response time of|we monitor|guaranteed response/i.test(shared), false);

assert.ok(progress.includes("BIGIE_CANCEL_AFTER_START_COPY"));
assert.ok(progress.includes("testID=\"bigie-cancel-after-start\""));
assert.ok(progress.includes("testID=\"bigie-cancel-received\""));
assert.ok(progress.includes("Report a problem"));
assert.ok(progress.includes("Confirm Completion"));
assert.ok(progress.includes("It's not finished"));
assert.ok(progress.includes("Cancel request"));
assert.ok(progress.includes("BIGIE_SUPPORT_REVIEW_COPY"));
assert.ok(progress.includes("needsSupport && !reviewRecorded"));
assert.ok(status.includes("internalNote") === false);
assert.ok(status.includes("resolutionNote") === false);
assert.ok(chat.includes("BigieProgressCard"));
assert.ok(accepted.includes("BIGIE_PROVIDER_PROBLEM_COPY"));
assert.ok(accepted.includes("BIGIE_HELPER_SUSPENDED_READONLY_COPY"));
assert.ok(accepted.includes("bigieProviderSupport"));
assert.ok(job.includes("BIGIE_NO_INSURANCE_GUARANTEE_COPY"));
assert.equal(accepted.includes("completion-disagreement"), false);
assert.ok(progress.includes("BIGIE_SUPPORT_NO_REFUND_COPY"));

console.log(JSON.stringify({ ok: true }));
