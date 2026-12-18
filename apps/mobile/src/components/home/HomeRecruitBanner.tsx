import { Image, Pressable, Text, View, useWindowDimensions } from "react-native";
import { HOME_PHOTOS } from "./home-photos";
import { HOME_PURPLE } from "./home-slides";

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
        backgroundColor: "#F4E9FF",
        flexDirection: "row",
        alignItems: "center",
        opacity: pressed ? 0.94 : 1
      })}
    >
      <View style={{ flex: 1, paddingLeft: compact ? 16 : 28, paddingRight: 8, paddingVertical: 16, minWidth: 0 }}>
        <Text numberOfLines={3} style={{ color: "#1A1028", fontSize: compact ? 22 : 28, lineHeight: compact ? 28 : 34, fontWeight: "800" }}>
          Your next journey could earn you money.
        </Text>
        <Text numberOfLines={3} style={{ marginTop: 8, color: "#3D3550", fontSize: compact ? 14 : 16, lineHeight: 21, fontWeight: "600" }}>
          Become a verified Bigie and deliver along your way.
        </Text>
        <Text style={{ marginTop: 12, color: HOME_PURPLE, fontSize: 15, fontWeight: "800" }}>Become a Bigie →</Text>
      </View>
      <View style={{ width: compact ? "36%" : "34%", alignSelf: "stretch", margin: 12, borderRadius: 18, overflow: "hidden" }}>
        <Image source={HOME_PHOTOS.journey} resizeMode="cover" accessibilityIgnoresInvertColors style={{ width: "100%", height: "100%" }} />
      </View>
    </Pressable>
  );
}
