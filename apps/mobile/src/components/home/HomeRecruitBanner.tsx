import { Image, Pressable, Text, View, useWindowDimensions } from "react-native";
import { HOME_PHOTOS } from "./home-photos";

export function HomeRecruitBanner({ onPress }: { onPress: () => void }) {
  const { width } = useWindowDimensions();
  const compact = width < 700;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Become a Bigie"
      onPress={onPress}
      style={({ pressed }) => ({
        marginTop: 28,
        minHeight: compact ? 168 : 188,
        borderRadius: 24,
        overflow: "hidden",
        backgroundColor: "#FF9F1C",
        flexDirection: "row",
        alignItems: "center",
        opacity: pressed ? 0.94 : 1
      })}
    >
      <View pointerEvents="none" style={{ flex: 1, paddingLeft: compact ? 16 : 28, paddingRight: 8, paddingVertical: 16, minWidth: 0 }}>
        <Text pointerEvents="none" numberOfLines={3} style={{ color: "#1A1028", fontSize: compact ? 22 : 28, lineHeight: compact ? 28 : 34, fontWeight: "700" }}>
          Your next journey could earn you money.
        </Text>
        <Text pointerEvents="none" numberOfLines={3} style={{ marginTop: 8, color: "#3D2A10", fontSize: compact ? 14 : 16, lineHeight: 21, fontWeight: "500" }}>
          Become a verified Bigie and deliver along your way.
        </Text>
        <Text pointerEvents="none" style={{ marginTop: 12, color: "#42117C", fontSize: 15, fontWeight: "700" }}>Become a Bigie →</Text>
      </View>
      <View pointerEvents="none" style={{ width: compact ? "40%" : "38%", alignSelf: "stretch" }}>
        <Image source={HOME_PHOTOS.journey} resizeMode="cover" accessibilityIgnoresInvertColors style={{ width: "100%", height: "100%" }} />
      </View>
    </Pressable>
  );
}
