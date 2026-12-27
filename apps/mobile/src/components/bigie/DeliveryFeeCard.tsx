import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { formatCurrencyAmount, guidanceChoices, parseNewDeliveryUsdToCents, type PriceGuidance } from "@gigflow/shared";
import { DUTS } from "../../lib/theme";

type Props = {
  guidance: PriceGuidance | null;
  disabled?: boolean;
  amountCents: number | null;
  currency?: string;
  onChange: (cents: number | null) => void;
};

/** Suggested delivery fee with an optional custom amount. Nothing is sent until Request delivery. */
export function DeliveryFeeCard({ guidance, disabled = false, amountCents, currency = "USD", onChange }: Props) {
  const code = currency.trim().toUpperCase() || "USD";
  const suggested = code === "USD" ? guidance?.suggestionCents ?? null : null;
  const [changing, setChanging] = useState(suggested == null);
  const [custom, setCustom] = useState("");
  const choices = code === "USD" && guidance ? guidanceChoices(guidance) : [];
  const typed = custom.trim() ? parseNewDeliveryUsdToCents(custom) : null;
  const shown = amountCents ?? suggested;

  useEffect(() => {
    if (amountCents == null && suggested != null) onChange(suggested);
  }, [amountCents, onChange, suggested]);

  useEffect(() => {
    if (suggested == null) setChanging(true);
  }, [suggested]);

  return (
    <View className="gap-3 rounded-3xl border border-border bg-white p-4">
      <Text className="text-sm font-semibold text-muted">Delivery fee</Text>
      <Text className="text-3xl font-black text-ink">{shown != null ? formatCurrencyAmount(shown, code) : "Enter a fee"}</Text>
      {guidance?.reach === "CITY_TO_CITY" ? <Text className="text-sm font-semibold text-ink">City-to-city</Text> : null}
      {choices.length && !changing ? (
        <View className="flex-row flex-wrap gap-2">
          {choices.map((choice) => {
            const active = shown === choice.cents;
            return (
              <Pressable
                key={choice.cents}
                accessibilityRole="button"
                accessibilityLabel={`${choice.label} ${formatCurrencyAmount(choice.cents, code)}`}
                disabled={disabled}
                onPress={() => {
                  setCustom("");
                  onChange(choice.cents);
                }}
                className="min-h-[44px] items-center justify-center rounded-2xl border px-4"
                style={{ borderColor: active ? DUTS.purple : DUTS.border, backgroundColor: active ? "#F4EEFF" : "#FFFFFF" }}
              >
                <Text className="text-base font-bold text-ink">{formatCurrencyAmount(choice.cents, code)}</Text>
                <Text className="text-xs text-muted">{choice.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change price"
        disabled={disabled}
        onPress={() => setChanging((current) => !current)}
        className="min-h-[44px] justify-center"
      >
        <Text className="text-base font-bold" style={{ color: DUTS.purple }}>
          Change price
        </Text>
      </Pressable>
      {changing ? (
        <TextInput
          value={custom}
          onChangeText={(value) => {
            setCustom(value);
            const cents = value.trim() ? parseNewDeliveryUsdToCents(value) : suggested;
            onChange(cents);
          }}
          editable={!disabled}
          keyboardType="decimal-pad"
          placeholder={`Your price in ${code}, for example 5.00`}
          placeholderTextColor={DUTS.placeholder}
          accessibilityLabel="Your delivery price"
          className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink"
        />
      ) : null}
      {changing && custom.trim() && typed == null ? (
        <Text className="text-sm leading-5 text-ink">Enter a delivery fee of at least {formatCurrencyAmount(100, code)}.</Text>
      ) : null}
    </View>
  );
}
