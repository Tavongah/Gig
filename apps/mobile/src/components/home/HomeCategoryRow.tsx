import { useRef } from "react";
import { Image, Pressable, ScrollView, Text, View, useWindowDimensions } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { presentCategoryLabel, type ResolvedStorefrontCategory } from "../../lib/storefront-categories";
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
  const scroller = useRef<ScrollView>(null);
  const offset = useRef(0);
  if (!categories.length) return null;
  const size = width >= 1024 ? 132 : width >= 768 ? 112 : 92;
  const wide = width >= 1024;
  const showArrows = singleRow && wide;

  const tiles = categories.map((category) => (
    <Pressable
      key={`${category.slug}-${category.label}`}
      accessibilityRole="button"
      accessibilityLabel={`Shop ${presentCategoryLabel(category.label)}`}
      onPress={() => onPress(category)}
      style={{ width: size, marginRight: wide ? 0 : 12 }}
    >
      <View pointerEvents="none">
        <Image
          source={categoryPhoto(category.catalogName ?? category.label)}
          resizeMode="cover"
          accessibilityIgnoresInvertColors
          style={{ width: size, height: size, borderRadius: 18, backgroundColor: "#F4E9FF" }}
        />
      </View>
      <Text pointerEvents="none" numberOfLines={2} style={{ marginTop: 8, color: "#1A1028", fontSize: 13, fontWeight: "700", textAlign: "center" }}>
        {presentCategoryLabel(category.label)}
      </Text>
    </Pressable>
  ));

  return (
    <View style={{ marginTop: 22 }}>
      <View style={{ minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Text style={{ color: "#1A1028", fontSize: 20, fontWeight: "700" }}>Explore categories</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="All categories" onPress={onViewAll} style={{ minHeight: 44, justifyContent: "center" }}>
          <Text style={{ color: "#6F11C0", fontWeight: "700" }}>All categories</Text>
        </Pressable>
      </View>
      {wide && !singleRow ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 16 }}>{tiles}</View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          {showArrows ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Previous categories"
              onPress={() => {
                offset.current = Math.max(0, offset.current - (size + 16) * 3);
                scroller.current?.scrollTo({ x: offset.current, animated: true });
              }}
              style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "#F4E9FF" }}
            >
              <Ionicons name="chevron-back" size={18} color="#6F11C0" />
            </Pressable>
          ) : null}
          <ScrollView ref={scroller} horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ paddingRight: 8 }}>
            {tiles}
          </ScrollView>
          {showArrows ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Next categories"
              onPress={() => {
                offset.current += (size + 16) * 3;
                scroller.current?.scrollTo({ x: offset.current, animated: true });
              }}
              style={{ width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center", backgroundColor: "#F4E9FF" }}
            >
              <Ionicons name="chevron-forward" size={18} color="#6F11C0" />
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}
