import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { Ionicons } from "@expo/vector-icons";
import { DUTS } from "../lib/theme";
import { BrandLogo } from "./BrandLogo";
import { CountBadge } from "./motion/CountBadge";
import { StoreSearchField } from "./StoreSearchField";
import { STOREFRONT_GUTTER, categoryIcon, storefrontShellStyle, useStorefrontLayout } from "../lib/storefront-ui";
import { headerChipCategories, isSmartBasketEnabled, presentCategoryLabel } from "../lib/storefront-categories";
import { shouldOfferWebAppDownload } from "../lib/native-app";
import { openStorefrontCategory } from "../lib/storefront-nav";
import { api } from "../lib/api";
import { useShopBrowse } from "../lib/shop-browse";
import { useCommerceCartStore } from "../stores/commerce-cart.store";
import { useDesiredBasketStore } from "../stores/desired-basket.store";
import { HOME_PURPLE } from "./home/home-slides";
import type { RootStackParamList } from "../navigation/types";
import type { ReactNode } from "react";

function headerSupportsBlur() {
  if (Platform.OS !== "web") return false;
  const css = (globalThis as { CSS?: { supports?: (property: string, value: string) => boolean } }).CSS;
  return Boolean(css?.supports?.("backdrop-filter", "blur(12px)") || css?.supports?.("-webkit-backdrop-filter", "blur(12px)"));
}

type Props = {
  categories?: string[];
  initialQuery?: string;
  showCategories?: boolean;
  compact?: boolean;
};

