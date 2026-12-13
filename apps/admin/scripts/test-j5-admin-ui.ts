/**
 * Static checks for J5 operational alerts admin UX.
 * Run: npx tsx scripts/test-j5-admin-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const panels = readFileSync(join(here, "..", "src", "BigieOperationsPanels.tsx"), "utf8");
const app = readFileSync(join(here, "..", "src", "App.tsx"), "utf8");

assert.equal(panels.includes("ops-alerts-panel"), true);
assert.equal(panels.includes("Acknowledge without resolving"), true);
assert.equal(panels.includes("does not resolve"), true);
assert.equal(app.includes("ops-alerts"), true);
assert.equal(app.includes("OperationalAlertsPanel"), true);
assert.equal(app.includes("notification-health"), true);
assert.equal(app.includes("NotificationHealthPanel"), true);
assert.equal(panels.includes("notification-health-panel"), true);
assert.equal(panels.includes("Replay without duplicating inbox"), true);

console.log(JSON.stringify({ ok: true }));
