import { useEffect, useMemo, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { classifyDeliveryReach, deliveryPriceGuidance, parseBigieUsdToCents, parseNewDeliveryUsdToCents } from "@gigflow/shared";
import { AppButton } from "../../components/AppButton";
import { DeliveryPriceOffer } from "../../components/bigie/DeliveryPriceOffer";
import { DUTS } from "../../lib/theme";
import { api } from "../../lib/api";
import { SUPPORT_EMAIL } from "../../lib/support";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

const COUNTRY_CHOICES: Array<{ code: string; name: string }> = [
  { code: "ZW", name: "Zimbabwe" },
  { code: "ZA", name: "South Africa" },
  { code: "BW", name: "Botswana" },
  { code: "ZM", name: "Zambia" },
  { code: "MZ", name: "Mozambique" },
  { code: "MW", name: "Malawi" },
  { code: "GB", name: "United Kingdom" },
  { code: "US", name: "United States" },
  { code: "AU", name: "Australia" },
  { code: "CA", name: "Canada" },
  { code: "AE", name: "United Arab Emirates" },
  { code: "CN", name: "China" },
  { code: "NG", name: "Nigeria" },
  { code: "KE", name: "Kenya" },
  { code: "IN", name: "India" },
  { code: "DE", name: "Germany" },
  { code: "FR", name: "France" },
  { code: "NL", name: "Netherlands" },
  { code: "IE", name: "Ireland" },
  { code: "NZ", name: "New Zealand" },
  { code: "QA", name: "Qatar" },
  { code: "SA", name: "Saudi Arabia" }
];

type Props = NativeStackScreenProps<RootStackParamList, "BigieProductRequest">;
type Kind = "PRODUCT_COLLECTION" | "CUSTOM_PRODUCT_REQUEST" | "BUY_AND_DELIVER";
type PlaceKind = "HOME" | "MEETING_POINT";
type SizeChoice = "UNSURE" | "SMALL" | "MEDIUM" | "LARGE";
type Scope = "local" | "international";

const SIZE_CHOICES: Array<{ id: SizeChoice; label: string }> = [
  { id: "UNSURE", label: "Not sure" },
  { id: "SMALL", label: "Small, light" },
  { id: "MEDIUM", label: "Medium" },
  { id: "LARGE", label: "Large, heavy" }
];

export function BigieProductRequestScreen({ route, navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const requestedScope: Scope = route.params?.scope === "international" ? "international" : "local";
  const [scope, setScope] = useState<Scope>(requestedScope);
  const [kind, setKind] = useState<Kind>(route.params?.q ? "CUSTOM_PRODUCT_REQUEST" : "PRODUCT_COLLECTION");
  const [items, setItems] = useState(route.params?.q ?? "");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [pickupArea, setPickupArea] = useState("");
  const [pickupCountry, setPickupCountry] = useState(requestedScope === "international" ? "" : "ZW");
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
  const [weightKg, setWeightKg] = useState("");
  const [declaredValue, setDeclaredValue] = useState("");
  const [customs, setCustoms] = useState(false);
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; pickupPin: string; deliveryPin: string; awaiting: boolean } | null>(null);
  const [buyBlocked, setBuyBlocked] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [productBudget, setProductBudget] = useState("");
  const [corridorMessage, setCorridorMessage] = useState<string | null>(null);
  const [corridorOpen, setCorridorOpen] = useState(requestedScope !== "international");
  const [intakeOpen, setIntakeOpen] = useState(requestedScope !== "international");
  const [preferredDate, setPreferredDate] = useState("");
  const [showDetails, setShowDetails] = useState(Boolean(route.params?.q));

  useEffect(() => {
    setScope(requestedScope);
    if (requestedScope === "local") {
      setPickupCountry("ZW");
      setDropCountry("ZW");
      setCorridorOpen(true);
      setIntakeOpen(true);
      setCorridorMessage(null);
    }
  }, [requestedScope]);

  useEffect(() => {
    if (!session) return;
    void api.bigieMarkets(session.token).then((markets) => {
      setBuyOpen(markets.serviceAvailability?.buyAndDeliverRequests === true);
    }).catch(() => setBuyOpen(false));
  }, [session]);

  const pickupCode = (scope === "local" ? "ZW" : pickupCountry).trim().toUpperCase();
  const dropCode = (scope === "local" ? "ZW" : dropCountry).trim().toUpperCase();
  const international = scope === "international" || (pickupCode.length === 2 && dropCode.length === 2 && pickupCode !== dropCode);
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

  useEffect(() => {
    if (!session || scope !== "international") return;
    if (pickupCode.length !== 2 || dropCode.length !== 2) {
      setCorridorOpen(false);
      setIntakeOpen(false);
      setCorridorMessage(null);
      return;
    }
    let cancel = false;
    void api
      .bigieRoute(session.token, pickupCode, dropCode)
      .then((routeCheck) => {
        if (cancel) return;
        const intake = routeCheck.requestIntakeAvailable === true;
        const fulfilment = routeCheck.requestAvailable === true;
        setIntakeOpen(intake);
        setCorridorOpen(fulfilment);
        setCorridorMessage(
          intake
            ? fulfilment
              ? null
              : "This request will be saved as awaiting availability and confirmation. DUTS will not collect payment or assign a Bigie until the route is confirmed."
            : routeCheck.message?.trim() || "International delivery needs Zimbabwe at one end."
        );
      })
      .catch(() => {
        if (cancel) return;
        setCorridorOpen(false);
        setIntakeOpen(false);
        setCorridorMessage("This international route could not be checked.");
      });
    return () => {
      cancel = true;
    };
  }, [session, scope, pickupCode, dropCode]);

  async function submit() {
    if (!session) {
      navigation.navigate("MainTabs", {
        screen: "SignIn",
        params: { screen: "Login", params: { customerOnly: true } }
      });
      return;
    }
    const names = items.trim();
    const count = Math.max(1, Math.min(99, Number(quantity) || 1));
    if (names.length < 2 || pickupArea.trim().length < 2 || pickupCity.trim().length < 2 || dropArea.trim().length < 2 || dropCity.trim().length < 2) {
      setError("Add the items, the pickup place, and the delivery place.");
      return;
    }
    if (feeCents == null) {
      setError("Confirm the delivery fee before sending the request.");
      return;
    }
    if (pickupCode.length !== 2 || dropCode.length !== 2) {
      setError("Choose the pickup country and the delivery country.");
      return;
    }
    if (scope === "international" && pickupCode === dropCode) {
      setError("International delivery needs two different countries, and one of them must be Zimbabwe.");
      return;
    }
    if (scope === "international" && !intakeOpen) {
      setError(corridorMessage || "International delivery needs Zimbabwe at one end.");
      return;
    }
    const estimatedProductAmountMinor = buyOpen && kind === "BUY_AND_DELIVER" ? parseBigieUsdToCents(productBudget) : null;
    if (buyOpen && kind === "BUY_AND_DELIVER" && (estimatedProductAmountMinor == null || estimatedProductAmountMinor < 1)) {
      setError("Enter the estimated product amount in US dollars.");
      return;
    }
    const declaredValueCents = international ? parseBigieUsdToCents(declaredValue) : null;
    if (international && (declaredValueCents == null || !customs || sizeChoice === "UNSURE")) {
      setError("For another country, enter the value and size, and confirm customs responsibility.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const draft = await api.bigieCreateDraft(session.token, `delivery-${Date.now()}`);
      const summary = `${count} x ${names}`.slice(0, 500);
      const kilos = Number(weightKg);
      const weightBand =
        sizeChoice === "SMALL" ? "LIGHT" : sizeChoice === "MEDIUM" ? "MEDIUM" : sizeChoice === "LARGE" ? "HEAVY" : Number.isFinite(kilos) && kilos > 0 ? (kilos <= 5 ? "LIGHT" : kilos <= 15 ? "MEDIUM" : "HEAVY") : null;
      await api.bigiePatchTask(session.token, draft.task.id, {
        category: "PICKUP",
        handoff: true,
        requestKind: kind,
        description: summary.length >= 8 ? summary : `${summary} delivery`,
        publicDescription: summary,
        privateInstructions: note.trim() || null,
        preferredTime: preferredDate.trim() ? `${when} · ${preferredDate.trim()}` : when,
        recommendTransport: true,
        sizeDeclared: sizeChoice !== "UNSURE" || Boolean(weightBand),
        parcelSize: sizeChoice === "UNSURE" ? null : sizeChoice,
        weightBand,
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
          shopName: null,
          referenceNote: note.trim() || null,
          estimatedProductAmountMinor,
          currency: "USD"
        });
      }
      setDone({
        id: confirmed.task.id,
        pickupPin: confirmed.secrets?.pickupPin ?? "",
        deliveryPin: confirmed.secrets?.deliveryPin ?? "",
        awaiting: confirmed.task.awaitingAvailability === true
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "The request was not sent.");
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Text className="text-2xl font-black text-ink">Request sent</Text>
        <Text className="text-base leading-6 text-ink">
          {done.awaiting
            ? "This international request is awaiting availability and confirmation. DUTS will not collect payment or assign a Bigie until the route is confirmed."
            : "Bigies can accept your delivery fee or offer another amount. You choose before anyone is assigned."}
        </Text>
        {done.pickupPin ? <Text className="text-base text-ink">Pickup code {done.pickupPin}</Text> : null}
        {done.deliveryPin ? <Text className="text-base text-ink">Delivery code {done.deliveryPin}</Text> : null}
        {done.awaiting ? null : <Text className="text-sm leading-5 text-muted">Keep these codes. The street address stays private until you accept a Bigie.</Text>}
        <AppButton label="Track this delivery" onPress={() => navigation.navigate("BigieChat", { taskId: done.id })} />
        <AppButton label="My deliveries" variant="secondary" onPress={() => navigation.navigate("BigieRequests")} />
      </ScrollView>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, paddingBottom: 40, gap: 12 }}>
      <Text className="text-2xl font-black text-ink">Request a delivery</Text>
      {!session ? (
        <View className="gap-3 rounded-2xl border border-border bg-white p-4">
          <Text className="text-base text-ink">You can explore this request now. Sign in to send it.</Text>
          <AppButton
            label="Sign in"
            onPress={() =>
              navigation.navigate("MainTabs", {
                screen: "SignIn",
                params: { screen: "Login", params: { customerOnly: true } }
              })
            }
          />
        </View>
      ) : null}
      <View className="flex-row gap-2">
        {(["local", "international"] as const).map((key) => (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={key === "local" ? "Local" : "International"}
            onPress={() => {
              setScope(key);
              if (key === "local") {
                setPickupCountry("ZW");
                setDropCountry("ZW");
                setCorridorOpen(true);
                setCorridorMessage(null);
              } else {
                setPickupCountry("");
                setDropCountry("ZW");
              }
            }}
            className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border"
            style={{
              backgroundColor: scope === key ? DUTS.purple : DUTS.card,
              borderColor: scope === key ? DUTS.purple : DUTS.border
            }}
          >
            <Text className="text-base font-bold" style={{ color: scope === key ? "#FFFFFF" : DUTS.ink }}>
              {key === "local" ? "Local" : "International"}
            </Text>
          </Pressable>
        ))}
      </View>
      {scope === "local" ? (
        <Text className="text-sm leading-5 text-muted">
          {reach === "CITY_TO_CITY" ? "City-to-city delivery is part of Local." : "Local delivery in Zimbabwe, including city-to-city."}
        </Text>
      ) : (
        <Text className="text-sm leading-5 text-muted">International delivery uses the same request. One country must be Zimbabwe.</Text>
      )}

      {scope === "international" ? (
        <>
          <CountryPick label="Pickup country" value={pickupCountry} onChange={setPickupCountry} />
          <Field label="Pickup country code" value={pickupCountry} onChangeText={(value) => setPickupCountry(value.trim().toUpperCase())} placeholder="ZW" autoCapitalize="characters" />
          <CountryPick label="Delivery country" value={dropCountry} onChange={setDropCountry} />
          <Field label="Delivery country code" value={dropCountry} onChangeText={(value) => setDropCountry(value.trim().toUpperCase())} placeholder="GB" autoCapitalize="characters" />
          {corridorMessage ? (
            <View className="gap-2 rounded-2xl border border-border bg-white p-4">
              <Text className="text-base text-ink">{corridorMessage}</Text>
              {!intakeOpen ? (
                <>
                  <Text className="text-sm leading-5 text-muted">You can request a local delivery, or contact DUTS at {SUPPORT_EMAIL}.</Text>
                  <AppButton label="Request a local delivery" variant="secondary" onPress={() => navigation.navigate("BigieProductRequest", { scope: "local" })} />
                </>
              ) : null}
            </View>
          ) : null}
        </>
      ) : null}

      {scope === "local" || intakeOpen || !session ? (
        <>
          <Text className="text-base font-bold text-ink">Pickup location</Text>
          {scope === "local" ? <Arrangement value={pickupKind} onChange={setPickupKind} /> : null}
          <Field label="Pickup area" value={pickupArea} onChangeText={setPickupArea} placeholder="Avondale or a shopping centre" />
          <Field label="Pickup city" value={pickupCity} onChangeText={setPickupCity} placeholder="Harare" />
          <Field label="Pickup detail" value={pickupDetail} onChangeText={setPickupDetail} placeholder="Street or meeting point. Kept private." />

          <Text className="text-base font-bold text-ink">Delivery location</Text>
          {scope === "local" ? <Arrangement value={dropKind} onChange={setDropKind} /> : null}
          <Field label="Delivery area" value={dropArea} onChangeText={setDropArea} placeholder="Belvedere or a bus station" />
          <Field label="Delivery city" value={dropCity} onChangeText={setDropCity} placeholder="Harare" />
          <Field label="Delivery detail" value={dropDetail} onChangeText={setDropDetail} placeholder="Street or meeting point. Kept private." />

          <Field label="Description of items" value={items} onChangeText={(value) => { setItems(value); setShowDetails(true); }} placeholder="Parcel, groceries, or a product list" />

          {showDetails || items.trim().length > 1 ? (
            <>
              <Field label="Quantity" value={quantity} onChangeText={setQuantity} placeholder="1" />
              <Text className="text-base font-bold text-ink">Size and weight</Text>
              <View className="flex-row flex-wrap gap-2">
                {SIZE_CHOICES.map((option) => (
                  <Pressable key={option.id} onPress={() => setSizeChoice(option.id)} className="rounded-full border px-3 py-2" style={{ borderColor: sizeChoice === option.id ? DUTS.purple : DUTS.border }}>
                    <Text className="text-sm text-ink">{option.label}</Text>
                  </Pressable>
                ))}
              </View>
              <Field label="Weight in kilograms, if known" value={weightKg} onChangeText={setWeightKg} placeholder="Optional" />

              <Text className="text-base font-bold text-ink">Should the Bigie buy the items?</Text>
              <Choice label="Collect items that are ready" selected={kind !== "BUY_AND_DELIVER" && !buyBlocked} onPress={() => { setKind(route.params?.q ? "CUSTOM_PRODUCT_REQUEST" : "PRODUCT_COLLECTION"); setBuyBlocked(false); }} />
              <Choice
                label="Buy the items for me"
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
                  Purchasing is not open yet. Choose collection, or contact DUTS at {SUPPORT_EMAIL}.
                </Text>
              ) : null}
              {buyOpen && kind === "BUY_AND_DELIVER" ? (
                <Field label="Estimated product amount" value={productBudget} onChangeText={setProductBudget} placeholder="USD amount" />
              ) : null}

              <Field label="Collection and delivery note" value={note} onChangeText={setNote} placeholder="Shared after you accept a Bigie" />

              <Text className="text-base font-bold text-ink">Delivery timing</Text>
              <View className="flex-row flex-wrap gap-2">
                {["As soon as possible", "Later today", "Tomorrow"].map((option) => (
                  <Pressable key={option} onPress={() => setWhen(option)} className="rounded-full border px-3 py-2" style={{ borderColor: when === option ? DUTS.purple : DUTS.border }}>
                    <Text className="text-sm text-ink">{option}</Text>
                  </Pressable>
                ))}
              </View>
              <Field label="Preferred delivery date" value={preferredDate} onChangeText={setPreferredDate} placeholder="YYYY-MM-DD, optional" />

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
                  const cents = parseNewDeliveryUsdToCents(amount);
                  if (cents != null) setFeeCents(cents);
                }}
              />
              <Text className="text-sm text-muted">Proposed delivery fee {feeCents == null ? "Confirm an amount" : `$${(feeCents / 100).toFixed(2)}`}</Text>
            </>
          ) : null}

          {error ? <Text className="text-sm text-danger">{error}</Text> : null}
          <AppButton
            label={!session ? "Sign in to send request" : busy ? "Sending…" : "Send request"}
            disabled={session ? busy || buyBlocked || feeCents == null || (scope === "international" && !intakeOpen) : false}
            onPress={() => void submit()}
          />
        </>
      ) : null}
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

function CountryPick({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <View className="flex-row flex-wrap gap-2">
        {COUNTRY_CHOICES.map((country) => (
          <Pressable
            key={country.code}
            accessibilityRole="button"
            accessibilityLabel={country.name}
            onPress={() => onChange(country.code)}
            className="rounded-full border px-3 py-2"
            style={{ borderColor: value === country.code ? DUTS.purple : DUTS.border, backgroundColor: value === country.code ? DUTS.purple : DUTS.card }}
          >
            <Text className="text-sm" style={{ color: value === country.code ? "#FFFFFF" : DUTS.ink }}>
              {country.name}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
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

function Field({
  label,
  value,
  onChangeText,
  placeholder,
  autoCapitalize
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder: string;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
}) {
  return (
    <View className="gap-1">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        autoCapitalize={autoCapitalize}
        className="rounded-2xl border border-border bg-white px-4 py-3 text-base text-ink"
      />
    </View>
  );
}
