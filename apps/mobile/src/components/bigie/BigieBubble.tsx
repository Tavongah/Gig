import { Text, View } from "react-native";
import { DUTS } from "../../lib/theme";

export function BigieBubble({ speaker, body }: { speaker: "SCRIPT" | "CUSTOMER"; body: string }) {
  const mine = speaker === "CUSTOMER";
  return (
    <View className={`mb-3 max-w-[88%] ${mine ? "self-end" : "self-start"}`}>
      <View
        accessibilityRole="text"
        accessibilityLabel={`${mine ? "You" : "Bigie"} says ${body}`}
        className="rounded-3xl px-4 py-3"
        style={{
          backgroundColor: mine ? DUTS.purple : DUTS.surface,
          borderWidth: mine ? 0 : 1,
          borderColor: DUTS.border
        }}
      >
        <Text className="text-base leading-6" style={{ color: mine ? "#FFFFFF" : DUTS.ink }}>
          {body}
        </Text>
      </View>
    </View>
  );
}
