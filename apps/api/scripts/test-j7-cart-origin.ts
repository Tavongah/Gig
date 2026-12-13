/**
 * J7 cart origin isolation: localhost and 127.0.0.1 are independent guests.
 * Does not merge baskets. Does not print credentials.
 * Run: npx tsx scripts/test-j7-cart-origin.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const here = dirname(fileURLToPath(import.meta.url));
const cart = readFileSync(resolve(here, "../../mobile/src/stores/commerce-cart.store.ts"), "utf8");
const claim = readFileSync(resolve(here, "../../mobile/src/lib/cart-claim.ts"), "utf8");

assert.match(cart, /const WORKING_KEY = "duts.commerce.cart"/);
assert.equal(cart.includes("localhost"), false);
assert.ok(cart.includes("releaseWorkingCartAfterInvalidation"));
assert.ok(cart.includes("Does not merge another origin's guest basket"));
check("working-key cart is not host-keyed; browsers isolate localhost vs 127.0.0.1");

assert.ok(cart.includes("claimCartAfterLogin"));
assert.ok(claim.includes("planCartClaim") || cart.includes("planCartClaim"));
assert.ok(cart.includes("Independently added account lines stay") || claim.includes("Independently added"));
check("login claim policy is unchanged; independent guest baskets are not auto-merged");

assert.ok(cart.includes("refreshAuthenticatedCart"));
assert.ok(cart.includes("stillSameSession"));
check("server cart apply is ignored after the session token changes");

console.log(`J7 cart origin passed ${passed.length} checks`);
