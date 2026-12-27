import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { parseBigieUsdToCents } from "@gigflow/shared";
import { CountryCityFields } from "../../components/bigie/CountryCityFields";
import { api, type BigieTripDto } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { rememberAuthReturnPath } from "../../lib/linking";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieTrips">;

function hoursFromNow(hours: number): string {
  return new Date(Date.now() + hours * 60 * 60 * 1000).toISOString();
}

const PUBLISH_METHODS = ["WALKER", "BICYCLE", "MOTORBIKE", "TRICYCLE", "BUS", "CAR", "BAKKIE", "VAN", "TRUCK", "TRAIN", "AIR"] as const;

function tripTransportLabel(method: string) {
  const labels: Record<string, string> = {
    WALKER: "Walking",
    BICYCLE: "Bicycle",
    MOTORBIKE: "Motorcycle",
    TRICYCLE: "Tricycle",
    BUS: "Bus or kombi",
    CAR: "Car",
    BAKKIE: "Bakkie",
    VAN: "Van",
    TRUCK: "Truck",
    TRAIN: "Train",
    AIR: "Air"
  };
  return labels[method] ?? "Transport on record";
}

function tripStatusLabel(status: string) {
  if (status === "PUBLISHED") return "Published";
  if (status === "CANCELLED") return "Cancelled";
  if (status === "COMPLETED") return "Completed";
  return "On record";
}