export function StoreHeader({ categories = [], initialQuery = "", showCategories = true, compact }: Props) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const browse = useShopBrowse();
  const merchantCount = useCommerceCartStore((s) => s.lines.reduce((n, l) => n + l.quantity, 0));
  const listCount = useDesiredBasketStore((s) => s.lines.reduce((n, l) => n + l.quantity, 0));
  const cartCount = merchantCount + (isSmartBasketEnabled() ? listCount : 0);
  const insets = useSafeAreaInsets();
  const { isDesktopNav, width: viewportWidth } = useStorefrontLayout();
  const blur = headerSupportsBlur();
  const offerDownload = shouldOfferWebAppDownload();
  const inboxQuery = useQuery({
    queryKey: ["notifications-inbox", browse.token],
    queryFn: () => api.listNotifications(browse.token!),
    enabled: Boolean(browse.token) && !browse.isGuest,
    staleTime: 30_000
  });
  const unread = inboxQuery.data?.unreadCount ?? 0;

  function runSearch(value: string) {
    const next = value.trim();
    if (!next) {
      navigation.navigate("MainTabs", { screen: "Search" });
      return;
    }
    navigation.navigate("ProductSearch", { q: next });
  }

  function openAccount() {
    if (browse.isGuest) navigation.navigate("MainTabs", { screen: "SignIn" });
    else navigation.navigate("MainTabs", { screen: "Account" });
  }

  function openCart() {
    navigation.navigate("MainTabs", { screen: "Cart" });
  }

  function openGetApp() {
    navigation.navigate("GetApp");
  }

  function openBigie() {
    navigation.navigate("BigieChat");
  }

  const bigieControl = (
    <Pressable
      onPress={openBigie}
      accessibilityRole="button"
      accessibilityLabel="Ask Bigie"
      className="min-h-[44px] items-center justify-center px-2"
    >
      <Text className="text-sm font-bold" style={{ color: HOME_PURPLE }}>
        Bigie
      </Text>
    </Pressable>
  );

  function openNotifications() {
    navigation.navigate("Notifications");
  }

  const logoControl = (
    <Pressable
      onPress={() => navigation.navigate("MainTabs", { screen: "Home" })}
      accessibilityRole="button"
      accessibilityLabel="DUTS home"
      className="min-h-[44px] flex-row items-center pr-2"
      hitSlop={4}
    >
      <BrandLogo size={isDesktopNav ? 32 : 28} />
      <Text className="ml-2 text-xl font-black text-ink">DUTS</Text>
    </Pressable>
  );

  const getAppControl = offerDownload ? (
    <Pressable
      onPress={openGetApp}
      accessibilityRole="button"
      accessibilityLabel="Get the App"
      className="duts-focus-ring min-h-[44px] items-center justify-center px-1.5"
      hitSlop={4}
    >
      <Text className="text-xs font-extrabold" style={{ color: HOME_PURPLE }} numberOfLines={1}>
        Get the App
      </Text>
    </Pressable>
  ) : null;

  const notificationControl = browse.isGuest ? null : (
    <Pressable
      onPress={openNotifications}
      accessibilityRole="button"
      accessibilityLabel={unread ? `Notifications (${unread} unread)` : "Notifications"}
      className="duts-focus-ring min-h-[44px] min-w-[44px] items-center justify-center px-1.5"
      hitSlop={4}
    >
      <View>
        <Ionicons name="notifications-outline" size={22} color={DUTS.ink} />
        <CountBadge count={unread} />
      </View>
    </Pressable>
  );

  const searchCategories =
    viewportWidth >= 1024
      ? headerChipCategories(categories, true).map((cat) => ({
          label: presentCategoryLabel(cat.label),
          value: cat.catalogName ?? cat.label
        }))
      : [];
  const searchField = (
    <StoreSearchField
      initialQuery={initialQuery}
      onSubmit={runSearch}
      categories={searchCategories}
      onCategorySearch={(query, category) => navigation.navigate("ProductSearch", { q: query || undefined, category })}
    />
  );
  const locationLabel = browse.exact?.label?.trim() || browse.manual?.label || browse.area?.name?.trim() || "Select location";
  const locationControl = (
    <Pressable
      onPress={() => {
        if (browse.isGuest) navigation.navigate("ShopArea");
        else navigation.navigate("ShopLocation");
      }}
      accessibilityRole="button"
      accessibilityLabel={locationLabel === "Select location" ? "Select location" : `Location ${locationLabel}`}
      className="min-h-[44px] flex-row items-center px-1"
      style={{ maxWidth: isDesktopNav ? 180 : Math.min(148, Math.max(108, viewportWidth * 0.36)), flexShrink: 1 }}
    >
      <Ionicons name="location-outline" size={18} color={HOME_PURPLE} />
      <View className="ml-1 min-w-0">
        {isDesktopNav ? (
          <Text numberOfLines={1} className="text-[11px] font-semibold text-muted">
            Deliver to
          </Text>
        ) : null}
        <Text numberOfLines={1} className="text-sm font-bold text-ink">
          {locationLabel}
        </Text>
      </View>
    </Pressable>
  );

  const accountControl = (
    <Pressable
      onPress={openAccount}
      accessibilityRole="button"
      accessibilityLabel={browse.isGuest ? "Sign in" : "Account"}
      className="duts-focus-ring min-h-[44px] min-w-[44px] items-center justify-center px-2"
      hitSlop={4}
    >
      <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
        {browse.isGuest ? "Sign in" : isDesktopNav ? "Account" : ""}
      </Text>
      {browse.isGuest || isDesktopNav ? null : <Ionicons name="person-outline" size={22} color={DUTS.purple} />}
    </Pressable>
  );

  const guestSignIn = browse.isGuest ? (
    <Pressable
      onPress={openAccount}
      accessibilityRole="button"
      accessibilityLabel="Sign in"
      className="duts-focus-ring min-h-[44px] items-center justify-center px-2"
      hitSlop={4}
    >
      <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
        Sign in
      </Text>
    </Pressable>
  ) : null;

  const cartControl = (
    <Pressable
      onPress={openCart}
      accessibilityRole="button"
      accessibilityLabel={cartCount ? `Cart (${cartCount})` : "Cart"}
      className="flex-row items-center"
      hitSlop={8}
    >
      <View>
        <Ionicons name="cart-outline" size={22} color={DUTS.ink} />
        <CountBadge count={cartCount} />
      </View>
      {isDesktopNav ? (
        <Text className="ml-2 text-sm font-bold text-ink">Cart{cartCount ? ` (${cartCount})` : ""}</Text>
      ) : null}
    </Pressable>
  );

  const chips = headerChipCategories(categories, isDesktopNav);

  const categoryRow =
    showCategories && (chips.length > 0 || categories.length > 0) ? (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className={`duts-chip-row ${isDesktopNav ? "mt-3" : "mt-2"}`}
        style={{ marginHorizontal: -STOREFRONT_GUTTER, zIndex: 0, flexGrow: 0, flexShrink: 0, height: 44 }}
        contentContainerStyle={{
          alignItems: "center",
          flexDirection: "row",
          gap: 8,
          height: 44,
          paddingLeft: STOREFRONT_GUTTER,
          paddingRight: STOREFRONT_GUTTER + 20
        }}
      >
        {chips.map((cat) => (
          <Pressable
            key={cat.slug}
            onPress={() => openStorefrontCategory(navigation, cat, categories)}
            accessibilityRole="button"
            accessibilityLabel={`Category ${cat.label}`}
            className="duts-chip flex-row items-center rounded-full border border-border bg-card px-3"
            style={({ pressed }) => ({
              height: 36,
              flexShrink: 0,
              transform: [{ scale: pressed ? 0.97 : 1 }],
              backgroundColor: pressed ? DUTS.surface : DUTS.card
            })}
          >
            <Ionicons name={categoryIcon(cat.label)} size={16} color={DUTS.purple} />
            <Text className="ml-1.5 text-sm font-semibold text-ink">{cat.label}</Text>
          </Pressable>
        ))}
        <Pressable
          onPress={() => navigation.navigate("AllCategories")}
          accessibilityRole="button"
          accessibilityLabel="All categories"
          className="duts-chip flex-row items-center rounded-full border border-border bg-card px-3"
          style={({ pressed }) => ({
            height: 36,
            flexShrink: 0,
            transform: [{ scale: pressed ? 0.97 : 1 }],
            backgroundColor: pressed ? DUTS.surface : DUTS.card
          })}
        >
          <Ionicons name="grid-outline" size={16} color={DUTS.purple} />
          <Text className="ml-1.5 text-sm font-semibold text-ink">All categories</Text>
        </Pressable>
      </ScrollView>
    ) : null;

  return (
    <View
      className="duts-store-header border-b border-border bg-background"
      style={[
        {
          paddingTop: Math.max(insets.top, 8),
          zIndex: 40,
          backgroundColor: DUTS.background,
          overflow: "visible"
        },
        Platform.OS === "web"
          ? ({
              position: "sticky",
              top: 0,
              backgroundColor: blur ? "rgba(255,255,255,0.85)" : DUTS.background,
              backdropFilter: blur ? "blur(12px)" : "none",
              transitionProperty: "background-color, border-color",
              transitionDuration: "0s"
            } as object)
          : undefined
      ]}
    >
      <View
        className={`w-full self-center ${isDesktopNav ? "py-3" : Platform.OS === "web" ? "py-2" : "py-1"}`}
        style={[storefrontShellStyle, Platform.OS === "web" ? null : { paddingTop: isDesktopNav ? 12 : 4, paddingBottom: isDesktopNav ? 12 : 4 }]}
      >
        {isDesktopNav ? (
          <>
            <View className="flex-row items-center gap-4">
              {logoControl}
              <View className="min-w-0 flex-1">{searchField}</View>
              {locationControl}
              {browse.isGuest ? null : (
                <Pressable
                  onPress={() => navigation.navigate("MainTabs", { screen: "Orders" })}
                  accessibilityRole="button"
                  accessibilityLabel="Orders"
                  className="min-h-[44px] items-center justify-center px-2"
                >
                  <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
                    Orders
                  </Text>
                </Pressable>
              )}
              {getAppControl}
              {notificationControl}
              {guestSignIn}
              {browse.isGuest ? null : accountControl}
              {cartControl}
            </View>
            {compact ? null : (
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={{ marginTop: 8, flexGrow: 0, width: "100%" }}
                contentContainerStyle={{ alignItems: "center", gap: 4, paddingRight: 12 }}
              >
                <Pressable accessibilityRole="button" accessibilityLabel="Home" onPress={() => navigation.navigate("MainTabs", { screen: "Home" })} className="min-h-[44px] justify-center px-2">
                  <Text className="text-sm font-bold text-ink">Home</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Shop" onPress={() => navigation.navigate("AllCategories")} className="min-h-[44px] justify-center px-2">
                  <Text className="text-sm font-bold text-ink">Shop</Text>
                </Pressable>
                {bigieControl}
                <Pressable accessibilityRole="button" accessibilityLabel="Request It" onPress={() => navigation.navigate("BigieProductRequest")} className="min-h-[44px] justify-center px-2">
                  <Text className="text-sm font-bold text-ink">Request It</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Shop in South Africa" onPress={() => navigation.navigate("ShopSouthAfrica")} className="min-h-[44px] justify-center px-2">
                  <Text className="text-sm font-bold text-ink">Shop in South Africa</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Diaspora" onPress={() => navigation.navigate("BigieProductRequest", { scope: "international" })} className="min-h-[44px] justify-center px-2">
                  <Text className="text-sm font-bold text-ink">Diaspora</Text>
                </Pressable>
              </ScrollView>
            )}
            {compact ? null : categoryRow}
          </>
        ) : (
          <>
            {Platform.OS === "web" ? (
              <>
                <View className="flex-row items-center justify-between">
                  {logoControl}
                  {getAppControl}
                </View>
                <View className="mt-1 flex-row items-center justify-between">
                  {locationControl}
                  <View className="flex-row items-center">
                    {cartControl}
                    {notificationControl}
                    {guestSignIn}
                  </View>
                </View>
              </>
            ) : (
              <View className="flex-row items-center justify-between">
                {logoControl}
                <View className="min-w-0 flex-1 flex-row items-center justify-end">
                  {locationControl}
                  <View className="flex-row items-center">
                    {cartControl}
                    {notificationControl}
                    {guestSignIn}
                  </View>
                </View>
              </View>
            )}
            <View className={Platform.OS === "web" ? "mt-2" : "mt-1"}>{searchField}</View>
            {compact ? null : categoryRow}
          </>
        )}
      </View>
    </View>
  );
}

export function StorePage({ children, maxWidth }: { children: ReactNode; maxWidth?: number }) {
  return (
    <View
      className="w-full self-center"
      style={[storefrontShellStyle, maxWidth ? { maxWidth } : null, Platform.OS === "web" ? { flex: 1 } : null]}
    >
      {children}
    </View>
  );
}
