/**
 * Permanent customer-access rules. Fails if a CLIENT-only shop or Bigie
 * customer gate returns, or if the old "switch to client mode" copy returns.
 * Run: npx tsx scripts/test-nationwide-access.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseZimbabweDeliveryText } from "../src/modules/location/zimbabwe-delivery-text.ts";
import {
  acceptFlexibleAddress,
  countEligibleBigies,
  customerAccessAllowed,
  customerActionsNeedClientRole,
  fulfillmentAllowed,
  NO_BIGIE_AVAILABLE_COPY,
  type CoverageBigie
} from "../../../packages/shared/src/nationwide-access.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const read = (rel: string) => readFileSync(resolve(root, rel), "utf8");

const gigRoutes = read("apps/api/src/modules/gigs/gig.routes.ts");
const bigieRoutes = read("apps/api/src/modules/bigie/bigie.routes.ts");
const commerceRoutes = read("apps/api/src/modules/commerce/customer-commerce.routes.ts");
const sellerRoutes = read("apps/api/src/modules/commerce/seller-customer.routes.ts");
const capabilities = read("apps/api/src/modules/account/capabilities.service.ts");
const adminRoutes = read("apps/api/src/modules/admin/admin.routes.ts");
const workflow = read("apps/api/src/modules/gigs/gig-workflow.service.ts");
const offer = read("apps/api/src/modules/bigie/offer.service.ts");
const mobileApi = read("apps/mobile/src/lib/api.ts");
const doc = read("docs/duts-nationwide-access.md");
const handler = read("apps/api/src/modules/whatsapp/customer-handler.ts");
const demand = read("apps/api/src/modules/commerce/customer-commerce.service.ts");
const proposal = read("apps/api/src/modules/commerce/quote-proposal.service.ts");
const coverage = read("apps/api/src/modules/bigie/coverage.service.ts");

assert.equal(customerActionsNeedClientRole(), false);
assert.equal(
  customerAccessAllowed({ authenticated: true, accountStatus: "ACTIVE" }),
  true
);
assert.equal(
  customerAccessAllowed({ authenticated: true, accountStatus: "APPROVED" }),
  true
);
assert.equal(
  customerAccessAllowed({ authenticated: true, accountStatus: "PENDING_APPROVAL" }),
  true
);
assert.equal(
  customerAccessAllowed({ authenticated: true, accountStatus: "SUSPENDED" }),
  false
);
assert.equal(customerAccessAllowed({ authenticated: true, deleted: true }), false);
assert.equal(customerAccessAllowed({ authenticated: false, accountStatus: "ACTIVE" }), false);

assert.ok(gigRoutes.includes('router.post("/", requireAuth, requireCustomerAccess'));
assert.equal(gigRoutes.includes("requireRole(UserRole.CLIENT)"), false);
assert.ok(gigRoutes.includes("requireRole(UserRole.ADMIN)"));
assert.ok(gigRoutes.includes("requireApprovedWorker"));
assert.ok(bigieRoutes.includes('bigieRouter.post("/drafts", ...requireCustomer'));
assert.equal(bigieRoutes.includes("requireRole(UserRole.CLIENT)"), false);
assert.ok(bigieRoutes.includes("requireBigiePilot"));
assert.ok(commerceRoutes.includes("requireCustomerAccess"));
assert.equal(commerceRoutes.includes("requireRole(UserRole.CLIENT)"), false);
assert.ok(sellerRoutes.includes("requireCustomerAccess"));
assert.equal(sellerRoutes.includes("requireRole(UserRole.CLIENT)"), false);
assert.equal(capabilities.includes('roles.includes("CLIENT")'), false);
assert.ok(adminRoutes.includes("requireRole(UserRole.ADMIN)"));
assert.ok(workflow.includes('403, "OWN_JOB"'));
assert.ok(offer.includes('"SELF_OFFER"'));
assert.equal(mobileApi.includes("switch to client mode"), false);
const profile = read("apps/mobile/src/screens/shared/ProfileScreen.tsx");
const nav = read("apps/mobile/src/navigation/CustomerNavBar.tsx");
assert.equal(profile.includes('bigieEnabled && activeRole !== "WORKER"'), false);
assert.equal(nav.includes('activeRole === "WORKER"') , false);
assert.ok(profile.includes("Ask Bigie"));
assert.ok(doc.includes("nationwide"));
assert.ok(doc.includes(NO_BIGIE_AVAILABLE_COPY));

const saved = acceptFlexibleAddress({ text: "the baobab, Chivi village" });
assert.equal(saved.ok, true);
if (saved.ok) {
  assert.equal(saved.address.latitude, null);
  assert.equal(saved.address.longitude, null);
  assert.equal(saved.address.coordinatesConfirmed, false);
}

assert.equal(handler.includes("formatOutsideDeliveryTerritory"), false);
assert.equal(demand.includes("OUTSIDE_DELIVERY_TERRITORY"), false);
assert.equal(proposal.includes("UNSUPPORTED_CITY"), false);
assert.equal(parseZimbabweDeliveryText("Avondale, Harare").city, "Harare");
assert.equal(parseZimbabweDeliveryText("Senga, Gweru").city, "Gweru");
assert.equal(parseZimbabweDeliveryText("Growth point, Murewa").city, "Murewa");
assert.equal(parseZimbabweDeliveryText("the baobab, Chivi village").city, "Chivi Village");

const bulawayo = { latitude: -20.15, longitude: 28.58 };
const harare = { latitude: -17.8292, longitude: 31.0522 };
const rural = { latitude: -18.93, longitude: 32.65 };
const nearby: CoverageBigie = {
  userId: "bigie-1",
  latitude: bulawayo.latitude,
  longitude: bulawayo.longitude,
  approved: true,
  free: true
};
const far: CoverageBigie = {
  userId: "bigie-far",
  latitude: harare.latitude,
  longitude: harare.longitude,
  approved: true,
  free: true
};
const busy: CoverageBigie = { ...nearby, userId: "bigie-busy", free: false };
assert.equal(countEligibleBigies([nearby], [bulawayo], 15), 1);
assert.equal(countEligibleBigies([far, busy], [bulawayo], 15), 0);
assert.equal(countEligibleBigies([nearby], [bulawayo, { latitude: -20.16, longitude: 28.59 }], 15), 1);
assert.equal(fulfillmentAllowed({ deliveryLabel: "Avondale, Harare", latitude: harare.latitude, longitude: harare.longitude, nearbyFreeBigies: 0 }).ok, true);
assert.equal(fulfillmentAllowed({ deliveryLabel: "Bulawayo CBD", latitude: bulawayo.latitude, longitude: bulawayo.longitude, nearbyFreeBigies: 1 }).ok, true);
const none = fulfillmentAllowed({ deliveryLabel: "Bulawayo CBD", latitude: bulawayo.latitude, longitude: bulawayo.longitude, nearbyFreeBigies: 0 });
assert.equal(none.ok, false);
if (!none.ok) assert.equal(none.message, NO_BIGIE_AVAILABLE_COPY);
const ruralNone = fulfillmentAllowed({ deliveryLabel: "Biriwiri, Mutasa", latitude: rural.latitude, longitude: rural.longitude, nearbyFreeBigies: 0 });
assert.equal(ruralNone.ok, false);
if (!ruralNone.ok) assert.equal(ruralNone.message, NO_BIGIE_AVAILABLE_COPY);
assert.equal(fulfillmentAllowed({ deliveryLabel: "Biriwiri, Mutasa", latitude: rural.latitude, longitude: rural.longitude, nearbyFreeBigies: 1 }).ok, true);
assert.ok(coverage.includes("WALKER"));
assert.ok(coverage.includes("BIGIE_SERVICE_RADIUS_KM"));
assert.ok(demand.includes("fulfillmentBlock"));
assert.ok(read("apps/api/src/modules/bigie/bigie.service.ts").includes("fulfillmentBlock"));
assert.equal(coverage.includes("permanently unavailable"), false);

console.log("PASS nationwide customer access");
