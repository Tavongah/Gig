import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { classifyDeliveryReach, deliveryPriceGuidance, parseBigieUsdToCents } from "@gigflow/shared";
import { AppButton } from "../../components/AppButton";
import { DeliveryPriceOffer } from "../../components/bigie/DeliveryPriceOffer";
import { DUTS } from "../../lib/theme";
import { api } from "../../lib/api";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieProductRequest">;
type Kind = "PRODUCT_COLLECTION" | "CUSTOM_PRODUCT_REQUEST" | "BUY_AND_DELIVER";
type PlaceKind = "HOME" | "MEETING_POINT";
type SizeChoice = "UNSURE" | "SMALL" | "MEDIUM" | "LARGE";

const SIZE_CHOICES: Array<{ id: SizeChoice; label: string }> = [
  { id: "UNSURE", label: "Not sure" },
  { id: "SMALL", label: "Small, light" },
  { id: "MEDIUM", label: "Medium" },
  { id: "LARGE", label: "Large, heavy" }
];

export function BigieProductRequestScreen({ route, navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const [kind, setKind] = useState<Kind>("PRODUCT_COLLECTION");
  const [items, setItems] = useState(route.params?.q ?? "");
  const [quantity, setQuantity] = useState("1");
  const [brand, setBrand] = useState("");
  const [shop, setShop] = useState("");
  const [note, setNote] = useState("");
  const [pickupArea, setPickupArea] = useState("");
  const [pickupCountry, setPickupCountry] = useState("ZW");
  const [pickupCity, setPickupCity] = useState("");
  const [pickupDetail, setPickupDetail] = useState("");
  const [pickupKind, setPickupKind] = useState<PlaceKind>("HOME");
  const [dropArea, setDropArea] = useState("");
  const [dropCountry, setDropCountry] = useState("ZW");
  const [dropCity, setDropCity] = useState("");
  const [dropDetail, setDropDetail] = useState("");
  const [dropKind, setDropKind] = useState<PlaceKind>("HOME");
  const [when, setWhen] = useState("As soon as possible");
  const [sizeChoice, setSizeChoice] = useState<SizeChoice>("UNSURE");
  const [declaredValue, setDeclaredValue] = useState("");
  const [customs, setCustoms] = useState(false);
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; pickupPin: string; deliveryPin: string } | null>(null);
  const [buyBlocked, setBuyBlocked] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [productBudget, setProductBudget] = useState("");

  useEffect(() => {
    if (!session) return;
    void api.bigieMarkets(session.token).then((markets) => {
      setBuyOpen(markets.serviceAvailability?.buyAndDeliverRequests === true);
    }).catch(() => setBuyOpen(false));
  }, [session]);

  const pickupCode = pickupCountry.trim().toUpperCase();
  const dropCode = dropCountry.trim().toUpperCase();
  const international = pickupCode.length === 2 && dropCode.length === 2 && pickupCode !== dropCode;
  const cityReach = classifyDeliveryReach(pickupCity, dropCity);
  const reach = international ? "INTERNATIONAL" : cityReach;
  const guidance = useMemo(
    () =>
      deliveryPriceGuidance({
        reach: international ? null : cityReach,
        pickup: { lat: null, lng: null },
        destination: { lat: null, lng: null },
        distance: null,
        localGuidanceCents: 300,
        cityGuidanceCents: 800
      }),
    [international, cityReach]
  );

  async function submit() {
    if (!session) return;
    const names = items.trim();
    const count = Math.max(1, Math.min(99, Number(quantity) || 1));
    if (names.length < 2 || pickupArea.trim().length < 2 || pickupCity.trim().length < 2 || dropArea.trim().length < 2 || dropCity.trim().length < 2) {
      setError("Add the products, the pickup area and city, and the delivery area and city.");
      return;
    }
    if (feeCents == null) {
      setError("Confirm the delivery fee before sending the request.");
      return;
    }
    if (pickupCode.length !== 2 || dropCode.length !== 2) {
      setError("Enter the pickup country and the destination country.");
      return;
    }
    const estimatedProductAmountMinor = buyOpen && kind === "BUY_AND_DELIVER" ? parseBigieUsdToCents(productBudget) : null;
    if (buyOpen && kind === "BUY_AND_DELIVER" && (estimatedProductAmountMinor == null || estimatedProductAmountMinor < 1)) {
      setError("Enter the estimated product amount in US dollars.");
      return;
    }
    const declaredValueCents = international ? parseBigieUsdToCents(declaredValue) : null;
    if (international && (declaredValueCents == null || !customs || sizeChoice === "UNSURE")) {
      setError("For another country, enter the value and size, and confirm customs responsibility. The fee is in US dollars.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const draft = await api.bigieCreateDraft(session.token, `product-${Date.now()}`);
      const summary = [
        `${count} x ${names}`,
        brand.trim() ? `Preferred brand: ${brand.trim()}` : null,
        shop.trim() ? `Preferred shop: ${shop.trim()}` : null
      ]
        .filter(Boolean)
        .join(". ");
      await api.bigiePatchTask(session.token, draft.task.id, {
        category: "PICKUP",
        handoff: true,
        requestKind: kind,
        description: summary,
        publicDescription: summary.slice(0, 500),
        privateInstructions: note.trim() || null,
        preferredTime: when,
        recommendTransport: true,
        sizeDeclared: sizeChoice !== "UNSURE",
        parcelSize: sizeChoice === "UNSURE" ? null : sizeChoice,
        weightBand: sizeChoice === "SMALL" ? "LIGHT" : sizeChoice === "MEDIUM" ? "MEDIUM" : sizeChoice === "LARGE" ? "HEAVY" : null,
        itemCategory: "OTHER",
        customerOfferCents: feeCents,
        pickupArrangement: international ? "MEETING_POINT" : pickupKind,
        deliveryArrangement: international ? "MEETING_POINT" : dropKind,
        ...(international ? { declaredValueCents, crossBorderAcknowledged: true } : {}),
        location: {
          label: pickupArea.trim(),
          area: pickupArea.trim(),
          line: pickupDetail.trim() || null,
          city: pickupCity.trim(),
          country: pickupCode
        },
        destination: {
          label: dropArea.trim(),
          area: dropArea.trim(),
          line: dropDetail.trim() || null,
          city: dropCity.trim(),
          country: dropCode
        }
      });
      const confirmed = await api.bigieConfirmTask(session.token, draft.task.id);
      if (kind === "BUY_AND_DELIVER" && estimatedProductAmountMinor != null) {
        await api.bigieCreatePurchase(session.token, {
          taskId: confirmed.task.id,
          productDescription: summary,
          quantity: count,
          shopName: shop.trim() || null,
          referenceNote: note.trim() || null,
          estimatedProductAmountMinor,
          currency: "USD"
        });
      }
      setDone({
        id: confirmed.task.id,
        pickupPin: confirmed.secrets?.pickupPin ?? "",
        deliveryPin: confirmed.secrets?.deliveryPin ?? ""
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request was not sent.");
    } finally {
      setBusy(false);
    }
  }

  if (!session) {
    return (
      <View className="flex-1 bg-background px-5 pt-8">
        <Text className="text-2xl font-black text-ink">Request a product</Text>
        <Text className="mt-3 text-base text-ink">Sign in to send this request.</Text>
      </View>
    );
  }

  if (done) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Text className="text-2xl font-black text-ink">Request sent</Text>
        <Text className="text-base leading-6 text-ink">Bigies can accept your delivery fee or offer another amount. You choose before anyone is assigned.</Text>
        {done.pickupPin ? <Text className="text-base text-ink">Pickup code {done.pickupPin}</Text> : null}
        {done.deliveryPin ? <Text className="text-base text-ink">Delivery code {done.deliveryPin}</Text> : null}
        <Text className="text-sm leading-5 text-muted">Keep these codes. The street address stays private until you accept a Bigie.</Text>
        <AppButton label="My requests" onPress={() => navigation.navigate("BigieRequests")} />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 12 }}>
      <Text className="text-2xl font-black text-ink">Request a product</Text>
      <Text className="text-sm leading-5 text-muted">
        {reach === "INTERNATIONAL"
          ? "International. Meeting points are the default. The delivery fee is in US dollars. One country must be Zimbabwe."
          : reach === "CITY_TO_CITY"
            ? "City-to-city"
            : reach === "LOCAL"
              ? "Local"
              : "Add both cities to classify the delivery."}
      </Text>
      <Choice label="Collect items I already paid for" selected={kind === "PRODUCT_COLLECTION" && !buyBlocked} onPress={() => { setKind("PRODUCT_COLLECTION"); setBuyBlocked(false); }} />
      <Choice label="Find items that are not listed" selected={kind === "CUSTOM_PRODUCT_REQUEST" && !buyBlocked} onPress={() => { setKind("CUSTOM_PRODUCT_REQUEST"); setBuyBlocked(false); }} />
      <Choice
        label="Buy this for me"
        selected={buyOpen ? kind === "BUY_AND_DELIVER" : buyBlocked}
        onPress={() => {
          if (!buyOpen) {
            setBuyBlocked(true);
            return;
          }
          setKind("BUY_AND_DELIVER");
          setBuyBlocked(false);
        }}
      />
      {buyBlocked ? (
        <Text className="text-sm leading-5 text-ink">
          Purchasing stays unavailable. DUTS has no approved merchant payout and no funded reimbursement, so a Bigie is not asked to spend their own money. Choose collection or a find request instead.
        </Text>
      ) : null}
      {buyOpen && kind === "BUY_AND_DELIVER" ? (
        <Field label="Estimated product amount" value={productBudget} onChangeText={setProductBudget} placeholder="USD amount" />
      ) : null}
      <Field label="Products" value={items} onChangeText={setItems} placeholder="Rice, cooking oil, or a grocery list" />
      <Field label="Quantity" value={quantity} onChangeText={setQuantity} placeholder="1" />
      <Field label="Preferred brand" value={brand} onChangeText={setBrand} placeholder="Optional" />
      <Field label="Preferred shop" value={shop} onChangeText={setShop} placeholder="Optional" />
      <Field label="Collection note" value={note} onChangeText={setNote} placeholder="Shared after you accept a Bigie" />
      <Text className="text-base font-bold text-ink">Pickup</Text>
      <Arrangement value={pickupKind} onChange={setPickupKind} />
      <Field label="Pickup country" value={pickupCountry} onChangeText={setPickupCountry} placeholder="ZW" />
      <Field label="Pickup area" value={pickupArea} onChangeText={setPickupArea} placeholder="Avondale or a shopping centre" />
      <Field label="Pickup city" value={pickupCity} onChangeText={setPickupCity} placeholder="Harare" />
      <Field label="Pickup detail" value={pickupDetail} onChangeText={setPickupDetail} placeholder="Street or meeting point. Kept private." />
      <Text className="text-base font-bold text-ink">Delivery</Text>
      <Arrangement value={dropKind} onChange={setDropKind} />
      <Field label="Delivery country" value={dropCountry} onChangeText={setDropCountry} placeholder="ZW" />
      <Field label="Delivery area" value={dropArea} onChangeText={setDropArea} placeholder="Belvedere or a bus station" />
      <Field label="Delivery city" value={dropCity} onChangeText={setDropCity} placeholder="Harare" />
      <Field label="Delivery detail" value={dropDetail} onChangeText={setDropDetail} placeholder="Street or meeting point. Kept private." />
      <Text className="text-base font-bold text-ink">Size</Text>
      <Text className="text-sm leading-5 text-muted">These are carrying limits, not a weighed parcel. Not sure is shown to a van, bakkie, or truck.</Text>
      <View className="flex-row flex-wrap gap-2">
        {SIZE_CHOICES.map((option) => (
          <Pressable key={option.id} onPress={() => setSizeChoice(option.id)} className="rounded-full border px-3 py-2" style={{ borderColor: sizeChoice === option.id ? DUTS.purple : DUTS.border }}>
            <Text className="text-sm text-ink">{option.label}</Text>
          </Pressable>
        ))}
      </View>
      <Text className="text-base font-bold text-ink">When</Text>
      <View className="flex-row flex-wrap gap-2">
        {["As soon as possible", "Later today", "Tomorrow"].map((option) => (
          <Pressable key={option} onPress={() => setWhen(option)} className="rounded-full border px-3 py-2" style={{ borderColor: when === option ? DUTS.purple : DUTS.border }}>
            <Text className="text-sm text-ink">{option}</Text>
          </Pressable>
        ))}
      </View>
      {international ? (
        <>
          <Field label="Declared value in USD" value={declaredValue} onChangeText={setDeclaredValue} placeholder="40.00" />
          <Pressable accessibilityRole="button" onPress={() => setCustoms((current) => !current)} className="min-h-[44px] justify-center">
            <Text className="text-base text-ink">
              {customs
                ? "I declared the contents and value. Restricted goods are not included. I am responsible for customs charges."
                : "Tap to confirm the contents, restricted goods, and customs responsibility."}
            </Text>
          </Pressable>
        </>
      ) : null}
      <DeliveryPriceOffer
        guidance={guidance}
        disabled={busy}
        onConfirm={(amount) => {
          const cents = parseBigieUsdToCents(amount);
          if (cents != null) setFeeCents(cents);
        }}
      />
      <Text className="text-sm text-muted">Proposed delivery fee {feeCents == null ? "Confirm an amount" : `$${(feeCents / 100).toFixed(2)}`}</Text>
      {error ? <Text className="text-sm text-danger">{error}</Text> : null}
      <AppButton label={busy ? "Sending…" : "Send request"} disabled={busy || buyBlocked || feeCents == null} onPress={() => void submit()} />
    </ScrollView>
  );
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="radio" accessibilityState={{ selected }} className="rounded-2xl border px-4 py-3" style={{ borderColor: selected ? DUTS.purple : DUTS.border }}>
      <Text className="text-base font-semibold text-ink">{label}</Text>
    </Pressable>
  );
}

function Arrangement({ value, onChange }: { value: PlaceKind; onChange: (value: PlaceKind) => void }) {
  return (
    <View className="flex-row gap-2">
      <Choice label="Home or business" selected={value === "HOME"} onPress={() => onChange("HOME")} />
      <Choice label="Meeting point" selected={value === "MEETING_POINT"} onPress={() => onChange("MEETING_POINT")} />
    </View>
  );
}

function Field({ label, value, onChangeText, placeholder }: { label: string; value: string; onChangeText: (value: string) => void; placeholder: string }) {
  return (
    <View className="gap-1">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} className="rounded-2xl border border-border bg-white px-4 py-3 text-base text-ink" />
    </View>
  );
}
