import { Pressable, Text, View } from "react-native";
import { DUTS } from "../../lib/theme";

export function BigieOptionChips({
  options,
  onSelect,
  disabled
}: {
  options: Array<{ key: string; label: string; detail?: string; icon?: string }>;
  onSelect: (key: string) => void;
  disabled?: boolean;
}) {
  return (
    <View className="flex-row flex-wrap gap-2">
      {options.map((option) => (
        <Pressable
          key={option.key}
          accessibilityRole="button"
          accessibilityLabel={option.label}
          accessibilityState={{ disabled: Boolean(disabled) }}
          disabled={disabled}
          onPress={() => onSelect(option.key)}
          className="min-h-[48px] max-w-full justify-center rounded-2xl border border-border bg-card px-4 py-2"
          style={({ pressed }) => ({
            opacity: disabled ? 0.5 : 1,
            backgroundColor: pressed ? DUTS.surface : DUTS.card
          })}
        >
          <Text className="text-base font-semibold text-ink">
            {option.icon ? `${option.icon} ` : ""}
            {option.label}
          </Text>
          {option.detail ? <Text className="text-xs leading-4 text-muted">{option.detail}</Text> : null}
        </Pressable>
      ))}
    </View>
  );
}
