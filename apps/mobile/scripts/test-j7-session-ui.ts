/**
 * J7 stale Account UI and origin-cart source checks. No network.
 * Run: npx tsx scripts/test-j7-session-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const mobile = join(__dirname, "..", "src");
const read = (rel: string) => readFileSync(join(mobile, rel), "utf8");
const app = readFileSync(join(__dirname, "..", "App.tsx"), "utf8");

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const session = read("stores/session.store.ts");
const api = read("lib/api.ts");
const cart = read("stores/commerce-cart.store.ts");
const account = read("screens/shared/CustomerAccountScreen.tsx");
const courier = read("screens/shared/CourierCenterScreen.tsx");
const password = read("screens/profile/ChangePasswordScreen.tsx");
const socket = read("hooks/useSocket.ts");
const invalidation = read("lib/session-invalidation.ts");

assert.ok(session.includes("sessionEpoch"));
assert.ok(session.includes("current.user.id !== profile.id"));
assert.ok(session.includes("releaseWorkingCartAfterInvalidation"));
assert.ok(session.includes("registerSessionInvalidationHandler"));
assert.ok(session.includes("failedToken"));
check("session store bumps epoch and ignores cross-account profile writes");

assert.ok(invalidation.includes("notifySessionInvalidated"));
assert.ok(api.includes("notifySessionInvalidated(token)"));
assert.ok(api.includes('authCode === "AUTH_REQUIRED"'));
assert.ok(api.includes('authCode === "INVALID_TOKEN"'));
assert.ok(api.includes("response.status === 401"));
check("401 AUTH_REQUIRED/INVALID_TOKEN clears the matching session only");

assert.ok(account.includes("sessionEpoch"));
assert.ok(account.includes("AUTH_REQUIRED"));
assert.ok(account.includes("INVALID_TOKEN"));
assert.ok(account.includes("Network/transient failures keep the current session"));
assert.ok(courier.includes("sessionEpoch"));
assert.ok(courier.includes("AUTH_REQUIRED"));
check("Account and Courier Center distinguish revocation from a failed load");

assert.ok(password.includes("clearSessionAfterCredentialChange"));
assert.equal(password.includes("navigation.goBack()"), false);
assert.ok(password.includes("if (!session) return null"));
check("password change does not stay on an authenticated stack");

assert.ok(app.includes("queryClient.clear()"));
assert.ok(app.includes("hadUserId.current !== userId"));
assert.ok(app.includes("disconnectSocket()"));
check("session drop and account switch clear cached capabilities");

assert.ok(socket.includes('message !== "INVALID_TOKEN"'));
assert.ok(socket.includes("notifySessionInvalidated(liveToken)"));
check("socket connect_error invalidation is wired");

assert.ok(cart.includes("releaseWorkingCartAfterInvalidation"));
assert.ok(cart.includes("stillSameSession"));
assert.ok(cart.includes("Does not delete the server cart"));
assert.ok(cart.includes("Does not merge another origin's guest basket"));
assert.ok(cart.includes('const WORKING_KEY = "duts.commerce.cart"'));
assert.equal(cart.includes("window.location.origin"), false);
check("working cart is origin-scoped storage; invalidation does not merge guest baskets");

console.log(`J7 session UI passed ${passed.length} checks`);
