import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { formatMoney } from "@gigflow/shared";
import { DutsCard } from "../../components/DutsCard";
import { EmptyState } from "../../components/EmptyState";
import { ErrorMessage } from "../../components/ErrorMessage";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/api";
import { useBigieFlag } from "../../lib/bigie-flag";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "HelperCashEarnings">;

type Summary = {
  completedDeliveries: number;
  confirmedCashReceivedMinor: number;
  applicableCommissionMinor: number;
  outstandingCommissionMinor: number;
  netEarningsMinor: number;
  disputedMinor: number;
  settlementAvailable: boolean;
  withdrawable: boolean;
  receivedByDutsMinor: number;
};

function Line({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="flex-1 text-sm leading-5 text-muted">{label}</Text>
      <Text className="text-base font-black text-ink">{value}</Text>
    </View>
  );
}

export function HelperCashEarningsScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const { ready, enabled } = useBigieFlag();
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!ready) return;
    if (!enabled) {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate("MainTabs", { screen: "Home" });
      return;
    }
    if (!session) {
      navigation.navigate("MainTabs", { screen: "SignIn", params: { screen: "Login", params: { customerOnly: true } } });
      return;
    }
    let live = true;
    void api
      .bigieCashEarnings(session.token)
      .then((saved) => {
        if (live) setSummary(saved.summary as Summary);
      })
      .catch((reason: unknown) => {
        if (live) setError(reason instanceof Error ? reason.message : "Earnings could not be loaded.");
      });
    return () => {
      live = false;
    };
  }, [enabled, navigation, ready, session]);

  if (!ready || !session || !summary) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        {error ? <ErrorMessage message={error} /> : <ActivityIndicator color={DUTS.purple} />}
      </View>
    );
  }

  const empty = summary.completedDeliveries === 0 && summary.confirmedCashReceivedMinor === 0;
  return (
    <Screen>
      <View className="gap-4">
        <Text className="text-2xl font-black text-ink">Cash deliveries</Text>
        <Text className="text-sm leading-6 text-muted">
          Cash shown here was paid to you by the customer. It is not money DUTS is holding, and it cannot be withdrawn.
        </Text>
        <ErrorMessage message={error} />
        {empty ? <EmptyState emoji="💵" title="No cash deliveries yet" description="Completed deliveries you were paid for in cash will appear here." /> : null}
        <DutsCard className="gap-3 p-4">
          <Line label="Completed deliveries" value={String(summary.completedDeliveries)} />
          <Line label="Cash you received" value={formatMoney(summary.confirmedCashReceivedMinor)} />
          <Line label="Commission" value={formatMoney(summary.applicableCommissionMinor)} />
          <Line label="Outstanding commission" value={formatMoney(summary.outstandingCommissionMinor)} />
          <Line label="Disputed cash" value={formatMoney(summary.disputedMinor)} />
          <Line label="After commission" value={formatMoney(summary.netEarningsMinor)} />
        </DutsCard>
        <Text className="text-sm leading-6 text-muted">
          The cash you received and the amount after commission are different. Commission is not added to the customer's price.
        </Text>
        <Text className="text-sm leading-6 text-muted">
          {summary.settlementAvailable
            ? "Commission collection is open."
            : "Commission collection is not available yet. Outstanding commission is not money DUTS has collected."}
        </Text>
        {summary.withdrawable || summary.receivedByDutsMinor > 0 ? null : (
          <Text className="text-sm leading-6 text-muted">There is no balance to withdraw.</Text>
        )}
      </View>
    </Screen>
  );
}
