import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  isMsuGweruTypedPilotAddress,
  MANUAL_CHECKOUT_COPY,
  splitZimbabweAddress,
  MSU_GWERU_TYPED_PILOT_CENTROID,
  type GeoPointInput
} from "@gigflow/shared";
import { AppButton } from "../../components/AppButton";
import { FormInput } from "../../components/FormInput";
import { AddressAutocomplete } from "../../components/AddressAutocomplete";
import { listAddresses } from "../../lib/addresses-store";
import { api } from "../../lib/api";
import { useSessionStore } from "../../stores/session.store";
import { manualFromSaved, manualShopAddress, useShopLocationStore } from "../../stores/shop-location.store";
import type { RootStackParamList } from "../../navigation/types";

type Props = NativeStackScreenProps<RootStackParamList, "ShopLocation">;

export function ShopLocationScreen({ navigation, route }: Props) {
  const session = useSessionStore((s) => s.session);
  const setLocation = useShopLocationStore((s) => s.setLocation);
  const setManualAddress = useShopLocationStore((s) => s.setManualAddress);
  const [manual, setManual] = useState<{ address: string; city: string } | null>(null);
  const [manualError, setManualError] = useState("");
  const useDeviceLocation = useShopLocationStore((s) => s.useDeviceLocation);
  const [query, setQuery] = useState("");
  const [resolved, setResolved] = useState<GeoPointInput | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof listAddresses>>>([]);
  const nextCheckout = route.params?.next === "checkout";

  useEffect(() => {
    if (!session?.user.id) {
      setSaved([]);
      return;
    }
    void listAddresses(session.user.id).then(setSaved);
  }, [session?.user.id]);

  function finish() {
    if (nextCheckout) navigation.replace("CommerceCheckout");
    else navigation.goBack();
  }

  function startManual(text: string) {
    const split = splitZimbabweAddress(text);
    setError("");
    setManualError("");
    setQuery(text);
    setResolved(null);
    // A single phrase is often a landmark, so the customer fills in the town.
    setManual(split.place ? { address: split.place, city: split.city } : { address: split.city, city: "" });
  }

  async function saveManual() {
    if (!manual) return;
    const address = manualShopAddress(manual.address, manual.city);
    if (!address) return setManualError("Enter the city, town or village.");
    await setManualAddress(address);
    finish();
  }

  async function chooseGps() {
    setBusy(true);
    setError("");
    try {
      const loc = await useDeviceLocation();
      try {
        const rev = await api.reverseGeocode(loc.latitude, loc.longitude, session?.token);
        const label = rev.location.formattedAddress || loc.label;
        if (label && label !== loc.label) {
          await setLocation({ ...loc, label, locationMode: "GPS" });
        }
      } catch {
        /* keep Current location */
      }
      finish();
    } catch {
      setError("We couldn't use your current location. Enter your delivery address instead.");
    } finally {
      setBusy(false);
    }
  }

  async function saveEntered() {
    if (!resolved) {
      const typed = query.trim();
      if (typed.length < 3) {
        setError("Enter your area and a nearby landmark.");
        return;
      }
      setBusy(true);
      setError("");
      try {
        const result = await api.geocodeAddress({ query: typed, allowIncomplete: true }, session?.token);
        const areaLabel = result.areaLabel || result.location.formattedAddress;
        const typedPilot = isMsuGweruTypedPilotAddress(typed);
        const label = typedPilot
          ? typed
          : result.precision === "area"
            ? `${areaLabel} · ${typed}`
            : typed;
        await setLocation({
          latitude: result.location.latitude,
          longitude: result.location.longitude,
          label,
          locationMode: typedPilot ? "TYPED_PILOT" : "GPS"
        });
        finish();
      } catch {
        if (isMsuGweruTypedPilotAddress(typed)) {
          await setLocation({
            latitude: MSU_GWERU_TYPED_PILOT_CENTROID.latitude,
            longitude: MSU_GWERU_TYPED_PILOT_CENTROID.longitude,
            label: typed,
            locationMode: "TYPED_PILOT"
          });
          finish();
        } else {
          startManual(typed);
        }
      } finally {
        setBusy(false);
      }
      return;
    }
    const typed = query.trim();
    const typedPilot = isMsuGweruTypedPilotAddress(typed);
    await setLocation({
      latitude: resolved.latitude,
      longitude: resolved.longitude,
      label: typedPilot ? typed : typed || resolved.formattedAddress || "Delivery address",
      locationMode: typedPilot ? "TYPED_PILOT" : "GPS"
    });
    finish();
  }

  return (
    <ScrollView className="flex-1 bg-background px-5" keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40, paddingTop: 12 }}>
      <Text className="text-2xl font-black text-ink">Where should we deliver?</Text>
      <Text className="mt-2 text-base text-muted">Use your current location, or type an address. You do not need a map.</Text>

      <View className="mt-5">
        <AppButton
          label={busy ? "Finding you…" : "USE MY CURRENT LOCATION"}
          onPress={() => void chooseGps()}
          disabled={busy}
        />
      </View>

      <View className="mt-6">
        <Text className="mb-2 text-sm font-semibold uppercase text-muted">ENTER DELIVERY ADDRESS</Text>
        <AddressAutocomplete
          token={session?.token}
          label="Street, suburb, or landmark"
          value={query}
          onChangeText={(v) => {
            setQuery(v);
            setManual(null);
            setError("");
          }}
          selectedLocation={resolved}
          onLocationResolved={setResolved}
          onLocationCleared={() => setResolved(null)}
          error={error}
          onUnmatched={startManual}
        />
        {manual ? (
          <View className="mt-4 gap-3 rounded-2xl border border-border bg-card p-4">
            <Text className="text-sm leading-5 text-ink">{MANUAL_CHECKOUT_COPY}</Text>
            <FormInput label="Address or landmark" value={manual.address} onChangeText={(address) => setManual({ ...manual, address })} maxLength={160} placeholder="For example near the clinic" />
            <FormInput
              label="City, town or village"
              value={manual.city}
              onChangeText={(city) => {
                setManual({ ...manual, city });
                setManualError("");
              }}
              maxLength={80}
              placeholder="For example Mvuma"
              error={manualError || undefined}
            />
            <Text className="text-sm text-muted">Country: Zimbabwe</Text>
            <AppButton label="Continue with this address" onPress={() => void saveManual()} />
          </View>
        ) : (
          <View className="mt-4">
            <AppButton label="Use this address" onPress={() => void saveEntered()} variant="secondary" disabled={busy} />
          </View>
        )}
      </View>

      {session && saved.length > 0 ? (
        <View className="mt-8">
          <Text className="mb-2 text-sm font-semibold uppercase text-muted">Saved addresses</Text>
          {saved.map((a) => (
            <Pressable
              key={a.id}
              onPress={() => {
                if (a.latitude == null || a.longitude == null) {
                  const written = manualFromSaved(a);
                  if (written) {
                    void setManualAddress(written).then(finish);
                    return;
                  }
                  setError("This saved place has no map pin yet. Type it again or use your current location.");
                  return;
                }
                setError("");
                void setLocation({
                  latitude: a.latitude,
                  longitude: a.longitude,
                  label: a.label || a.formattedAddress || "Saved address"
                }).then(finish);
              }}
              className="mb-2 rounded-2xl border border-border bg-card px-4 py-3.5"
              accessibilityRole="button"
              accessibilityLabel={a.label || a.formattedAddress}
            >
              <Text className="font-bold text-ink">{a.label || "Address"}</Text>
              <Text className="mt-1 text-sm text-muted">{a.formattedAddress}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </ScrollView>
  );
}
