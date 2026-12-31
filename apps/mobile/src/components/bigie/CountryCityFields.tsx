import { useMemo, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { countryDisplayName, countryFromTypedText, listSearchableCountries, searchCountriesZimbabweFirst } from "@gigflow/shared";
import { DUTS } from "../../lib/theme";

export function CountryCityFields({
  countryLabel,
  cityLabel,
  country,
  city,
  address,
  onCountry,
  onCity,
  onAddress
}: {
  countryLabel: string;
  cityLabel: string;
  country: string;
  city: string;
  address?: string;
  onCountry: (value: string) => void;
  onCity: (value: string) => void;
  onAddress?: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = useMemo(() => searchCountriesZimbabweFirst(query), [query]);
  const shown = country ? `${countryDisplayName(country)} (${country})` : "";
  function type(value: string) {
    // Editing a chosen country starts a new search instead of appending to its label.
    const next = !query && shown && value.startsWith(shown) ? value.slice(shown.length) : !query && shown && shown.startsWith(value) ? "" : value;
    setQuery(next);
    const exact = countryFromTypedText(next);
    if (exact) onCountry(exact);
    else if (!next.trim() && country) onCountry("");
  }

  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold text-ink">{countryLabel}</Text>
      <TextInput
        value={query || shown}
        onChangeText={type}
        selectTextOnFocus
        placeholder="Search country"
        accessibilityLabel={countryLabel}
        className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink"
      />
      <View className="flex-row flex-wrap gap-2">
        {matches.map((item) => (
          <Pressable
            key={item.code}
            accessibilityRole="button"
            accessibilityLabel={item.name}
            onPress={() => {
              onCountry(item.code);
              setQuery("");
            }}
            className="rounded-full border px-3 py-2"
            style={{ borderColor: country === item.code ? DUTS.purple : DUTS.border, backgroundColor: country === item.code ? DUTS.purple : DUTS.card }}
          >
            <Text className="text-sm" style={{ color: country === item.code ? "#FFFFFF" : DUTS.ink }}>
              {item.name}
            </Text>
          </Pressable>
        ))}
      </View>
      <TextInput
        value={city}
        onChangeText={onCity}
        maxLength={80}
        placeholder={cityLabel}
        accessibilityLabel={cityLabel}
        className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink"
      />
      {onAddress ? (
        <TextInput
          value={address ?? ""}
          onChangeText={onAddress}
          placeholder="Address or meeting point (optional)"
          maxLength={120}
          accessibilityLabel="Address"
          className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink"
        />
      ) : null}
    </View>
  );
}

export function CountryField({
  label,
  country,
  onCountry
}: {
  label: string;
  country: string;
  onCountry: (value: string) => void;
}) {
  const [query, setQuery] = useState("");
  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const countries = listSearchableCountries();
    if (!needle) return countries.slice(0, 8);
    return countries.filter((item) => item.name.toLowerCase().includes(needle) || item.code.toLowerCase().includes(needle)).slice(0, 8);
  }, [query]);

  return (
    <View className="gap-2">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <TextInput
        value={query || (country ? `${countryDisplayName(country)} (${country})` : "")}
        onChangeText={(value) => {
          setQuery(value);
          if (value.trim().length === 2) onCountry(value.trim().toUpperCase());
        }}
        placeholder="Search country"
        accessibilityLabel={label}
        className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink"
      />
      <View className="flex-row flex-wrap gap-2">
        {matches.map((item) => (
          <Pressable
            key={item.code}
            accessibilityRole="button"
            accessibilityLabel={item.name}
            onPress={() => {
              onCountry(item.code);
              setQuery("");
            }}
            className="rounded-full border px-3 py-2"
            style={{ borderColor: country === item.code ? DUTS.purple : DUTS.border, backgroundColor: country === item.code ? DUTS.purple : DUTS.card }}
          >
            <Text className="text-sm" style={{ color: country === item.code ? "#FFFFFF" : DUTS.ink }}>
              {item.name}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}
