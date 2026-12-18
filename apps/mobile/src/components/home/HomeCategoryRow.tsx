import { Image, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import type { ResolvedStorefrontCategory } from "../../lib/storefront-categories";
import { categoryPhoto } from "./home-photos";

export function HomeCategoryRow({
  categories,
  onPress,
  onViewAll,
  singleRow = false
}: {
  categories: ResolvedStorefrontCategory[];
  onPress: (category: ResolvedStorefrontCategory) => void;
  onViewAll: () => void;
  singleRow?: boolean;
}) {
  const { width } = useWindowDimensions();
  if (!categories.length) return null;
  const size = width >= 1024 ? 132 : width >= 768 ? 112 : 92;
  const wide = width >= 1024;

  const tiles = categories.map((category) => (
    <Pressable
      key={`${category.slug}-${category.label}`}
      accessibilityRole="button"
      accessibilityLabel={`Shop ${category.label}`}
      onPress={() => onPress(category)}
      style={{ width: size, marginRight: wide ? 0 : 12 }}
    >
      <Image
        source={categoryPhoto(category.catalogName ?? category.label)}
        resizeMode="cover"
        accessibilityIgnoresInvertColors
        style={{ width: size, height: size, borderRadius: 18, backgroundColor: "#F4E9FF" }}
      />
      <Text numberOfLines={2} style={{ marginTop: 8, color: "#1A1028", fontSize: 13, fontWeight: "700", textAlign: "center" }}>
        {category.label}
      </Text>
    </Pressable>
  ));

  return (
    <View style={{ marginTop: 22 }}>
      <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: "#1A1028", fontSize: 20, fontWeight: "800" }}>Explore categories</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="All categories" onPress={onViewAll} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: "#6F11C0", fontWeight: "800" }}>All categories</Text>
        </Pressable>
      </View>
      {wide && !singleRow ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>{tiles}</View>
      ) : (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingRight: 8 }}>
          {tiles}
        </ScrollView>
      )}
    </View>
  );
}
