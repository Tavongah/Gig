import { ActivityIndicator, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { formatMoney } from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { Screen } from "../../../components/Screen";
import { api } from "../../../lib/api";
import { todayConfirmedNet, type ConfirmedReceipt } from "../../../lib/bigie-helper-earnings";
import { useBigieFlag } from "../../../lib/bigie-flag";
import { DUTS } from "../../../lib/theme";
import type { RootStackParamList } from "../../../navigation/types";
import { useSessionStore } from "../../../stores/session.store";
import { BigieColumn } from "./BigieColumn";

type Summary = {
  completedDeliveries: number;
  confirmedCashReceivedMinor: number;
  applicableCommissionMinor: number;
  netEarningsMinor: number;
  disputedMinor: number;
  receivedByDutsMinor: number;
  receipts?: ConfirmedReceipt[];
};

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row items-center justify-between gap-3">
      <Text className="flex-1 text-base text-muted">{label}</Text>
      <Text className="text-base font-black text-ink">{value}</Text>
    </View>
  );
}

export function BigieHelperEarningsScreen() {
  const session = useSessionStore((state) => state.session);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { ready, enabled } = useBigieFlag();
  const earnings = useQuery({
    queryKey: ["bigie-helper-earnings", session?.user.id],
    enabled: Boolean(session && ready && enabled),
    queryFn: () => api.bigieCashEarnings(session!.token)
  });
  const summary = earnings.data?.summary as Summary | undefined;
  const today = todayConfirmedNet(summary?.receipts);

  if (!ready || !session || earnings.isLoading) {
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
        <Text className="text-3xl font-black text-ink">Earnings</Text>
        <ErrorMessage message={earnings.error instanceof Error ? earnings.error.message : null} />
        {!summary && !earnings.error ? (
          <DutsCard className="p-5">
            <Text className="text-base text-ink">Earnings didn't load.</Text>
          </DutsCard>
        ) : null}
        {summary ? (
          <DutsCard className="gap-4 p-5">
            <View className="gap-1" testID="bigie-earnings-today">
              <Text className="text-sm font-bold text-muted">Today, after commission</Text>
              {today.supported ? (
                <Text className="text-3xl font-black text-ink">{formatMoney(today.netMinor)}</Text>
              ) : (
                <Text className="text-base leading-5 text-ink">Not available from these receipts.</Text>
              )}
            </View>
            <Row label="Completed deliveries" value={String(summary.completedDeliveries)} />
            <Row label="Cash you received" value={formatMoney(summary.confirmedCashReceivedMinor)} />
            <Row label="Commission" value={formatMoney(summary.applicableCommissionMinor)} />
            <Row label="Confirmed net" value={formatMoney(summary.netEarningsMinor)} />
            <Row label="Disputed" value={formatMoney(summary.disputedMinor)} />
            <Row label="Received by DUTS" value={formatMoney(summary.receivedByDutsMinor)} />
          </DutsCard>
        ) : null}
        <AppButton
          label="Cash deliveries"
          variant="secondary"
          onPress={() => navigation.navigate("HelperCashEarnings")}
        />
      </BigieColumn>
    </Screen>
  );
}
