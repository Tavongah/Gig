import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { splitZimbabweAddress, type AddressSuggestion, type FlexibleAddressView, type GeoPointInput } from "@gigflow/shared";
import { api } from "../lib/api";
import { FormInput } from "./FormInput";
import { AppButton } from "./AppButton";
import { ErrorMessage } from "./ErrorMessage";
import { formatLocationSummary } from "../lib/location";

interface AddressAutocompleteProps {
  token?: string;
  label?: string;
  value: string;
  onChangeText: (value: string) => void;
  selectedLocation: GeoPointInput | null;
  onLocationResolved: (location: GeoPointInput) => void;
  onLocationCleared: () => void;
  error?: string;
  /** Delivery requests: typed text is always accepted and only precise matches carry coordinates. */
  onManualAddress?: (address: FlexibleAddressView) => void;
  /** Saved addresses: a failed lookup leaves the typed text usable. */
  allowUnmatched?: boolean;
  /** Checkout: the parent takes over when a lookup fails. */
  onUnmatched?: (text: string) => void;
}

export function AddressAutocomplete({
  token,
  label = "Location / address",
  value,
  onChangeText,
  selectedLocation,
  onLocationResolved,
  onLocationCleared,
  error,
  onManualAddress,
  allowUnmatched = false,
  onUnmatched
}: AddressAutocompleteProps) {
  const [suggestions, setSuggestions] = useState<AddressSuggestion[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [isResolving, setIsResolving] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [accepted, setAccepted] = useState<{ text: string; note: string } | null>(null);
  const settled = accepted?.text === value.trim();

  useEffect(() => {
    const query = value.trim();
    if (query.length < 3 || selectedLocation || settled) {
      setSuggestions([]);
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const result = await api.autocompleteAddress(query, token);
        setSuggestions(onManualAddress ? result.suggestions.filter((item) => !/united states|\busa\b/i.test(item.formattedAddress)) : result.suggestions);
      } catch {
        setSuggestions([]);
      } finally {
        setIsSearching(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [selectedLocation, settled, token, value]);

  async function acceptManual(text: string): Promise<void> {
    const query = text.trim().slice(0, 240);
    if (query.length < 2) {
      setResolveError("Enter a city, town, village or landmark.");
      return;
    }
    setIsResolving(true);
    setResolveError(null);
    setSuggestions([]);
    let address: FlexibleAddressView;
    try {
      address = (await api.flexibleAddress(query, token)).address;
    } catch {
      address = { accepted: true, matched: false, country: "ZW", formattedAddress: query, ...splitZimbabweAddress(query), latitude: null, longitude: null };
    }
    setIsResolving(false);
    const shown = address.matched ? address.formattedAddress : query;
    setAccepted({ text: shown, note: address.matched ? "Address added. Check the details above." : "We'll use what you typed. Check the city above." });
    onChangeText(shown);
    onManualAddress?.(address);
  }

  function keepTyped(text: string): void {
    if (onUnmatched) {
      onLocationCleared();
      setSuggestions([]);
      onUnmatched(text);
      return;
    }
    onLocationCleared();
    onChangeText(text);
    setSuggestions([]);
    setAccepted({ text: text.trim(), note: "No map match found. You can still save this address as typed." });
  }

  async function resolveSuggestion(suggestion: AddressSuggestion): Promise<void> {
    if (onManualAddress) return acceptManual(suggestion.formattedAddress);
    setIsResolving(true);
    setResolveError(null);
    try {
      const result = await api.geocodeAddress({ placeId: suggestion.placeId, query: suggestion.formattedAddress }, token);
      onChangeText(result.location.formattedAddress);
      onLocationResolved(result.location);
      setSuggestions([]);
    } catch (error) {
      if (allowUnmatched || onUnmatched) return keepTyped(suggestion.formattedAddress);
      setResolveError(error instanceof Error ? error.message : "Could not verify this address.");
      onLocationCleared();
    } finally {
      setIsResolving(false);
    }
  }

  async function verifyTypedAddress(): Promise<void> {
    const query = value.trim();
    if (onManualAddress) return acceptManual(query);
    if (query.length < 3) {
      setResolveError("Enter your area and a nearby landmark.");
      onLocationCleared();
      return;
    }

    setIsResolving(true);
    setResolveError(null);
    try {
      const result = await api.geocodeAddress({ query, allowIncomplete: true }, token);
      onLocationResolved(
        result.precision === "area" && result.areaLabel
          ? { ...result.location, formattedAddress: `${result.areaLabel} · ${query}` }
          : result.location
      );
      setSuggestions([]);
    } catch {
      if (allowUnmatched || onUnmatched) return keepTyped(query);
      setResolveError("I couldn't find that address. Add your area and a nearby landmark.");
      onLocationCleared();
    } finally {
      setIsResolving(false);
    }
  }

  return (
    <View className="gap-2">
      <FormInput
        label={label}
        value={value}
        onChangeText={(nextValue) => {
          onChangeText(nextValue);
          if (selectedLocation) {
            onLocationCleared();
          }
          setResolveError(null);
          setAccepted(null);
        }}
        placeholder="Suburb, landmark, or street"
        maxLength={240}
        error={error ?? resolveError ?? undefined}
      />

      {isSearching || isResolving ? (
        <View className="flex-row items-center gap-2 px-1">
          <ActivityIndicator size="small" />
          <Text className="text-sm text-muted">{isResolving ? (onManualAddress ? "Looking up address..." : "Verifying address...") : "Searching addresses..."}</Text>
        </View>
      ) : null}

      {suggestions.length > 0 ? (
        <View className="overflow-hidden rounded-2xl border border-border bg-card">
          {suggestions.map((suggestion) => (
            <Pressable
              key={suggestion.placeId}
              className="border-b border-border px-4 py-3 active:bg-surface"
              onPress={() => void resolveSuggestion(suggestion)}
            >
          <Text className="text-sm text-ink" style={{ flexShrink: 1 }}>
            {suggestion.label}
          </Text>
            </Pressable>
          ))}
        </View>
      ) : null}

      {settled ? <Text className="px-1 text-sm leading-5 text-muted">{accepted?.note}</Text> : null}

      {settled && (onManualAddress || allowUnmatched) ? null : !selectedLocation ? (
          <AppButton label="Find this address" variant="secondary" size="md" onPress={() => void verifyTypedAddress()} />
      ) : (
        <View className="rounded-2xl border border-success/30 bg-success/5 px-4 py-3">
          <Text className="text-xs font-bold uppercase tracking-wider text-success">Verified address</Text>
          <Text className="mt-1 text-sm leading-5 text-ink" style={{ flexShrink: 1 }}>
            {formatLocationSummary(selectedLocation)}
          </Text>
        </View>
      )}
    </View>
  );
}
