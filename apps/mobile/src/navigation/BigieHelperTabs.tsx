import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BigieHelperAccountScreen } from "../screens/bigie/helper/BigieHelperAccountScreen";
import { BigieHelperDeliveriesScreen } from "../screens/bigie/helper/BigieHelperDeliveriesScreen";
import { BigieHelperEarningsScreen } from "../screens/bigie/helper/BigieHelperEarningsScreen";
import { BigieHelperHomeScreen } from "../screens/bigie/helper/BigieHelperHomeScreen";
import { DUTS } from "../lib/theme";

type BigieHelperTabParamList = {
  Home: undefined;
  Deliveries: undefined;
  Earnings: undefined;
  Account: undefined;
};

const Tab = createBottomTabNavigator<BigieHelperTabParamList>();

const TAB_CONFIG: Record<
  keyof BigieHelperTabParamList,
  { label: string; icon: keyof typeof Ionicons.glyphMap; iconFocused: keyof typeof Ionicons.glyphMap }
> = {
  Home: { label: "Home", icon: "home-outline", iconFocused: "home" },
  Deliveries: { label: "Deliveries", icon: "cube-outline", iconFocused: "cube" },
  Earnings: { label: "Earnings", icon: "wallet-outline", iconFocused: "wallet" },
  Account: { label: "Account", icon: "person-outline", iconFocused: "person" }
};

function TabIcon({ routeName, focused }: { routeName: keyof BigieHelperTabParamList; focused: boolean }) {
  const config = TAB_CONFIG[routeName];
  const color = focused ? DUTS.purple : DUTS.navInactive;
  return (
    <View
      accessibilityRole="button"
      accessibilityLabel={config.label}
      accessibilityState={{ selected: focused }}
      className="min-h-[44px] min-w-[64px] items-center justify-center"
    >
      <Ionicons name={focused ? config.iconFocused : config.icon} size={22} color={color} />
      <Text numberOfLines={1} style={{ color, fontSize: 11, fontWeight: "700" }}>
        {config.label}
      </Text>
    </View>
  );
}

export function BigieHelperTabs() {
  const insets = useSafeAreaInsets();
  const bottomPad = Math.max(insets.bottom, 8);
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarStyle: {
          backgroundColor: DUTS.card,
          borderTopColor: DUTS.border,
          height: 58 + bottomPad,
          paddingBottom: bottomPad,
          paddingTop: 6
        },
        tabBarShowLabel: false,
        tabBarItemStyle: { flex: 1, alignItems: "center", justifyContent: "center" },
        tabBarIcon: ({ focused }) => (
          <TabIcon routeName={route.name as keyof BigieHelperTabParamList} focused={focused} />
        )
      })}
    >
      <Tab.Screen name="Home" component={BigieHelperHomeScreen} />
      <Tab.Screen name="Deliveries" component={BigieHelperDeliveriesScreen} />
      <Tab.Screen name="Earnings" component={BigieHelperEarningsScreen} />
      <Tab.Screen name="Account" component={BigieHelperAccountScreen} />
    </Tab.Navigator>
  );
}
