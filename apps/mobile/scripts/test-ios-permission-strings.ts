/**
 * App Store permission strings must describe actual DUTS use.
 * Unused microphone, motion, and background-location keys must stay omitted.
 * Run: npx tsx scripts/test-ios-permission-strings.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const config = readFileSync(join(__dirname, "..", "app.config.ts"), "utf8");

assert.ok(config.includes("NSLocationWhenInUseUsageDescription"), "when-in-use location purpose remains");
assert.ok(config.includes("NSCameraUsageDescription"), "camera purpose remains");
assert.ok(config.includes("NSPhotoLibraryUsageDescription"), "photo library purpose remains");
assert.ok(config.includes("microphonePermission: false"), "unused microphone permission is omitted");
assert.ok(config.includes("motionUsagePermission: false"), "unused motion permission is omitted");
assert.ok(config.includes("locationAlwaysPermission: false"), "background location always purpose is omitted");
assert.ok(
  config.includes("locationAlwaysAndWhenInUsePermission: false"),
  "background location always-and-when-in-use purpose is omitted"
);
assert.ok(config.includes("isIosBackgroundLocationEnabled: false"), "iOS background location stays off");
assert.ok(!config.includes("Allow DUTS to access your microphone"), "generic microphone purpose is absent");
assert.ok(!config.includes("Allow DUTS to detect your current motion activity"), "generic motion purpose is absent");
assert.ok(!config.includes("NSUserTrackingUsageDescription"), "tracking purpose is absent because tracking is unused");

console.log(JSON.stringify({ ok: true }));
