/**
 * Manual Zimbabwean addresses and customs assistance in the shared web/iOS/Android app.
 * Run: npx tsx scripts/test-bigie-address-customs-ui.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CUSTOMS_CLEARANCE_BASES,
  CUSTOMS_KIND_LABELS,
  MANUAL_CHECKOUT_COPY,
  customsDeclarationComplete,
  firstBigiePlaceRefusal,
  manualAddressLabel,
  manualCheckoutSchema,
  CUSTOMS_NOTICE,
  CUSTOMS_STATUSES,
  customsCurrencyLabel,
  customsDeclarationLines,
  newCustomsKey,
  normalizeCustomsCurrency,
  parseCustomsAmount,
  parseKilogramsToGrams,
  settleManualPlace
} from "@gigflow/shared";

const read = (rel: string) => readFileSync(join(__dirname, "..", rel), "utf8");
const has = (source: string, ...needles: string[]) => needles.forEach((needle) => assert.ok(source.includes(needle), needle));

assert.deepEqual(settleManualPlace({ search: "Mvuma" }), { area: "", city: "Mvuma" });
assert.deepEqual(settleManualPlace({ search: "Near the clinic, Dotito, Zimbabwe" }), { area: "Near the clinic", city: "Dotito" });
assert.deepEqual(settleManualPlace({ search: "ignored", city: " Gokwe " }), { area: "", city: "Gokwe" });

assert.equal(
  CUSTOMS_NOTICE,
  "International packages may be subject to customs duties and taxes. These charges are not included in the delivery fee and are the customer's responsibility. DUTS will assist you if additional customs charges arise."
);
assert.deepEqual(Object.values(CUSTOMS_KIND_LABELS), ["I need money to pay customs.", "I have already paid customs."]);
assert.equal(CUSTOMS_STATUSES.length, 8);
assert.equal(normalizeCustomsCurrency("ZiG"), "ZWG");
assert.equal(customsCurrencyLabel("ZWG"), "ZiG");
assert.equal(normalizeCustomsCurrency("BTC"), null);
assert.equal(parseCustomsAmount("1,250.5"), 125050);
for (const bad of ["", "0", "-3", "1.234", "abc", "99999999"]) assert.equal(parseCustomsAmount(bad), null, bad);
assert.equal(parseKilogramsToGrams("2.5"), 2500);
assert.equal(parseKilogramsToGrams("0"), null);
assert.match(newCustomsKey(), /^[A-Za-z0-9_-]{8,80}$/);
assert.equal(customsDeclarationLines({ contents: "x", quantity: 2, declaredValueMinor: 4000, currency: "GBP", approxWeightGrams: 2500, weightBand: null, confirmed: true }).length, 3);

const request = read("src/screens/bigie/BigieProductRequestScreen.tsx");
has(request, "settleManualPlace(draft)", "onManualAddress=", "<CustomsDeclarationFields", "uploadDeclarationFiles(", "listAddresses(");
assert.equal(request.includes("Add the area and city"), false);
has(read("src/screens/profile/AddressesScreen.tsx"), "allowUnmatched", "city, country");
has(read("src/components/bigie/CountryCityFields.tsx"), "searchCountriesZimbabweFirst");
has(read("src/components/bigie/CustomsDeclaration.tsx"), "{CUSTOMS_NOTICE}", "CUSTOMS_DECLARATION_CONFIRMATION", "CUSTOMS_INSPECTION_COPY", 'accessibilityRole="checkbox"');
has(read("src/components/bigie/CustomsCard.tsx"), 'label="Report customs charge"', "CUSTOMS_NO_SELF_FUNDING_COPY", "Upload official receipt", "No payment has been recorded yet");
for (const screen of ["BigieChatScreen", "HelperAcceptedScreen", "HelperJobScreen", "helper/BigieActiveDeliveryScreen"]) {
  has(read(`src/screens/bigie/${screen}.tsx`), "<DeliveryAssist");
}
has(read("src/screens/bigie/helper/BigieRequestCard.tsx"), "<CustomsDeclarationSummary");
has(read("src/screens/bigie/BigieRequestsScreen.tsx"), "<CustomsBadge");
has(read("../admin/src/App.tsx"), '["Customs Requests", "customs"]');

for (const place of ["Opposite the pharmacy", "Near the clinic", "Kombi rank", "Cash & Carry", "EcoCash agent", "Children's home"]) assert.equal(firstBigiePlaceRefusal([place]), null, place);
for (const text of ["bring a gun", "weapons and drugs", "withdraw cash", "babysit my kids", "give me a lift"]) assert.ok(firstBigiePlaceRefusal([text]), text);

// Clearance and declaration
assert.equal(CUSTOMS_CLEARANCE_BASES.length, 3);
const declaration = { description: "Books", declaredValueCents: 4000, declaredCurrency: "GBP", declaredItemQuantity: 2, approxWeightGrams: 1500, crossBorderAcknowledged: true };
assert.equal(customsDeclarationComplete(declaration), true);
assert.equal(customsDeclarationComplete({ ...declaration, approxWeightGrams: null }), false);
assert.equal(customsDeclarationComplete({ ...declaration, crossBorderAcknowledged: false }), false);
has(read("src/components/bigie/CustomsCard.tsx"), "Clearance: not confirmed.", "A payment receipt alone does not confirm clearance.", "Customs clearance confirmed on", "Add clearance document");
has(read("../admin/src/CustomsRequestsPanel.tsx"), "CONFIRM_CLEARANCE");

// Native PDF upload and in-memory viewing
const picker = read("src/lib/pick-customs-file.ts");
has(picker, 'import("expo-document-picker")', 'type: "application/pdf"', "file.delete()", '"JVBERi0"', 'text: "Camera"', 'text: "Gallery"', 'text: "PDF file"');
has(read("package.json"), '"expo-document-picker"', '"expo-file-system"');
const viewer = read("src/components/bigie/CustomsDeclaration.tsx");
has(viewer, 'Platform.OS !== "web") return setPdf(doc)', ".bigieCustomsPdfPage(token", 'label="Next"', "Zoom in");
for (const leak of ["expo-file-system", "expo-sharing", "AsyncStorage", "WebView"]) assert.equal(viewer.includes(leak), false, leak);
has(read("src/lib/api.ts"), "format=page");

// Marketplace checkout without coordinates
assert.equal(manualAddressLabel("Near the clinic", "Mvuma"), "Near the clinic, Mvuma");
assert.equal(manualAddressLabel("", "Mvuma"), "Mvuma");
assert.match(MANUAL_CHECKOUT_COPY, /You pay only after you confirm it/);
const manual = { city: "Mvuma", country: "ZW", idempotencyKey: "manual-12345", lines: [{ productId: "3f0c2f0e-6a51-4c1e-9d0b-0d6f4f1f2a3b", quantity: 1, flavorOptionId: null, flavorPreference: null, variationId: null }] };
assert.equal(manualCheckoutSchema.safeParse(manual).success, true);
assert.equal(manualCheckoutSchema.safeParse({ ...manual, lat: -19.2 }).success, false);
has(read("src/screens/commerce/ShopLocationScreen.tsx"), "onUnmatched={startManual}", "startManual(typed)", "manualFromSaved(a)", "Continue with this address");
has(read("src/stores/shop-location.store.ts"), "set({ location: null, manualAddress: address })");
has(read("src/screens/commerce/CartScreen.tsx"), "if (!browse.hasDeliveryPlace)", "if (browse.manual)", "To be confirmed by DUTS");
has(read("src/screens/commerce/ProductDetailScreen.tsx"), "if (!browse.hasDeliveryPlace)");
has(read("src/screens/commerce/CommerceCheckoutScreen.tsx"), "<ManualDeliveryCheckout");
const checkout = read("src/screens/commerce/ManualDeliveryCheckout.tsx");
has(checkout, "api.requestManualDelivery(", 'label="Request delivery fee"');
for (const invented of ["latitude", "deliveryFeeCents", "paymentMethod", "confirmTotalCents"]) assert.equal(checkout.includes(invented), false, invented);
has(read("src/screens/commerce/CommerceOrderDetailScreen.tsx"), "api.approveCommerceQuote(", "api.cancelManualDelivery(", "payload.serviceFeeCents");
has(read("../admin/src/App.tsx"), '["Manual Deliveries", "manual-delivery"]');

console.log(JSON.stringify({ ok: true }));
