import { useEffect } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { bigieTransportLabel, formatMoney, type BigieTransportMethod } from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { Screen } from "../../../components/Screen";
import { useBigieLocalSearch } from "../../../hooks/useBigieLocalSearch";
import { api } from "../../../lib/api";
import { courierMatchingLabel, todayConfirmedNet } from "../../../lib/bigie-helper-earnings";
import { visibleJobIds } from "../../../lib/bigie-request-card";
import { useBigieFlag } from "../../../lib/bigie-flag";
import { DUTS } from "../../../lib/theme";
import type { RootStackParamList } from "../../../navigation/types";
import { useHiddenBigieRequests } from "../../../stores/bigie-hidden-requests.store";
import { useSessionStore } from "../../../stores/session.store";
import { BigieColumn } from "./BigieColumn";

export function BigieHelperHomeScreen() {
  const session = useSessionStore((state) => state.session);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { ready, enabled } = useBigieFlag();
  const helper = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const capabilities = useQuery({
    queryKey: ["account-capabilities", session?.user.id],
    enabled: Boolean(session),
    queryFn: () => api.accountCapabilities(session!.token)
  });
  const earnings = useQuery({
    queryKey: ["bigie-helper-earnings", session?.user.id],
    enabled: Boolean(session && enabled && helper.data?.profile?.status === "APPROVED" && helper.data.profile.workEligible !== false),
    queryFn: () => api.bigieCashEarnings(session!.token)
  });
  const approved = helper.data?.profile?.status === "APPROVED" && helper.data.profile.workEligible !== false;
  const search = useBigieLocalSearch(session?.token, session?.user.id, Boolean(approved));
  const hiddenIds = useHiddenBigieRequests((state) => state.ids);
  const hydrateHidden = useHiddenBigieRequests((state) => state.hydrate);
  const transports = (helper.data?.profile?.transports ?? []).filter((row) => row.status === "APPROVED");
  const summary = earnings.data?.summary as
    | {
        completedDeliveries?: number;
        netEarningsMinor?: number;
        receipts?: Array<{
          confirmed?: boolean;
          status?: string;
          agreedServiceMinor?: number;
          applicableCommissionMinor?: number | null;
          bigieConfirmedAt?: string | null;
        }>;
      }
    | undefined;
  const today = todayConfirmedNet(summary?.receipts);
  const requestCount = search.query.data ? visibleJobIds(search.query.data.jobs, hiddenIds).length : undefined;

  useEffect(() => {
    if (session?.user.id) void hydrateHidden(session.user.id);
  }, [hydrateHidden, session?.user.id]);

  if (!ready || !session || helper.isLoading) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center py-16">
          <ActivityIndicator color={DUTS.purple} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <BigieColumn>
        <View className="gap-1">
          <Text className="text-3xl font-black text-ink">Bigie</Text>
          <Text className="text-base text-muted">{search.mode === "along" ? "Along my way" : "Any direction"}</Text>
        </View>

        <DutsCard className="gap-4 p-5">
          <View className="gap-1">
            <Text className="text-sm font-bold text-muted">This phone</Text>
            <Text className="text-xl font-black text-ink" testID="bigie-phone-search">
              {search.paused ? "Offline" : search.searching ? "Searching" : "Not searching"}
            </Text>
          </View>
          <View className="gap-1">
            <Text className="text-sm font-bold text-muted">Courier matching</Text>
            <Text className="text-xl font-black text-ink" testID="bigie-courier-matching">
              {courierMatchingLabel({
                failed: capabilities.isError,
                state: capabilities.data?.courier.state,
                deliveryEligible: capabilities.data?.courier.deliveryEligible
              })}
            </Text>
          </View>
          <AppButton
            label={search.searching ? "Stop searching" : "Go Online"}
            onPress={() => search.setSearching(!search.searching)}
            disabled={!approved || search.paused}
          />
          <Text className="text-sm leading-5 text-muted">
            Go Online looks for local requests on this phone. It does not change courier matching.
          </Text>
        </DutsCard>

        <DutsCard className="gap-3 p-5">
          {earnings.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
          <ErrorMessage message={earnings.error instanceof Error ? earnings.error.message : null} />
          {summary ? (
            <>
              <View className="gap-1">
                <Text className="text-sm font-bold text-muted">Completed deliveries</Text>
                <Text className="text-3xl font-black text-ink" testID="bigie-completed-count">
                  {summary.completedDeliveries ?? 0}
                </Text>
              </View>
              <View className="gap-1">
                <Text className="text-sm font-bold text-muted">Confirmed net</Text>
                <Text className="text-xl font-black text-ink">
                  {formatMoney(summary.netEarningsMinor ?? 0)}
                </Text>
                <Text className="text-sm text-muted">All confirmed cash, after commission.</Text>
              </View>
              <View className="gap-1" testID="bigie-today-net">
                <Text className="text-sm font-bold text-muted">Today</Text>
                {today.supported ? (
                  <Text className="text-xl font-black text-ink">{formatMoney(today.netMinor)}</Text>
                ) : (
                  <Text className="text-base leading-5 text-ink">Not available from these receipts.</Text>
                )}
              </View>
            </>
          ) : null}
          {!earnings.isLoading && !summary && !earnings.error ? (
            <Text className="text-base text-ink">Earnings didn't load.</Text>
          ) : null}
        </DutsCard>

        <DutsCard className="gap-3 p-5">
          <Text className="text-sm font-bold text-muted">Saved transport</Text>
          {transports.length ? (
            <Text className="text-base font-black text-ink">
              {transports.map((row) => bigieTransportLabel(row.method as BigieTransportMethod)).join(" · ")}
            </Text>
          ) : (
            <Text className="text-base text-ink">No approved transport yet.</Text>
          )}
          {search.searching && !search.paused ? (
            <Text className="text-sm text-muted" testID="bigie-request-count">
              {search.query.isLoading
                ? "Looking for local requests."
                : search.query.isError
                  ? "Requests didn't load."
                  : requestCount
                    ? `${requestCount} local ${requestCount === 1 ? "request" : "requests"}.`
                    : "No local requests right now."}
            </Text>
          ) : null}
        </DutsCard>

        <AppButton label="Switch to Shopping" variant="secondary" onPress={() => navigation.navigate("MainTabs", { screen: "Home" })} />
      </BigieColumn>
    </Screen>
  );
}
