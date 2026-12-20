import { Platform, Pressable, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { BottomTabBarProps } from "@react-navigation/bottom-tabs";
import { useNavigation, useRoute } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { HOME_PURPLE } from "../components/home/home-slides";
import { useStorefrontLayout } from "../lib/storefront-ui";
import { DUTS } from "../lib/theme";
import { useSessionStore } from "../stores/session.store";
import type { RootStackParamList } from "./types";

const SHOPPING_ROUTES = new Set([
  "ProductSearch",
  "ProductDetail",
  "ShopDetail",
  "MarketplaceCategory",
  "AllCategories",
  "GetApp"
]);

type NavItem = {
  key: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  iconFocused: keyof typeof Ionicons.glyphMap;
  badge?: number;
};

if (Platform.OS === "web" && typeof document !== "undefined") {
  const meta = document.querySelector('meta[name="viewport"]');
  const content = meta?.getAttribute("content") ?? "";
  if (meta && content && !content.includes("viewport-fit")) {
    meta.setAttribute("content", `${content}, viewport-fit=cover`);
  }
}

export function CustomerNavBar({
  items,
  activeKey,
  onPress
}: {
  items: NavItem[];
  activeKey: string | null;
  onPress: (key: string) => void;
}) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const bottom = Math.max(insets.bottom, 8);
  const tabWidth = width / Math.max(items.length, 1);

  return (
    <View
      accessibilityRole="tablist"
      style={{
        width,
        alignSelf: "stretch",
        flexDirection: "row",
        alignItems: "flex-end",
        backgroundColor: DUTS.card,
        borderTopWidth: 1,
        borderTopColor: DUTS.border,
        paddingBottom: bottom,
        paddingTop: 6
      }}
    >
      {items.map((item) => {
        const focused = item.key === activeKey;
        const bigie = item.key === "Bigie";
        const color = bigie ? HOME_PURPLE : focused ? DUTS.purple : DUTS.navInactive;
        return (
          <Pressable
            key={item.key}
            accessibilityRole="tab"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: focused }}
            aria-selected={focused}
            onPress={() => onPress(item.key)}
            style={({ pressed }) => ({
              width: tabWidth,
              minHeight: 48,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: 2,
              paddingVertical: 2,
              opacity: pressed ? 0.72 : 1
            })}
          >
            <View
              style={
                bigie
                  ? {
                      width: 36,
                      height: 36,
                      borderRadius: 18,
                      alignItems: "center",
                      justifyContent: "center",
                      backgroundColor: HOME_PURPLE
                    }
                  : undefined
              }
            >
              <Ionicons
                name={focused ? item.iconFocused : item.icon}
                size={bigie ? 18 : 22}
                color={bigie ? "#FFFFFF" : color}
              />
            </View>
            <Text
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
              style={{ color, fontSize: 11, fontWeight: "700", marginTop: 2, textAlign: "center" }}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function customerItems(signedIn: boolean): NavItem[] {
  return [
    { key: "Home", label: "Home", icon: "home-outline", iconFocused: "home" },
    { key: "Search", label: "Shop", icon: "storefront-outline", iconFocused: "storefront" },
    { key: "Bigie", label: "Bigie", icon: "cube-outline", iconFocused: "cube" },
    { key: "Orders", label: "Orders", icon: "receipt-outline", iconFocused: "receipt" },
    signedIn
      ? { key: "Account", label: "Account", icon: "person-outline", iconFocused: "person" }
      : { key: "SignIn", label: "Account", icon: "person-outline", iconFocused: "person" }
  ];
}

/** Website tab bar. Native tabs keep the navigator defaults. */
export function WebCustomerTabBar({ state, navigation }: BottomTabBarProps) {
  const { isDesktopNav } = useStorefrontLayout();
  if (isDesktopNav) return null;

  const current = state.routes[state.index]?.name ?? "";
  const signedIn = state.routeNames.includes("Account");
  const activeKey = current;

  return (
    <View style={{ width: "100%", alignSelf: "stretch" }}>
    <CustomerNavBar
      items={customerItems(signedIn)}
      activeKey={activeKey}
      onPress={(key) => {
        if (key === "Bigie") {
          navigation.getParent()?.navigate("BigieChat");
          return;
        }
        const targetName = key === "Orders" && !signedIn ? "SignIn" : key;
        const route = state.routes.find((item) => item.name === targetName);
        if (!route) return;
        const event = navigation.emit({
          type: "tabPress",
          target: route.key,
          canPreventDefault: true
        });
        if (!event.defaultPrevented) navigation.navigate(route.name);
      }}
    />
    </View>
  );
}

/**
 * Same website bar on shopping screens that sit above the tab navigator.
 * Returns nothing on native, desktop, and non-shopping routes.
 * A courier does not have to leave worker tools to keep the shopping bar.
 */
export function CustomerShoppingNav() {
  const { isDesktopNav } = useStorefrontLayout();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute();
  const session = useSessionStore((s) => s.session);

  if (Platform.OS !== "web" || isDesktopNav) return null;
  if (!SHOPPING_ROUTES.has(route.name)) return null;

  const signedIn = Boolean(session);
  return (
    <CustomerNavBar
      items={customerItems(signedIn)}
      activeKey="Search"
      onPress={(key) => {
        if (key === "Bigie") {
          navigation.navigate("BigieChat");
          return;
        }
        if (key === "Orders" && !signedIn) {
          navigation.navigate("MainTabs", { screen: "SignIn" });
          return;
        }
        const screen = key === "Account" && !signedIn ? "SignIn" : key;
        navigation.navigate("MainTabs", { screen: screen as "Home" });
      }}
    />
  );
}

export function webCustomerTabBarHeight(bottomInset: number, desktop: boolean) {
  if (desktop) return 0;
  return 68 + Math.max(bottomInset, 8);
}
