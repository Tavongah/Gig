import { useEffect, useMemo, useState } from "react";
import { Platform, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useInfiniteQuery, useQueries, useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { ProductGrid, ProductRail } from "../../components/ProductGrid";
import { SectionReveal } from "../../components/motion/SectionReveal";
import { StoreHeader, StorePage } from "../../components/StoreHeader";
import { HomeCategoryRow } from "../../components/home/HomeCategoryRow";
import { HomePromoCarousel, homeBannerHeight } from "../../components/home/HomePromoCarousel";
import { HomeRecruitBanner } from "../../components/home/HomeRecruitBanner";
import { HomeServiceCards } from "../../components/home/HomeServiceCards";
import { slidesForAudience, type HomeSlideAction } from "../../components/home/home-slides";
import { isProductCardPurchasable, type ProductCardData } from "../../components/ProductCard";
import { api } from "../../lib/api";
import { addStorefrontProduct } from "../../lib/storefront-cart";
import { useShopBrowse } from "../../lib/shop-browse";
import { DUTS } from "../../lib/theme";
import {
  liveCatalogDestinations,
  moreOnDutsCategories,
  presentCategoryLabel,
  type ResolvedStorefrontCategory
} from "../../lib/storefront-categories";
import { StorefrontCategoryCard } from "../../components/StorefrontCategoryCard";
import { openStorefrontCategory } from "../../lib/storefront-nav";
import { rotateStorefrontProducts, storefrontVisitSeed } from "../../lib/storefront-home-rotate";
import type { RootStackParamList } from "../../navigation/types";
import { useShopAreaStore, timezoneAreaHint } from "../../stores/shop-area.store";
import { useCommerceCartStore } from "../../stores/commerce-cart.store";

function ServiceShortcuts({
  mode = "stack",
  cardHeight,
  featureHeight,
  onShop,
  onBigie,
  onRequest,
  onImports,
  onDiaspora
}: {
  mode?: "stack" | "grid" | "feature";
  cardHeight?: number;
  featureHeight?: number;
  onShop: () => void;
  onBigie: () => void;
  onRequest: () => void;
  onImports: () => void;
  onDiaspora: () => void;
}) {
  return (
    <HomeServiceCards
      mode={mode}
      cardHeight={cardHeight}
      featureHeight={featureHeight}
      onShop={onShop}
      onBigie={onBigie}
      onRequest={onRequest}
      onImports={onImports}
      onDiaspora={onDiaspora}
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
  const { width } = useWindowDimensions();
  const split = width >= 1024;
  const ultra = width >= 1760;
  const banner = homeBannerHeight(width);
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

  const shoppingQuery = useQuery({
    queryKey: ["commerce-shopping-access", browse.token],
    queryFn: () => api.commerceShoppingAccess(browse.token!),
    enabled: Boolean(browse.token) && !browse.isGuest
  });
  const shopping = shoppingQuery.data;
  const shoppingClosed = Boolean(shopping && !shopping.available);
  const [confirmingCountry, setConfirmingCountry] = useState(false);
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
    return (p.merchantOfferCount ?? p.offerCount ?? 0) > 1 ? "From " : "";
  }

  const photoCategories = useMemo(() => {
    return liveCatalogDestinations(catalogNames).filter((category) => {
      if (category.state === "COMING_SOON") return false;
      const label = (category.catalogName ?? category.label).toLowerCase();
      return catalogNames.some(
        (name) => name.toLowerCase() === label || name.toLowerCase() === category.label.toLowerCase()
      );
    });
  }, [catalogNames]);
  const diaspora = Boolean(shopping?.identifiedOutside || shopping?.bigiePrimary);
  const previewDiaspora =
    __DEV__ &&
    Platform.OS === "web" &&
    typeof window !== "undefined" &&
    new URLSearchParams(window.location.search).get("preview") === "diaspora";
  const slides = useMemo(() => slidesForAudience(diaspora || previewDiaspora), [diaspora, previewDiaspora]);

  function openPromo(action: HomeSlideAction) {
    if (action === "shop") navigation.navigate("AllCategories");
    else if (action === "bigie") navigation.navigate("BigieChat");
    else if (action === "request") navigation.navigate("BigieProductRequest");
    else if (action === "imports") navigation.navigate("ShopSouthAfrica");
    else if (action === "diaspora") navigation.navigate("BigieProductRequest", { scope: "international" });
    else if (browse.isGuest) navigation.navigate("MainTabs", { screen: "SignIn" });
    else navigation.navigate("HelperApply");
  }

  const products = useMemo(() => {
    const pages = productsQuery.data?.pages ?? [];
    return pages.flatMap((page, i) => rotateStorefrontProducts(page.products, visitSeed, i + 1));
  }, [productsQuery.data?.pages, visitSeed]);
  const availableNow = products.filter(isProductCardPurchasable);
  const moreCatalog = products.filter((p) => !isProductCardPurchasable(p));

  return (
    <View className="flex-1 bg-background" style={{ backgroundColor: "#FFFFFF" }}>
      <StoreHeader categories={catalogNames} showCategories={false} />
      <ScrollView showsVerticalScrollIndicator={false} style={{ backgroundColor: "#FFFFFF" }} contentContainerStyle={{ paddingBottom: 48, backgroundColor: "#FFFFFF" }}>
        <StorePage maxWidth={ultra ? 1560 : undefined}>
          {split ? (
            <View style={{ marginTop: 16, flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
              <View style={{ flex: ultra ? 1.15 : 1.3, minWidth: 0 }}>
                <HomePromoCarousel slides={slides} onAction={openPromo} flush />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <ServiceShortcuts
                  mode="grid"
                  cardHeight={Math.floor((banner - 12) / 2)}
                  onShop={() => navigation.navigate("AllCategories")}
                  onBigie={() => navigation.navigate("BigieChat")}
                  onRequest={() => navigation.navigate("BigieProductRequest")}
                  onImports={() => navigation.navigate("ShopSouthAfrica")}
                  onDiaspora={() => navigation.navigate("BigieProductRequest", { scope: "international" })}
                />
              </View>
              {ultra ? (
                <View style={{ flex: 0.95, minWidth: 0 }}>
                  <ServiceShortcuts
                    mode="feature"
                    featureHeight={banner}
                    onShop={() => navigation.navigate("AllCategories")}
                    onBigie={() => navigation.navigate("BigieChat")}
                    onRequest={() => navigation.navigate("BigieProductRequest")}
                    onImports={() => navigation.navigate("ShopSouthAfrica")}
                    onDiaspora={() => navigation.navigate("BigieProductRequest", { scope: "international" })}
                  />
                </View>
              ) : null}
            </View>
          ) : (
            <>
              <HomePromoCarousel slides={slides} onAction={openPromo} />
              <ServiceShortcuts
                onShop={() => navigation.navigate("AllCategories")}
                onBigie={() => navigation.navigate("BigieChat")}
                onRequest={() => navigation.navigate("BigieProductRequest")}
                onImports={() => navigation.navigate("ShopSouthAfrica")}
                onDiaspora={() => navigation.navigate("BigieProductRequest", { scope: "international" })}
              />
            </>
          )}
          {split && !ultra ? (
            <ServiceShortcuts
              mode="feature"
              onShop={() => navigation.navigate("AllCategories")}
              onBigie={() => navigation.navigate("BigieChat")}
              onRequest={() => navigation.navigate("BigieProductRequest")}
              onImports={() => navigation.navigate("ShopSouthAfrica")}
              onDiaspora={() => navigation.navigate("BigieProductRequest", { scope: "international" })}
            />
          ) : null}
          {shoppingClosed ? (
            <View className="mt-4 gap-3 rounded-3xl border bg-white p-4" style={{ borderColor: DUTS.purple }}>
              <Text className="text-lg font-black text-ink">
                {shopping?.bigiePrimary ? "Bigie is your delivery service" : "Confirm your country"}
              </Text>
              <Text className="text-sm leading-5 text-muted">{shopping?.message}</Text>
              {shopping?.identifiedOutside ? (
                <Text className="text-sm leading-5 text-ink">You can send a Zimbabwe delivery request now. DUTS confirms availability before payment or assignment.</Text>
              ) : null}
              {!shopping?.countryConfirmed ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Shop in Zimbabwe"
                  disabled={confirmingCountry}
                  onPress={() => {
                    if (!browse.token) return;
                    setConfirmingCountry(true);
                    void api
                      .commerceSetBrowsingCountry(browse.token, "ZW")
                      .then(() => shoppingQuery.refetch())
                      .finally(() => setConfirmingCountry(false));
                  }}
                  className="min-h-[48px] items-center justify-center rounded-2xl"
                  style={{ backgroundColor: DUTS.purple, opacity: confirmingCountry ? 0.6 : 1 }}
                >
                  <Text className="text-base font-bold text-white">I am shopping in Zimbabwe</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Open Bigie"
                onPress={() => navigation.navigate("BigieChat")}
                className="min-h-[48px] items-center justify-center rounded-2xl border bg-white"
                style={{ borderColor: DUTS.purple }}
              >
                <Text className="text-base font-bold" style={{ color: DUTS.purple }}>
                  Open Bigie
                </Text>
              </Pressable>
            </View>
          ) : (
            <Text className="mt-4 text-base font-semibold leading-6 text-ink">
              Shop anywhere in Zimbabwe. Get it delivered by a Bigie near you.
            </Text>
          )}
          <View style={split ? { marginTop: 8, flexDirection: "row", alignItems: "flex-start", gap: 20 } : undefined}>
          <View style={split ? { flex: 1, minWidth: 0 } : undefined}>
          <HomeCategoryRow
            categories={photoCategories}
            onPress={(category) => openStorefrontCategory(navigation, category, catalogNames)}
            onViewAll={() => navigation.navigate("AllCategories")}
            singleRow={split}
          />
          </View>

          {!shoppingClosed ? <View style={split ? { flex: 1.05, minWidth: 0 } : undefined}><SectionReveal className="mt-5">
            <View className="mb-2 min-h-[44px] flex-row items-center justify-between">
              <Text className="text-lg font-bold text-ink">Discover products</Text>
              <Pressable
                onPress={() => navigation.navigate("ProductSearch", { q: undefined })}
                accessibilityRole="button"
                accessibilityLabel="View all products"
                className="min-h-[44px] flex-row items-center"
              >
                <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
                  View all
                </Text>
              </Pressable>
            </View>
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
                columns={split ? 2 : undefined}
              />
            )}
          </SectionReveal></View> : null}
          </View>

          {!shoppingClosed && sectionCategories.length > 0 ? (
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
                      <Text className="flex-1 pr-3 text-lg font-bold text-ink">{presentCategoryLabel(cat.name)}</Text>
                      <Pressable
                        onPress={() => navigation.navigate("ProductSearch", { category: cat.name, q: undefined })}
                        accessibilityRole="button"
                        accessibilityLabel={`See all ${presentCategoryLabel(cat.name)}`}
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

          {!shoppingClosed && moreCatalog.length > 0 ? (
            <SectionReveal className="mt-5">
              <Text className="mb-2 text-lg font-bold text-ink">More products</Text>
              <ProductGrid
                products={moreCatalog}
                onPress={openProduct}
                onAdd={addProduct}
                pricePrefix={fromPrefix}
              />
            </SectionReveal>
          ) : null}

          {!shoppingClosed && productsQuery.hasNextPage ? (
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
          <HomeRecruitBanner
            onPress={() =>
              browse.isGuest
                ? navigation.navigate("MainTabs", { screen: "SignIn" })
                : navigation.navigate("HelperApply")
            }
          />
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
              <View
                key={cat.slug}
                style={
                  Platform.OS === "web"
                    ? { width: "30%", minWidth: 96, flexGrow: 1, maxWidth: 160 }
                    : { flexGrow: 1, flexBasis: "30%", minWidth: 0, maxWidth: "32%" }
                }
              >
                <StorefrontCategoryCard category={cat} compact onPress={() => open(cat)} />
              </View>
            ))}
          </View>
          {soon.length > 0 ? (
            <>
              <Text className="mb-3 mt-6 text-lg font-extrabold text-ink">Coming to DUTS</Text>
              <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                {soon.map((cat) => (
                  <View
                    key={cat.slug}
                    style={
                      Platform.OS === "web"
                        ? { width: "30%", minWidth: 96, flexGrow: 1, maxWidth: 160 }
                        : { flexGrow: 1, flexBasis: "30%", minWidth: 0, maxWidth: "32%" }
                    }
                  >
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
