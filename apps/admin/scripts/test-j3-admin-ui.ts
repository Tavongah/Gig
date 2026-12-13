/**
 * Static checks for J3 participant requests in the existing J2 Support queue.
 * Run: npx tsx scripts/test-j3-admin-ui.ts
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

const app = read("App.tsx");
const panels = read("BigieOperationsPanels.tsx");

assert.ok(app.includes("BigieSupportPanel"));
assert.ok(panels.includes("data-testid=\"bigie-support-dashboard\""));
assert.ok(panels.includes("data-testid=\"bigie-support-participant\""));
assert.ok(panels.includes("Participant request"));
assert.ok(panels.includes("Internal notes stay off customer and provider screens."));
assert.ok(panels.includes("does not refund or settle a direct payment") || panels.includes("does not complete the task"));
assert.equal(panels.includes("createAdminRefund"), false);
assert.equal(panels.includes("/refund"), false);
assert.ok(!app.includes("DisputeCenter"));
assert.ok(!app.includes("SecondSupportQueue"));

console.log(JSON.stringify({ ok: true }));
