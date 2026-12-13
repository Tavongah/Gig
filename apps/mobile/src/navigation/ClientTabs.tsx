import { createBottomTabNavigator, type BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { Platform, Text, View } from "react-native";
import { WebCustomerTabBar, webCustomerTabBarHeight } from "./CustomerNavBar";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ShopHomeScreen, ShopSearchTabScreen } from "../screens/commerce/ShopHomeScreen";
import { CommerceOrdersScreen } from "../screens/commerce/CommerceOrdersScreen";
import { CartScreen } from "../screens/commerce/CartScreen";
import { AccountStack } from "./AccountStack";
import type { ClientTabParamList } from "./types";
import { useAuthorizedDeliveryBridge } from "../hooks/useAuthorizedDeliveryBridge";
import { DUTS } from "../lib/theme";
import { CountBadge } from "../components/motion/CountBadge";
import { useCommerceCartStore } from "../stores/commerce-cart.store";
import { useDesiredBasketStore } from "../stores/desired-basket.store";
import { isSmartBasketEnabled } from "../lib/storefront-categories";
import { useStorefrontLayout } from "../lib/storefront-ui";

const Tab = createBottomTabNavigator<ClientTabParamList>();

const TAB_CONFIG: Record<
  keyof ClientTabParamList,
  { label: string; icon: keyof typeof Ionicons.glyphMap; iconFocused: keyof typeof Ionicons.glyphMap }
> = {
  Home: { label: "Home", icon: "home-outline", iconFocused: "home" },
  Search: { label: "Search", icon: "search-outline", iconFocused: "search" },
  Orders: { label: "Orders", icon: "receipt-outline", iconFocused: "receipt" },
  Cart: { label: "Cart", icon: "cart-outline", iconFocused: "cart" },
  Account: { label: "Account", icon: "person-outline", iconFocused: "person" }
};

function TabIcon({
  routeName,
  focused,
  badge
}: {
  routeName: keyof ClientTabParamList;
  focused: boolean;
  badge?: number;
}) {
  const config = TAB_CONFIG[routeName];
  const color = focused ? DUTS.purple : DUTS.navInactive;

  return (
    <View
      accessibilityRole="button"
      accessibilityLabel={badge ? `${config.label}, ${badge} items` : config.label}
      accessibilityState={{ selected: focused }}
      className="min-h-[44px] min-w-[64px] items-center justify-center gap-0.5"
    >
      <View>
        <Ionicons name={focused ? config.iconFocused : config.icon} size={22} color={color} />
        <CountBadge count={badge ?? 0} />
      </View>
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={0.85}
        allowFontScaling={false}
        style={{ color, fontSize: 10, fontWeight: "700", textAlign: "center", width: "100%" }}
      >
        {config.label}
      </Text>
    </View>
  );
}

export function ClientTabs() {
  useAuthorizedDeliveryBridge();
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, 8);
  const merchantCount = useCommerceCartStore((s) =>
    s.lines.reduce((n, l) => n + l.quantity, 0)
  );
  const listCount = useDesiredBasketStore((s) => s.lines.reduce((n, l) => n + l.quantity, 0));
  const cartCount = merchantCount + (isSmartBasketEnabled() ? listCount : 0);
  const { isDesktopNav } = useStorefrontLayout();

  return (
    <Tab.Navigator
      {...(Platform.OS === "web"
        ? { tabBar: (props: BottomTabBarProps) => <WebCustomerTabBar {...props} /> }
        : {})}
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: isDesktopNav
          ? { display: "none", height: 0, overflow: "hidden" as const }
          : Platform.OS === "web"
            ? {
                backgroundColor: DUTS.card,
                borderTopWidth: 0,
                height: webCustomerTabBarHeight(insets.bottom, false),
                paddingBottom: 0,
                paddingTop: 0
              }
            : {
                backgroundColor: DUTS.card,
                borderTopColor: DUTS.border,
                height: 58 + bottomPad,
                paddingBottom: bottomPad,
                paddingTop: 6
              },
        tabBarShowLabel: false,
        tabBarItemStyle: {
          flex: 1,
          alignItems: "center",
          justifyContent: "center"
        },
        tabBarIcon: ({ focused }) => (
          <TabIcon
            routeName={route.name as keyof ClientTabParamList}
            focused={focused}
            badge={route.name === "Cart" ? cartCount : undefined}
          />
        )
      })}
    >
      <Tab.Screen name="Home" component={ShopHomeScreen} options={{ title: "Home" }} />
      <Tab.Screen name="Search" component={ShopSearchTabScreen} options={{ title: "Search" }} />
      <Tab.Screen name="Orders" component={CommerceOrdersScreen} options={{ title: "Orders" }} />
      <Tab.Screen name="Cart" component={CartScreen} options={{ title: "Cart" }} />
      <Tab.Screen name="Account" component={AccountStack} options={{ title: "Account" }} />
    </Tab.Navigator>
  );
}
