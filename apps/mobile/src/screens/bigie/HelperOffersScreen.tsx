import { useEffect } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { BIGIE_PILOT_PAYMENT_DISCLOSURE, formatCurrencyAmount } from "@gigflow/shared";
import { DutsCard } from "../../components/DutsCard";
import { EmptyState } from "../../components/EmptyState";
import { ErrorMessage } from "../../components/ErrorMessage";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/api";
import { useBigieFlag } from "../../lib/bigie-flag";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "HelperOffers">;

function offerStatus(status: string): string {
  if (status === "PROPOSED") return "Waiting on the customer";
  if (status === "CONFIRMED") return "Customer accepted your price";
  if (status === "SUPERSEDED") return "Another offer was accepted";
  if (status === "WITHDRAWN") return "Withdrawn";
  if (status === "REJECTED") return "Not accepted";
  return status;
}

export function HelperOffersScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const { ready, enabled } = useBigieFlag();
  const me = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const approved = me.data?.profile?.status === "APPROVED";
  const offers = useQuery({
    queryKey: ["bigie-my-offers", session?.user.id],
    enabled: Boolean(session && enabled && approved),
    queryFn: () => api.bigieMyOffers(session!.token)
  });

  useEffect(() => {
    if (!ready) return;
    if (!enabled) {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate("MainTabs", { screen: "Home" });
      return;
    }
    if (!session) {
      navigation.navigate("MainTabs", {
        screen: "SignIn",
        params: { screen: "Login", params: { customerOnly: true } }
      });
    }
  }, [enabled, navigation, ready, session]);

  if (!ready || !session || me.isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }

  const rows = offers.data?.offers ?? [];

  return (
    <Screen>
      <View className="gap-4">
        <Text className="text-2xl font-black text-ink">My Offers</Text>
        <Text className="text-sm leading-5 text-muted">Each request gets one price from you. {BIGIE_PILOT_PAYMENT_DISCLOSURE}</Text>
        <ErrorMessage message={offers.error instanceof Error ? offers.error.message : null} />
        {approved && offers.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
        {approved && !offers.isLoading && rows.length === 0 ? (
          <EmptyState emoji="💬" title="No offers yet" description="Open a helper job and submit one price. You can keep shopping." />
        ) : null}
        {rows.map((offer) => {
          const where =
            offer.task.disclosure === "fulfillment"
              ? [offer.task.location?.line, offer.task.location?.label].filter(Boolean).join(", ")
              : [offer.task.area, offer.task.city].filter(Boolean).join(", ");
          return (
            <Pressable key={offer.id} accessibilityRole="button" onPress={() => navigation.navigate("HelperJob", { taskId: offer.taskId })}>
              <DutsCard className="gap-2 p-4">
                <Text className="text-lg font-black text-ink">{formatCurrencyAmount(offer.amountCents, offer.currency)}</Text>
                <Text className="text-sm text-muted">{offerStatus(offer.status)}</Text>
                {offer.task.description ? <Text className="text-base leading-6 text-ink">{offer.task.description}</Text> : null}
                {where ? <Text className="text-sm leading-5 text-muted">{where}</Text> : null}
                {offer.task.availability === "unavailable" ? (
                  <Text className="text-sm leading-5 text-muted">This request is no longer available.</Text>
                ) : null}
              </DutsCard>
            </Pressable>
          );
        })}
      </View>
    </Screen>
  );
}
