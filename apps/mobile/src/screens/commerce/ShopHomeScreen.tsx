import { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { CommonActions, useLinkProps, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { AndroidAppDownload } from "../../components/AndroidAppDownload";
import { ProductGrid, ProductRail } from "../../components/ProductGrid";
import { SectionReveal } from "../../components/motion/SectionReveal";
import { StoreHeader, StorePage } from "../../components/StoreHeader";
import { isProductCardPurchasable, type ProductCardData } from "../../components/ProductCard";
import { api } from "../../lib/api";
import { addStorefrontProduct } from "../../lib/storefront-cart";
import { useShopBrowse } from "../../lib/shop-browse";
import { DUTS } from "../../lib/theme";
import { STOREFRONT_GUTTER } from "../../lib/storefront-ui";
import { moreOnDutsCategories, shopByCategories, isSmartBasketEnabled } from "../../lib/storefront-categories";
import { rotateStorefrontProducts, storefrontVisitSeed } from "../../lib/storefront-home-rotate";
import { openStorefrontCategory } from "../../lib/storefront-nav";
import { StorefrontCategoryCard } from "../../components/StorefrontCategoryCard";
import type { RootStackParamList } from "../../navigation/types";
import { useShopAreaStore, timezoneAreaHint } from "../../stores/shop-area.store";
import { useCommerceCartStore } from "../../stores/commerce-cart.store";

function CrossBorderHomeLink() {
  const status = useQuery({
    queryKey: ["cross-border-status"],
    queryFn: () => api.crossBorderStatus()
  });
  const link = useLinkProps({
    action: CommonActions.navigate("ShopSouthAfrica"),
    href: "/shop-south-africa"
  });
  const anchor = Platform.OS === "web" && link.href ? { href: link.href } : {};
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  if (!status.data?.enabled) return null;
  return (
    <Pressable
      {...anchor}
      accessibilityRole="link"
      accessibilityLabel="Shop from South Africa"
      onPress={link.onPress}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
      className="mt-4 rounded-2xl border border-border bg-card px-4 py-3"
      style={({ pressed }) => ({
        opacity: pressed ? 0.96 : 1,
        backgroundColor: hovered && !pressed ? "#F8F5FE" : undefined,
        borderColor: focused ? DUTS.purple : hovered ? "#E4D8F8" : undefined,
        outlineStyle: "solid",
        outlineWidth: focused ? 2 : 0,
        outlineColor: DUTS.purple
      })}
    >
      <Text className="text-base font-extrabold text-ink">Shop from South Africa</Text>
      <Text className="mt-1 text-sm leading-5 text-muted">Shop from SHEIN and South African stores</Text>
      <View
        className="mt-3 min-h-[44px] items-center justify-center self-stretch rounded-xl px-4 py-2.5"
        style={{ backgroundColor: DUTS.purple }}
      >
        <Text className="text-center text-sm font-extrabold" style={{ color: "#FFFFFF" }}>
          Shop Now
        </Text>
      </View>
    </Pressable>
  );
}

const GUEST_CATEGORIES = ["Drinks", "Groceries", "Snacks", "Household"];
const FALLBACK_AREAS = [
  { id: "harare", name: "Harare", shopCount: 0 },
  { id: "bulawayo", name: "Bulawayo", shopCount: 0 },
  { id: "gweru", name: "Gweru", shopCount: 0 }
];

export function ShopHomeScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const browse = useShopBrowse();
  const setArea = useShopAreaStore((s) => s.setArea);
  const pendingCheckout = useCommerceCartStore((s) => s.pendingCheckout);
  const setPendingCheckout = useCommerceCartStore((s) => s.setPendingCheckout);
  const lines = useCommerceCartStore((s) => s.lines);

  useEffect(() => {
    if (!browse.isGuest && pendingCheckout && lines.length && browse.ready) {
      setPendingCheckout(false);
      if (browse.exact) navigation.navigate("CommerceCheckout");
      else navigation.navigate("ShopLocation", { next: "checkout" });
    }
  }, [browse.isGuest, browse.ready, browse.exact, pendingCheckout, lines.length, navigation, setPendingCheckout]);

  const areasQuery = useQuery({
    queryKey: ["commerce-shopping-areas"],
    queryFn: () => api.commerceShoppingAreas(),
    enabled: !browse.exact
  });

  useEffect(() => {
    if (!browse.ready || browse.exact) return;
    if (areasQuery.isLoading && !areasQuery.data && !areasQuery.isError) return;
    const areas = areasQuery.data?.areas.length ? areasQuery.data.areas : FALLBACK_AREAS;
    if (browse.area && areas.some((a) => a.id === browse.area?.id)) return;
    const hinted = timezoneAreaHint();
    const pick = areas.find((a) => a.id === hinted) ?? areas[0];
    if (pick) void setArea({ id: pick.id, name: pick.name });
  }, [browse.ready, browse.exact, browse.area, areasQuery.data, areasQuery.isLoading, areasQuery.isError, setArea]);

  const productsQuery = useInfiniteQuery({
    queryKey: ["commerce-products", ...browse.queryKey],
    queryFn: ({ pageParam }) =>
      api.commerceNearbyProducts({ ...(browse.geo ?? {}), limit: 24, offset: pageParam }, browse.token),
    initialPageParam: 0,
    getNextPageParam: (last) => (last.hasMore ? last.offset + last.products.length : undefined),
    enabled: browse.ready
  });
  const categoriesQuery = useQuery({
    queryKey: ["commerce-categories", ...browse.queryKey],
    queryFn: () => api.commerceCategories(browse.geo, browse.token),
    enabled: browse.ready
  });
  const visitSeed = useMemo(() => storefrontVisitSeed(), []);

  const catalogNames = useMemo(() => {
    const fromApi = (categoriesQuery.data?.categories ?? []).map((c) => c.name);
    if (fromApi.length) return fromApi;
    return GUEST_CATEGORIES;
  }, [categoriesQuery.data]);

  const shopBy = shopByCategories(catalogNames);
  const moreOnDuts = moreOnDutsCategories(catalogNames);

  const sectionCategories = (categoriesQuery.data?.categories ?? [])
    .filter((c) => c.count >= 6)
    .slice(0, 4);

  const sectionQueries = useQueries({
    queries: sectionCategories.map((cat) => ({
      queryKey: ["commerce-section", cat.name, ...browse.queryKey],
      queryFn: () =>
        api.commerceNearbyProducts(
          { ...(browse.geo ?? {}), category: cat.name, limit: 10, offset: 0 },
          browse.token
        ),
      enabled: browse.ready
    }))
  });

  function openProduct(p: ProductCardData) {
    navigation.navigate("ProductDetail", {
      catalogProductId: p.catalogProductId ?? undefined,
      productId: p.productId ?? undefined
    });
  }

  function addProduct(p: ProductCardData) {
    addStorefrontProduct({ product: p, geo: browse.geo, token: browse.token, isGuest: browse.isGuest });
  }

  function fromPrefix(p: ProductCardData) {
    return isSmartBasketEnabled() || (p.merchantOfferCount ?? 0) > 1 ? "From " : "";
  }

  const products = useMemo(() => {
    const pages = productsQuery.data?.pages ?? [];
    return pages.flatMap((page, i) => rotateStorefrontProducts(page.products, visitSeed, i + 1));
  }, [productsQuery.data?.pages, visitSeed]);
  const availableNow = products.filter(isProductCardPurchasable);
  const moreCatalog = products.filter((p) => !isProductCardPurchasable(p));

  return (
    <View className="flex-1 bg-background" style={{ overflow: "hidden" }}>
      <StoreHeader categories={catalogNames} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 36 }}>
        <StorePage>
          <Text className="mt-3 text-sm text-muted">Need it? DUTS it. Shop local. Get it delivered.</Text>
          <Text className="mt-1 text-sm text-muted">Delivery in Harare and Gweru from $1.19</Text>
          <CrossBorderHomeLink />
          {Platform.OS === "web" ? (
            <View className="mt-4">
              <AndroidAppDownload />
            </View>
          ) : null}

          {shopBy.length > 0 ? (
            <SectionReveal className="mt-5">
              <Text className="mb-2 text-lg font-extrabold text-ink">Shop by category</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                className="duts-chip-row"
                style={{ marginHorizontal: -STOREFRONT_GUTTER }}
                contentContainerStyle={{
                  gap: 10,
                  paddingLeft: STOREFRONT_GUTTER,
                  paddingRight: STOREFRONT_GUTTER + 16
                }}
              >
                {shopBy.map((cat) => (
                  <StorefrontCategoryCard
                    key={cat.slug}
                    category={cat}
                    onPress={() => openStorefrontCategory(navigation, cat, catalogNames)}
                  />
                ))}
              </ScrollView>
            </SectionReveal>
          ) : null}

          <SectionReveal className="mt-5">
            <Text className="mb-2 text-lg font-extrabold text-ink">Available now</Text>
            {availableNow.length === 0 && !productsQuery.isLoading && moreCatalog.length === 0 ? (
              <Text className="text-sm text-muted">No products found. Try another search.</Text>
            ) : availableNow.length === 0 && !productsQuery.isLoading ? (
              <Text className="text-sm text-muted">No products with a price nearby yet.</Text>
            ) : (
              <ProductGrid
                products={availableNow}
                loading={productsQuery.isLoading && availableNow.length === 0}
                onPress={openProduct}
                onAdd={addProduct}
                pricePrefix={fromPrefix}
              />
            )}
          </SectionReveal>

          {sectionCategories.length > 0 ? (
            <View className="mt-5">
              {sectionCategories.map((cat, i) => {
                const rows = rotateStorefrontProducts(
                  (sectionQueries[i]?.data?.products ?? []) as ProductCardData[],
                  visitSeed,
                  i + 41
                );
                return (
                  <SectionReveal key={cat.name} className="mb-5">
                    <View className="mb-2 min-h-[44px] flex-row items-center justify-between">
                      <Text className="flex-1 pr-3 text-lg font-extrabold text-ink">{cat.name}</Text>
                      <Pressable
                        onPress={() => navigation.navigate("ProductSearch", { category: cat.name, q: undefined })}
                        accessibilityRole="button"
                        accessibilityLabel={`See all ${cat.name}`}
                        className="min-h-[44px] flex-row items-center"
                      >
                        <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
                          See all
                        </Text>
                        <Ionicons name="chevron-forward" size={16} color={DUTS.purple} />
                      </Pressable>
                    </View>
                    <ProductRail
                      products={rows}
                      loading={sectionQueries[i]?.isLoading}
                      onPress={openProduct}
                      onAdd={addProduct}
                      pricePrefix={fromPrefix}
                    />
                  </SectionReveal>
                );
              })}
            </View>
          ) : null}

          {moreCatalog.length > 0 ? (
            <SectionReveal className="mt-5">
              <Text className="mb-2 text-lg font-extrabold text-ink">More products</Text>
              <ProductGrid
                products={moreCatalog}
                onPress={openProduct}
                onAdd={addProduct}
                pricePrefix={fromPrefix}
              />
            </SectionReveal>
          ) : null}

          {productsQuery.hasNextPage ? (
            <Pressable
              onPress={() => void productsQuery.fetchNextPage()}
              accessibilityRole="button"
              accessibilityLabel="Show more products"
              className="mt-4 items-center rounded-full border border-border bg-card px-5 py-3" style={{ alignSelf: "stretch" }}
            >
              <Text className="text-center text-sm font-extrabold text-ink">
                {productsQuery.isFetchingNextPage ? "Loading…" : "SHOW MORE PRODUCTS"}
              </Text>
            </Pressable>
          ) : null}

          {moreOnDuts.length > 0 ? (
            <SectionReveal className="mt-6">
              <View className="mb-2 min-h-[44px] flex-row items-center justify-between">
                <Text className="text-lg font-extrabold text-ink">Coming to DUTS</Text>
                <Pressable
                  onPress={() => navigation.navigate("AllCategories")}
                  accessibilityRole="button"
                  accessibilityLabel="All categories"
                >
                  <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
                    All categories
                  </Text>
                </Pressable>
              </View>
              <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                {moreOnDuts.map((cat) => (
                  <View key={cat.slug} style={{ width: "22%", minWidth: 72, flexGrow: 1, maxWidth: 140 }}>
                    <StorefrontCategoryCard
                      category={cat}
                      compact
                      onPress={() => openStorefrontCategory(navigation, cat, catalogNames)}
                    />
                  </View>
                ))}
              </View>
            </SectionReveal>
          ) : null}

          {!browse.isGuest ? (
            <View className="mt-8 gap-2 border-t border-border pt-6">
              <Text className="text-sm font-semibold text-muted">Also on DUTS</Text>
              <Pressable
                onPress={() => navigation.navigate("DeliveryRequest")}
                className="rounded-2xl border border-border bg-card px-4 py-3"
              >
                <Text className="font-bold text-ink">Send a Package</Text>
              </Pressable>
              <Pressable onPress={() => navigation.navigate("PostGig")} className="rounded-2xl border border-border bg-card px-4 py-3">
                <Text className="font-bold text-ink">Request Help</Text>
              </Pressable>
            </View>
          ) : null}
        </StorePage>
      </ScrollView>
    </View>
  );
}

