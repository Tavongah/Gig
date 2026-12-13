/**
 * Static checks for J4 recorded-vs-verified labels and custody-unknown copy.
 * Run: npx tsx scripts/test-j4-admin-ui.ts
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "src");

function read(rel: string) {
  const p = join(src, rel);
  assert.ok(existsSync(p), `missing ${rel}`);
  return readFileSync(p, "utf8");
}

const panels = read("BigieOperationsPanels.tsx");

assert.equal(panels.includes("bigie-transport-doc-claim"), true);
assert.equal(panels.includes("Recorded DUTS checks, not verified"), true);
assert.equal(panels.includes("method is not document verification"), true);
assert.equal(panels.includes("does not approve every"), true);
assert.equal(panels.includes("bigie-task-custody"), true);
assert.equal(panels.includes("Package custody"), true);
assert.equal(panels.includes("Started is not collected"), true);
assert.equal(panels.includes("Finished is not handed over"), true);
assert.equal(panels.includes("Mark collected"), false);
assert.equal(panels.includes("Fabricate handover"), false);
assert.equal(panels.includes("/refund"), false);
assert.equal(panels.includes("createAdminRefund"), false);
assert.equal(panels.includes('type="file"'), false);
assert.equal(panels.includes("bigie-transport-vehicles"), true);
assert.equal(panels.includes("bigie-document-verify"), true);
assert.equal(panels.includes("Record DUTS document check"), true);

console.log(JSON.stringify({ ok: true }));
