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
  customerAccessAllowed,
  customerActionsNeedClientRole,
  NO_BIGIE_AVAILABLE_COPY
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

console.log("PASS nationwide customer access");
