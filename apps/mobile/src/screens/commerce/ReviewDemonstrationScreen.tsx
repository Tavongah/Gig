import { ScrollView, Text } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { DutsCard } from "../../components/DutsCard";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/api";
import { formatMoney } from "@gigflow/shared";
import { useSessionStore } from "../../stores/session.store";

/** Existing review catalog. Checkout for this account does not create an order. */
export function ReviewDemonstrationScreen() {
  const session = useSessionStore((state) => state.session);
  const catalog = useQuery({
    queryKey: ["review-catalog", session?.user.id],
    enabled: Boolean(session),
    queryFn: () => api.commerceReviewCatalog(session!.token)
  });
  const products = catalog.data?.products ?? [];

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ gap: 12, paddingBottom: 32 }}>
        <DutsCard className="gap-3 p-5">
          <Text className="text-xl font-black text-ink">App Store review demonstration</Text>
          <Text className="text-sm leading-5 text-muted">
            This account can look through the demonstration shops and delivery screens. Checkout does not create a shop order, a payment, a courier dispatch, or a customer notification.
          </Text>
        </DutsCard>
        {catalog.isLoading ? <Text className="text-sm text-muted">Loading the demonstration catalogue.</Text> : null}
        {products.length === 0 && !catalog.isLoading ? (
          <Text className="text-sm leading-5 text-muted">No demonstration products are published yet. Real shops stay outside this review path.</Text>
        ) : null}
        {products.map((product) => (
          <DutsCard key={product.productId} className="gap-1 p-4">
            <Text className="text-base font-bold text-ink">{product.name}</Text>
            <Text className="text-sm text-muted">{product.merchantName}</Text>
            <Text className="text-sm text-ink">{formatMoney(product.priceCents)}</Text>
          </DutsCard>
        ))}
      </ScrollView>
    </Screen>
  );
}