export function ShopSearchTabScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [q, setQ] = useState("");

  function runSearch() {
    if (q.trim()) navigation.navigate("ProductSearch", { q: q.trim() });
  }

  return (
    <View className="flex-1 bg-background">
      <StoreHeader showCategories={false} compact />
      <StorePage>
        <Text className="mt-5 text-2xl font-black text-ink">Search</Text>
        <View className="duts-search-field mt-4 flex-row items-center rounded-full border border-border bg-surface px-3.5 py-2.5">
          <Ionicons name="search" size={18} color={DUTS.muted} />
          <TextInput
            value={q}
            onChangeText={setQ}
            placeholder="Search products"
            placeholderTextColor={DUTS.placeholder}
            className="ml-2 flex-1 text-base text-ink"
            style={Platform.OS === "web" ? ({ outlineStyle: "none", outlineWidth: 0 } as object) : undefined}
            returnKeyType="search"
            onSubmitEditing={runSearch}
            accessibilityLabel="Search products"
            autoFocus
          />
          {Platform.OS === "web" && q.length > 0 ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Clear search"
              onPress={() => setQ("")}
              className="ml-1 h-11 w-11 items-center justify-center"
            >
              <Ionicons name="close-circle" size={18} color={DUTS.muted} />
            </Pressable>
          ) : null}
        </View>
      </StorePage>
    </View>
  );
}
