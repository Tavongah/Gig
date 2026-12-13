import { useCallback, useMemo, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { Pressable, ScrollView, View, Text } from "react-native";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import type { CompositeNavigationProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { api } from "../../lib/api";
import { openGigForRole } from "../../lib/open-gig";
import { showAlert, showConfirm } from "../../lib/confirm";
import { shouldSilenceWorkerNotification } from "../../lib/commerce-notifications";
import { DutsInlineBanner } from "../../components/DutsInlineBanner";
import { ACTIVE_WORKER_STATUSES, COMPLETED_STATUSES } from "../../lib/gig-status";
import { TabScreen } from "../../components/TabScreen";
import { HeroBanner } from "../../components/HeroBanner";
import { AcceptGigAnimation } from "../../components/AcceptGigAnimation";
import { NearbyGigCard } from "../../components/NearbyGigCard";
import { GigCard } from "../../components/GigCard";
import { EmptyState } from "../../components/EmptyState";
import { SegmentedTabs } from "../../components/SegmentedTabs";
import { useSocketEvents } from "../../hooks/useSocket";
import type { RootStackParamList, WorkerTabParamList } from "../../navigation/types";
import { refreshWorkerLocation } from "../../lib/refresh-worker-location";
import { useSessionStore } from "../../stores/session.store";

type TabValue = "available" | "matching" | "accepted" | "completed";

type NavigationProp = CompositeNavigationProp<
  BottomTabNavigationProp<WorkerTabParamList, "NearbyGigs">,
  NativeStackNavigationProp<RootStackParamList>
>;

export function WorkerNearbyGigsScreen() {
  const session = useSessionStore((state) => state.session)!;
  const navigation = useNavigation<NavigationProp>();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<TabValue>("available");
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [showAcceptAnimation, setShowAcceptAnimation] = useState(false);
  const [acceptedGigId, setAcceptedGigId] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);
  const [locationNote, setLocationNote] = useState<string | null>(null);

  const nearbyQuery = useQuery({
    queryKey: ["nearby-gigs"],
    queryFn: () => api.nearbyGigs(session.token),
    refetchInterval: 10_000
  });

  useFocusEffect(
    useCallback(() => {
      if (tab !== "available") return;
      let live = true;
      void refreshWorkerLocation(session.token).then((result) => {
        if (!live) return;
        setLocationNote(result.ok ? null : result.message);
        if (result.ok) void queryClient.invalidateQueries({ queryKey: ["nearby-gigs"] });
      });
      return () => {
        live = false;
      };
    }, [queryClient, session.token, tab])
  );

  const unlistedQuery = useQuery({
    queryKey: ["unlisted-searches"],
    queryFn: () => api.unlistedSearches(session.token),
    refetchInterval: 10_000
  });

  const matchingQuery = useQuery({
    queryKey: ["worker-matching-list"],
    queryFn: () => api.listWorkerMatchingInterests(session.token),
    refetchInterval: 10_000
  });

  const myGigsQuery = useQuery({
    queryKey: ["my-gigs", "WORKER"],
    queryFn: () => api.myGigs(session.token, "WORKER"),
    refetchInterval: 10_000
  });

  useSocketEvents(
    useMemo(
      () => ({
        "gig:offer": () => {
          void nearbyQuery.refetch();
        },
        "unlisted:offer": () => {
          void unlistedQuery.refetch();
        },
        "unlisted:paid": () => {
          void unlistedQuery.refetch();
        },
        notification: (payload: { title: string; body: string; type?: string }) => {
          if (shouldSilenceWorkerNotification(payload)) {
            void nearbyQuery.refetch();
            return;
          }
          showAlert(payload.title, payload.body);
        }
      }),
      [nearbyQuery, unlistedQuery]
    )
  );

  const acceptMutation = useMutation({
    mutationFn: async (gigId: string) => {
      const fresh = await refreshWorkerLocation(session.token);
      if (!fresh.ok) throw new Error(fresh.message);
      return api.acceptGig(gigId, session.token);
    },
    onSuccess: (_result, gigId) => {
      void queryClient.invalidateQueries({ queryKey: ["my-gigs"] });
      void nearbyQuery.refetch();
      setAcceptedGigId(gigId);
      setShowAcceptAnimation(true);
    },
    onError: (error: Error) => setInlineError(error.message),
    onSettled: () => setAcceptingId(null)
  });

  const availableGigs = nearbyQuery.data?.gigs ?? [];
  const findItemSearches = (unlistedQuery.data?.searches ?? []).filter(
    (s) => s.status === "REQUESTED" || s.assignedCourierId === session.user.id
  );
  const myGigs = myGigsQuery.data?.gigs ?? [];
  const matchingOffers = (matchingQuery.data?.interests ?? []).filter(
    (row) =>
      row.status === "INTERESTED" ||
      (row.status === "SELECTED" && row.gig.status === "WORKER_SELECTED")
  );
  const acceptedGigs = myGigs.filter((gig) =>
    ACTIVE_WORKER_STATUSES.includes(gig.status as (typeof ACTIVE_WORKER_STATUSES)[number])
  );
  const completedGigs = myGigs.filter((gig) =>
    COMPLETED_STATUSES.includes(gig.status as (typeof COMPLETED_STATUSES)[number])
  );

  function confirmAccept(gigId: string, title: string, fulfillmentType?: string): void {
    setInlineError(null);
    if (fulfillmentType === "DELIVERY") {
      setAcceptingId(gigId);
      acceptMutation.mutate(gigId);
      return;
    }
    showConfirm("Accept this delivery?", `Accept "${title}"?`, () => {
      setAcceptingId(gigId);
      acceptMutation.mutate(gigId);
    }, { confirmLabel: "Accept" });
  }

  const emptyCopy = {
    available: {
      emoji: "📡",
      title: "No available deliveries",
      description: "Go online from home to receive new deliveries near you."
    },
    matching: {
      emoji: "⏳",
      title: "No matching offers",
      description: "Accept a nearby delivery to wait for confirmation."
    },
    accepted: {
      emoji: "🧰",
      title: "No active delivery",
      description: "Once you're assigned, your current delivery appears here."
    },
    completed: {
      emoji: "✅",
      title: "No completed deliveries",
      description: "Finished deliveries will appear here."
    }
  }[tab];

  return (
    <TabScreen>
      <AcceptGigAnimation
        visible={showAcceptAnimation}
        onDone={() => {
          setShowAcceptAnimation(false);
          if (acceptedGigId) {
            const accepted =
              availableGigs.find((g) => g.id === acceptedGigId) ??
              myGigs.find((g) => g.id === acceptedGigId);
            if (accepted?.fulfillmentType === "DELIVERY") {
              navigation.replace("DeliveryJob", { gigId: acceptedGigId });
            } else {
              navigation.replace("WorkerMatching", { gigId: acceptedGigId });
            }
            setAcceptedGigId(null);
          }
        }}
      />
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 32, gap: 16 }}>
        <HeroBanner
          eyebrow="Nearby"
          title="Available deliveries"
          subtitle="New deliveries stay visible even while you have an active job."
        />

        {locationNote ? <DutsInlineBanner title="Location needed" body={locationNote} /> : null}
        {inlineError ? <DutsInlineBanner title="We couldn't continue" body={inlineError} /> : null}

        <SegmentedTabs
          tabs={[
            { value: "available" as const, label: "Available" },
            { value: "matching" as const, label: "Matching" },
            { value: "accepted" as const, label: "Active" },
            { value: "completed" as const, label: "Completed" }
          ]}
          value={tab}
          onChange={setTab}
        />

        {tab === "available" ? (
          availableGigs.length === 0 && findItemSearches.length === 0 ? (
            <EmptyState {...emptyCopy} />
          ) : (
            <View className="gap-4">
              {findItemSearches.map((search) => (
                <Pressable
                  key={search.id}
                  onPress={() => navigation.navigate("WorkerFindItem", { requestId: search.id })}
                  className="rounded-2xl border-2 border-orange-400 bg-card p-4"
                >
                  <Text className="text-xs font-black uppercase tracking-widest text-orange-600">FIND ITEM</Text>
                  <Text className="mt-1 text-lg font-black text-ink">{search.parsedItemName}</Text>
                  <Text className="mt-1 text-sm text-muted">
                    Qty {search.quantity} · {search.deliveryLabel ?? "Nearby"}
                    {search.optionalMaxBudgetCents != null
                      ? ` · max $${(search.optionalMaxBudgetCents / 100).toFixed(2)}`
                      : ""}
                  </Text>
                  <Text className="mt-2 text-xs font-bold text-muted">
                    {search.status === "REQUESTED" ? "Accept search — customer has not paid" : search.status.replace(/_/g, " ")}
                  </Text>
                </Pressable>
              ))}
              {availableGigs.map((gig) => (
                <NearbyGigCard
                  key={gig.id}
                  gig={gig}
                  onView={() => openGigForRole(navigation, gig, "WORKER")}
                  onAccept={() =>
                    confirmAccept(
                      gig.id,
                      gig.fulfillmentType === "DELIVERY" ? "this delivery" : gig.title,
                      gig.fulfillmentType
                    )
                  }
                  acceptDisabled={acceptMutation.isPending && acceptingId === gig.id}
                />
              ))}
            </View>
          )
        ) : null}

        {tab === "matching" ? (
          matchingOffers.length === 0 ? (
            <EmptyState {...emptyCopy} />
          ) : (
            <View className="gap-4">
              {matchingOffers.map((offer) => (
                <GigCard
                  key={offer.id}
                  gig={{
                    id: offer.gig.id,
                    title: offer.gig.title,
                    description: "",
                    status: offer.gig.status,
                    urgency: "STANDARD",
                    totalCents: offer.offeredWorkerPayoutCents,
                    workerPayoutCents: offer.offeredWorkerPayoutCents,
                    addressLine1: "",
                    city: offer.gig.city,
                    region: offer.gig.region,
                    latitude: 0,
                    longitude: 0,
                    startsAt: offer.gig.startsAt,
                    createdAt: offer.gig.startsAt,
                    serviceCategory: offer.gig.serviceCategory
                  }}
                  showWorkerEarnings
                  subtitle={`${offer.gig.city}, ${offer.gig.region} · Waiting for customer`}
                  actionLabel="Open Matching"
                  onAction={() => navigation.navigate("WorkerMatching", { gigId: offer.gig.id })}
                  onPress={() => navigation.navigate("WorkerMatching", { gigId: offer.gig.id })}
                />
              ))}
            </View>
          )
        ) : null}

        {tab === "accepted" ? (
          acceptedGigs.length === 0 ? (
            <EmptyState {...emptyCopy} />
          ) : (
            <View className="gap-4">
              {acceptedGigs.map((gig) => (
                <GigCard
                  key={gig.id}
                  gig={gig}
                  showWorkerEarnings
                  subtitle={
                    gig.fulfillmentType === "DELIVERY"
                      ? `${gig.city}${gig.dropoffCity ? ` → ${gig.dropoffCity}` : ""}`
                      : gig.client
                        ? `Client: ${gig.client.fullName}`
                        : undefined
                  }
                  actionLabel={gig.fulfillmentType === "DELIVERY" ? "Manage delivery" : "Manage job"}
                  onAction={() => openGigForRole(navigation, gig, "WORKER")}
                  onPress={() => openGigForRole(navigation, gig, "WORKER")}
                />
              ))}
            </View>
          )
        ) : null}

        {tab === "completed" ? (
          completedGigs.length === 0 ? (
            <EmptyState {...emptyCopy} />
          ) : (
            <View className="gap-4">
              {completedGigs.map((gig) => (
                <GigCard
                  key={gig.id}
                  gig={gig}
                  showWorkerEarnings
                  onPress={() => openGigForRole(navigation, gig, "WORKER")}
                />
              ))}
            </View>
          )
        ) : null}
      </ScrollView>
    </TabScreen>
  );
}
