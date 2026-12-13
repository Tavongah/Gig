/**
 * Static checks for J1 operations / delivery recovery admin UI.
 * Run: npx tsx scripts/test-j1-admin-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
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
const panel = read("DeliveryRecoveryPanel.tsx");
const css = read("styles.css");

assert.ok(app.includes("Operations"));
assert.ok(app.includes("DeliveryRecoveryPanel"));
assert.ok(app.includes("Bigie support"));
assert.ok(app.includes("Unavailable in this stage"));
assert.equal(app.includes("openCount ?? 0} open") && app.includes("available"), true);
assert.ok(panel.includes("data-testid=\"delivery-recovery-dashboard\""));
assert.ok(panel.includes("expectedUpdatedAt"));
assert.ok(panel.includes("Incident snapshot"));
assert.ok(panel.includes("Current delivery"));
assert.ok(panel.includes("Release before pickup"));
assert.ok(panel.includes("After pickup the package may still be with the courier"));
assert.ok(panel.includes("Server confirmed the update"));
assert.equal(panel.includes("/refund"), false);
assert.equal(panel.includes("createAdminRefund"), false);
assert.ok(css.includes("recovery-layout"));
assert.ok(css.includes("max-width: 767px"));
assert.ok(css.includes("min-height: 44px"));

console.log(JSON.stringify({ ok: true }));
