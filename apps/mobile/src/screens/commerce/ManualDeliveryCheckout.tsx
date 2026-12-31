import { useRef, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { formatFlavorCustomerLine, MANUAL_CHECKOUT_COPY } from "@gigflow/shared";
import { AppButton } from "../../components/AppButton";
import { FormInput } from "../../components/FormInput";
import { api } from "../../lib/api";
import { friendlyCheckoutError, moneyLabel } from "../../lib/checkout-flow";
import { toCheckoutLine } from "../../lib/storefront-cart";
import { DUTS } from "../../lib/theme";
import { cartLineKey, useCommerceCartStore } from "../../stores/commerce-cart.store";
import { desiredLineKey, useDesiredBasketStore } from "../../stores/desired-basket.store";
import type { ManualShopAddress } from "../../stores/shop-location.store";

/** Checkout for an address without coordinates. Sends a request only. Payment follows after the customer confirms the fee. */
export function ManualDeliveryCheckout({
  address,
  token,
  phone,
  onChangeAddress,
  onSent
}: {
  address: ManualShopAddress;
  token: string;
  phone: string;
  onChangeAddress: () => void;
  onSent: (checkoutId: string) => void;
}) {
  const lines = useCommerceCartStore((s) => s.lines);
  const clear = useCommerceCartStore((s) => s.clear);
  const desired = useDesiredBasketStore((s) => s.lines);
  const clearDesired = useDesiredBasketStore((s) => s.clear);
  const [contact, setContact] = useState(phone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = useRef(`manual-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  const seller = lines.some((line) => line.sellerOfferId);
  const listed = !lines.length;

  const quote = useQuery({
    queryKey: ["manual-checkout", lines.map((line) => `${cartLineKey(line)}:${line.quantity}`).join(",")],
    queryFn: () => api.commerceCartQuote({ deferDelivery: true, lines: lines.map(toCheckoutLine) }, token),
    enabled: !listed && !seller
  });

  const blocked = seller
    ? "This item needs a delivery location on the map. Change your address or use your current location."
    : (quote.data?.shopCount ?? 1) > 1
      ? "For this address, keep one shop per order."
      : listed && desired.some((line) => line.flavorPreference === "SPECIFIC" || line.flavorOptionId)
        ? "We can't confirm that flavor until a shop is selected. Choose Any flavor."
        : quote.error
          ? friendlyCheckoutError((quote.error as Error).message)
          : "";

  async function send() {
    if (busy || blocked) return;
    const contactPhone = contact.trim();
    if (contactPhone.length < 7) return setError("Enter a phone number so DUTS can reach you.");
    setBusy(true);
    setError("");
    try {
      const result = await api.requestManualDelivery(
        {
          ...(address.address ? { address: address.address } : {}),
          city: address.city,
          country: "ZW",
          contactPhone,
          idempotencyKey: key.current,
          ...(listed
            ? { items: desired.map((line) => ({ catalogProductId: line.catalogProductId, quantity: line.quantity })) }
            : { lines: lines.map(toCheckoutLine) })
        },
        token
      );
      if (listed) clearDesired();
      else clear();
      onSent(result.checkoutId);
    } catch (err) {
      setError(friendlyCheckoutError(err instanceof Error ? err.message : ""));
      setBusy(false);
    }
  }

  const empty = listed && !desired.length;
  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1 px-5" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24, paddingTop: 12 }}>
        <Text className="text-2xl font-black text-ink">YOUR DUTS ORDER</Text>
        {quote.data ? <Text className="mt-1 text-sm font-semibold text-muted">Shop: {quote.data.merchant.name}</Text> : null}

        <View className="mt-5 rounded-2xl border border-border bg-card p-4">
          <Text className="text-sm font-semibold uppercase text-muted">Deliver to</Text>
          <Text className="mt-1 text-base font-bold text-ink">{address.label}</Text>
          <Pressable onPress={onChangeAddress} className="mt-2 self-start" accessibilityRole="button" accessibilityLabel="Change delivery location">
            <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>Change</Text>
          </Pressable>
        </View>

        <View className="mt-4 rounded-2xl border border-border bg-card p-4">
          <Text className="text-sm font-semibold uppercase text-muted">Items</Text>
          {empty ? <Text className="mt-3 text-base text-muted">Your cart is empty.</Text> : null}
          {listed
            ? desired.map((line) => (
                <Text key={desiredLineKey(line)} className="mt-3 text-base text-ink">{line.quantity}× {line.name}</Text>
              ))
            : lines.map((line) => {
                const priced = quote.data?.lines.find((item) => item.productId === line.productId && (item.flavorOptionId ?? null) === (line.flavorOptionId ?? null));
                const flavor = formatFlavorCustomerLine(line.flavorPreference, line.flavorName);
                return (
                  <View key={cartLineKey(line)} className="mt-3 flex-row justify-between">
                    <View className="flex-1 pr-3">
                      <Text className="text-base text-ink">{line.quantity}× {line.name}</Text>
                      {line.variationLabel ? <Text className="text-xs text-muted">{line.variationLabel}</Text> : null}
                      {flavor ? <Text className="text-xs text-muted">{flavor}</Text> : null}
                    </View>
                    <Text className="text-base font-semibold text-ink">{moneyLabel(priced?.lineTotalCents ?? line.unitPriceCents * line.quantity)}</Text>
                  </View>
                );
              })}
        </View>

        <View className="mt-4 gap-1 rounded-2xl border border-border bg-surface p-4">
          <Text className="text-sm text-muted">Items          {listed ? "To be confirmed by DUTS" : quote.data ? moneyLabel(quote.data.subtotalCents) : "…"}</Text>
          <Text className="text-sm text-muted">Delivery       To be confirmed by DUTS</Text>
          <Text className="mt-2 text-sm leading-5 text-ink">{MANUAL_CHECKOUT_COPY}</Text>
        </View>

        <View className="mt-5">
          <FormInput label="Phone number" value={contact} onChangeText={setContact} keyboardType="phone-pad" placeholder="0771234567" maxLength={24} />
        </View>
        {blocked || error ? <Text className="mt-4 text-sm text-danger">{blocked || error}</Text> : null}
      </ScrollView>
      <View className="border-t border-border bg-background px-5 pb-5 pt-3">
        <AppButton label="Request delivery fee" onPress={() => void send()} loading={busy} disabled={busy || empty || Boolean(blocked) || (!listed && !quote.data)} />
      </View>
    </View>
  );
}
