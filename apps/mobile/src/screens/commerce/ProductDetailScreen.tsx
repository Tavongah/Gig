import { useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { api } from "../../lib/api";
import { logDutsFlow } from "../../lib/flow-log";
import { useShopBrowse } from "../../lib/shop-browse";
import { DUTS } from "../../lib/theme";
import { productCardMeta } from "../../lib/storefront-ui";
import { alcoholPurchaseAllowed, isSmartBasketEnabled } from "../../lib/storefront-categories";
import { addStorefrontProduct, tryAddOfferToCart } from "../../lib/storefront-cart";
import { useCommerceCartStore } from "../../stores/commerce-cart.store";
import { storefrontVisitSeed } from "../../lib/storefront-home-rotate";
import { pickMoreLikeThis, relatedSearchQuery } from "../../lib/storefront-related";
import { ListingGallery } from "../../components/ListingGallery";
import { ContentSafetySheet } from "../../components/ContentSafetySheet";
import { ProductRail } from "../../components/ProductGrid";
import type { ProductCardData } from "../../components/ProductCard";
import { StoreHeader, StorePage } from "../../components/StoreHeader";
import { CustomerShoppingNav } from "../../navigation/CustomerNavBar";
import type { RootStackParamList } from "../../navigation/types";
import { useDesiredBasketStore } from "../../stores/desired-basket.store";

type Props = NativeStackScreenProps<RootStackParamList, "ProductDetail">;

export function ProductDetailScreen({ route, navigation }: Props) {
  const browse = useShopBrowse();
  const addToShoppingListStore = useDesiredBasketStore((s) => s.addItem);
  const smartBasket = isSmartBasketEnabled();
  const [addedKey, setAddedKey] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const pendingRef = useRef<string | null>(null);
  const [selectedFlavorId, setSelectedFlavorId] = useState<string | null>(null);
  const [selectedVariationId, setSelectedVariationId] = useState<string | null>(null);
  const [selectedColor, setSelectedColor] = useState<string | null>(null);
  const [optionError, setOptionError] = useState("");
  const [qty, setQty] = useState(1);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const webColumns = width >= 768;

  const detailQuery = useQuery({
    queryKey: [
      "commerce-detail",
      ...browse.queryKey,
      route.params.catalogProductId,
      route.params.productId
    ],
    queryFn: () =>
      api.commerceProductDetail(
        {
          ...(browse.geo ?? {}),
          catalogProductId: route.params.catalogProductId,
          productId: route.params.productId
        },
        browse.token
      ),
    enabled: Boolean(route.params.catalogProductId || route.params.productId)
  });
  const pilotOfferId = route.params.sellerOfferId;
  const pilotQuery = useQuery({
    queryKey: ["pilot-offer", pilotOfferId],
    queryFn: () => api.commercePilotOffer(pilotOfferId!, browse.token),
    enabled: Boolean(pilotOfferId)
  });
  const pilot = pilotQuery.data?.offer;

  const product = detailQuery.data?.product;
  const variations = product?.variations ?? [];
  const selectedVariation = variations.find((row) => row.id === selectedVariationId) ?? null;
  useEffect(() => {
    setSelectedVariationId(null);
    setSelectedColor(null);
    setOptionError("");
  }, [product?.productId]);
  const offers = detailQuery.data?.offers ?? [];
  const flavors = product?.flavors ?? [];
  const alcoholOk = alcoholPurchaseAllowed(product?.category);
  const purchasable = Boolean(detailQuery.data?.purchasable && offers.length && alcoholOk);
  const fromPriceCents = detailQuery.data?.fromPriceCents ?? null;
  const heroImage = product?.imageUrl || pilot?.imageUrl || null;
  const meta = product ? productCardMeta(product.name, product.brand, product.sizeLabel) : "";
  const visitSeed = useMemo(() => storefrontVisitSeed(), []);
  const relatedQ = product ? relatedSearchQuery(product) : "";
  const relatedQuery = useQuery({
    queryKey: [
      "commerce-related",
      ...browse.queryKey,
      product?.catalogProductId,
      product?.category,
      relatedQ
    ],
    queryFn: async () => {
      const base = {
        ...(browse.geo ?? {}),
        category: product?.category ?? undefined,
        limit: 24,
        offset: 0
      };
      const first = await api.commerceNearbyProducts(
        { ...base, q: relatedQ || undefined },
        browse.token
      );
      let products = first.products.filter((p) => p.productId !== product?.productId);
      if (
        relatedQ &&
        products.filter((p) => p.catalogProductId !== product?.catalogProductId && p.productId !== product?.productId).length < 3
      ) {
        const second = await api.commerceNearbyProducts(base, browse.token);
        const seen = new Set(products.map((p) => p.productId ?? p.catalogProductId ?? p.name));
        for (const row of second.products) {
          if (row.productId && row.productId === product?.productId) continue;
          const key = row.productId ?? row.catalogProductId ?? row.name;
          if (seen.has(key)) continue;
          seen.add(key);
          products = [...products, row];
        }
      }
      return products;
    },
    enabled: browse.ready && Boolean(product && (product.category || relatedQ))
  });
  const moreLikeThis = useMemo(
    () =>
      product
        ? pickMoreLikeThis({
            seed: product,
            candidates: relatedQuery.data ?? [],
            visitSeed,
            limit: 10
          })
        : [],
    [product, relatedQuery.data, visitSeed]
  );

  function openRelated(p: ProductCardData) {
    navigation.navigate("ProductDetail", {
      catalogProductId: p.catalogProductId ?? undefined,
      productId: p.productId ?? undefined
    });
  }

  function addRelated(p: ProductCardData) {
    addStorefrontProduct({ product: p, geo: browse.geo, token: browse.token, isGuest: browse.isGuest });
  }

  function relatedPricePrefix(p: ProductCardData) {
    return isSmartBasketEnabled() || (p.merchantOfferCount ?? 0) > 1 ? "From " : "";
  }

  function markAdded(key: string) {
    setAddedKey(key);
    setTimeout(() => setAddedKey((cur) => (cur === key ? null : cur)), 1200);
  }

  function selectedFlavor() {
    if (!flavors.length) {
      return { flavorOptionId: null as string | null, flavorName: null as string | null, flavorPreference: null as "ANY" | "SPECIFIC" | null };
    }
    const flavor = selectedFlavorId ? flavors.find((f) => f.id === selectedFlavorId) : null;
    if (flavor) {
      return { flavorOptionId: flavor.id, flavorName: flavor.name, flavorPreference: "SPECIFIC" as const };
    }
    return { flavorOptionId: null as string | null, flavorName: null as string | null, flavorPreference: "ANY" as const };
  }

  function addToShoppingList() {
    if (!product?.catalogProductId || !alcoholOk) return;
    if (browse.isGuest) logDutsFlow("GUEST_ADD_TO_CART");
    markAdded("list");
    const flavor = selectedFlavor();
    addToShoppingListStore({
      catalogProductId: product.catalogProductId,
      name: product.name,
      imageUrl: product.imageUrl,
      sizeLabel: product.sizeLabel,
      fromPriceCents,
      flavorOptionId: flavor.flavorOptionId,
      flavorName: flavor.flavorName,
      flavorPreference: flavor.flavorPreference
    });
  }

  function addPilotOffer() {
    if (!pilot?.available) return;
    if (browse.isGuest) logDutsFlow("GUEST_ADD_TO_CART");
    const added = useCommerceCartStore.getState().addSellerPilot({
      productId: pilot.catalogProductId,
      catalogProductId: pilot.catalogProductId,
      name: pilot.productName,
      imageUrl: pilot.imageUrl,
      sizeLabel: pilot.sizeLabel,
      unitPriceCents: pilot.unitPriceCents,
      merchantId: pilot.offerId,
      merchantName: "",
      sellerOfferId: pilot.offerId,
      sellableQuantity: pilot.sellableQuantity,
      quantity: 1
    });
    if (added) markAdded(pilot.offerId);
  }

  function addFromOffer(offer: (typeof offers)[number]) {
    if (!product) return Promise.resolve(false);
    if (!alcoholPurchaseAllowed(product.category)) return Promise.resolve(false);
    if (variations.length && (!selectedVariation || !selectedVariation.available)) {
      setOptionError("Choose a color or size.");
      return Promise.resolve(false);
    }
    if (browse.isGuest) logDutsFlow("GUEST_ADD_TO_CART");
    const flavor = selectedFlavor();
    return tryAddOfferToCart(
      {
        productId: offer.productId,
        catalogProductId: product.catalogProductId,
        name: product.name,
        imageUrl: selectedVariation?.imageUrl || product.imageUrl,
        sizeLabel: product.sizeLabel,
        unitPriceCents: selectedVariation?.priceCents ?? offer.priceCents,
        merchantId: offer.merchantId,
        merchantName: offer.merchantName,
        quantity: qty,
        flavorOptionId: flavor.flavorOptionId,
        flavorName: flavor.flavorName,
        flavorPreference: flavor.flavorPreference,
        variationId: selectedVariation?.id ?? null,
        variationLabel: selectedVariation?.label ?? null,
        deliveryEstimateLabel: product.deliveryEstimateLabel ?? null
      },
      browse.geo,
      browse.token
    ).then((ok) => {
      if (ok) markAdded(offer.productId);
      return ok;
    });
  }

  function pressOffer(offer: (typeof offers)[number]) {
    if (pendingRef.current) return;
    pendingRef.current = offer.productId;
    setPendingId(offer.productId);
    void addFromOffer(offer).finally(() => {
      if (pendingRef.current === offer.productId) pendingRef.current = null;
      setPendingId((current) => (current === offer.productId ? null : current));
    });
  }

  function buyNow(offer: (typeof offers)[number]) {
    if (pendingRef.current) return;
    pendingRef.current = offer.productId;
    setPendingId(offer.productId);
    void addFromOffer(offer)
      .then((ok) => {
        if (!ok) return;
        if (browse.isGuest) {
          navigation.navigate("MainTabs", { screen: "Cart" });
          return;
        }
        if (!browse.hasDeliveryPlace) {
          navigation.navigate("ShopLocation", { next: "checkout" });
          return;
        }
        navigation.navigate("CommerceCheckout");
      })
      .finally(() => {
        if (pendingRef.current === offer.productId) pendingRef.current = null;
        setPendingId((current) => (current === offer.productId ? null : current));
      });
  }


  const listingScoped = Boolean(route.params.productId || detailQuery.data?.listingScoped);
  const primaryOffer = listingScoped || offers.length === 1 ? offers[0] ?? null : null;
  const priceCents =
    selectedVariation?.priceCents ?? product?.priceCents ?? (purchasable ? fromPriceCents : null);
  const stockLabel = !product?.productId
    ? null
    : selectedVariation
      ? selectedVariation.available
        ? selectedVariation.quantity != null
          ? `${selectedVariation.quantity} in stock`
          : "In stock"
        : "Unavailable"
    : product.available === false || product.quantityApprox === 0
      ? "Out of stock"
      : typeof product.quantityApprox === "number"
        ? `${product.quantityApprox} in stock`
        : "In stock";
  const similar = (detailQuery.data?.similarProducts ?? []).filter((row) => row.productId !== product?.productId);
  const relatedFromApi = detailQuery.data?.relatedProducts ?? [];
  const related = (relatedFromApi.length ? relatedFromApi : moreLikeThis).filter(
    (row) => row.productId !== product?.productId && !similar.some((item) => item.productId && item.productId === row.productId)
  );
  const columns = webColumns;

  const galleryImages = selectedVariation?.imageUrl
    ? [{ url: selectedVariation.imageUrl, isPrimary: true }, ...(product?.images ?? [])]
    : product?.images?.length
      ? product.images
      : heroImage
        ? [{ url: heroImage, isPrimary: true }]
        : [];
  const gallery = detailQuery.isLoading || pilotQuery.isLoading ? (
    <View className="items-center justify-center rounded-2xl border border-border bg-card" style={{ aspectRatio: 1 }}>
      <ActivityIndicator color={DUTS.purple} />
    </View>
  ) : (
    <ListingGallery images={galleryImages} name={product?.name ?? pilot?.productName ?? "Product"} />
  );

  const colors = [...new Set(variations.map((row) => row.color).filter((value): value is string => Boolean(value)))];
  const sizes = [
    ...new Set(
      variations
        .filter((row) => !colors.length || row.color === selectedColor)
        .map((row) => row.size)
        .filter((value): value is string => Boolean(value))
    )
  ];
  function chooseVariation(color: string | null, size: string | null) {
    setSelectedColor(color);
    const match = variations.find(
      (row) => (row.color ?? null) === color && (row.size ?? null) === size && row.available
    );
    setSelectedVariationId(match?.id ?? null);
    setOptionError("");
  }
  function variationChip(label: string, on: boolean, disabled: boolean, onPress: () => void) {
    return (
      <Pressable
        key={label}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected: on, disabled }}
        className="min-h-[36px] items-center justify-center rounded-full border px-3"
        style={{
          borderColor: on ? DUTS.purple : DUTS.border,
          backgroundColor: on ? DUTS.purple : "#FFFFFF",
          opacity: disabled ? 0.4 : 1
        }}
      >
        <Text className="text-sm font-bold" style={{ color: on ? "#FFFFFF" : DUTS.ink }}>
          {label}
        </Text>
      </Pressable>
    );
  }
  const variationPicker = variations.length ? (
    <View className="gap-2">
      {colors.length ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-ink">Color</Text>
          <View className="flex-row flex-wrap gap-2">
            {colors.map((color) => {
              const open = variations.some((row) => row.color === color && row.available);
              const on = selectedColor === color;
              return variationChip(color, on, !open, () => {
                const options = variations.filter((row) => row.color === color && row.available);
                const onlySize = options.length === 1 ? options[0]?.size ?? null : null;
                chooseVariation(color, onlySize);
              });
            })}
          </View>
        </View>
      ) : null}
      {sizes.length ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-ink">Size</Text>
          <View className="flex-row flex-wrap gap-2">
            {sizes.map((size) => {
              const color = colors.length ? selectedColor : null;
              const row = variations.find((item) => (item.color ?? null) === color && item.size === size);
              const on = selectedVariation?.size === size && (!colors.length || selectedVariation?.color === color);
              return variationChip(size, on, !row?.available, () => chooseVariation(color, size));
            })}
          </View>
        </View>
      ) : null}
    </View>
  ) : null;

  const flavorPicker = flavors.length ? (
    <View className="gap-2">
      <Text className="text-sm font-bold text-ink">Flavor (optional)</Text>
      <View className="flex-row flex-wrap gap-2">
        <Pressable
          onPress={() => setSelectedFlavorId(null)}
          accessibilityRole="button"
          accessibilityLabel="Any flavor"
          className="min-h-[36px] items-center justify-center rounded-full border px-3"
          style={{
            borderColor: selectedFlavorId == null ? DUTS.purple : DUTS.border,
            backgroundColor: selectedFlavorId == null ? DUTS.purple : "#FFFFFF"
          }}
        >
          <Text className="text-sm font-bold" style={{ color: selectedFlavorId == null ? "#FFFFFF" : DUTS.ink }}>
            Any flavor
          </Text>
        </Pressable>
        {flavors.map((flavor) => {
          const on = selectedFlavorId === flavor.id;
          return (
            <Pressable
              key={flavor.id}
              onPress={() => setSelectedFlavorId(flavor.id)}
              accessibilityRole="button"
              accessibilityLabel={flavor.name}
              className="min-h-[36px] items-center justify-center rounded-full border px-3"
              style={{ borderColor: on ? DUTS.purple : DUTS.border, backgroundColor: on ? DUTS.purple : "#FFFFFF" }}
            >
              <Text className="text-sm font-bold" style={{ color: on ? "#FFFFFF" : DUTS.ink }}>
                {flavor.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  ) : null;

  const purchase = pilot ? (
    <View className="gap-2">
      <Text className="text-xl font-black leading-6 text-ink">{pilot.productName}</Text>
      {pilot.sizeLabel ? <Text className="text-sm text-muted">{pilot.sizeLabel}</Text> : null}
      <Text className="text-xl font-black text-ink">${(pilot.unitPriceCents / 100).toFixed(2)}</Text>
      <Text className="text-sm font-semibold text-ink">{pilot.available ? "In stock" : "Out of stock"}</Text>
      {pilot.available ? (
        <Pressable
          onPress={addPilotOffer}
          accessibilityRole="button"
          accessibilityLabel={`Add ${pilot.productName}`}
          className="mt-1 h-11 items-center justify-center rounded-full px-4"
          style={({ pressed }) => ({ backgroundColor: DUTS.purple, opacity: pressed ? 0.9 : 1 })}
        >
          <Text className="font-extrabold text-white">{addedKey === pilot.offerId ? "Added ✓" : "ADD TO CART"}</Text>
        </Pressable>
      ) : null}
    </View>
  ) : product ? (
    <View className="gap-2">
      <Text className="text-xl font-black leading-6 text-ink">{product.name}</Text>
      {meta ? <Text className="text-sm text-muted">{meta}</Text> : null}
      {priceCents != null ? (
        <Text className="text-xl font-black text-ink">${(priceCents / 100).toFixed(2)}</Text>
      ) : (
        <Text className="text-sm font-semibold text-muted">Price coming soon</Text>
      )}
      {product.merchantId && product.merchantName ? (
        <Pressable
          onPress={() => navigation.navigate("ShopDetail", { merchantId: product.merchantId! })}
          accessibilityRole="button"
          accessibilityLabel={product.merchantName}
        >
          <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
            {product.merchantName}
          </Text>
        </Pressable>
      ) : null}
      {stockLabel ? <Text className="text-sm font-semibold text-ink">{stockLabel}</Text> : null}
      {product.category && !alcoholOk ? (
        <Text className="text-sm text-muted">Alcohol ordering is coming at launch.</Text>
      ) : purchasable && smartBasket ? (
        <Text className="text-sm font-semibold text-ink">Available nearby</Text>
      ) : purchasable ? (
        <Text className="text-sm font-semibold text-ink">Available to order</Text>
      ) : smartBasket && product.catalogProductId ? null : (
        <Text className="text-sm text-muted">Not available to order yet.</Text>
      )}
      {product.deliveryEstimateLabel ? (
        <Text className="text-sm text-muted">Estimated delivery · {product.deliveryEstimateLabel}</Text>
      ) : null}
      {variationPicker}
      {optionError ? <Text className="text-sm font-semibold text-ink">{optionError}</Text> : null}
      {flavorPicker}
      {!listingScoped && offers.length > 1 ? (
        <View className="gap-2">
          {offers.map((offer) => (
            <Pressable
              key={offer.productId}
              onPress={() =>
                navigation.navigate("ProductDetail", {
                  catalogProductId: product.catalogProductId ?? undefined,
                  productId: offer.productId
                })
              }
              accessibilityRole="button"
              accessibilityLabel={`${offer.merchantName}, $${(offer.priceCents / 100).toFixed(2)}`}
              className="flex-row items-center justify-between rounded-xl border border-border bg-card px-3 py-2"
            >
              <Text className="text-sm font-bold text-ink">{offer.merchantName}</Text>
              <Text className="text-sm font-extrabold text-ink">${(offer.priceCents / 100).toFixed(2)}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {primaryOffer ? (
        <View className="flex-row items-center gap-2">
          <Text className="text-sm font-bold text-ink">Qty</Text>
          <Pressable
            onPress={() => setQty((current) => Math.max(1, current - 1))}
            accessibilityRole="button"
            accessibilityLabel="Decrease quantity"
            className="h-9 w-9 items-center justify-center rounded-full border border-border"
          >
            <Text className="text-base font-bold text-ink">−</Text>
          </Pressable>
          <Text className="min-w-[20px] text-center text-sm font-extrabold text-ink">{qty}</Text>
          <Pressable
            onPress={() => setQty((current) => Math.min(99, current + 1))}
            accessibilityRole="button"
            accessibilityLabel="Increase quantity"
            className="h-9 w-9 items-center justify-center rounded-full border border-border"
          >
            <Text className="text-base font-bold text-ink">+</Text>
          </Pressable>
        </View>
      ) : null}
      {smartBasket && product.catalogProductId && alcoholOk ? (
        <Pressable
          onPress={addToShoppingList}
          accessibilityRole="button"
          accessibilityLabel={`Add ${product.name} to shopping list`}
          className="h-11 items-center justify-center rounded-full px-4"
          style={({ pressed }) => ({ backgroundColor: DUTS.purple, opacity: pressed ? 0.9 : 1 })}
        >
          <Text className="font-extrabold text-white">{addedKey === "list" ? "Added ✓" : "ADD"}</Text>
        </Pressable>
      ) : null}
      {primaryOffer ? (
        <View className="flex-row gap-2">
          <Pressable
            onPress={() => pressOffer(primaryOffer)}
            disabled={pendingId != null}
            accessibilityRole="button"
            accessibilityLabel={`Add ${product.name} from ${primaryOffer.merchantName}`}
            className="h-11 flex-1 items-center justify-center rounded-full px-3"
            style={{ backgroundColor: DUTS.purple, opacity: pendingId != null && pendingId !== primaryOffer.productId ? 0.55 : 1 }}
          >
            <Text className="font-extrabold text-white">
              {pendingId === primaryOffer.productId && addedKey !== primaryOffer.productId
                ? "Adding…"
                : addedKey === primaryOffer.productId
                  ? "Added ✓"
                  : "ADD TO CART"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => buyNow(primaryOffer)}
            disabled={pendingId != null}
            accessibilityRole="button"
            accessibilityLabel={`Buy ${product.name} now`}
            className="h-11 flex-1 items-center justify-center rounded-full border px-3"
            style={{ borderColor: DUTS.purple, opacity: pendingId != null ? 0.55 : 1 }}
          >
            <Text className="font-extrabold" style={{ color: DUTS.purple }}>
              Buy Now
            </Text>
          </Pressable>
        </View>
      ) : null}
      {product.description ? <Text className="text-sm leading-5 text-label">{product.description}</Text> : null}
      {product.productId ? (
        <ContentSafetySheet
          token={browse.token ?? null}
          signedIn={!browse.isGuest}
          onSignIn={() => navigation.navigate("MainTabs", { screen: "SignIn" })}
          targets={[{ type: "LISTING", id: product.productId, label: "Report this listing" }]}
        />
      ) : null}
    </View>
  ) : detailQuery.isError ? (
    <Text className="text-base text-muted">This product is not available.</Text>
  ) : null;

  function rail(title: string, rows: ProductCardData[], loading: boolean) {
    if (!rows.length && !loading) return null;
    return (
      <View className="mt-4">
        <Text className="mb-2 text-base font-extrabold text-ink">{title}</Text>
        <ProductRail
          products={rows}
          loading={loading && rows.length === 0}
          onPress={openRelated}
          onAdd={addRelated}
          pricePrefix={relatedPricePrefix}
        />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      <StoreHeader compact showCategories={false} />
      <ScrollView contentContainerStyle={{ paddingBottom: 24 + insets.bottom }}>
        <StorePage>
          <View className={columns ? "mt-3 flex-row items-start gap-4" : "mt-3 gap-3"}>
            <View style={columns ? { width: "42%" } : undefined}>{gallery}</View>
            <View style={columns ? { flex: 1 } : undefined}>{purchase}</View>
          </View>
          {rail("Similar Products", similar, false)}
          {rail("Related Products", related, relatedQuery.isLoading && related.length === 0)}
        </StorePage>
      </ScrollView>
      <CustomerShoppingNav />
    </View>
  );
}
