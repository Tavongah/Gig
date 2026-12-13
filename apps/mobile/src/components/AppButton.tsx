import { ActivityIndicator, Pressable, Text } from "react-native";
import { DUTS, DUTS_RADIUS } from "../lib/theme";

export type AppButtonVariant = "primary" | "secondary";

type LegacyButtonVariant = "accept" | "urgent" | "cancel" | "danger";

export type AppButtonVariantInput = AppButtonVariant | LegacyButtonVariant;

interface AppButtonProps {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: AppButtonVariantInput;
  size?: "md" | "lg";
}

function resolveVariant(variant: AppButtonVariantInput): AppButtonVariant {
  if (variant === "secondary" || variant === "cancel") {
    return "secondary";
  }
  return "primary";
}

export function AppButton({
  label,
  onPress,
  disabled = false,
  loading = false,
  variant = "primary",
  size = "lg"
}: AppButtonProps) {
  const isDisabled = disabled || loading;
  const resolved = resolveVariant(variant);
  const padding = size === "lg" ? "px-6 py-3.5" : "px-5 py-3";
  const textSize = size === "lg" ? "text-base" : "text-sm";
  const radius = DUTS_RADIUS.md;
  const isPrimary = resolved === "primary";

  return (
    <Pressable
      disabled={isDisabled}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      className="duts-cta min-h-[44px] justify-center"
      style={({ pressed }) => ({
        opacity: isDisabled ? 0.55 : pressed ? 0.9 : 1,
        borderRadius: radius,
        backgroundColor: isPrimary
          ? isDisabled
            ? DUTS.disabledBg
            : DUTS.purple
          : DUTS.card,
        borderWidth: isPrimary ? 0 : 1,
        borderColor: isPrimary ? "transparent" : DUTS.purple,
        transform: [{ scale: pressed && !isDisabled ? 0.98 : 1 }]
      })}
    >
      {loading ? (
        <ActivityIndicator color={isPrimary ? "#FFFFFF" : DUTS.purple} />
      ) : (
        <Text
          className={`text-center font-extrabold ${textSize} ${padding}`}
          style={{ color: isPrimary ? "#FFFFFF" : DUTS.purple }}
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}
