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
  bigieCoversJourney,
  countEligibleBigies,
  countEligibleJourneys,
  customerAccessAllowed,
  customerActionsNeedClientRole,
  fulfillmentAllowed,
  NO_BIGIE_AVAILABLE_COPY,
  parseWalkingDeliveryMaxKm,
  transportCoverageRadiusKm,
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
// The delivery entry depends only on the feature flag, never on the active role.
assert.match(profile, /\{bigieEnabled \? \(\s*<>[\s\S]{0,400}?label="Request a delivery" onPress=\{\(\) => navigation\.navigate\("BigieChat"\)\}/);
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
const harareNone = fulfillmentAllowed({
  deliveryLabel: "Avondale, Harare",
  latitude: harare.latitude,
  longitude: harare.longitude,
  nearbyFreeBigies: 0
});
assert.equal(harareNone.ok, false);
if (!harareNone.ok) assert.equal(harareNone.message, NO_BIGIE_AVAILABLE_COPY);
assert.equal(
  fulfillmentAllowed({ deliveryLabel: "Avondale, Harare", latitude: harare.latitude, longitude: harare.longitude, nearbyFreeBigies: 1 }).ok,
  true
);
assert.equal(fulfillmentAllowed({ deliveryLabel: "Shop counter", nearbyFreeBigies: 0, pickup: true }).ok, true);
assert.equal(fulfillmentAllowed({ deliveryLabel: "Bulawayo CBD", latitude: bulawayo.latitude, longitude: bulawayo.longitude, nearbyFreeBigies: 1 }).ok, true);
assert.equal(parseWalkingDeliveryMaxKm(undefined), 3);
assert.equal(transportCoverageRadiusKm("WALKING", 15, 3), 3);
assert.equal(transportCoverageRadiusKm("WALKER", 15, 3), 3);
assert.equal(transportCoverageRadiusKm("BICYCLE", 15, 3), 15);
assert.equal(transportCoverageRadiusKm("PUBLIC_TRANSPORT", 15, 3), 15);
const shop = { latitude: bulawayo.latitude + 0.07, longitude: bulawayo.longitude };
const walker: CoverageBigie = { ...nearby, userId: "walker", methods: ["WALKING"] };
const bicycle: CoverageBigie = { ...nearby, userId: "bicycle", methods: ["BICYCLE"] };
assert.equal(bigieCoversJourney(walker, [shop, bulawayo], 15, 3), false);
assert.equal(bigieCoversJourney(bicycle, [shop, bulawayo], 15, 3), true);
assert.equal(countEligibleJourneys([walker], [shop, bulawayo], 15, 3), 0);
assert.equal(countEligibleJourneys([bicycle], [shop, bulawayo], 15, 3), 1);
const atShop: CoverageBigie = {
  ...nearby,
  userId: "at-shop",
  latitude: shop.latitude,
  longitude: shop.longitude,
  methods: ["BICYCLE"]
};
assert.equal(bigieCoversJourney(bicycle, [shop, bulawayo], 15, 3), true);
const farShop = { latitude: bulawayo.latitude + 0.3, longitude: bulawayo.longitude };
assert.equal(bigieCoversJourney(bicycle, [farShop, bulawayo], 15, 3), false);
assert.equal(bigieCoversJourney(atShop, [shop, { latitude: shop.latitude + 0.3, longitude: shop.longitude }], 15, 3), false);
const longDrop = { latitude: shop.latitude + 0.3, longitude: shop.longitude };
assert.equal(bigieCoversJourney(atShop, [shop, longDrop], 15, 3, { pickupDiscovery: true }), true);
const harareCarrier: CoverageBigie = {
  userId: "harare-bus",
  latitude: harare.latitude,
  longitude: harare.longitude,
  approved: true,
  free: true,
  methods: ["BUS"]
};
const bulawayoCarrier: CoverageBigie = { ...nearby, userId: "byo-car", methods: ["CAR"] };
const harareWalker: CoverageBigie = { ...harareCarrier, userId: "harare-walk", methods: ["WALKER"] };
assert.equal(bigieCoversJourney(harareCarrier, [harare, bulawayo], 15, 3, { pickupDiscovery: true }), true);
assert.equal(bigieCoversJourney({ ...harareCarrier, methods: ["BICYCLE"] }, [harare, bulawayo], 15, 3, { pickupDiscovery: true }), true);
assert.equal(bigieCoversJourney(bulawayoCarrier, [harare, bulawayo], 15, 3, { pickupDiscovery: true }), false);
assert.equal(bigieCoversJourney(harareWalker, [harare, bulawayo], 15, 3, { pickupDiscovery: true }), false);
assert.equal(
  bigieCoversJourney(harareWalker, [harare, { latitude: harare.latitude + 0.01, longitude: harare.longitude }], 15, 3, { pickupDiscovery: true }),
  true
);
assert.equal(
  bigieCoversJourney(harareWalker, [harare, { latitude: harare.latitude + 0.05, longitude: harare.longitude }], 15, 3, { pickupDiscovery: true }),
  false
);
const stale: CoverageBigie = {
  ...bicycle,
  locationUpdatedAt: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString()
};
assert.equal(bigieCoversJourney(stale, [bulawayo], 15, 3), false);
const none = fulfillmentAllowed({ deliveryLabel: "Bulawayo CBD", latitude: bulawayo.latitude, longitude: bulawayo.longitude, nearbyFreeBigies: 0 });
assert.equal(none.ok, false);
if (!none.ok) assert.equal(none.message, NO_BIGIE_AVAILABLE_COPY);
const ruralNone = fulfillmentAllowed({ deliveryLabel: "Biriwiri, Mutasa", latitude: rural.latitude, longitude: rural.longitude, nearbyFreeBigies: 0 });
assert.equal(ruralNone.ok, false);
if (!ruralNone.ok) assert.equal(ruralNone.message, NO_BIGIE_AVAILABLE_COPY);
assert.equal(fulfillmentAllowed({ deliveryLabel: "Biriwiri, Mutasa", latitude: rural.latitude, longitude: rural.longitude, nearbyFreeBigies: 1 }).ok, true);
assert.ok(coverage.includes("WALKER"));
assert.ok(coverage.includes("BIGIE_SERVICE_RADIUS_KM"));
assert.ok(coverage.includes("BIGIE_WALKING_MAX_KM"));
assert.equal(coverage.includes("legacyArea"), false);
assert.equal(coverage.includes("resolveSupportedPackagePricingCity"), false);
assert.ok(doc.includes("40 km"));
assert.ok(doc.includes("3 km"));
assert.equal(read("apps/api/src/modules/commerce/shopping-areas.ts").includes("SHOPPING_AREA_MATCH_KM = 40"), true);
const mobileApiErrors = read("apps/mobile/src/lib/api.ts");
assert.ok(mobileApiErrors.includes("NO_BIGIE_AVAILABLE"));
assert.ok(mobileApiErrors.includes(NO_BIGIE_AVAILABLE_COPY));
assert.ok(mobileApiErrors.includes("LOCATION_CONFIRM_REQUIRED"));
assert.ok(demand.includes("fulfillmentBlock"));
assert.ok(read("apps/api/src/modules/bigie/bigie.service.ts").includes("fulfillmentBlock"));
assert.equal(coverage.includes("permanently unavailable"), false);
assert.equal(read("apps/api/src/modules/commerce/seller-fulfillment.service.ts").includes("fulfillmentBlock"), false);

console.log("PASS nationwide customer access");
