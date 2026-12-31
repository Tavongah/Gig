import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMutation, useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { AppButton } from "../../components/AppButton";
import { DeliveryPriceOffer } from "../../components/bigie/DeliveryPriceOffer";
import { api, ApiRequestError } from "../../lib/api";
import { friendlyCheckoutError, moneyLabel } from "../../lib/checkout-flow";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";
import { ManualDeliveryCheckout } from "./ManualDeliveryCheckout";
import { useShopLocationStore } from "../../stores/shop-location.store";
import { cartLineKey, useCommerceCartStore } from "../../stores/commerce-cart.store";
import { applyMerchantCatalogCart, toCheckoutLine } from "../../lib/storefront-cart";
import { useDesiredBasketStore } from "../../stores/desired-basket.store";
import { formatFlavorCustomerLine, parseNewDeliveryUsdToCents, resolveCustomerPrimaryMerchant } from "@gigflow/shared";
import { SellerPilotCheckout } from "./SellerPilotCheckout";

type Props = NativeStackScreenProps<RootStackParamList, "CommerceCheckout">;
type PayMethod = "CASH" | "ECOCASH";
type ShownTotals = {
  deliveryFeeCents: number;
  totalCents: number;
  subtotalCents: number;
  serviceFeeCents: number;
};

function readUpdatedTotals(error: unknown): ShownTotals | null {
  if (!(error instanceof ApiRequestError) || error.code !== "PRICE_CHANGED" || !error.errors) return null;
  const deliveryFeeCents = Number(error.errors.deliveryFeeCents);
  const totalCents = Number(error.errors.totalCents);
  if (!Number.isInteger(deliveryFeeCents) || !Number.isInteger(totalCents)) return null;
  const subtotalCents = Number(error.errors.subtotalCents);
  const serviceFeeCents = Number(error.errors.serviceFeeCents);
  return {
    deliveryFeeCents,
    totalCents,
    subtotalCents: Number.isInteger(subtotalCents) ? subtotalCents : 0,
    serviceFeeCents: Number.isInteger(serviceFeeCents) ? serviceFeeCents : 0
  };
}

