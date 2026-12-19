import { ActivityIndicator, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { bigieTransportLabel, type BigieTransportMethod } from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { Screen } from "../../../components/Screen";
import { api } from "../../../lib/api";
import { useBigieFlag } from "../../../lib/bigie-flag";
import { DUTS } from "../../../lib/theme";
import type { RootStackParamList } from "../../../navigation/types";
import { useSessionStore } from "../../../stores/session.store";
import { BigieColumn } from "./BigieColumn";

export function BigieHelperAccountScreen() {
  const session = useSessionStore((state) => state.session);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { ready, enabled } = useBigieFlag();
  const helper = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const transports = helper.data?.profile?.transports ?? [];

  if (!ready || !session || helper.isLoading) {
    return (
      <Screen>
        <View className="items-center py-16">
          <ActivityIndicator color={DUTS.purple} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <BigieColumn>
        <Text className="text-3xl font-black text-ink">Account</Text>
        <Text className="text-base leading-6 text-muted">
          {session.user.fullName || "Bigie"}. Shopping stays on this account.
        </Text>
        <AppButton
          label="Switch to Shopping"
          onPress={() => navigation.navigate("MainTabs", { screen: "Home" })}
        />
        <DutsCard className="gap-2 p-5">
          <Text className="text-sm font-bold text-muted">Saved transport</Text>
          {transports.length ? (
            transports.map((row) => (
              <Text key={row.id} className="text-base font-black text-ink">
                {bigieTransportLabel(row.method as BigieTransportMethod)} · {row.status === "APPROVED" ? "Approved" : row.status}
              </Text>
            ))
          ) : (
            <Text className="text-base text-ink">No saved transport yet.</Text>
          )}
        </DutsCard>
        <AppButton label="Private journeys" variant="secondary" onPress={() => navigation.navigate("BigieTrips", { mode: "mine", scope: "local" })} />
        <AppButton label="Register this journey" variant="secondary" onPress={() => navigation.navigate("BigieTrips", { mode: "publish", scope: "local" })} />
        <AppButton label="Register an international journey" variant="secondary" onPress={() => navigation.navigate("BigieTrips", { mode: "publish", scope: "international" })} />
        <AppButton label="Helper Jobs" variant="secondary" onPress={() => navigation.navigate("HelperJobs")} />
        <AppButton label="My Offers" variant="secondary" onPress={() => navigation.navigate("HelperOffers")} />
        <AppButton label="Accepted tasks" variant="secondary" onPress={() => navigation.navigate("HelperAccepted")} />
        <AppButton label="Cash deliveries" variant="secondary" onPress={() => navigation.navigate("HelperCashEarnings")} />
        <AppButton label="Transport application" variant="secondary" onPress={() => navigation.navigate("HelperApply")} />
      </BigieColumn>
    </Screen>
  );
}
