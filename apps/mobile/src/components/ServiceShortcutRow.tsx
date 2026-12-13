import { Pressable, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { DUTS, DUTS_RADIUS, SHORTCUT_TONES } from "../lib/theme";

export type ShortcutKey = keyof typeof SHORTCUT_TONES;

type Item = {
  key: ShortcutKey;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  onPress: () => void;
};

export function ServiceShortcutRow({ items }: { items: Item[] }) {
  return (
    <View className="mt-4 flex-row self-start" style={{ gap: 8, width: "100%", maxWidth: 420 }}>
      {items.map((item) => {
        const tone = SHORTCUT_TONES[item.key];
        return (
          <Pressable
            key={item.key}
            onPress={item.onPress}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            className="min-h-[72px] flex-1 items-center justify-center px-1 py-2"
            style={({ pressed }) => ({
              opacity: pressed ? 0.92 : 1,
              backgroundColor: DUTS.card,
              borderWidth: 1,
              borderColor: DUTS.border,
              borderRadius: DUTS_RADIUS.lg
            })}
          >
            <View
              className="h-10 w-10 items-center justify-center"
              style={{ backgroundColor: tone.bg, borderRadius: 12 }}
            >
              <Ionicons name={item.icon} size={20} color={tone.icon} />
            </View>
            <Text
              numberOfLines={1}
              allowFontScaling={false}
              className="mt-1.5 text-center text-xs font-bold"
              style={{ color: DUTS.ink }}
            >
              {item.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
