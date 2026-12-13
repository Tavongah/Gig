import { useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { AppButton } from "../../components/AppButton";
import { StoreHeader } from "../../components/StoreHeader";
import { TabScreen } from "../../components/TabScreen";
import { api } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type OrderFilter = "all" | "active" | "completed";

const FILTERS: Array<{ key: OrderFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "completed", label: "Completed" }
];

/** Derived from statuses already returned on the orders list. */
function orderBucket(status: string): "active" | "completed" | "closed" {
  if (status === "DELIVERED") return "completed";
  if (status === "CANCELLED" || status === "MERCHANT_REJECTED" || status === "PAYMENT_FAILED") return "closed";
  return "active";
}

export function CommerceOrdersScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const token = useSessionStore((s) => s.session!.token);
  const [filter, setFilter] = useState<OrderFilter>("all");

  const ordersQuery = useQuery({
    queryKey: ["commerce-orders"],
    queryFn: () => api.commerceOrders(token),
    refetchInterval: 20_000
  });

  const orders = ordersQuery.data?.orders ?? [];
  const visible = orders.filter((order) => {
    const bucket = orderBucket(order.status);
    if (filter === "completed") return bucket === "completed";
    if (filter === "active") return bucket === "active";
    return true;
  });
  const showEmpty = !ordersQuery.isLoading && !ordersQuery.isError && orders.length === 0;
  const showFilterEmpty = !ordersQuery.isLoading && !ordersQuery.isError && orders.length > 0 && visible.length === 0;

  return (
    <View className="flex-1 bg-background">
      <StoreHeader compact showCategories={false} />
      <TabScreen style={{ paddingTop: 8, flex: 1 }}>
        <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32 }}>
          <Text className="text-2xl font-black text-ink">My orders</Text>
          <Text className="mt-1 text-sm leading-5 text-muted">Shop orders, status, and delivery updates.</Text>

          <View className="mt-4 flex-row gap-2">
            {FILTERS.map((item) => {
              const selected = filter === item.key;
              return (
                <Pressable
                  key={item.key}
                  onPress={() => setFilter(item.key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  className={`min-h-[36px] items-center justify-center rounded-full px-4 ${
                    selected ? "bg-brand" : "border border-border bg-card"
                  }`}
                >
                  <Text className={`text-sm font-bold ${selected ? "text-white" : "text-ink"}`}>{item.label}</Text>
                </Pressable>
              );
            })}
          </View>

          {ordersQuery.isLoading ? <ActivityIndicator className="mt-8" color={DUTS.purple} /> : null}
          {ordersQuery.isError ? (
            <View className="mt-8 gap-2">
              <Text className="text-sm text-muted">Couldn't load orders.</Text>
              <Pressable
                onPress={() => void ordersQuery.refetch()}
                accessibilityRole="button"
                accessibilityLabel="Retry orders"
                className="min-h-[44px] justify-center"
              >
                <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
                  Retry
                </Text>
              </Pressable>
            </View>
          ) : null}

          {showEmpty ? (
            <View className="mt-10 items-center px-2">
              <Ionicons name="bag-handle-outline" size={40} color={DUTS.placeholder} />
              <Text className="mt-4 text-xl font-black text-ink">No orders yet</Text>
              <Text className="mt-2 text-center text-base leading-6 text-muted">
                Orders you place on DUTS will show up here with the shop, total, and status.
              </Text>
              <View className="mt-6 w-full">
                <AppButton
                  label="Start shopping"
                  onPress={() => navigation.navigate("MainTabs", { screen: "Home" })}
                />
              </View>
            </View>
          ) : null}

          {showFilterEmpty ? (
            <Text className="mt-8 text-base text-muted">No orders in this view.</Text>
          ) : null}

          {visible.map((order) => (
            <Pressable
              key={order.id}
              onPress={() => navigation.navigate("CommerceOrderDetail", { orderId: order.id })}
              className="mt-3 rounded-2xl border border-border bg-card px-4 py-4"
              accessibilityRole="button"
              accessibilityLabel={`Order ${order.orderNumber}`}
            >
              <View className="flex-row items-start justify-between gap-3">
                <Text className="flex-1 text-base font-black text-ink">
                  {order.hideMerchandiseTotal ? "Request" : "Order"} #{order.orderNumber}
                </Text>
                <Text className="text-right text-sm font-bold text-ink">{order.statusLabel}</Text>
              </View>
              <Text className="mt-2 text-sm font-semibold text-ink">{order.merchantName}</Text>
              {order.productSummary ? (
                <Text className="mt-1 text-sm leading-5 text-muted">{order.productSummary}</Text>
              ) : null}
              {order.fulfillmentHint ? (
                <Text className="mt-1 text-sm leading-5 text-muted">{order.fulfillmentHint}</Text>
              ) : null}
              <Text className="mt-2 text-sm font-extrabold text-ink">
                {order.hideMerchandiseTotal
                  ? `${order.itemCount} item${order.itemCount === 1 ? "" : "s"}`
                  : `$${(order.totalCents / 100).toFixed(2)} · ${order.itemCount} item${order.itemCount === 1 ? "" : "s"}`}
              </Text>
            </Pressable>
          ))}

          <Pressable
            onPress={() => navigation.navigate("MyGigsActivity")}
            className="mt-8 min-h-[44px] justify-center"
            accessibilityRole="button"
          >
            <Text className="text-sm font-semibold text-muted">Package & help activity →</Text>
          </Pressable>
        </ScrollView>
      </TabScreen>
    </View>
  );
}
