import { Text, TextInput, View } from "react-native";
import { formatMoney } from "@gigflow/shared";
import { AppButton } from "../AppButton";
import { DutsCard } from "../DutsCard";
import { DUTS } from "../../lib/theme";
import { ComingSoonCard } from "./ComingSoonCard";

export type CashView = {
  recorded?: boolean;
  agreedServiceMinor?: number;
  currency?: string;
  paymentMethodLabel?: string;
  recipientLabel?: string;
  statusLabel?: string;
  customerDeclared?: boolean;
  bigieConfirmed?: boolean;
  confirmed?: boolean;
  disputeOpen?: boolean;
  receivedByDuts?: boolean;
  electronicPaymentsAvailable?: boolean;
  applicableCommissionMinor?: number | null;
  outstandingMinor?: number;
  settlementAvailable?: boolean;
};

export function BigieCashCard({
  agreedServiceMinor,
  cash,
  role,
  busy,
  error,
  onDeclare,
  onDispute,
  ecoCashPhone,
  onEcoCashPhone,
  onPayEcoCash,
  onConfirmEcoCash,
  ecoCashStatus
}: {
  agreedServiceMinor: number;
  cash: CashView | null;
  role: "customer" | "bigie";
  busy: boolean;
  error: string | null;
  onDeclare: () => void;
  onDispute: () => void;
  ecoCashPhone?: string;
  onEcoCashPhone?: (value: string) => void;
  onPayEcoCash?: () => void;
  onConfirmEcoCash?: () => void;
  ecoCashStatus?: string | null;
}) {
  const declared = role === "customer" ? cash?.customerDeclared : cash?.bigieConfirmed;
  const waiting = role === "customer" ? "I paid the delivery person in cash" : "I received the cash";
  return (
    <DutsCard className="mb-3 gap-3 p-4">
      <Text className="text-xs font-bold uppercase tracking-wider" style={{ color: DUTS.purple }}>
        Cash on delivery
      </Text>
      <Text className="text-lg font-black text-ink">Agreed delivery fee {formatMoney(agreedServiceMinor)}</Text>
      <Text className="text-sm leading-6 text-muted">
        Pay this amount in cash to the assigned delivery person. DUTS does not receive or hold this cash.
      </Text>
      <View className="gap-1">
        <Text className="text-sm text-ink">Payment method: Cash</Text>
        <Text className="text-sm text-ink">Paid to: {!cash?.recipientLabel || cash.recipientLabel === "The assigned Bigie" ? "The assigned delivery person" : cash.recipientLabel}</Text>
        <Text className="text-sm leading-6 text-ink">{cash?.statusLabel ?? "Waiting for both of you to confirm the cash."}</Text>
      </View>
      {cash?.disputeOpen ? (
        <Text className="text-sm leading-6 text-muted">Support has this disagreement. The delivery record stays as it is.</Text>
      ) : null}
      {error ? <Text className="text-sm leading-6 text-warning">{error}</Text> : null}
      {!declared && !cash?.confirmed && !cash?.disputeOpen ? (
        <AppButton label={waiting} onPress={onDeclare} loading={busy} disabled={busy} />
      ) : null}
      {!cash?.disputeOpen ? (
        <AppButton label="The cash does not match" variant="secondary" onPress={onDispute} disabled={busy} />
      ) : null}
      {role === "bigie" && cash?.applicableCommissionMinor != null ? (
        <Text className="text-sm leading-6 text-muted">
          Commission on this delivery {formatMoney(cash.applicableCommissionMinor)}. Outstanding{" "}
          {formatMoney(cash.outstandingMinor ?? 0)}.{" "}
          {cash.settlementAvailable ? "Collection is open." : "Commission collection is not available yet."}
        </Text>
      ) : null}
      {role === "bigie" && cash && cash.applicableCommissionMinor == null ? (
        <Text className="text-sm leading-6 text-muted">No commission is due on this delivery.</Text>
      ) : null}
      {cash?.electronicPaymentsAvailable && role === "customer" && !cash.confirmed ? (
        <View className="gap-2">
          <Text className="text-sm font-semibold text-ink">Or pay the agreed fee with EcoCash USD</Text>
          <Text className="text-sm leading-6 text-muted">
            DUTS confirms EcoCash only after Smile&Pay reports the payment. A screenshot or payment reference is not enough.
          </Text>
          <TextInput
            value={ecoCashPhone ?? ""}
            onChangeText={onEcoCashPhone}
            keyboardType="phone-pad"
            accessibilityLabel="EcoCash number"
            placeholder="0772123456"
          />
          <AppButton label="Pay with EcoCash" onPress={() => onPayEcoCash?.()} loading={busy} disabled={busy || !(ecoCashPhone ?? "").trim()} />
          <AppButton label="Check EcoCash payment" variant="secondary" onPress={() => onConfirmEcoCash?.()} disabled={busy} />
          {ecoCashStatus ? <Text className="text-sm text-ink">EcoCash status: {ecoCashStatus}</Text> : null}
        </View>
      ) : null}
      <ComingSoonCard
        title="OneMoney and local card"
        detail="OneMoney is not offered. Local card payment stays closed until ZB Smile&Pay confirms an official hosted card checkout."
      />
    </DutsCard>
  );
}
