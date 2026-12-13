import { useEffect, useMemo } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { CommonActions, useLinkProps, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { ProductGrid, ProductRail } from "../../components/ProductGrid";
import { SectionReveal } from "../../components/motion/SectionReveal";
import { StoreHeader, StorePage } from "../../components/StoreHeader";
import { DutsPromoBanner } from "../../components/DutsPromoBanner";
import { ServiceShortcutRow } from "../../components/ServiceShortcutRow";
import { isProductCardPurchasable, type ProductCardData } from "../../components/ProductCard";
import { api } from "../../lib/api";
import { addStorefrontProduct } from "../../lib/storefront-cart";
import { useShopBrowse } from "../../lib/shop-browse";
import { DUTS } from "../../lib/theme";
import {
  isSmartBasketEnabled,
  liveCatalogDestinations,
  moreOnDutsCategories,
  type ResolvedStorefrontCategory
} from "../../lib/storefront-categories";
import { StorefrontCategoryCard } from "../../components/StorefrontCategoryCard";
import { openStorefrontCategory } from "../../lib/storefront-nav";
import { rotateStorefrontProducts, storefrontVisitSeed } from "../../lib/storefront-home-rotate";
import type { RootStackParamList } from "../../navigation/types";
import { useShopAreaStore, timezoneAreaHint } from "../../stores/shop-area.store";
import { useCommerceCartStore } from "../../stores/commerce-cart.store";

function SouthAfricaPromo() {
  const status = useQuery({
    queryKey: ["cross-border-status"],
    queryFn: () => api.crossBorderStatus()
  });
  const link = useLinkProps({
    action: CommonActions.navigate("ShopSouthAfrica"),
    href: "/shop-south-africa"
  });
  const anchor = Platform.OS === "web" && link.href ? { href: link.href } : {};
  if (!status.data?.enabled) return null;
  return (
    <View {...anchor}>
      <DutsPromoBanner
        title="Shop from South Africa"
        subtitle="Send a product link. DUTS will quote it."
        cta="Browse"
        onPress={link.onPress}
        tone="purple"
      />
    </View>
  );
}

function ServiceShortcuts() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const browse = useShopBrowse();
  return (
    <ServiceShortcutRow
      items={[
        {
          key: "shop",
          label: "Shop",
          icon: "storefront-outline",
          onPress: () => navigation.navigate("AllCategories")
        },
        {
          key: "sa",
          label: "South Africa",
          icon: "globe-outline",
          onPress: () => navigation.navigate("ShopSouthAfrica")
        },
        {
          key: "bigie",
          label: "Bigie",
          icon: "chatbubble-ellipses-outline",
          onPress: () => navigation.navigate("BigieChat")
        },
        {
          key: "sell",
          label: "Sell",
          icon: "pricetag-outline",
          onPress: () =>
            browse.isGuest
              ? navigation.navigate("MainTabs", { screen: "SignIn" })
              : navigation.navigate("MainTabs", { screen: "Account" })
        }
      ]}
    />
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
    <View className="flex-1 bg-background">
      <StoreHeader categories={catalogNames} showCategories={false} />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 36 }}>
        <StorePage>
          <ServiceShortcuts />
          <Text className="mt-4 text-base font-semibold leading-6 text-ink">
            Shop anywhere in Zimbabwe. Get it delivered by a Bigie near you.
          </Text>
          <SouthAfricaPromo />

          <SectionReveal className="mt-5">
            <Text className="mb-2 text-lg font-extrabold text-ink">Discover products</Text>
            {productsQuery.isError ? (
              <View className="gap-2">
                <Text className="text-sm text-muted">Couldn't load products.</Text>
                <Pressable
                  onPress={() => void productsQuery.refetch()}
                  accessibilityRole="button"
                  accessibilityLabel="Retry loading products"
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
                    Retry
                  </Text>
                </Pressable>
              </View>
            ) : availableNow.length === 0 && !productsQuery.isLoading && moreCatalog.length === 0 ? (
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
              className="mt-4 items-center rounded-full border border-border bg-card px-5 py-3"
              style={{ alignSelf: "stretch" }}
            >
              <Text className="text-center text-sm font-extrabold text-ink">
                {productsQuery.isFetchingNextPage ? "Loading…" : "SHOW MORE PRODUCTS"}
              </Text>
            </Pressable>
          ) : null}
        </StorePage>
      </ScrollView>
    </View>
  );
}

export function ShopSearchTabScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const browse = useShopBrowse();
  const categoriesQuery = useQuery({
    queryKey: ["commerce-categories", ...browse.queryKey],
    queryFn: () => api.commerceCategories(browse.geo, browse.token),
    enabled: browse.ready
  });
  const catalogNames = (categoriesQuery.data?.categories ?? []).map((c) => c.name);
  const names = catalogNames.length ? catalogNames : GUEST_CATEGORIES;
  const live = liveCatalogDestinations(names);
  const soon = moreOnDutsCategories(names);

  function open(cat: ResolvedStorefrontCategory) {
    openStorefrontCategory(navigation, cat, names);
  }

  return (
    <View className="flex-1 bg-background">
      <StoreHeader categories={names} showCategories />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 96 }}>
        <StorePage>
          <Text className="mb-3 mt-4 text-lg font-extrabold text-ink">Shop today</Text>
          <View className="flex-row flex-wrap" style={{ gap: 10 }}>
            {live.map((cat) => (
              <View key={cat.slug} style={{ width: "30%", minWidth: 96, flexGrow: 1, maxWidth: 160 }}>
                <StorefrontCategoryCard category={cat} compact onPress={() => open(cat)} />
              </View>
            ))}
          </View>
          {soon.length > 0 ? (
            <>
              <Text className="mb-3 mt-6 text-lg font-extrabold text-ink">Coming to DUTS</Text>
              <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                {soon.map((cat) => (
                  <View key={cat.slug} style={{ width: "30%", minWidth: 96, flexGrow: 1, maxWidth: 160 }}>
                    <StorefrontCategoryCard category={cat} compact onPress={() => open(cat)} />
                  </View>
                ))}
              </View>
            </>
          ) : null}
        </StorePage>
      </ScrollView>
    </View>
  );
}
