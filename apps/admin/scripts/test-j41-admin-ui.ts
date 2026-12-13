/**
 * Static checks for J4.1 vehicle, document, and custody admin UX.
 * Run: npx tsx scripts/test-j41-admin-ui.ts
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const panels = readFileSync(join(here, "..", "src", "BigieOperationsPanels.tsx"), "utf8");
assert.ok(existsSync(join(here, "..", "src", "BigieOperationsPanels.tsx")));

assert.equal(panels.includes("bigie-transport-vehicles"), true);
assert.equal(panels.includes("Approve vehicle"), true);
assert.equal(panels.includes("Record DUTS document check"), true);
assert.equal(panels.includes("Walker does not use motor vehicle records"), true);
assert.equal(panels.includes("PROVIDER_CUSTOMER_UNAVAILABLE"), true);
assert.equal(panels.includes("bigie-support-participant-reports"), true);
assert.equal(panels.includes("bigie-task-custody-events"), true);
assert.equal(panels.includes("Fabricate handover"), false);
assert.equal(panels.includes("Mark collected"), false);

console.log(JSON.stringify({ ok: true }));
