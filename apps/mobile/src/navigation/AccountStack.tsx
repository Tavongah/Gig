import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { CustomerAccountScreen } from "../screens/shared/CustomerAccountScreen";
import { CourierCenterScreen, CourierToolsGate } from "../screens/shared/CourierCenterScreen";
import { WorkerNearbyGigsScreen } from "../screens/worker/WorkerNearbyGigsScreen";
import { WorkerEarningsScreen } from "../screens/worker/WorkerEarningsScreen";
import type { AccountStackParamList } from "./types";
import { DUTS } from "../lib/theme";

const Stack = createNativeStackNavigator<AccountStackParamList>();

function CourierNearbyScreen() {
  return (
    <CourierToolsGate requireEligible>
      <WorkerNearbyGigsScreen />
    </CourierToolsGate>
  );
}

function CourierEarningsGateScreen() {
  return (
    <CourierToolsGate>
      <WorkerEarningsScreen />
    </CourierToolsGate>
  );
}

export function AccountStack() {
  return (
    <Stack.Navigator
      screenOptions={{
        contentStyle: { backgroundColor: DUTS.background },
        headerStyle: { backgroundColor: DUTS.card },
        headerTintColor: DUTS.ink,
        headerTitleStyle: { fontWeight: "800", color: DUTS.ink },
        headerShadowVisible: false
      }}
    >
      <Stack.Screen name="AccountHome" component={CustomerAccountScreen} options={{ headerShown: false }} />
      <Stack.Screen name="CourierCenter" component={CourierCenterScreen} options={{ title: "Courier Center" }} />
      <Stack.Screen name="CourierNearby" component={CourierNearbyScreen} options={{ title: "Deliveries" }} />
      <Stack.Screen name="CourierEarnings" component={CourierEarningsGateScreen} options={{ title: "Earnings" }} />
    </Stack.Navigator>
  );
}
