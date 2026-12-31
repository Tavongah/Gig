import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { BIGIE_AGREED_AMOUNT_COPY, bigieCategoryLabel, formatCurrencyAmount, type BigieCategory, type BigieOtherKind } from "@gigflow/shared";
import { DutsCard } from "../../components/DutsCard";
import { CustomsBadge } from "../../components/bigie/CustomsCard";
import { EmptyState } from "../../components/EmptyState";
import { ErrorMessage } from "../../components/ErrorMessage";
import { Screen } from "../../components/Screen";
import { api, type BigieTaskDto } from "../../lib/api";
import { useBigieFlag } from "../../lib/bigie-flag";
import { rememberAuthReturnPath } from "../../lib/linking";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieRequests">;

function requestLabel(task: BigieTaskDto): { title: string; note: string } {
  const title = bigieCategoryLabel(task.category as BigieCategory | null, task.otherKind as BigieOtherKind | null);
  if (task.listing === "draft" || task.status === "DRAFT") {
    return { title: `Draft · ${title}`, note: "Not confirmed. DUTS has not asked a helper." };
  }
  if (task.status === "OFFER_ACCEPTED") {
    const price = task.confirmedPriceCents != null ? ` for ${formatCurrencyAmount(task.confirmedPriceCents, task.paymentCurrency ?? "USD")}` : "";
    const agreed = task.confirmedPriceCents != null ? ` ${BIGIE_AGREED_AMOUNT_COPY}` : "";
    return { title: `Accepted · ${title}`, note: `You accepted an offer${price}. The helper has not started.${agreed}` };
  }
  if (task.status === "IN_PROGRESS") {
    return { title: `In progress · ${title}`, note: "Your helper is working on your request." };
  }
  if (task.status === "AWAITING_CUSTOMER_CONFIRMATION") {
    return {
      title: `Needs confirmation · ${title}`,
      note: `Your helper says the task is finished. Can you confirm? ${BIGIE_AGREED_AMOUNT_COPY}`
    };
  }
  if (task.status === "COMPLETED") {
    return { title: `Completed · ${title}`, note: `All done! Your delivery is complete. ${BIGIE_AGREED_AMOUNT_COPY}` };
  }
  if (task.status === "CANCELLED") {
    return { title: `Cancelled · ${title}`, note: "This request was cancelled before work started." };
  }
  if (task.legacyPricingMessage) {
    return { title: `Confirmed · ${title}`, note: task.legacyPricingMessage };
  }
  if (task.status === "OPEN_FOR_OFFERS" && task.customerOfferCents != null && task.offerCount === 0) {
    return {
      title: `Confirmed · ${title}`,
      note: `You are offering ${formatCurrencyAmount(task.customerOfferCents, task.paymentCurrency ?? "USD")}. Delivery people can accept your price or make another offer.`
    };
  }
  if (task.status === "OPEN_FOR_OFFERS" && task.offerCount > 0) {
    const count = task.offerCount === 1 ? "1 offer is waiting" : `${task.offerCount} offers are waiting`;
    return { title: `Confirmed · ${title}`, note: `${count}. Nobody has started.` };
  }
  if (task.status === "OPEN_FOR_OFFERS") {
    return { title: `Confirmed · ${title}`, note: "Confirmed request. Helpers can send one price." };
  }
  return { title, note: "This request is no longer open for offers." };
}

export function BigieRequestsScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const { ready, enabled } = useBigieFlag();
  const query = useQuery({
    queryKey: ["bigie-tasks", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieListTasks(session!.token)
  });
  const [payments, setPayments] = useState<Array<{ id: string; purpose: string; status: string; amountMinor: number; currency: string; refundedMinor: number }>>([]);

  useEffect(() => {
    if (!session) return;
    void api.bigieCustomerPayments(session.token).then((result) => setPayments(result.payments)).catch(() => setPayments([]));
  }, [session]);

  useEffect(() => {
    if (!ready) return;
    if (!enabled) {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate("MainTabs", { screen: "Home" });
      return;
    }
    if (!session) {
      rememberAuthReturnPath("/requests");
      navigation.navigate("MainTabs", {
        screen: "SignIn",
        params: { screen: "Login", params: { customerOnly: true } }
      });
    }
  }, [enabled, navigation, ready, session]);

  if (!ready || !session) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }

  const tasks = query.data?.tasks ?? [];
  return (
    <Screen>
      <View className="gap-4">
        <Text className="text-2xl font-black text-ink">My deliveries</Text>
        <Text className="text-sm leading-5 text-muted">Your delivery requests stay here. Drafts are only visible to you.</Text>
        {payments.length ? (
          <DutsCard className="gap-2 p-4">
            <Text className="text-base font-black text-ink">Payment history</Text>
            {payments.map((row) => (
              <Text key={row.id} className="text-sm text-ink">
                {row.purpose} · {formatCurrencyAmount(row.amountMinor, row.currency)} · {row.status}
                {row.refundedMinor > 0 ? ` · Refunded ${formatCurrencyAmount(row.refundedMinor, row.currency)}` : ""}
              </Text>
            ))}
          </DutsCard>
        ) : null}
        {query.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
        <ErrorMessage message={query.isError ? (query.error instanceof Error ? query.error.message : "Couldn't load requests.") : null} />
        {query.isError ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Try again" onPress={() => void query.refetch()} className="min-h-[48px] justify-center">
            <Text className="text-base font-bold" style={{ color: DUTS.purple }}>
              Try again
            </Text>
          </Pressable>
        ) : null}
        {!query.isLoading && tasks.length === 0 ? (
          <EmptyState
            emoji="💬"
            title="No requests yet"
            description="When you confirm a delivery request, it shows up here. Drafts stay private."
            actionLabel="Request a delivery"
            onAction={() => navigation.navigate("BigieProductRequest")}
          />
        ) : null}
        {tasks.map((task) => {
          const label = requestLabel(task);
          return (
            <Pressable
              key={task.id}
              accessibilityRole="button"
              accessibilityLabel={`${label.title}. ${label.note}`}
              onPress={() => navigation.navigate("BigieChat", { taskId: task.id })}
            >
              <DutsCard className="gap-2 p-4">
                <CustomsBadge assistance={task.customsAssistance} />
                <Text className="text-xs font-bold uppercase tracking-wider" style={{ color: DUTS.purple }}>
                  {task.status === "DRAFT"
                    ? "Draft"
                    : task.status === "OFFER_ACCEPTED"
                      ? "Offer accepted"
                      : task.status === "OPEN_FOR_OFFERS"
                        ? "Open for offers"
                        : task.status === "IN_PROGRESS"
                          ? "In progress"
                          : task.status === "AWAITING_CUSTOMER_CONFIRMATION"
                            ? "Needs confirmation"
                            : task.status === "COMPLETED"
                              ? "Completed"
                              : task.status === "CANCELLED"
                                ? "Cancelled"
                                : "Closed"}
                </Text>
                <Text className="text-lg font-black text-ink">{label.title}</Text>
                {task.description ? <Text className="text-base leading-6 text-ink">{task.description}</Text> : null}
                {task.preferredTime ? <Text className="text-sm text-muted">{task.preferredTime}</Text> : null}
                <Text className="text-sm leading-5 text-muted">{label.note}</Text>
              </DutsCard>
            </Pressable>
          );
        })}
      </View>
    </Screen>
  );
}
