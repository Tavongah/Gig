import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { formatBigieUsd, guidanceChoices, parseNewDeliveryUsdToCents, type PriceGuidance } from "@gigflow/shared";
import { DUTS } from "../../lib/theme";
import { AppButton } from "../AppButton";

type Props = {
  guidance: PriceGuidance | null;
  disabled?: boolean;
  onConfirm: (amount: string) => void;
};

/** Selects a delivery fee. Nothing is sent until the customer confirms. */
export function DeliveryPriceOffer({ guidance, disabled = false, onConfirm }: Props) {
  const [selected, setSelected] = useState<number | null>(null);
  const [custom, setCustom] = useState("");
  const choices = guidance ? guidanceChoices(guidance) : [];
  const typed = custom.trim() ? parseNewDeliveryUsdToCents(custom) : null;
  const amount = typed ?? selected;
  const range =
    guidance?.rangeLowCents != null && guidance.rangeHighCents != null
      ? `${formatBigieUsd(guidance.rangeLowCents)} to ${formatBigieUsd(guidance.rangeHighCents)}`
      : null;

  return (
    <View className="gap-3 rounded-3xl border border-border bg-white p-4">
      <Text className="text-base font-black text-ink">Delivery price</Text>
      <Text className="text-sm leading-5 text-muted">
        {guidance?.note ?? "Enter the delivery fee you want to offer. Delivery people can accept it or offer another amount."}
      </Text>
      {guidance?.reach === "CITY_TO_CITY" ? <Text className="text-sm font-semibold text-ink">City-to-city</Text> : null}
      {guidance?.reach === "LOCAL" ? <Text className="text-sm font-semibold text-ink">Local</Text> : null}
      {range ? <Text className="text-sm leading-5 text-ink">Suggested range {range}</Text> : null}
      {choices.length ? (
        <View className="flex-row flex-wrap gap-2">
          {choices.map((choice) => {
            const active = selected === choice.cents && !custom.trim();
            return (
              <Pressable
                key={choice.cents}
                accessibilityRole="button"
                accessibilityLabel={`${choice.label} ${formatBigieUsd(choice.cents)}`}
                disabled={disabled}
                onPress={() => {
                  setCustom("");
                  setSelected(choice.cents);
                }}
                className="min-h-[44px] items-center justify-center rounded-2xl border px-4"
                style={{ borderColor: active ? DUTS.purple : DUTS.border, backgroundColor: active ? "#F4EEFF" : "#FFFFFF" }}
              >
                <Text className="text-base font-bold text-ink">{formatBigieUsd(choice.cents)}</Text>
                <Text className="text-xs text-muted">{choice.label}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <TextInput
        value={custom}
        onChangeText={setCustom}
        editable={!disabled}
        keyboardType="decimal-pad"
        placeholder="Your price, for example 5.00"
        placeholderTextColor={DUTS.placeholder}
        accessibilityLabel="Your delivery price"
        className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink"
      />
      {custom.trim() && typed == null ? (
        <Text className="text-sm leading-5 text-muted">Enter a delivery fee of at least $1.00.</Text>
      ) : null}
      <AppButton
        label={amount != null ? `Offer ${formatBigieUsd(amount)}` : "Offer this amount"}
        disabled={disabled || amount == null}
        onPress={() => {
          if (amount == null) return;
          onConfirm(formatBigieUsd(amount));
        }}
      />
    </View>
  );
}
