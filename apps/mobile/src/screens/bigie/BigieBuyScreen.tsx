import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { formatMinorUnits } from "@gigflow/shared";
import { ComingSoonCard } from "../../components/bigie/ComingSoonCard";
import { api } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieBuy">;

function purchaseStatusLabel(execution: string, status: string) {
  if (execution === "NOT_PERMITTED") return "Not permitted";
  if (status === "CUSTOMER_APPROVED") return "Amount approved";
  if (status === "REFUND_REQUIRED") return "Refund required";
  return "On record";
}

function deliveryStatusLabel(status: string | undefined) {
  if (!status || status === "DRAFT" || status === "OPEN_FOR_OFFERS") return "Open";
  if (status === "OFFER_ACCEPTED" || status === "IN_PROGRESS" || status === "AWAITING_CUSTOMER_CONFIRMATION") return "In progress";
  if (status === "COMPLETED") return "Completed";
  if (status === "CANCELLED") return "Cancelled";
  return "On record";
}

type PurchaseView = {
  id: string;
  taskId: string;
  productDescription: string;
  estimatedProductAmountMinor: number;
  approvedProductAmountMinor: number | null;
  agreedDeliveryAmountMinor: number;
  customerApprovedTotalMinor: number | null;
  currency: string;
  currencyExponent: number;
  status: string;
  execution: string;
  fundingDisposition: string;
  task?: { status: string };
}

export function BigieBuyScreen({ route, navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const international = route.params?.scope === "international";
  const deliveries = route.params?.mode === "deliveries";
  const [purchases, setPurchases] = useState<PurchaseView[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ecoCashPhone, setEcoCashPhone] = useState("");

  async function load() {
    if (!session) return;
    setBusy(true);
    try {
      const listed = await api.bigieListPurchases(session.token);
      setPurchases(listed.purchases);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Purchases could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Text className="text-2xl font-bold text-ink">{deliveries ? "My Deliveries" : "Buy & Deliver"}</Text>
      {international ? (
        <ComingSoonCard
          title="International Buy and Deliver"
          detail="This service is not open yet. You cannot start a purchase or a payment from this screen."
        />
      ) : deliveries ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Show deliveries" disabled={busy || !session} onPress={() => void load()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
          <Text className="text-base font-bold text-white">{busy ? "Working…" : "Show deliveries"}</Text>
        </Pressable>
      ) : (
        <>
          <ComingSoonCard
            title="Buy and Deliver"
            detail="A Bigie does not buy anything until DUTS has verified the customer's payment and authorized the purchase. Reimbursement is recorded by an administrator after the receipt and delivery, using the external payment reference. This screen does not take a payment."
          />
          <Pressable accessibilityRole="button" accessibilityLabel="Request a product" onPress={() => navigation.navigate("BigieProductRequest")} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
            <Text className="text-base font-bold text-white">Request a product</Text>
          </Pressable>
        </>
      )}
      {message ? <Text className="text-sm leading-5 text-muted">{message}</Text> : null}
      {purchases.map((purchase) => (
        <View key={purchase.id} className="rounded-2xl border border-border bg-white p-4">
          <Text className="text-base font-bold text-ink">{purchase.productDescription}</Text>
          <Text className="text-sm leading-5 text-muted">Product estimate {formatMinorUnits(purchase.estimatedProductAmountMinor, purchase.currencyExponent)} {purchase.currency}</Text>
          <Text className="text-sm leading-5 text-muted">Confirmed product price {purchase.approvedProductAmountMinor == null ? "Not confirmed" : formatMinorUnits(purchase.approvedProductAmountMinor, purchase.currencyExponent)}</Text>
          <Text className="text-sm leading-5 text-muted">Delivery fee {formatMinorUnits(purchase.agreedDeliveryAmountMinor, purchase.currencyExponent)}</Text>
          <Text className="text-sm leading-5 text-muted">Customer-approved total {purchase.customerApprovedTotalMinor == null ? "Not approved" : formatMinorUnits(purchase.customerApprovedTotalMinor, purchase.currencyExponent)}</Text>
          <Text className="text-sm leading-5 text-muted">
            Payment status: {purchase.fundingDisposition === "FUNDING_VERIFIED" || purchase.fundingDisposition === "PURCHASE_AUTHORIZED" ? "Funding verified" : "No payment is confirmed."}
          </Text>
          <Text className="text-sm leading-5 text-muted">Purchase status: {purchaseStatusLabel(purchase.execution, purchase.status)}</Text>
          <Text className="text-sm leading-5 text-muted">Delivery status: {deliveryStatusLabel(purchase.task?.status)}</Text>
          {!international && purchase.approvedProductAmountMinor != null && purchase.fundingDisposition !== "FUNDING_VERIFIED" && purchase.fundingDisposition !== "PURCHASE_AUTHORIZED" ? (
            <View className="mt-3 gap-2">
              <Text className="text-sm leading-5 text-muted">Pay the approved product budget and delivery fee separately with EcoCash USD. A screenshot is not a payment.</Text>
              <TextInput value={ecoCashPhone} onChangeText={setEcoCashPhone} keyboardType="phone-pad" placeholder="0772123456" accessibilityLabel="EcoCash number" />
              <Pressable
                accessibilityRole="button"
                disabled={busy || !session || !ecoCashPhone.trim()}
                onPress={() => {
                  if (!session) return;
                  setBusy(true);
                  void api
                    .bigieStartLocalEcoCash(session.token, purchase.taskId, ecoCashPhone, "PRODUCT_BUDGET")
                    .then(() => api.bigieConfirmLocalEcoCash(session.token, purchase.taskId, "PRODUCT_BUDGET"))
                    .then(() => load())
                    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "EcoCash could not be started."))
                    .finally(() => setBusy(false));
                }}
                className="min-h-[48px] items-center justify-center rounded-2xl"
                style={{ backgroundColor: DUTS.purple }}
              >
                <Text className="text-base font-bold text-white">Pay product budget with EcoCash</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                disabled={busy || !session || !ecoCashPhone.trim()}
                onPress={() => {
                  if (!session) return;
                  setBusy(true);
                  void api
                    .bigieStartLocalEcoCash(session.token, purchase.taskId, ecoCashPhone, "DELIVERY_FEE")
                    .then(() => api.bigieConfirmLocalEcoCash(session.token, purchase.taskId, "DELIVERY_FEE"))
                    .then(() => load())
                    .catch((error: unknown) => setMessage(error instanceof Error ? error.message : "EcoCash could not be started."))
                    .finally(() => setBusy(false));
                }}
                className="min-h-[48px] items-center justify-center rounded-2xl"
                style={{ backgroundColor: DUTS.purple }}
              >
                <Text className="text-base font-bold text-white">Pay delivery fee with EcoCash</Text>
              </Pressable>
            </View>
          ) : null}
        </View>
      ))}
    </ScrollView>
  );
}
