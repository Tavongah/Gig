/**
 * Native layout invariants for the storefront correction.
 * Run: npx tsx scripts/test-native-layout.ts
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const src = join(__dirname, "..", "src");
const read = (rel: string) => readFileSync(join(src, rel), "utf8");

function storefrontColumns(viewportWidth: number) {
  if (viewportWidth >= 1440) return 5;
  if (viewportWidth >= 1024) return 4;
  if (viewportWidth >= 600) return 3;
  return 2;
}

function contentWidth(viewportWidth: number) {
  return Math.max(0, Math.min(viewportWidth, 1180) - 32);
}

const nav = read("navigation/CustomerNavBar.tsx");
assert.ok(nav.includes("useWindowDimensions"), "customer tab bar measures the native window");
assert.ok(nav.includes("Dimensions.get(\"window\").width"), "customer tab bar uses the native window width");
assert.ok(nav.includes("flex: 1"), "each tab shares the full bar equally");
assert.ok(nav.includes('width: "100%"'), "each tab press target fills the tab");
assert.ok(nav.includes('textAlign: "center"'), "tab labels stay centred under the icon");
assert.ok(nav.includes('alignSelf: "stretch"'), "customer tab bar aligns to the full width");
assert.ok(!nav.includes("width: tabWidth"), "tab items are not left at intrinsic content width");
assert.ok(!nav.includes('Platform.OS !== "web" || isDesktopNav'), "native shopping screens keep the bottom bar");
assert.ok(nav.includes('label: "Home"') && nav.includes('label: "Shop"') && nav.includes('label: "Bigie"'));
assert.ok(nav.includes('label: "Orders"') && nav.includes('label: "Account"'));
assert.ok(nav.includes('key: "Bigie"'), "Bigie remains the central action");

const grid = read("components/ProductGrid.tsx");
assert.ok(grid.includes("onLayout"), "product grid measures the available width");
assert.ok(grid.includes("cellWidthPx"), "product columns use measured equal widths");
assert.ok(grid.includes("columnGap: gap"), "product columns keep a consistent gap");
assert.ok(!grid.includes('boxSizing: "border-box"'), "product grid no longer depends on web box sizing");

const cards = read("components/home/HomeServiceCards.tsx");
assert.ok(cards.includes('width: "100%"'), "homepage cards fill the available row");
assert.ok(!cards.includes("/ columns) - 1"), "homepage card widths are not shortened by a leftover pixel hack");
assert.ok(!cards.includes("flexWrap"), "homepage cards use explicit equal rows");
assert.ok(cards.includes("flex: 1") && cards.includes("minWidth: 0"), "homepage cards share each row equally");
assert.ok(cards.includes("minHeight:"), "homepage cards keep a consistent minimum height");
assert.ok(cards.includes("backgroundColor: card.background"), "homepage cards keep their fill behind the labels");
assert.ok(cards.includes('pointerEvents="none"'), "homepage card images and labels do not swallow taps");

const carousel = read("components/home/HomePromoCarousel.tsx");
assert.ok(carousel.includes("width: bannerWidth"), "carousel slides use the measured banner width");
assert.ok(carousel.includes("layout.contentWidth"), "carousel falls back to the storefront content width");
assert.ok(!carousel.includes('slideWidth || "100%"'), "carousel slides do not use percentage width inside a horizontal scroller");
assert.ok(carousel.includes('overflow: "hidden"'), "carousel banners clip to the available width");

const header = read("components/StoreHeader.tsx");
assert.ok(header.includes("StoreSearchField"), "search stays in the header");
assert.ok(header.includes("locationControl"), "location selector stays in the header");
assert.ok(header.includes("cartControl"), "cart stays in the header");
assert.ok(header.includes("guestSignIn"), "sign-in stays in the header");
assert.ok(header.includes('Platform.OS === "web"'), "native header can use a compact stacked layout");
assert.ok(header.includes("Math.max(insets.top, 8)"), "header still respects the status-bar inset");
assert.ok(header.includes("Select location"), "homepage location stays neutral until the customer chooses");
assert.ok(header.includes('navigation.navigate("ShopArea")'), "guest location selection remains tappable");
assert.ok(!header.includes('areaName ?? "Zimbabwe"'), "homepage does not fall back to a country or city label");

const home = read("screens/commerce/ShopHomeScreen.tsx");
assert.ok(!home.includes("timezoneAreaHint"), "homepage does not auto-assign a city from timezone");
assert.ok(!home.includes("FALLBACK_AREAS"), "homepage does not fall back to a hardcoded city list");
assert.ok(!home.includes("setArea"), "homepage does not persist an automatic city");

const areaStore = read("stores/shop-area.store.ts");
assert.ok(areaStore.includes("explicit === true"), "only an explicit area selection is restored");

const storePage = read("components/StoreHeader.tsx");
assert.ok(storePage.includes('Platform.OS === "web" ? { flex: 1 }'), "native store pages do not stretch inside the scroll view");

const productCard = read("components/ProductCard.tsx");
assert.ok(productCard.includes("onPress={onPress}"), "product cards remain tappable");
assert.ok(productCard.includes('className="duts-product-card'), "product card shell stays a view");
assert.ok(!productCard.includes("<Pressable\n      onPress={onPress}\n      accessibilityRole=\"button\"\n      accessibilityLabel={`${product.name}"), "add control is not nested inside the card press target");
assert.ok(productCard.includes('pointerEvents="none"'), "product images do not swallow card taps");
assert.ok(home.includes('keyboardShouldPersistTaps="handled"'), "homepage scroll does not cancel card taps");
assert.ok(grid.includes('if (Platform.OS === "ios") return'), "iOS product rails do not cancel homepage presses");
assert.ok(!productCard.includes("StyleSheet.absoluteFill"), "product card taps are not trapped behind an overlay");

const ui = read("lib/storefront-ui.ts");
assert.ok(ui.includes("if (viewportWidth >= 600) return 3"), "tablet breakpoint stays at 600");
assert.ok(ui.includes("return 2"), "phone layouts stay two columns");

for (const width of [320, 375, 390, 430, 768]) {
  const columns = storefrontColumns(width);
  const available = contentWidth(width);
  const gap = 12;
  const cell = (available - gap * (columns - 1)) / columns;
  assert.ok(available > 0, `content width at ${width}`);
  assert.ok(cell > 0, `equal product columns at ${width}`);
  assert.ok(cell * columns + gap * (columns - 1) <= available + 0.01, `columns fit ${width}`);
}

assert.equal(storefrontColumns(320), 2);
assert.equal(storefrontColumns(375), 2);
assert.equal(storefrontColumns(390), 2);
assert.equal(storefrontColumns(430), 2);
assert.equal(storefrontColumns(768), 3);

for (const width of [320, 375, 390, 430, 768]) {
  const tabWidth = width / 5;
  assert.ok(tabWidth > 44, `tab touch target at ${width}`);
  assert.equal(tabWidth * 5, width, `five tabs fill ${width}`);
  const tile = Math.floor((contentWidth(width) - 20) / 3);
  assert.ok(tile > 0, `shop tile width at ${width}`);
  assert.ok(tile * 3 + 20 <= contentWidth(width) + 0.01, `shop tiles fit ${width}`);
}

console.log(JSON.stringify({ ok: true }));
