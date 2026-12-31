import { useCallback, useState } from "react";
import { Alert, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { acceptFlexibleAddress, type GeoPointInput } from "@gigflow/shared";
import { Ionicons } from "@expo/vector-icons";
import { AddressAutocomplete } from "../../components/AddressAutocomplete";
import { AppButton } from "../../components/AppButton";
import { DutsCard } from "../../components/DutsCard";
import { FormInput } from "../../components/FormInput";
import { LoadingButton } from "../../components/LoadingButton";
import { Screen } from "../../components/Screen";
import {
  deleteAddress,
  listAddresses,
  setDefaultAddress,
  upsertAddress,
  type SavedAddress
} from "../../lib/addresses-store";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";
import { manualFromSaved, useShopLocationStore } from "../../stores/shop-location.store";
import { DUTS } from "../../lib/theme";

type Nav = NativeStackNavigationProp<RootStackParamList, "Addresses">;

async function syncShopLocation(userId: string, address: SavedAddress | undefined): Promise<void> {
  if (!address) return;
  if (address.latitude == null || address.longitude == null) {
    const manual = manualFromSaved(address);
    if (manual) await useShopLocationStore.getState().setManualAddress(manual);
    return;
  }
  if (!Number.isFinite(address.latitude) || !Number.isFinite(address.longitude)) return;
  await useShopLocationStore.getState().setLocation({
    latitude: address.latitude,
    longitude: address.longitude,
    label: address.label || address.formattedAddress || "Saved address"
  });
  void userId;
}

export function AddressesScreen() {
  const navigation = useNavigation<Nav>();
  const session = useSessionStore((state) => state.session)!;
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [label, setLabel] = useState("Home");
  const [query, setQuery] = useState("");
  const [city, setCity] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [location, setLocation] = useState<GeoPointInput | null>(null);
  const [isDefault, setIsDefault] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);

  const refresh = useCallback(async () => {
    setAddresses(await listAddresses(session.user.id));
  }, [session.user.id]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  function resetForm(): void {
    setEditingId(null);
    setLabel("Home");
    setQuery("");
    setCity("");
    setFormError(null);
    setLocation(null);
    setIsDefault(false);
    setShowForm(false);
  }

  function startEdit(address: SavedAddress): void {
    setEditingId(address.id);
    setLabel(address.label);
    setQuery(address.formattedAddress);
    setCity(address.city);
    setFormError(null);
    setLocation(
      address.latitude != null && address.longitude != null
        ? {
            formattedAddress: address.formattedAddress,
            addressLine1: address.addressLine1,
            addressLine2: address.addressLine2,
            city: address.city,
            region: address.region,
            postalCode: address.postalCode,
            country: address.country,
            latitude: address.latitude,
            longitude: address.longitude
          }
        : null
    );
    setIsDefault(address.isDefault);
    setShowForm(true);
  }

  async function handleSave(): Promise<void> {
    const typed = query.trim();
    const manual = !location ? acceptFlexibleAddress({ text: typed, city, country: "ZW" }) : null;
    if (!location && (!manual || !manual.ok)) {
      setFormError("Enter the city, town or village.");
      return;
    }
    const typedAddress = manual && manual.ok ? manual.address : null;
    setFormError(null);
    setSaving(true);
    try {
      const next = await upsertAddress(session.user.id, {
        id: editingId ?? undefined,
        label,
        formattedAddress: location?.formattedAddress ?? typedAddress?.formattedAddress ?? typed,
        addressLine1: location?.addressLine1 ?? typedAddress?.addressLine1 ?? typed,
        addressLine2: location?.addressLine2,
        city: location?.city ?? typedAddress?.city ?? "",
        region: location?.region ?? typedAddress?.region ?? "",
        postalCode: location?.postalCode ?? "",
        country: location?.country ?? typedAddress?.country ?? "ZW",
        latitude: location ? location.latitude : null,
        longitude: location ? location.longitude : null,
        isDefault
      });
      setAddresses(next);
      const preferred = next.find((a) => a.isDefault) ?? next[0];
      await syncShopLocation(session.user.id, preferred);
      resetForm();
    } catch (error) {
      Alert.alert("Could not save", error instanceof Error ? error.message : "Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Screen>
      <ScrollView
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 16, paddingBottom: 32 }}
      >
        <Text className="text-sm text-muted">Saved locations for delivery and requests.</Text>

        {addresses.map((address) => (
          <DutsCard key={address.id} className="gap-3 p-5">
            <View className="flex-row items-start justify-between gap-3">
              <View className="flex-1 gap-1">
                <Text className="text-base font-black text-ink">{address.label}</Text>
                <Text className="text-sm text-muted">{address.formattedAddress}</Text>
                {address.latitude == null || address.longitude == null ? (
                  <Text className="text-xs text-muted">
                    Saved without a map pin. For shop orders, DUTS arranges delivery and confirms the fee with you. For delivery requests, you confirm the exact place with your Bigie.
                  </Text>
                ) : null}
                {address.isDefault ? (
                  <Text className="text-xs font-bold uppercase tracking-wider text-brand">Default</Text>
                ) : null}
              </View>
              <Ionicons name="location-outline" size={22} color={DUTS.purple} />
            </View>
            <View className="flex-row flex-wrap gap-2">
              {(address.latitude != null && address.longitude != null) || manualFromSaved(address) ? (
                <AppButton label="Deliver here" variant="secondary" onPress={() => void syncShopLocation(session.user.id, address).then(() => navigation.goBack())} />
              ) : null}
              {address.latitude == null || address.longitude == null ? (
                <AppButton label="Send a package here" variant="secondary" onPress={() => navigation.navigate("BigieProductRequest", { scope: "local", savedAddressId: address.id })} />
              ) : null}
              <AppButton label="Edit" variant="secondary" onPress={() => startEdit(address)} />
              {!address.isDefault ? (
                <AppButton
                  label="Set default"
                  variant="secondary"
                  onPress={() => {
                    void setDefaultAddress(session.user.id, address.id).then(async (next) => {
                      setAddresses(next);
                      await syncShopLocation(
                        session.user.id,
                        next.find((a) => a.id === address.id)
                      );
                    });
                  }}
                />
              ) : null}
              <AppButton
                label="Delete"
                variant="secondary"
                onPress={() => {
                  Alert.alert("Delete address", "Remove this saved address?", [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => {
                        void deleteAddress(session.user.id, address.id).then(setAddresses);
                      }
                    }
                  ]);
                }}
              />
            </View>
          </DutsCard>
        ))}

        {!showForm ? (
          <AppButton
            label="Add address"
            onPress={() => {
              resetForm();
              setShowForm(true);
            }}
          />
        ) : (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">{editingId ? "Edit address" : "New address"}</Text>
            <FormInput label="Label" value={label} onChangeText={setLabel} placeholder="Home, Work..." />
            <Text className="text-xs text-muted">
              A landmark, village, or other spelling can be saved even if search does not find it. That does not by itself mean a Bigie can deliver there.
            </Text>
            <AddressAutocomplete
              token={session.token}
              value={query}
              onChangeText={setQuery}
              selectedLocation={location}
              onLocationResolved={setLocation}
              onLocationCleared={() => setLocation(null)}
              allowUnmatched
            />
            {location ? null : (
              <FormInput label="City, town or village" value={city} onChangeText={setCity} placeholder="For example Mvuma" maxLength={80} error={formError} />
            )}
            <View className="min-h-[48px] flex-row items-center justify-between">
              <Text className="font-semibold text-ink">Set as default</Text>
              <Switch value={isDefault} onValueChange={setIsDefault} trackColor={{ true: DUTS.purple }} />
            </View>
            <LoadingButton label="Save address" loadingLabel="Saving..." loading={saving} onPress={() => void handleSave()} />
            <Pressable onPress={resetForm}>
              <Text className="text-center font-semibold text-muted">Cancel</Text>
            </Pressable>
          </DutsCard>
        )}

        <AppButton label="Done" variant="secondary" onPress={() => navigation.goBack()} />
      </ScrollView>
    </Screen>
  );
}
