import { useEffect, useMemo, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
  useWindowDimensions
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { MANUAL_ADDRESS_COPY, citiesMatch, classifyDeliveryReach, cleanPlaceText, deliveryPriceGuidance, parseBigieUsdToCents, settleManualPlace } from "@gigflow/shared";
import { CustomsDeclarationFields, EMPTY_DECLARATION, readDeclaration, uploadDeclarationFiles, type DeclarationDraft } from "../../components/bigie/CustomsDeclaration";
import { listAddresses, type SavedAddress } from "../../lib/addresses-store";
import { AddressAutocomplete } from "../../components/AddressAutocomplete";
import { AppButton } from "../../components/AppButton";
import { DeliveryFeeCard } from "../../components/bigie/DeliveryFeeCard";
import { DeliveryScheduleFields } from "../../components/bigie/DeliveryScheduleFields";
import { CountryCityFields } from "../../components/bigie/CountryCityFields";
import { DUTS } from "../../lib/theme";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { api } from "../../lib/api";
import { friendlyLocationError, getCurrentCoordinates } from "../../lib/location";
import { SUPPORT_EMAIL } from "../../lib/support";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";
import type { GeoPointInput } from "@gigflow/shared";

type Props = NativeStackScreenProps<RootStackParamList, "BigieProductRequest">;
type Kind = "PRODUCT_COLLECTION" | "CUSTOM_PRODUCT_REQUEST" | "BUY_AND_DELIVER";
type PlaceKind = "HOME" | "MEETING_POINT";
type SizeChoice = "UNSURE" | "SMALL" | "MEDIUM" | "LARGE";
type Scope = "local" | "international";
type Timing = "now" | "schedule";
type AddressTarget = "pickup" | "delivery";

type PlaceDraft = {
  area: string;
  city: string;
  detail: string;
  kind: PlaceKind;
  country: string;
  search: string;
  resolved: GeoPointInput | null;
};

const SIZE_CHOICES: Array<{ id: SizeChoice; label: string; hint: string; icon: keyof typeof Ionicons.glyphMap }> = [
  { id: "SMALL", label: "Small", hint: "Fits in a backpack", icon: "cube-outline" },
  { id: "MEDIUM", label: "Medium", hint: "Needs both hands", icon: "file-tray-outline" },
  { id: "LARGE", label: "Large", hint: "Needs a car or more help", icon: "file-tray-stacked-outline" },
  { id: "UNSURE", label: "Not sure", hint: "We'll match a suitable delivery person", icon: "help-circle-outline" }
];

function emptyPlace(country: string): PlaceDraft {
  return { area: "", city: "", detail: "", kind: "HOME", country, search: "", resolved: null };
}

function fromSaved(place: PlaceDraft, saved: SavedAddress): PlaceDraft {
  const city = cleanPlaceText(saved.city, 80) || settleManualPlace({ search: saved.formattedAddress }).city;
  const line = cleanPlaceText(saved.addressLine1);
  return { ...place, city, area: "", detail: citiesMatch(line, city) ? "" : line, search: "", resolved: null };
}

function knownCity(city: string | null | undefined): string {
  return city && city !== "Unknown" ? cleanPlaceText(city, 80) : "";
}

function placeSummary(place: PlaceDraft): string {
  const parts = [citiesMatch(place.area, place.city) ? "" : place.area.trim(), place.city.trim()].filter(Boolean);
  if (place.detail.trim()) parts.push(place.detail.trim());
  return parts.join(" · ");
}

export function BigieProductRequestScreen({ route, navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const draftKey = useRef(`delivery-${Date.now()}`);
  const requestedScope: Scope = route.params?.scope === "international" || (route.params?.originCountry && route.params?.destinationCountry && route.params.originCountry !== route.params.destinationCountry) ? "international" : "local";
  const [step, setStep] = useState<1 | 2>(1);
  const [scope, setScope] = useState<Scope>(requestedScope);
  const [kind, setKind] = useState<Kind>(route.params?.q ? "CUSTOM_PRODUCT_REQUEST" : "PRODUCT_COLLECTION");
  const [items, setItems] = useState(route.params?.q ?? "");
  const [quantity, setQuantity] = useState("1");
  const [note, setNote] = useState("");
  const [showNote, setShowNote] = useState(false);
  const [showWeight, setShowWeight] = useState(false);
  const [pickup, setPickup] = useState<PlaceDraft>(emptyPlace(requestedScope === "international" ? "" : "ZW"));
  const [drop, setDrop] = useState<PlaceDraft>(emptyPlace(requestedScope === "international" ? "" : "ZW"));
  const [timing, setTiming] = useState<Timing>("now");
  const [preferredDate, setPreferredDate] = useState("");
  const [preferredClock, setPreferredClock] = useState("");
  const [sizeChoice, setSizeChoice] = useState<SizeChoice>("UNSURE");
  const [weightKg, setWeightKg] = useState("");
  const [declaration, setDeclaration] = useState<DeclarationDraft>(EMPTY_DECLARATION);
  const [saved, setSaved] = useState<SavedAddress[]>([]);
  const [feeCents, setFeeCents] = useState<number | null>(null);
  const [paymentCurrency, setPaymentCurrency] = useState("USD");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ id: string; pickupPin: string; deliveryPin: string; awaiting: boolean; failedFiles: number } | null>(null);
  const [buyBlocked, setBuyBlocked] = useState(false);
  const [buyOpen, setBuyOpen] = useState(false);
  const [productBudget, setProductBudget] = useState("");
  const [corridorMessage, setCorridorMessage] = useState<string | null>(null);
  const [corridorOpen, setCorridorOpen] = useState(requestedScope !== "international");
  const [intakeOpen, setIntakeOpen] = useState(requestedScope !== "international");
  const [addressTarget, setAddressTarget] = useState<AddressTarget | null>(null);

  useEffect(() => {
    if (!route.params?.originCountry && !route.params?.destinationCountry && !route.params?.originCity && !route.params?.destinationCity) {
      return;
    }
    setPickup((current) => ({
      ...current,
      country: route.params?.originCountry ?? current.country,
      city: route.params?.originCity ?? current.city,
      area: route.params?.originCity ?? current.area
    }));
    setDrop((current) => ({
      ...current,
      country: route.params?.destinationCountry ?? current.country,
      city: route.params?.destinationCity ?? current.city,
      area: route.params?.destinationCity ?? current.area
    }));
  }, [route.params?.destinationCity, route.params?.destinationCountry, route.params?.originCity, route.params?.originCountry]);

  useEffect(() => {
    setScope(requestedScope);
    if (requestedScope === "local") {
      setPickup((current) => ({ ...current, country: "ZW" }));
      setDrop((current) => ({ ...current, country: "ZW" }));
      setCorridorOpen(true);
      setIntakeOpen(true);
      setCorridorMessage(null);
    }
  }, [requestedScope]);

  const userId = session?.user.id;
  const savedAddressId = route.params?.savedAddressId;
  useEffect(() => {
    if (!userId) return;
    void listAddresses(userId).then((rows) => {
      const local = rows.filter((row) => row.country === "ZW");
      setSaved(local);
      const chosen = local.find((row) => row.id === savedAddressId);
      if (chosen) setDrop((current) => fromSaved(current, chosen));
    }).catch(() => undefined);
  }, [userId, savedAddressId]);

  useEffect(() => {
    if (!session) return;
    void api.bigieMarkets(session.token).then((markets) => {
      setBuyOpen(markets.serviceAvailability?.buyAndDeliverRequests === true);
    }).catch(() => setBuyOpen(false));
  }, [session]);

  const pickupCode = (scope === "local" ? "ZW" : pickup.country).trim().toUpperCase();
  const dropCode = (scope === "local" ? "ZW" : drop.country).trim().toUpperCase();
  const international = scope === "international" || (pickupCode.length === 2 && dropCode.length === 2 && pickupCode !== dropCode);
  const cityReach = classifyDeliveryReach(pickup.city, drop.city);
  const guidance = useMemo(
    () =>
      deliveryPriceGuidance({
        reach: international ? null : cityReach,
        pickup: { lat: pickup.resolved?.latitude ?? null, lng: pickup.resolved?.longitude ?? null },
        destination: { lat: drop.resolved?.latitude ?? null, lng: drop.resolved?.longitude ?? null },
        distance: null,
        localGuidanceCents: 300,
        cityGuidanceCents: 800
      }),
    [international, cityReach, pickup.resolved, drop.resolved]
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
              : "Submit your request and we'll help arrange your delivery. Availability and the final delivery price must be confirmed. You will not be charged until then."
            : routeCheck.message?.trim() || "This country pair is not approved for delivery requests yet."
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

  function validateStep1(): string | null {
    if (pickup.city.trim().length < 2) return "Add the pickup city, town or village.";
    if (drop.city.trim().length < 2) return "Add the delivery city, town or village.";
    if (pickupCode.length !== 2 || dropCode.length !== 2) return "Choose the pickup country and the delivery country.";
    if (scope === "international" && pickupCode === dropCode) {
      return "International delivery needs two different countries.";
    }
    if (scope === "international" && session && !intakeOpen) {
      return corridorMessage || "This country pair is not approved for delivery requests yet.";
    }
    if (buyBlocked) return "Purchasing is not open yet. Choose Collect and deliver, or contact DUTS.";
    return null;
  }

  function goToStep2() {
    const message = validateStep1();
    if (message) {
      setError(message);
      return;
    }
    setError(null);
    setStep(2);
  }

  async function submit() {
    if (!session) {
      navigation.navigate("MainTabs", {
        screen: "SignIn",
        params: { screen: "Login", params: { customerOnly: true } }
      });
      return;
    }
    if (busy) return;
    const step1 = validateStep1();
    if (step1) {
      setError(step1);
      setStep(1);
      return;
    }
    const names = items.trim();
    const count = Math.max(1, Math.min(99, Number(quantity) || 1));
    if (names.length < 2) {
      setError("Add what you are sending.");
      return;
    }
    if (feeCents == null) {
      setError("Confirm the delivery fee before sending the request.");
      return;
    }
    if (timing === "schedule" && preferredDate.trim().length < 8) {
      setError("Choose a delivery date.");
      return;
    }
    const estimatedProductAmountMinor = buyOpen && kind === "BUY_AND_DELIVER" ? parseBigieUsdToCents(productBudget) : null;
    if (buyOpen && kind === "BUY_AND_DELIVER" && (estimatedProductAmountMinor == null || estimatedProductAmountMinor < 1)) {
      setError(`Enter the estimated purchase budget in ${international ? paymentCurrency : "USD"}.`);
      return;
    }
    const declared = international ? readDeclaration(declaration, { quantity, weightKg, fallbackCurrency: paymentCurrency }) : null;
    if (declared && "error" in declared) {
      setError(declared.error ?? "Complete the customs declaration.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const draft = await api.bigieCreateDraft(session.token, draftKey.current);
      const summary = `${count} x ${names}`.slice(0, 500);
      const kilos = Number(weightKg);
      const weightBand =
        sizeChoice === "SMALL" ? "LIGHT" : sizeChoice === "MEDIUM" ? "MEDIUM" : sizeChoice === "LARGE" ? "HEAVY" : Number.isFinite(kilos) && kilos > 0 ? (kilos <= 5 ? "LIGHT" : kilos <= 15 ? "MEDIUM" : "HEAVY") : null;
      const when =
        timing === "now"
          ? "As soon as possible"
          : preferredClock.trim()
            ? `Scheduled · ${preferredDate.trim()} ${preferredClock.trim()}`
            : `Scheduled · ${preferredDate.trim()}`;
      await api.bigiePatchTask(session.token, draft.task.id, {
        category: "PICKUP",
        handoff: true,
        requestKind: kind,
        description: summary.length >= 8 ? summary : `${summary} delivery`,
        publicDescription: summary,
        privateInstructions: note.trim() || null,
        preferredTime: when,
        recommendTransport: true,
        sizeDeclared: sizeChoice !== "UNSURE" || Boolean(weightBand),
        parcelSize: sizeChoice === "UNSURE" ? null : sizeChoice,
        weightBand,
        itemCategory: "OTHER",
        customerOfferCents: feeCents,
        paymentCurrency: international ? paymentCurrency : "USD",
        pickupArrangement: international ? "MEETING_POINT" : pickup.kind,
        deliveryArrangement: international ? "MEETING_POINT" : drop.kind,
        ...(declared && "fields" in declared ? declared.fields : {}),
        location: {
          label: pickup.area.trim().length >= 2 ? pickup.area.trim() : pickup.city.trim(),
          area: cleanPlaceText(pickup.area, 120) || null,
          line: cleanPlaceText(pickup.detail) || null,
          city: cleanPlaceText(pickup.city, 80),
          country: pickupCode
        },
        destination: {
          label: drop.area.trim().length >= 2 ? drop.area.trim() : drop.city.trim(),
          area: cleanPlaceText(drop.area, 120) || null,
          line: cleanPlaceText(drop.detail) || null,
          city: cleanPlaceText(drop.city, 80),
          country: dropCode
        },
        ...(route.params?.tripId ? { publishedTripId: route.params.tripId } : {})
      });
      const failedFiles = international ? await uploadDeclarationFiles(session.token, draft.task.id, declaration) : 0;
      const confirmed = await api.bigieConfirmTask(session.token, draft.task.id);
      if (kind === "BUY_AND_DELIVER" && estimatedProductAmountMinor != null) {
        await api.bigieCreatePurchase(session.token, {
          taskId: confirmed.task.id,
          productDescription: summary,
          quantity: count,
          shopName: null,
          referenceNote: note.trim() || null,
          estimatedProductAmountMinor,
          currency: international ? paymentCurrency : "USD"
        });
      }
      setDone({
        id: confirmed.task.id,
        failedFiles,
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

  const shellStyle = {
    width: "100%" as const,
    maxWidth: wide ? 560 : undefined,
    alignSelf: "center" as const
  };

  if (done) {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
        <View style={shellStyle} className="gap-3">
          <Text className="text-2xl font-black text-ink">Request sent</Text>
          <Text className="text-base leading-6 text-ink">
            {done.awaiting
              ? "Your request is saved. We'll help arrange your delivery. Availability and the final delivery price must be confirmed. You will not be charged until then."
              : "Delivery people can accept your delivery fee or offer another amount. You choose before anyone is assigned."}
          </Text>
          {done.pickupPin ? <Text className="text-base text-ink">Pickup code {done.pickupPin}</Text> : null}
          {done.deliveryPin ? <Text className="text-base text-ink">Delivery code {done.deliveryPin}</Text> : null}
          {done.awaiting ? null : (
            <Text className="text-sm leading-5 text-muted">Keep these codes. The street address stays private until you confirm a delivery person.</Text>
          )}
          {done.failedFiles ? <Text className="text-sm leading-5 text-danger">Some attachments were not uploaded. You can add a photo from Track delivery.</Text> : null}
          <AppButton label="Track delivery" onPress={() => navigation.navigate("BigieChat", { taskId: done.id })} />
          <AppButton label="My deliveries" variant="secondary" onPress={() => navigation.navigate("BigieRequests")} />
        </View>
      </ScrollView>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: DUTS.background }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 20, paddingBottom: 120, gap: 14 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={shellStyle} className="gap-3">
          <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
            Step {step} of 2
          </Text>
          {step === 2 ? <Text className="text-2xl font-black text-ink">Delivery details</Text> : null}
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

          {step === 1 ? (
            <>
              <View className="flex-row gap-2">
                {(["local", "international"] as const).map((key) => (
                  <Pressable
                    key={key}
                    accessibilityRole="button"
                    accessibilityLabel={key === "local" ? "Local" : "International"}
                    onPress={() => {
                      setScope(key);
                      if (key === "local") {
                        setPickup((current) => ({ ...current, country: "ZW" }));
                        setDrop((current) => ({ ...current, country: "ZW" }));
                        setCorridorOpen(true);
                        setCorridorMessage(null);
                      } else if (pickup.country === "ZW" && drop.country === "ZW") {
                        setPickup((current) => ({ ...current, country: "" }));
                        setDrop((current) => ({ ...current, country: "" }));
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
                <Text className="text-sm leading-5 text-muted">City-to-city delivery is part of Local.</Text>
              ) : null}

              {scope === "international" ? (
                <>
                  <Text className="text-sm leading-5 text-muted">International deliveries go to or from Zimbabwe. {MANUAL_ADDRESS_COPY}</Text>
                  <CountryCityFields countryLabel="Pickup country" cityLabel="Pickup city" country={pickup.country} city={pickup.city} address={pickup.area} onCountry={(country) => setPickup((current) => ({ ...current, country }))} onCity={(city) => setPickup((current) => ({ ...current, city }))} onAddress={(area) => setPickup((current) => ({ ...current, area }))} />
                  <CountryCityFields countryLabel="Delivery country" cityLabel="Delivery city" country={drop.country} city={drop.city} address={drop.area} onCountry={(country) => setDrop((current) => ({ ...current, country }))} onCity={(city) => setDrop((current) => ({ ...current, city }))} onAddress={(area) => setDrop((current) => ({ ...current, area }))} />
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
                  <AddressRow
                    label="Pickup location"
                    value={placeSummary(pickup)}
                    onPress={() => setAddressTarget("pickup")}
                  />
                  <AddressRow
                    label="Delivery location"
                    value={placeSummary(drop)}
                    onPress={() => setAddressTarget("delivery")}
                  />

                  <Text className="text-base font-bold text-ink">What do you need?</Text>
                  <ServiceChoice
                    icon="cube-outline"
                    title="Collect and deliver"
                    subtitle="Items are ready for pickup."
                    selected={kind !== "BUY_AND_DELIVER" && !buyBlocked}
                    onPress={() => {
                      setKind(route.params?.q ? "CUSTOM_PRODUCT_REQUEST" : "PRODUCT_COLLECTION");
                      setBuyBlocked(false);
                    }}
                  />
                  <ServiceChoice
                    icon="cart-outline"
                    title="Buy and deliver"
                    subtitle="Purchase something and deliver it to me."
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
                </>
              ) : null}
            </>
          ) : (
            <>
              <View className="gap-2 rounded-2xl border border-border bg-white p-4">
                <View className="flex-row items-start justify-between gap-3">
                  <View className="min-w-0 flex-1 gap-1">
                    <Text className="text-sm font-semibold text-muted">Pickup location</Text>
                    <Text className="text-base text-ink">{placeSummary(pickup)}</Text>
                    <Text className="mt-2 text-sm font-semibold text-muted">Delivery location</Text>
                    <Text className="text-base text-ink">{placeSummary(drop)}</Text>
                  </View>
                  <Pressable accessibilityRole="button" accessibilityLabel="Edit" onPress={() => { setError(null); setStep(1); }} className="min-h-[44px] justify-center">
                    <Text className="text-base font-bold" style={{ color: DUTS.purple }}>Edit</Text>
                  </Pressable>
                </View>
              </View>

              <Field
                label={kind === "BUY_AND_DELIVER" ? "What should we buy?" : "What are you sending?"}
                value={items}
                onChangeText={setItems}
                placeholder={international ? "List the actual contents, e.g. cotton shirts and books" : "Two bags of groceries"}
              />
              {international ? <Text className="text-sm leading-5 text-muted">Describe what is inside. Bigies review the contents before accepting and inspect them at collection.</Text> : null}
              <Field label="Quantity" value={quantity} onChangeText={setQuantity} placeholder="1" />

              {kind === "BUY_AND_DELIVER" && buyOpen ? (
                <Field label={`Estimated purchase budget in ${international ? paymentCurrency : "USD"}`} value={productBudget} onChangeText={setProductBudget} placeholder={`${international ? paymentCurrency : "USD"} amount`} />
              ) : null}

              <Text className="text-base font-bold text-ink">Package size</Text>
              <View className="flex-row flex-wrap gap-2">
                {SIZE_CHOICES.map((option) => (
                  <Pressable
                    key={option.id}
                    onPress={() => setSizeChoice(option.id)}
                    className="min-h-[72px] w-[48%] rounded-2xl border px-3 py-3"
                    style={{ borderColor: sizeChoice === option.id ? DUTS.purple : DUTS.border, backgroundColor: sizeChoice === option.id ? "#F4EEFF" : "#FFFFFF" }}
                  >
                    <Ionicons name={option.icon} size={18} color={DUTS.purple} />
                    <Text className="mt-1 text-sm font-bold text-ink">{option.label}</Text>
                    <Text className="text-xs leading-4 text-muted">{option.hint}</Text>
                  </Pressable>
                ))}
              </View>
              {international ? null : showWeight ? (
                <Field label="Weight in kilograms, if known" value={weightKg} onChangeText={setWeightKg} placeholder="Optional" />
              ) : (
                <Pressable accessibilityRole="button" onPress={() => setShowWeight(true)} className="min-h-[44px] justify-center">
                  <Text className="text-base font-bold" style={{ color: DUTS.purple }}>+ Add exact weight</Text>
                </Pressable>
              )}

              <Text className="text-base font-bold text-ink">Delivery timing</Text>
              <View className="flex-row gap-2">
                <Choice label="Now" selected={timing === "now"} onPress={() => setTiming("now")} />
                <Choice label="Schedule" selected={timing === "schedule"} onPress={() => setTiming("schedule")} />
              </View>
              {timing === "schedule" ? (
                <DeliveryScheduleFields
                  dateValue={preferredDate}
                  timeValue={preferredClock}
                  onDateChange={setPreferredDate}
                  onTimeChange={setPreferredClock}
                />
              ) : null}

              {showNote ? (
                <Field
                  label="Delivery instructions"
                  value={note}
                  onChangeText={setNote}
                  placeholder="Shared with your delivery person after confirmation"
                />
              ) : (
                <Pressable accessibilityRole="button" onPress={() => setShowNote(true)} className="min-h-[44px] justify-center">
                  <Text className="text-base font-bold" style={{ color: DUTS.purple }}>
                    {kind === "BUY_AND_DELIVER" ? "+ Add purchase instructions" : "+ Add delivery instructions"}
                  </Text>
                </Pressable>
              )}

              {international ? (
                <>
                  <CustomsDeclarationFields draft={declaration} onChange={(next) => { setDeclaration(next); setError(null); }} weightKg={weightKg} onWeight={setWeightKg} fallbackCurrency={paymentCurrency} />
                  <Text className="text-base font-bold text-ink">Delivery fee currency</Text>
                  <View className="flex-row gap-2">
                    {["USD", "ZAR", "GBP"].map((code) => (
                      <Pressable
                        key={code}
                        accessibilityRole="button"
                        accessibilityLabel={`Price in ${code}`}
                        onPress={() => {
                          setPaymentCurrency(code);
                          setFeeCents(null);
                        }}
                        className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border"
                        style={{ backgroundColor: paymentCurrency === code ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}
                      >
                        <Text className="text-sm font-bold" style={{ color: paymentCurrency === code ? "#FFFFFF" : DUTS.ink }}>{code}</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}

              <DeliveryFeeCard guidance={guidance} disabled={busy} amountCents={feeCents} currency={international ? paymentCurrency : "USD"} onChange={setFeeCents} />
            </>
          )}

        </View>
      </ScrollView>

      <View className="border-t border-border bg-white px-5 py-3" style={{ paddingBottom: Math.max(insets.bottom, 16) }}>
        <View style={shellStyle} className="gap-2">
          {error ? <Text accessibilityRole="alert" className="text-sm text-danger">{error}</Text> : null}
          {step === 1 ? (
            <AppButton
              label="Continue"
              disabled={scope === "international" && Boolean(session) && !intakeOpen}
              onPress={goToStep2}
            />
          ) : (
            <AppButton
              label={!session ? "Sign in to send request" : busy ? "Sending…" : scope === "international" ? "Submit request" : "Request delivery"}
              disabled={session ? busy || buyBlocked || feeCents == null || (scope === "international" && !intakeOpen) : false}
              onPress={() => void submit()}
            />
          )}
        </View>
      </View>

      <AddressSheet
        visible={addressTarget != null}
        title={addressTarget === "delivery" ? "Delivery location" : "Pickup location"}
        token={session?.token}
        value={addressTarget === "delivery" ? drop : pickup}
        showArrangement={scope === "local"}
        saved={saved}
        onClose={() => setAddressTarget(null)}
        onSave={(next) => {
          if (addressTarget === "delivery") setDrop(next);
          else setPickup(next);
          setAddressTarget(null);
        }}
      />
    </KeyboardAvoidingView>
  );
}

function AddressSheet({
  visible,
  title,
  token,
  value,
  showArrangement,
  saved,
  onClose,
  onSave
}: {
  visible: boolean;
  title: string;
  token?: string;
  value: PlaceDraft;
  showArrangement: boolean;
  saved: SavedAddress[];
  onClose: () => void;
  onSave: (value: PlaceDraft) => void;
}) {
  const insets = useSafeAreaInsets();
  const [draft, setDraft] = useState(value);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<string | null>(null);

  useEffect(() => {
    if (visible) {
      setDraft(value);
      setLocateError(null);
    }
  }, [visible, value]);
  const zimbabwe = showArrangement || draft.country === "ZW";

  async function useCurrentLocation() {
    setLocating(true);
    setLocateError(null);
    try {
      const coords = await getCurrentCoordinates();
      try {
        const result = await api.reverseGeocode(coords.latitude, coords.longitude, token);
        const location = result.location;
        setDraft((current) => ({
          ...current,
          resolved: location,
          search: location.formattedAddress || current.search,
          area: cleanPlaceText(location.addressLine1 || location.formattedAddress, 120) || current.area || "Current location",
          city: knownCity(location.city) || current.city,
          detail: current.detail
        }));
      } catch {
        setDraft((current) => ({
          ...current,
          area: current.area || "Current location",
          detail: current.detail || `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`
        }));
      }
    } catch (error) {
      setLocateError(friendlyLocationError(error));
    } finally {
      setLocating(false);
    }
  }

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: DUTS.background }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={{ padding: 20, paddingTop: Math.max(insets.top, 20), paddingBottom: Math.max(insets.bottom, 40), gap: 12 }} keyboardShouldPersistTaps="handled">
          <Text className="text-2xl font-black text-ink">{title}</Text>
          <Text className="text-sm leading-5 text-muted">{MANUAL_ADDRESS_COPY}</Text>
          {zimbabwe && saved.length ? (
            <View className="flex-row flex-wrap gap-2">
              {saved.slice(0, 6).map((row) => (
                <Pressable key={row.id} accessibilityRole="button" accessibilityLabel={`Use saved address ${row.label}`} onPress={() => setDraft((current) => fromSaved(current, row))} className="min-h-[44px] flex-row items-center gap-2 rounded-full border border-border bg-white px-4">
                  <Ionicons name="bookmark-outline" size={16} color={DUTS.purple} />
                  <Text className="text-sm font-bold text-ink">{row.label}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <Field label="City, town or village" value={draft.city} onChangeText={(city) => setDraft((current) => ({ ...current, city, resolved: null }))} placeholder={zimbabwe ? "Harare, Mvuma or your village" : "City or town"} />
          <Field label="Suburb or area (optional)" value={draft.area} onChangeText={(area) => setDraft((current) => ({ ...current, area }))} placeholder="Avondale or a shopping centre" />
          <Field
            label="Landmark or directions"
            value={draft.detail}
            onChangeText={(detail) => setDraft((current) => ({ ...current, detail }))}
            placeholder="Street or meeting point. Kept private."
          />
          {showArrangement ? <Arrangement value={draft.kind} onChange={(kind) => setDraft((current) => ({ ...current, kind }))} /> : null}
          {zimbabwe ? (
          <AddressAutocomplete
            token={token}
            label="Or search for a place"
            value={draft.search}
            onChangeText={(search) => setDraft((current) => ({ ...current, search }))}
            selectedLocation={draft.resolved}
            onLocationResolved={(resolved) =>
              setDraft((current) => ({
                ...current,
                resolved,
                search: resolved.formattedAddress || current.search,
                area: current.area || resolved.addressLine1 || resolved.formattedAddress || current.area,
                city: current.city || resolved.city || current.city
              }))
            }
            onLocationCleared={() => setDraft((current) => ({ ...current, resolved: null }))}
            onManualAddress={(found) =>
              setDraft((current) => ({
                ...current,
                city: found.city || current.city,
                area: cleanPlaceText(found.place, 120) || (found.city && !citiesMatch(found.city, current.city) ? "" : current.area),
                resolved:
                  found.latitude != null && found.longitude != null
                    ? { latitude: found.latitude, longitude: found.longitude, formattedAddress: found.formattedAddress, addressLine1: found.place, city: found.city, region: "", postalCode: "", country: "ZW" }
                    : null
              }))
            }
          />
          ) : null}
          <AppButton label={locating ? "Finding location…" : "Use current location"} variant="secondary" disabled={locating} onPress={() => void useCurrentLocation()} />
          {locateError ? <Text className="text-sm text-danger">{locateError}</Text> : null}
          <AppButton
            label="Save location"
            onPress={() => {
              const next = { ...draft, ...settleManualPlace(draft) };
              if (next.city.length < 2) {
                setLocateError("Add the city, town or village. A map match is not required.");
                return;
              }
              onSave(next);
            }}
          />
          <AppButton label="Cancel" variant="secondary" onPress={onClose} />
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function AddressRow({ label, value, onPress }: { label: string; value: string; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      className="min-h-[64px] flex-row items-center gap-3 rounded-2xl border border-border bg-white px-4 py-3"
    >
      <Ionicons name="location-outline" size={20} color={DUTS.purple} />
      <View className="min-w-0 flex-1">
        <Text className="text-sm font-semibold text-muted">{label}</Text>
        <Text className="text-base text-ink">{value || "Add address"}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={DUTS.muted} />
    </Pressable>
  );
}

function ServiceChoice({
  icon,
  title,
  subtitle,
  selected,
  onPress
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className="min-h-[72px] flex-row items-center gap-3 rounded-2xl border px-4 py-3"
      style={{ borderColor: selected ? DUTS.purple : DUTS.border, backgroundColor: selected ? "#F4EEFF" : "#FFFFFF" }}
    >
      <Ionicons name={icon} size={22} color={DUTS.purple} />
      <View className="min-w-0 flex-1">
        <Text className="text-base font-bold text-ink">{title}</Text>
        <Text className="text-sm text-muted">{subtitle}</Text>
      </View>
    </Pressable>
  );
}

function Choice({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border px-4 py-3"
      style={{ borderColor: selected ? DUTS.purple : DUTS.border, backgroundColor: selected ? DUTS.purple : DUTS.card }}
    >
      <Text className="text-base font-semibold" style={{ color: selected ? "#FFFFFF" : DUTS.ink }}>{label}</Text>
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
        accessibilityLabel={label}
        placeholder={placeholder}
        placeholderTextColor={DUTS.placeholder}
        autoCapitalize={autoCapitalize}
        className="rounded-2xl border border-border bg-white px-4 py-3 text-base text-ink"
      />
    </View>
  );
}

