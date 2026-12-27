import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { formatCurrencyAmount } from "@gigflow/shared";
import { api } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { rememberAuthReturnPath } from "../../lib/linking";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieEarnings">;

export function BigieEarningsScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  useEffect(() => {
    if (session) return;
    rememberAuthReturnPath("/BigieEarnings");
    navigation.navigate("MainTabs", {
      screen: "SignIn",
      params: { screen: "Login", params: { customerOnly: true } }
    });
  }, [navigation, session]);
  const [summary, setSummary] = useState<{ pending: Array<{ id: string; netMinor: number; currency: string }>; available: Array<{ id: string; netMinor: number; currency: string }>; withdrawalsRestricted?: boolean } | null>(null);
  const [methods, setMethods] = useState<Array<{ id: string; kind: string; accountName: string; accountLast4?: string | null }>>([]);
  const [withdrawals, setWithdrawals] = useState<Array<{ id: string; status: string; amountMinor: number; netMinor: number; currency: string }>>([]);
  const [kind, setKind] = useState<"BANK" | "MOBILE_MONEY">("MOBILE_MONEY");
  const [accountName, setAccountName] = useState("");
  const [institution, setInstitution] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [mobileMoneyNumber, setMobileMoneyNumber] = useState("");
  const [countryCode, setCountryCode] = useState("ZW");
  const [currency, setCurrency] = useState("USD");
  const [amount, setAmount] = useState("10");
  const [preview, setPreview] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function reload() {
    if (!session) return;
    const [earnings, payout, listed] = await Promise.all([
      api.bigieEarningsSummary(session.token),
      api.bigiePayoutMethods(session.token),
      api.bigieListWithdrawals(session.token)
    ]);
    setSummary(earnings);
    setMethods(payout.methods);
    setWithdrawals(listed.withdrawals);
  }

  useEffect(() => {
    if (!session) return;
    void reload().catch((error) => setMessage(error instanceof Error ? error.message : "Earnings could not be loaded."));
  }, [session]);

  async function saveMethod() {
    if (!session) return;
    try {
      await api.bigieSavePayoutMethod(session.token, {
        kind,
        countryCode: countryCode.trim().toUpperCase(),
        currency: currency.trim().toUpperCase(),
        accountName: accountName.trim(),
        ...(kind === "BANK" ? { institution: institution.trim(), accountNumber: accountNumber.trim() } : { mobileMoneyNumber: mobileMoneyNumber.trim() })
      });
      await reload();
      setMessage("Payout method saved. DUTS stores only the details needed for a manual withdrawal.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The payout method could not be saved.");
    }
  }

  async function requestWithdrawal() {
    if (!session || !methods[0]) return;
    const amountMinor = Math.round(Number(amount) * 100);
    try {
      const quote = await api.bigiePreviewWithdrawal(session.token, { amountMinor, currency: currency.trim().toUpperCase() });
      setPreview(`Fee ${formatCurrencyAmount(quote.feeMinor, quote.currency ?? currency)} · You receive ${formatCurrencyAmount(quote.netMinor, quote.currency ?? currency)}`);
      await api.bigieRequestWithdrawal(session.token, { payoutMethodId: methods[0].id, amountMinor, currency: currency.trim().toUpperCase() });
      await reload();
      setMessage("Withdrawal requested. DUTS will review it before any payment.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The withdrawal could not be requested.");
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Text className="text-2xl font-bold text-ink">Earnings</Text>
      <Text className="text-base leading-6 text-ink">Pending and available earnings stay separate from withdrawals.</Text>
      {(summary?.pending ?? []).map((row) => (
        <Text key={row.id} className="text-sm text-muted">Pending {formatCurrencyAmount(row.netMinor, row.currency)}</Text>
      ))}
      {(summary?.available ?? []).map((row) => (
        <Text key={row.id} className="text-sm text-ink">Available {formatCurrencyAmount(row.netMinor, row.currency)}</Text>
      ))}
      {methods.map((method) => (
        <Text key={method.id} className="text-sm text-muted">{method.kind} · {method.accountName} · {method.accountLast4 ?? "saved"}</Text>
      ))}
      <View className="flex-row gap-2">
        {(["MOBILE_MONEY", "BANK"] as const).map((value) => (
          <Pressable key={value} accessibilityRole="button" accessibilityLabel={value === "BANK" ? "Bank account" : "Mobile money"} onPress={() => setKind(value)} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border" style={{ backgroundColor: kind === value ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
            <Text className="text-sm font-bold" style={{ color: kind === value ? "#FFFFFF" : DUTS.ink }}>{value === "BANK" ? "Bank" : "Mobile money"}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput value={accountName} onChangeText={setAccountName} placeholder="Account holder name" accessibilityLabel="Account holder name" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
      <TextInput value={countryCode} onChangeText={setCountryCode} placeholder="Country" accessibilityLabel="Payout country" autoCapitalize="characters" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
      <TextInput value={currency} onChangeText={setCurrency} placeholder="Currency" accessibilityLabel="Payout currency" autoCapitalize="characters" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
      {kind === "BANK" ? (
        <>
          <TextInput value={institution} onChangeText={setInstitution} placeholder="Bank name" accessibilityLabel="Bank name" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <TextInput value={accountNumber} onChangeText={setAccountNumber} placeholder="Account number" accessibilityLabel="Account number" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
        </>
      ) : (
        <TextInput value={mobileMoneyNumber} onChangeText={setMobileMoneyNumber} placeholder="Mobile money number" accessibilityLabel="Mobile money number" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
      )}
      <Pressable accessibilityRole="button" accessibilityLabel="Save payout method" onPress={() => void saveMethod()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
        <Text className="text-base font-bold text-white">Save payout method</Text>
      </Pressable>
      <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" accessibilityLabel="Withdrawal amount" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
      {preview ? <Text className="text-sm text-muted">{preview}</Text> : null}
      <Pressable accessibilityRole="button" accessibilityLabel="Request withdrawal" onPress={() => void requestWithdrawal()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
        <Text className="text-base font-bold text-white">Request withdrawal</Text>
      </Pressable>
      {withdrawals.map((row) => (
        <Text key={row.id} className="text-sm text-muted">{formatCurrencyAmount(row.amountMinor, row.currency)} · {row.status}</Text>
      ))}
      {summary?.withdrawalsRestricted ? <Text className="text-sm leading-5 text-muted">Withdrawals stay restricted until the settlement arrangement is approved.</Text> : null}
      {message ? <Text className="text-sm leading-5 text-muted">{message}</Text> : null}
    </ScrollView>
  );
}
