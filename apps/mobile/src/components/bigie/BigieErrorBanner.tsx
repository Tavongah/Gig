import { Text, View } from "react-native";
import { DUTS } from "../../lib/theme";
import { AppButton } from "../AppButton";

export function BigieErrorBanner({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <View
      accessibilityRole="alert"
      className="gap-3 rounded-2xl border px-4 py-3"
      style={{ borderColor: DUTS.error, backgroundColor: "#FEF2F2" }}
    >
      <Text className="text-sm font-semibold leading-5" style={{ color: DUTS.error }}>
        {message}
      </Text>
      {onRetry ? <AppButton label="Try again" variant="secondary" size="md" onPress={onRetry} /> : null}
    </View>
  );
}