export function CommerceCheckoutScreen({ navigation }: Props) {
  const insets = useSafeAreaInsets();
  const session = useSessionStore((s) => s.session);
  const token = session?.token;
  const user = session?.user;
  const location = useShopLocationStore((s) => s.location);
  const manualAddress = useShopLocationStore((s) => s.manualAddress);
  const lines = useCommerceCartStore((s) => s.lines);
  const clear = useCommerceCartStore((s) => s.clear);
  const desired = useDesiredBasketStore((s) => s.lines);
  const removeDesiredMany = useDesiredBasketStore((s) => s.removeMany);
  const clearDesired = useDesiredBasketStore((s) => s.clear);
  const demandOnce = useRef(false);
  const sellerLines = lines.filter((line) => line.sellerOfferId);
  const sellerCart =
    sellerLines.length > 0 && sellerLines.length === lines.length && new Set(sellerLines.map((line) => line.sellerOfferId)).size === 1;
  const [method, setMethod] = useState<PayMethod>("CASH");
  const [ecoCashPhone, setEcoCashPhone] = useState(user?.phoneNumber ?? "");
  const [error, setError] = useState("");
  const [updatedTotals, setUpdatedTotals] = useState<ShownTotals | null>(null);
  const [proposedCents, setProposedCents] = useState<number | null>(null);
  const checkoutKey = useRef(`mkt-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
  const lineKey = lines.map((l) => `${cartLineKey(l)}:${l.quantity}`).join(",");

  useEffect(() => {
    if (!session) navigation.replace("GuestCheckoutChoice");
  }, [session, navigation]);

  useEffect(() => {
    if (session && !location && !manualAddress && lines.length) {
      navigation.replace("ShopLocation", { next: "checkout" });
    }
  }, [session, location, manualAddress, lines.length, navigation]);

  const prepQuery = useQuery({
    queryKey: [
      "checkout-prep",
      location?.latitude,
      location?.longitude,
      location?.label,
      location?.locationMode,
      lines.map((l) => `${cartLineKey(l)}:${l.quantity}`).join(",")
    ],
    queryFn: () =>
      api.commerceCheckoutPrepare(
        {
          lat: location!.latitude,
          lng: location!.longitude,
          deliveryLabel: location!.label,
          locationMode: location!.locationMode,
          lines: lines.map(toCheckoutLine)
        },
        token
      ),
    enabled: Boolean(session && token && location && lines.length && !sellerCart)
  });

  useEffect(() => {
    setUpdatedTotals(null);
  }, [location?.latitude, location?.longitude, lineKey]);

  useEffect(() => {
    if (prepQuery.error) setError(friendlyCheckoutError((prepQuery.error as Error).message));
    else if (lines.length && !updatedTotals) setError("");
  }, [prepQuery.error, lines.length, updatedTotals]);

  useEffect(() => {
    if (!session || !token || !location || lines.length || !desired.length || sellerCart || demandOnce.current) return;
    demandOnce.current = true;
    const imageByCatalog = new Map(desired.map((line) => [line.catalogProductId, line.imageUrl]));
    const items = desired.map((line) => ({
      catalogProductId: line.catalogProductId,
      quantity: line.quantity,
      flavorOptionId: line.flavorOptionId ?? null,
      flavorPreference: line.flavorPreference ?? null,
      flavorName: line.flavorName ?? null
    }));
    void api
      .commerceCatalogDemand(
        {
          lat: location.latitude,
          lng: location.longitude,
          deliveryLabel: location.label,
          locationMode: location.locationMode,
          items
        },
        token
      )
      .then((result) => {
        if (result.fulfillment === "MERCHANT") {
          applyMerchantCatalogCart(result, imageByCatalog);
          removeDesiredMany(result.cartLines.map((line) => line.catalogProductId).filter(Boolean));
          return;
        }
        clearDesired();
        navigation.replace("CommerceOrderDetail", { orderId: result.checkoutId });
      })
      .catch((err: Error) => setError(friendlyCheckoutError(err.message)));
  }, [session, token, location, lines.length, desired, sellerCart, navigation, removeDesiredMany, clearDesired]);

  const checkoutMut = useMutation({
    mutationFn: async () => {
      if (!token || !user) throw new Error("Sign in to check out.");
      if (!location) throw new Error("Tell us where to deliver.");
      if (!lines.length) throw new Error("Your cart is empty.");
      const shown = updatedTotals ?? prepQuery.data;
      if (!shown || !("deliveryFeeCents" in shown) || !("totalCents" in shown)) {
        throw new Error("Review the delivery fee before placing the order.");
      }
      const negotiated = prepQuery.data?.marketplaceDelivery?.enabled === true;
      if (negotiated && proposedCents == null) {
        throw new Error("Confirm the delivery fee before placing the order.");
      }
      const deliveryFeeCents = negotiated ? proposedCents! : shown.deliveryFeeCents;
      const serviceFeeCents = shown.serviceFeeCents;
      const subtotalCents = shown.subtotalCents;
      return api.commerceCheckout(
        {
          lat: location.latitude,
          lng: location.longitude,
          deliveryLabel: location.label,
          locationMode: location.locationMode,
          lines: lines.map(toCheckoutLine),
          paymentMethod: method,
          customerPhone: method === "ECOCASH" ? ecoCashPhone.trim() : user.phoneNumber ?? undefined,
          confirmFeeCents: deliveryFeeCents,
          confirmTotalCents: subtotalCents + deliveryFeeCents + serviceFeeCents,
          ...(negotiated ? { proposedDeliveryFeeCents: deliveryFeeCents, idempotencyKey: checkoutKey.current } : {})
        },
        token
      );
    },
    onSuccess: (res) => {
      if (res.demonstration) {
        setError(res.message ?? "This is a review demonstration. No order was created.");
        return;
      }
      if (!res.order?.id) {
        setError("We've got your request. We're checking availability and prices and will confirm the total before payment.");
        return;
      }
      clear();
      navigation.replace("CommerceOrderDetail", { orderId: res.order.id });
    },
    onError: (e: Error) => {
      const next = readUpdatedTotals(e);
      if (next) {
        setUpdatedTotals(next);
        setError(e.message);
        return;
      }
      setError(friendlyCheckoutError(e.message));
    }
  });

  if (!session || !token || !user) {
    return null;
  }

  if (!location && manualAddress) {
    return (
      <ManualDeliveryCheckout
        key={manualAddress.label}
        address={manualAddress}
        token={token}
        phone={user.phoneNumber ?? ""}
        onChangeAddress={() => navigation.navigate("ShopLocation")}
        onSent={(orderId) => navigation.replace("CommerceOrderDetail", { orderId })}
      />
    );
  }

  if (!location) {
    return null;
  }

  if (sellerCart && sellerLines[0]) {
    return (
      <SellerPilotCheckout
        line={sellerLines[0]}
        location={{ latitude: location.latitude, longitude: location.longitude, label: location.label }}
        token={token}
        contactName={user.fullName ?? "Customer"}
        contactPhone={user.phoneNumber ?? ""}
        onPlaced={clear}
      />
    );
  }

  if (sellerLines.length > 0) {
    return (
      <View className="flex-1 bg-background px-5 pt-8">
        <Text className="text-2xl font-black text-ink">YOUR DUTS ORDER</Text>
        <Text className="mt-4 text-base text-ink">Finish your current order before adding this item.</Text>
      </View>
    );
  }

  if (
    prepQuery.data &&
    "acceptedRequest" in prepQuery.data &&
    (prepQuery.data as { acceptedRequest?: boolean }).acceptedRequest
  ) {
    return (
      <View className="flex-1 bg-background px-5 pt-8">
        <Text className="text-2xl font-black text-ink">YOUR DUTS ORDER</Text>
        <Text className="mt-4 text-base text-ink">We've got your request.</Text>
        <Text className="mt-2 text-base text-ink">
          We're checking availability and prices and will confirm the total before payment.
        </Text>
      </View>
    );
  }

  if (!lines.length && desired.length && !sellerCart) {
    return (
      <View className="flex-1 bg-background px-5 pt-8">
        <Text className="text-2xl font-black text-ink">YOUR DUTS ORDER</Text>
        <Text className="mt-4 text-base text-ink">{error || "Checking your request…"}</Text>
      </View>
    );
  }

  const quote = prepQuery.data;
  const primaryShop = quote
    ? resolveCustomerPrimaryMerchant(
        (quote.merchants ?? []).map((shop) => ({
          merchantId: shop.id,
          merchantName: shop.name,
          quantity: shop.itemCount,
          subtotalCents: shop.itemsSubtotalCents
        }))
      ) ?? { merchantId: quote.merchant.id, merchantName: quote.merchant.name }
    : null;
  const placing = checkoutMut.isPending;
  const ready = Boolean(quote) && !prepQuery.isFetching && !placing;
  const negotiatedCheckout = quote?.marketplaceDelivery?.enabled === true;
  const shownTotal = negotiatedCheckout
    ? proposedCents != null && quote
      ? quote.subtotalCents + proposedCents + quote.serviceFeeCents
      : null
    : updatedTotals?.totalCents ?? quote?.totalCents;
  const placeLabel =
    quote && shownTotal != null
      ? placing
        ? "Placing order…"
        : negotiatedCheckout
          ? `PLACE ORDER • ${moneyLabel(shownTotal)}`
          : updatedTotals
            ? `CONFIRM TOTAL • ${moneyLabel(updatedTotals.totalCents)}`
            : `PLACE ORDER • ${moneyLabel(shownTotal)}`
      : negotiatedCheckout
        ? "CONFIRM DELIVERY FEE"
        : "PLACE ORDER";

  return (
    <View className="flex-1 bg-background">
      <ScrollView className="flex-1 px-5" contentContainerStyle={{ paddingBottom: 24 + insets.bottom, paddingTop: 12 }}>
        <Text className="text-2xl font-black text-ink">YOUR DUTS ORDER</Text>
        {primaryShop ? (
          <Text className="mt-1 text-sm font-semibold text-muted">Shop: {primaryShop.merchantName}</Text>
        ) : null}
        {prepQuery.isFetching && !quote ? (
          <Text className="mt-4 text-base text-muted">Getting your order ready…</Text>
        ) : null}

        <View className="mt-5 rounded-2xl border border-border bg-card p-4">
          <Text className="text-sm font-semibold uppercase text-muted">Deliver to</Text>
          <Text className="mt-1 text-base font-bold text-ink">{location.label}</Text>
          <Pressable
            onPress={() => navigation.navigate("ShopLocation")}
            className="mt-2 self-start"
            accessibilityRole="button"
            accessibilityLabel="Change delivery location"
          >
            <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
              Change
            </Text>
          </Pressable>
        </View>

        <View className="mt-4 rounded-2xl border border-border bg-card p-4">
          <Text className="text-sm font-semibold uppercase text-muted">Items</Text>
          {quote
            ? quote.lines.map((line, idx) => (
                <View key={`${line.productId}-${line.flavorOptionId ?? "ANY"}-${idx}`} className="mt-3 flex-row justify-between">
                  <View className="flex-1 pr-3">
                    <Text className="text-base text-ink">
                      {line.quantity}× {line.productName}
                    </Text>
                    {line.variationLabel ? <Text className="text-xs text-muted">{line.variationLabel}</Text> : null}
                    {line.deliveryEstimateLabel ? (
                      <Text className="text-xs text-muted">Estimated delivery · {line.deliveryEstimateLabel}</Text>
                    ) : null}
                    {formatFlavorCustomerLine(line.flavorPreference, line.flavorName) ? (
                      <Text className="text-xs text-muted">
                        {formatFlavorCustomerLine(line.flavorPreference, line.flavorName)}
                      </Text>
                    ) : null}
                  </View>
                  <Text className="text-base font-semibold text-ink">{moneyLabel(line.lineTotalCents)}</Text>
                </View>
              ))
            : lines.map((line) => (
                <View key={cartLineKey(line)} className="mt-3 flex-row justify-between">
                  <View className="flex-1 pr-3">
                    <Text className="text-base text-ink">
                      {line.quantity}× {line.name}
                    </Text>
                    {line.variationLabel ? <Text className="text-xs text-muted">{line.variationLabel}</Text> : null}
                    {line.deliveryEstimateLabel ? (
                      <Text className="text-xs text-muted">Estimated delivery · {line.deliveryEstimateLabel}</Text>
                    ) : null}
                    {formatFlavorCustomerLine(line.flavorPreference, line.flavorName) ? (
                      <Text className="text-xs text-muted">
                        {formatFlavorCustomerLine(line.flavorPreference, line.flavorName)}
                      </Text>
                    ) : null}
                  </View>
                  <Text className="text-base font-semibold text-ink">
                    {moneyLabel(line.unitPriceCents * line.quantity)}
                  </Text>
                </View>
              ))}
        </View>

        {quote?.marketplaceDelivery?.enabled ? (
          <View className="mt-4 gap-3">
            <Text className="text-sm text-muted">Items {moneyLabel(quote.subtotalCents)}</Text>
            <DeliveryPriceOffer
              guidance={quote.marketplaceDelivery.guidance}
              disabled={placing}
              onConfirm={(amount) => {
                const cents = parseNewDeliveryUsdToCents(amount);
                if (cents != null) setProposedCents(cents);
              }}
            />
            <Text className="text-sm text-muted">Proposed delivery fee {proposedCents != null ? moneyLabel(proposedCents) : "Confirm an amount"}</Text>
            <Text className="text-lg font-black text-ink">
              Proposed total {proposedCents != null ? moneyLabel(quote.subtotalCents + proposedCents + quote.serviceFeeCents) : "—"}
            </Text>
          </View>
        ) : quote ? (
          <View className="mt-4 gap-1 rounded-2xl border border-border bg-surface p-4">
            <Text className="text-sm text-muted">Items          {moneyLabel(updatedTotals?.subtotalCents ?? quote.subtotalCents)}</Text>
            <Text className="text-sm text-muted">Delivery       {moneyLabel(updatedTotals?.deliveryFeeCents ?? quote.deliveryFeeCents)}</Text>
            {(updatedTotals?.serviceFeeCents ?? quote.serviceFeeCents) > 0 ? (
              <Text className="text-sm text-muted">Service        {moneyLabel(updatedTotals?.serviceFeeCents ?? quote.serviceFeeCents)}</Text>
            ) : null}
            <Text className="mt-2 text-lg font-black text-ink">Total          {moneyLabel(updatedTotals?.totalCents ?? quote.totalCents)}</Text>
          </View>
        ) : null}

        <Text className="mt-6 text-lg font-extrabold text-ink">Payment</Text>
        {(["ECOCASH", "CASH"] as const).map((m) => (
          <Pressable
            key={m}
            onPress={() => setMethod(m)}
            className="mt-2 rounded-2xl border px-4 py-3.5"
            style={{
              borderColor: method === m ? DUTS.purple : DUTS.border,
              backgroundColor: method === m ? "#F5F0FF" : DUTS.card
            }}
            accessibilityRole="radio"
            accessibilityState={{ selected: method === m }}
            accessibilityLabel={m === "CASH" ? "Cash on delivery" : "EcoCash USD"}
          >
            <Text className="font-bold text-ink">{m === "CASH" ? "Cash on delivery" : "EcoCash USD"}</Text>
          </Pressable>
        ))}
        {method === "ECOCASH" ? (
          <View className="mt-3">
            <Text className="mb-2 text-sm font-semibold text-ink">EcoCash number</Text>
            <TextInput
              value={ecoCashPhone}
              onChangeText={setEcoCashPhone}
              keyboardType="phone-pad"
              placeholder="0771234567"
              className="rounded-2xl border border-border bg-card px-4 py-3 text-base text-ink"
              accessibilityLabel="EcoCash number"
            />
            <Text className="mt-2 text-sm text-muted">Check your phone to approve payment.</Text>
          </View>
        ) : (
          <Text className="mt-3 text-sm text-muted">Pay when your order arrives.</Text>
        )}

        {error ? <Text className="mt-4 text-sm text-danger">{error}</Text> : null}
      </ScrollView>
      <View className="border-t border-border bg-background px-5 pb-5 pt-3">
        <AppButton
          label={placeLabel}
          onPress={() => {
            if (!ready || placing) return;
            checkoutMut.mutate();
          }}
          disabled={!ready || !lines.length || (method === "ECOCASH" && !ecoCashPhone.trim()) || (quote?.marketplaceDelivery?.enabled === true && proposedCents == null)}
          loading={placing}
        />
      </View>
    </View>
  );
}
