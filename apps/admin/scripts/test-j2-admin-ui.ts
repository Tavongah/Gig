/**
 * Static checks for J2 Bigie operations admin UI.
 * Run: npx tsx scripts/test-j2-admin-ui.ts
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
const recovery = read("DeliveryRecoveryPanel.tsx");

assert.ok(app.includes("DeliveryRecoveryPanel"));
assert.ok(app.includes("BigieSupportPanel"));
assert.ok(app.includes("BigieHelperApplicationsPanel"));
assert.ok(app.includes("BigieTransportReviewsPanel"));
assert.ok(app.includes("BigieTaskMonitorPanel"));
assert.ok(app.includes("Bigie helper applications"));
assert.ok(app.includes("Bigie task monitor"));
assert.ok(app.includes("Unavailable in this stage"));
assert.ok(panels.includes("data-testid=\"bigie-support-dashboard\""));
assert.ok(panels.includes("data-testid=\"bigie-helper-dashboard\""));
assert.ok(panels.includes("data-testid=\"bigie-transport-dashboard\""));
assert.ok(panels.includes("data-testid=\"bigie-task-monitor\""));
assert.ok(panels.includes("does not grant WORKER"));
assert.ok(panels.includes("does not refund or settle a direct payment"));
assert.ok(panels.includes("Read-only"));
assert.equal(panels.includes("/refund"), false);
assert.equal(panels.includes("createAdminRefund"), false);
assert.ok(recovery.includes("data-testid=\"delivery-recovery-dashboard\""));

console.log(JSON.stringify({ ok: true }));
