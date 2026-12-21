import { Pressable, ScrollView, Text, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { useQuery } from "@tanstack/react-query";
import { api } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useShopAreaStore } from "../../stores/shop-area.store";

type Props = NativeStackScreenProps<RootStackParamList, "ShopArea">;

export function ShopAreaScreen({ navigation }: Props) {
  const area = useShopAreaStore((s) => s.area);
  const setArea = useShopAreaStore((s) => s.setArea);
  const areasQuery = useQuery({
    queryKey: ["commerce-shopping-areas"],
    queryFn: () => api.commerceShoppingAreas()
  });
  const areas = areasQuery.data?.areas ?? [];

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 10 }}>
      <Text className="text-2xl font-black text-ink">Select location</Text>
      <Text className="text-base leading-6 text-muted">
        Choose a shopping area to browse nearby shops and products. You can change this later.
      </Text>
      {areasQuery.isError ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Retry loading locations"
          onPress={() => void areasQuery.refetch()}
          className="min-h-[48px] justify-center"
        >
          <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
            Couldn't load locations. Tap to retry.
          </Text>
        </Pressable>
      ) : null}
      {areasQuery.isLoading ? <Text className="text-sm text-muted">Loading locations…</Text> : null}
      {areas.map((item) => {
        const selected = area?.id === item.id;
        return (
          <Pressable
            key={item.id}
            accessibilityRole="button"
            accessibilityLabel={item.name}
            accessibilityState={{ selected }}
            onPress={() => {
              void setArea({ id: item.id, name: item.name }).then(() => navigation.goBack());
            }}
            className="min-h-[52px] justify-center rounded-2xl border bg-white px-4"
            style={{ borderColor: selected ? DUTS.purple : DUTS.border }}
          >
            <Text className="text-base font-bold text-ink">{item.name}</Text>
            <Text className="text-sm text-muted">{item.shopCount} shops</Text>
          </Pressable>
        );
      })}
      {!areasQuery.isLoading && !areasQuery.isError && areas.length === 0 ? (
        <View>
          <Text className="text-sm text-muted">No shopping areas are available yet.</Text>
        </View>
      ) : null}
    </ScrollView>
  );
}