export function BigieTripsScreen({ navigation, route }: Props) {
  const session = useSessionStore((state) => state.session);
  const mode = route.params?.mode ?? "find";
  const international = route.params?.scope === "international";
  const [originCountry, setOriginCountry] = useState("ZW");
  const [destinationCountry, setDestinationCountry] = useState(international ? "" : "ZW");
  const [originCity, setOriginCity] = useState("Harare");
  const [destinationCity, setDestinationCity] = useState(international ? "" : "Bulawayo");
  const [viaCountry, setViaCountry] = useState("");
  const [viaCity, setViaCity] = useState("");
  const [weightKg, setWeightKg] = useState("2");
  const [price, setPrice] = useState("5");
  const [currency, setCurrency] = useState("USD");
  const [description, setDescription] = useState("");
  const [collectionConditions, setCollectionConditions] = useState("");
  const [pricingModel, setPricingModel] = useState<"PER_KG" | "PER_PARCEL">("PER_KG");
  const [transportMethod, setTransportMethod] = useState("");
  const [departureDate, setDepartureDate] = useState("");
  const [departureTime, setDepartureTime] = useState("09:00");
  const [arrivalDate, setArrivalDate] = useState("");
  const [arrivalTime, setArrivalTime] = useState("18:00");
  const [trips, setTrips] = useState<BigieTripDto[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [approved, setApproved] = useState<boolean | null>(null);
  const [helperStatus, setHelperStatus] = useState<string | null>(null);
  const [documentsComplete, setDocumentsComplete] = useState(true);
  const [searched, setSearched] = useState(false);

  useEffect(() => {
    if (!session) {
      setApproved(false);
      if (mode === "mine" || mode === "publish") {
        rememberAuthReturnPath(`/BigieTrips?mode=${mode}`);
        navigation.navigate("MainTabs", {
          screen: "SignIn",
          params: { screen: "Login", params: { customerOnly: true } }
        });
      }
      return;
    }
    void api.bigieHelperMe(session.token).then((helper) => {
      setApproved(helper.profile?.status === "APPROVED");
      setHelperStatus(helper.profile?.status ?? null);
      setDocumentsComplete(helper.profile?.identityDocumentsComplete === true);
    }).catch(() => {
      setApproved(false);
      setHelperStatus(null);
    });
  }, [mode, navigation, session]);

  useEffect(() => {
    if (!session || mode !== "mine") return;
    void load();
  }, [session, mode]);

  async function publish() {
    if (!session) return;
    const originCode = originCountry.trim().toUpperCase();
    const destinationCode = destinationCountry.trim().toUpperCase();
    if (originCode.length !== 2 || destinationCode.length !== 2) {
      setMessage("Enter the departure country and the destination country.");
      return;
    }
    if (international && originCode === destinationCode) {
      setMessage("An international journey needs two different countries.");
      return;
    }
    const cents = parseBigieUsdToCents(price);
    const grams = Math.round(Number(weightKg) * 1000);
    if (cents == null || !Number.isInteger(grams) || grams < 1) {
      setMessage("Enter a weight and a price.");
      return;
    }
    if (!transportMethod) {
      setMessage("Choose how you are travelling.");
      return;
    }
    const departureAt = departureDate.trim() ? new Date(`${departureDate.trim()}T${departureTime.trim() || "09:00"}:00`).toISOString() : hoursFromNow(26);
    const arrivalAt = arrivalDate.trim() ? new Date(`${arrivalDate.trim()}T${arrivalTime.trim() || "18:00"}:00`).toISOString() : hoursFromNow(36);
    if (Number.isNaN(Date.parse(departureAt)) || Number.isNaN(Date.parse(arrivalAt))) {
      setMessage("Enter the departure and arrival date and time.");
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const stops = [
        { countryCode: originCode, city: originCity.trim() },
        ...(viaCity.trim() ? [{ countryCode: (viaCountry.trim() || originCode).toUpperCase(), city: viaCity.trim() }] : []),
        { countryCode: destinationCode, city: destinationCity.trim() }
      ];
      const created = await api.bigieCreateTrip(session.token, {
        originCountryCode: originCode,
        originCity: originCity.trim(),
        destinationCountryCode: destinationCode,
        destinationCity: destinationCity.trim(),
        originTimezone: originCode === "ZW" ? "Africa/Harare" : "UTC",
        destinationTimezone: destinationCode === "ZW" ? "Africa/Harare" : "UTC",
        departureAt,
        arrivalAt,
        transportMethod,
        weightCapacityGrams: Math.max(grams, 1000),
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel,
        askingPriceCents: cents,
        currency: international ? currency : "USD",
        stops,
        ...(description.trim() ? { description: description.trim() } : {}),
        ...(collectionConditions.trim() ? { collectionConditions: collectionConditions.trim() } : {})
      });
      if (approved) {
        await api.bigiePublishTrip(session.token, created.trip.id);
        setMessage("Trip published. It does not create a delivery or a charge.");
      } else {
        setMessage("Journey interest saved. DUTS can review this journey. Publishing and delivery work still need approval.");
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The trip could not be published.");
    } finally {
      setBusy(false);
    }
  }

  async function load() {
    if (!session) return;
    setBusy(true);
    setMessage(null);
    try {
      if (mode === "mine") {
        const mine = await api.bigieMyTrips(session.token);
        setTrips(mine.trips);
      } else if (mode === "find") {
        const found = await api.bigieSearchTrips(session.token, {
          originCountry: originCountry.trim().toUpperCase(),
          originCity: originCity.trim(),
          destinationCountry: destinationCountry.trim().toUpperCase(),
          destinationCity: destinationCity.trim()
        });
        setTrips(found.trips);
        setSearched(true);
      }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Trips could not be loaded.");
    } finally {
      setBusy(false);
    }
  }

  if (approved !== true && mode === "publish") {
    return (
      <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Text className="text-2xl font-bold text-ink">Post a trip</Text>
        <Text className="text-base leading-6 text-ink">
          {approved == null
            ? "Checking your account."
            : helperStatus === "PENDING"
              ? documentsComplete
                ? "Your application is awaiting admin review. We will notify you once your account is approved."
                : "Your application is saved. Identification is still required before DUTS can approve delivery work."
              : helperStatus === "CORRECTIONS_REQUIRED"
                ? "Your application needs corrections before you can post a trip."
                : helperStatus === "REJECTED"
                  ? "Your application was not approved. Open verification to see the reason and submit again."
                  : helperStatus === "SUSPENDED"
                    ? "This helper profile is suspended."
                    : "Identity verification is required before you can post a trip."}
        </Text>
        {approved === false && helperStatus !== "SUSPENDED" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Continue verification"
            onPress={() => navigation.navigate(session ? "HelperApply" : "BigieChat")}
            className="min-h-[48px] items-center justify-center rounded-2xl"
            style={{ backgroundColor: DUTS.purple }}
          >
            <Text className="text-base font-bold text-white">Continue verification</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    );
  }

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Text className="text-2xl font-bold text-ink">{mode === "publish" ? "Post a trip" : mode === "mine" ? "My trips" : "Find a trip"}</Text>
      {mode === "mine" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Find trips"
          onPress={() => navigation.navigate("BigieTrips", { mode: "find" })}
          className="min-h-[48px] items-center justify-center rounded-2xl"
          style={{ backgroundColor: DUTS.purple }}
        >
          <Text className="text-base font-bold text-white">Find trips</Text>
        </Pressable>
      ) : null}
      {mode === "find" ? (
        <View className="gap-2">
          <Text className="text-base leading-6 text-ink">Find a published trip, then send a package request for that route.</Text>
          <CountryCityFields countryLabel="Origin country" cityLabel="Origin city" country={originCountry} city={originCity} onCountry={setOriginCountry} onCity={setOriginCity} />
          <CountryCityFields countryLabel="Destination country" cityLabel="Destination city" country={destinationCountry} city={destinationCity} onCountry={setDestinationCountry} onCity={setDestinationCity} />
          <Pressable accessibilityRole="button" accessibilityLabel="Show trips" disabled={busy || !session} onPress={() => void load()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
            <Text className="text-base font-bold text-white">{busy ? "Working…" : "Show trips"}</Text>
          </Pressable>
        </View>
      ) : mode === "publish" ? (
        <View className="gap-2">
          {international ? (
            <Text className="text-sm leading-5 text-muted">Publish a trip between approved countries. Customers can find this trip and send a package request. Publishing does not charge anyone.</Text>
          ) : null}
          <CountryCityFields countryLabel="Origin country" cityLabel="Origin city" country={originCountry} city={originCity} onCountry={setOriginCountry} onCity={setOriginCity} />
          <CountryCityFields countryLabel="Destination country" cityLabel="Destination city" country={destinationCountry} city={destinationCity} onCountry={setDestinationCountry} onCity={setDestinationCity} />
          {mode === "publish" ? (
            <>
              <TextInput value={departureDate} onChangeText={setDepartureDate} accessibilityLabel="Departure date" placeholder="Departure date YYYY-MM-DD" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={departureTime} onChangeText={setDepartureTime} accessibilityLabel="Departure time" placeholder="Departure time HH:MM" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={arrivalDate} onChangeText={setArrivalDate} accessibilityLabel="Arrival date" placeholder="Arrival date YYYY-MM-DD" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={arrivalTime} onChangeText={setArrivalTime} accessibilityLabel="Arrival time" placeholder="Arrival time HH:MM" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={viaCountry} onChangeText={setViaCountry} accessibilityLabel="Intermediate country" autoCapitalize="characters" placeholder="Intermediate country, optional" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={viaCity} onChangeText={setViaCity} accessibilityLabel="Intermediate city" placeholder="Intermediate city, optional" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={weightKg} onChangeText={setWeightKg} accessibilityLabel="Parcel weight kilograms" keyboardType="decimal-pad" placeholder="Weight in kilograms" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              {international ? (
                <View className="flex-row gap-2">
                  {["USD", "ZAR", "GBP"].map((code) => (
                    <Pressable key={code} accessibilityRole="button" accessibilityLabel={`Price in ${code}`} onPress={() => setCurrency(code)} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border" style={{ backgroundColor: currency === code ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
                      <Text className="text-sm font-bold" style={{ color: currency === code ? "#FFFFFF" : DUTS.ink }}>{code}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <TextInput value={price} onChangeText={setPrice} accessibilityLabel="Asking price" keyboardType="decimal-pad" placeholder={`Asking price in ${international ? currency : "USD"}`} className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={description} onChangeText={setDescription} accessibilityLabel="Trip description" placeholder="What you can carry or collect" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <TextInput value={collectionConditions} onChangeText={setCollectionConditions} accessibilityLabel="Collection conditions" placeholder="Collection conditions" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
              <Text className="text-sm font-bold text-ink">How are you travelling?</Text>
              <View className="flex-row flex-wrap gap-2">
                {PUBLISH_METHODS.map((key) => (
                  <Pressable key={key} accessibilityRole="button" accessibilityLabel={tripTransportLabel(key)} onPress={() => setTransportMethod(key)} className="min-h-[44px] items-center justify-center rounded-2xl border px-3" style={{ backgroundColor: transportMethod === key ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
                    <Text className="text-sm font-bold" style={{ color: transportMethod === key ? "#FFFFFF" : DUTS.ink }}>{tripTransportLabel(key)}</Text>
                  </Pressable>
                ))}
              </View>
              <View className="flex-row gap-2">
                {(["PER_KG", "PER_PARCEL"] as const).map((key) => (
                  <Pressable key={key} accessibilityRole="button" accessibilityLabel={key === "PER_KG" ? "Price per kilogram" : "Price per parcel"} onPress={() => setPricingModel(key)} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border" style={{ backgroundColor: pricingModel === key ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
                    <Text className="text-sm font-bold" style={{ color: pricingModel === key ? "#FFFFFF" : DUTS.ink }}>{key === "PER_KG" ? "Per kg" : "Per parcel"}</Text>
                  </Pressable>
                ))}
              </View>
            </>
          ) : null}
          <Text className="text-sm leading-6 text-muted">Your per-kilogram or per-parcel price is what travellers offer. Publishing does not charge anyone.</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Publish trip" disabled={busy || !session} onPress={() => void publish()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
            <Text className="text-base font-bold text-white">{busy ? "Working…" : approved ? "Save journey" : "Save journey interest"}</Text>
          </Pressable>
        </View>
      ) : null}
      {message ? <Text className="text-sm leading-5 text-muted">{message}</Text> : null}
      {mode === "find" && searched && trips.length === 0 && !message ? (
        <View className="gap-3">
          <Text className="text-base leading-6 text-ink">No trips available for this route yet.</Text>
          <Text className="text-sm leading-5 text-muted">Send a package request and we'll help find someone for you.</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send a package"
            onPress={() =>
              navigation.navigate("BigieProductRequest", {
                scope: originCountry.trim().toUpperCase() !== destinationCountry.trim().toUpperCase() ? "international" : "local",
                originCountry: originCountry.trim().toUpperCase(),
                originCity: originCity.trim(),
                destinationCountry: destinationCountry.trim().toUpperCase(),
                destinationCity: destinationCity.trim()
              })
            }
            className="min-h-[48px] items-center justify-center rounded-2xl"
            style={{ backgroundColor: DUTS.purple }}
          >
            <Text className="text-base font-bold text-white">Send a package</Text>
          </Pressable>
        </View>
      ) : null}
      {trips.map((trip) => (
        <View key={trip.id} className="rounded-2xl border border-border bg-white p-4">
          <Text className="text-base font-bold text-ink">{trip.originCity} to {trip.destinationCity}</Text>
          <Text className="text-sm leading-5 text-muted">
            {tripTransportLabel(trip.transportMethod)} · {trip.currency} {(trip.askingPriceCents / 100).toFixed(2)} {trip.pricingModel === "PER_KG" ? "per kg" : "per parcel"}
          </Text>
          <Text className="text-sm leading-5 text-muted">{trip.remainingWeightGrams} g left · {tripStatusLabel(trip.status)}</Text>
          {trip.description ? <Text className="text-sm leading-5 text-ink">{trip.description}</Text> : null}
          {trip.collectionConditions ? <Text className="text-sm leading-5 text-muted">{trip.collectionConditions}</Text> : null}
          {mode === "find" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Send a package on this trip"
              onPress={() =>
                navigation.navigate("BigieProductRequest", {
                  scope: trip.originCountryCode !== trip.destinationCountryCode ? "international" : "local",
                  tripId: trip.id,
                  originCountry: trip.originCountryCode,
                  originCity: trip.originCity,
                  destinationCountry: trip.destinationCountryCode,
                  destinationCity: trip.destinationCity
                })
              }
              className="mt-2 min-h-[44px] items-center justify-center rounded-2xl"
              style={{ backgroundColor: DUTS.purple }}
            >
              <Text className="text-base font-bold text-white">Send a package</Text>
            </Pressable>
          ) : null}
          {mode === "mine" && trip.traveller?.displayName ? <Text className="text-sm leading-5 text-muted">{trip.traveller.displayName}</Text> : null}
          {trip.bookings?.map((booking) => (
            <Text key={booking.id} className="text-sm leading-5 text-muted">
              {booking.dispatchReady
                ? "This parcel is listed. Pickup still uses the delivery code. DUTS has not taken a payment."
                : "Paying for this trip is not available yet. No payment has been taken."}
            </Text>
          ))}
        </View>
      ))}
    </ScrollView>
  );
}
