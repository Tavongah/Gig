import { useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { formatMinorUnits, parseBigieUsdToCents } from "@gigflow/shared";
import { api } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieBuy">;

type PurchaseView = {
  id: string;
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
};

export function BigieBuyScreen({ route }: Props) {
  const session = useSessionStore((state) => state.session);
  const international = route.params?.scope === "international";
  const deliveries = route.params?.mode === "deliveries";
  const [product, setProduct] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [shop, setShop] = useState("");
  const [budget, setBudget] = useState("");
  const [pickupCity, setPickupCity] = useState("Harare");
  const [destinationCity, setDestinationCity] = useState("Harare");
  const [deliveryFee, setDeliveryFee] = useState("");
  const [purchases, setPurchases] = useState<PurchaseView[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  async function submit() {
    if (!session || international) return;
    const productMinor = parseBigieUsdToCents(budget);
    const deliveryMinor = parseBigieUsdToCents(deliveryFee);
    const count = Number(quantity);
    if (product.trim().length < 3 || productMinor == null || deliveryMinor == null || !Number.isInteger(count) || count < 1) {
      setMessage("Add the product, a whole quantity, a budget, and a delivery fee.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const draft = await api.bigieCreateDraft(session.token, `buy-${Date.now()}`);
      await api.bigiePatchTask(session.token, draft.task.id, {
        category: "PICKUP",
        handoff: true,
        description: product.trim(),
        publicDescription: `Buy ${product.trim()} in ${pickupCity.trim()}.`,
        preferredTime: "As soon as possible",
        location: { label: shop.trim() || "Shop", line: shop.trim() || "Shop", city: pickupCity.trim(), country: "ZW" },
        destination: { label: "Delivery address", line: "Delivery address", city: destinationCity.trim(), country: "ZW" },
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: deliveryMinor
      });
      await api.bigieConfirmTask(session.token, draft.task.id);
      const created = await api.bigieCreatePurchase(session.token, {
        taskId: draft.task.id,
        productDescription: product.trim(),
        quantity: count,
        shopName: shop.trim() || null,
        estimatedProductAmountMinor: productMinor,
        currency: "usd"
      });
      setPurchases((current) => [created.purchase, ...current]);
      setMessage("Request submitted. It does not authorize a purchase or a payment.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The request could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Text className="text-2xl font-bold text-ink">{deliveries ? "My Deliveries" : "Buy & Deliver"}</Text>
      {international ? (
        <Text className="text-base leading-6 text-muted">International Buy & Deliver is not available yet.</Text>
      ) : deliveries ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Show deliveries" disabled={busy || !session} onPress={() => void load()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
          <Text className="text-base font-bold text-white">{busy ? "Working…" : "Show deliveries"}</Text>
        </Pressable>
      ) : (
        <View className="gap-2">
          <TextInput value={product} onChangeText={setProduct} accessibilityLabel="Product description" placeholder="What should be bought?" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <TextInput value={quantity} onChangeText={setQuantity} accessibilityLabel="Quantity" keyboardType="number-pad" placeholder="Quantity" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <TextInput value={shop} onChangeText={setShop} accessibilityLabel="Preferred shop" placeholder="Preferred shop, if you know it" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <TextInput value={budget} onChangeText={setBudget} accessibilityLabel="Product budget" keyboardType="decimal-pad" placeholder="Product budget in USD" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <TextInput value={pickupCity} onChangeText={setPickupCity} accessibilityLabel="Pickup city" placeholder="Pickup city" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <TextInput value={destinationCity} onChangeText={setDestinationCity} accessibilityLabel="Delivery city" placeholder="Delivery city" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <TextInput value={deliveryFee} onChangeText={setDeliveryFee} accessibilityLabel="Delivery fee" keyboardType="decimal-pad" placeholder="Delivery fee in USD" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <Pressable accessibilityRole="button" accessibilityLabel="Submit buy and deliver request" disabled={busy || !session} onPress={() => void submit()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
            <Text className="text-base font-bold text-white">{busy ? "Working…" : "Submit request"}</Text>
          </Pressable>
        </View>
      )}
      {message ? <Text className="text-sm leading-5 text-muted">{message}</Text> : null}
      {purchases.map((purchase) => (
        <View key={purchase.id} className="rounded-2xl border border-border bg-white p-4">
          <Text className="text-base font-bold text-ink">{purchase.productDescription}</Text>
          <Text className="text-sm leading-5 text-muted">Product estimate {formatMinorUnits(purchase.estimatedProductAmountMinor, purchase.currencyExponent)} {purchase.currency}</Text>
          <Text className="text-sm leading-5 text-muted">Confirmed product price {purchase.approvedProductAmountMinor == null ? "Not confirmed" : formatMinorUnits(purchase.approvedProductAmountMinor, purchase.currencyExponent)}</Text>
          <Text className="text-sm leading-5 text-muted">Delivery fee {formatMinorUnits(purchase.agreedDeliveryAmountMinor, purchase.currencyExponent)}</Text>
          <Text className="text-sm leading-5 text-muted">Customer-approved total {purchase.customerApprovedTotalMinor == null ? "Not approved" : formatMinorUnits(purchase.customerApprovedTotalMinor, purchase.currencyExponent)}</Text>
          <Text className="text-sm leading-5 text-muted">Payment status: no payment is confirmed.</Text>
          <Text className="text-sm leading-5 text-muted">Purchase status: {purchase.execution === "NOT_PERMITTED" ? "Not permitted" : purchase.status}</Text>
          <Text className="text-sm leading-5 text-muted">Delivery status: {purchase.task?.status ?? "Open"}</Text>
        </View>
      ))}
    </ScrollView>
  );
}
