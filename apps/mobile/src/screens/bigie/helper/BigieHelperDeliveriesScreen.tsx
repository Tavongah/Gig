import { useEffect } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { bigieCategoryLabel, formatCurrencyAmount, type BigieCategory, type BigieOtherKind } from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { CustomsBadge } from "../../../components/bigie/CustomsCard";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { Screen } from "../../../components/Screen";
import { useBigieLocalSearch } from "../../../hooks/useBigieLocalSearch";
import { api } from "../../../lib/api";
import { isActiveDelivery } from "../../../lib/bigie-active-delivery";
import { visibleJobIds } from "../../../lib/bigie-request-card";
import { useBigieFlag } from "../../../lib/bigie-flag";
import { DUTS } from "../../../lib/theme";
import type { RootStackParamList } from "../../../navigation/types";
import { useHiddenBigieRequests } from "../../../stores/bigie-hidden-requests.store";
import { useSessionStore } from "../../../stores/session.store";
import { BigieColumn } from "./BigieColumn";
import { BigieRequestCard } from "./BigieRequestCard";

export function BigieHelperDeliveriesScreen() {
  const session = useSessionStore((state) => state.session);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { ready, enabled } = useBigieFlag();
  const helper = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const approved = helper.data?.profile?.status === "APPROVED";
  const search = useBigieLocalSearch(session?.token, session?.user.id, Boolean(approved));
  const hiddenIds = useHiddenBigieRequests((state) => state.ids);
  const hydrateHidden = useHiddenBigieRequests((state) => state.hydrate);
  const hideRequest = useHiddenBigieRequests((state) => state.hide);
  const trips = useQuery({
    queryKey: ["bigie-my-trips", session?.user.id],
    enabled: Boolean(session && enabled && approved && search.mode === "along"),
    queryFn: () => api.bigieMyTrips(session!.token)
  });
  const vehicles = useQuery({
    queryKey: ["bigie-helper-vehicles", session?.user.id],
    enabled: Boolean(session && enabled && approved && search.searching),
    queryFn: () => api.bigieMyVehicles(session!.token)
  });
  const accepted = useQuery({
    queryKey: ["bigie-accepted-tasks", session?.user.id],
    enabled: Boolean(session && enabled && approved),
    queryFn: () => api.bigieAcceptedTasks(session!.token)
  });
  const jobs = visibleJobIds(search.query.data?.jobs ?? [], hiddenIds);
  const hiddenSome = (search.query.data?.jobs.length ?? 0) > jobs.length;
  const active = (accepted.data?.tasks ?? []).filter(isActiveDelivery);

  useEffect(() => {
    if (session?.user.id) void hydrateHidden(session.user.id);
  }, [hydrateHidden, session?.user.id]);

  if (!ready || !session || helper.isLoading) {
    return (
      <Screen>
        <View className="items-center py-16">
          <ActivityIndicator color={DUTS.purple} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <BigieColumn>
        <Text className="text-3xl font-black text-ink">Deliveries</Text>
        <Text className="text-base text-muted">{search.mode === "along" ? "Along my way" : "Any direction · local requests"}</Text>
        {approved ? (
          <View className="flex-row gap-2">
            <Pressable accessibilityRole="button" accessibilityLabel="Any direction" onPress={() => search.setMode("any")} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border px-3" style={{ backgroundColor: search.mode === "any" ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
              <Text className="text-sm font-bold" style={{ color: search.mode === "any" ? "#FFFFFF" : DUTS.ink }}>Any direction</Text>
            </Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Along my way" onPress={() => search.setMode("along")} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border px-3" style={{ backgroundColor: search.mode === "along" ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
              <Text className="text-sm font-bold" style={{ color: search.mode === "along" ? "#FFFFFF" : DUTS.ink }}>Along my way</Text>
            </Pressable>
          </View>
        ) : null}

        {approved ? <Text className="text-sm font-bold text-muted">Active</Text> : null}
        {accepted.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
        <ErrorMessage message={accepted.error instanceof Error ? accepted.error.message : null} />
        {accepted.isError ? <AppButton label="Try again" variant="secondary" onPress={() => void accepted.refetch()} /> : null}
        {approved && !accepted.isLoading && !accepted.isError && active.length === 0 ? (
          <DutsCard className="p-5">
            <Text className="text-lg font-black text-ink">No active deliveries</Text>
          </DutsCard>
        ) : null}
        {active.map((task) => {
          const label = bigieCategoryLabel((task.category ?? null) as BigieCategory | null, (task.otherKind ?? null) as BigieOtherKind | null);
          return (
            <Pressable
              key={task.id}
              accessibilityRole="button"
              onPress={() => navigation.navigate("BigieActiveDelivery", { taskId: task.id })}
            >
              <DutsCard className="gap-1 p-5">
                <Text className="text-sm font-bold text-muted">{label}</Text>
                <CustomsBadge assistance={task.customsAssistance} />
                <Text className="text-lg font-black text-ink">{task.publicDescription?.trim() || task.description?.trim() || label}</Text>
                {task.confirmedPriceCents != null ? (
                  <Text className="text-base font-black text-ink">{formatCurrencyAmount(task.confirmedPriceCents, task.paymentCurrency ?? task.currency ?? "USD")}</Text>
                ) : null}
              </DutsCard>
            </Pressable>
          );
        })}

        {approved && search.mode === "along" ? (
          <DutsCard className="gap-2 p-5">
            <Text className="text-lg font-black text-ink">Your journey</Text>
            <Text className="text-sm leading-5 text-muted">Only you and DUTS administrators can read the trip notes. Customers see their own request.</Text>
            {(trips.data?.trips ?? []).filter((trip) => trip.status === "PUBLISHED").map((trip) => (
              <Pressable key={trip.id} accessibilityRole="button" accessibilityLabel={`${trip.originCity} to ${trip.destinationCity}`} onPress={() => search.setTripId(trip.id)} className="min-h-[44px] justify-center rounded-2xl border px-3 py-2" style={{ borderColor: search.tripId === trip.id ? DUTS.purple : DUTS.border }}>
                <Text className="text-base font-bold text-ink">{trip.originCity} to {trip.destinationCity}</Text>
                {trip.description ? <Text className="text-sm leading-5 text-ink">{trip.description}</Text> : null}
                {trip.collectionConditions ? <Text className="text-sm leading-5 text-muted">{trip.collectionConditions}</Text> : null}
              </Pressable>
            ))}
            <AppButton label="Register this journey" variant="secondary" onPress={() => navigation.navigate("BigieTrips", { mode: "publish", scope: "local" })} />
            {!search.tripId ? <Text className="text-sm leading-5 text-muted">Register or choose a journey before Along my way can show requests.</Text> : null}
          </DutsCard>
        ) : null}

        {search.paused ? (
          <DutsCard className="gap-2 p-5" testID="bigie-offline">
            <Text className="text-lg font-black text-ink">This phone is offline</Text>
            <Text className="text-sm leading-5 text-muted">Searching stays paused until the connection returns.</Text>
          </DutsCard>
        ) : null}

        {!search.searching && !search.paused ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-lg font-black text-ink">Not searching</Text>
            <Text className="text-sm leading-5 text-muted">Go Online on Home to look for local requests on this phone.</Text>
            <AppButton label="Go Online" onPress={() => search.setSearching(true)} disabled={!approved} />
          </DutsCard>
        ) : null}

        {search.searching && !search.paused && search.query.isLoading ? (
          <ActivityIndicator color={DUTS.purple} />
        ) : null}
        <ErrorMessage message={search.query.error instanceof Error ? search.query.error.message : null} />

        {search.searching && !search.paused && !search.query.isLoading && !search.query.error && jobs.length === 0 ? (
          <DutsCard className="gap-2 p-5">
            <Text className="text-lg font-black text-ink">No local requests</Text>
            {hiddenSome ? (
              <Text className="text-sm leading-5 text-muted">Requests you declined stay hidden on this phone.</Text>
            ) : null}
          </DutsCard>
        ) : null}

        {jobs.map((job) => (
          <BigieRequestCard
            key={job.id}
            job={job}
            token={session.token}
            userId={session.user.id}
            vehicles={vehicles.data?.vehicles ?? []}
            onOpen={() => navigation.navigate("HelperJob", { taskId: job.id, ...(search.mode === "along" && search.tripId ? { tripId: search.tripId } : {}) })}
            onHide={() => void hideRequest(job.id)}
            tripId={search.mode === "along" ? search.tripId : null}
          />
        ))}

        <AppButton label="Helper Jobs" variant="secondary" onPress={() => navigation.navigate("HelperJobs")} />
        <AppButton label="My Offers" variant="secondary" onPress={() => navigation.navigate("HelperOffers")} />
        <AppButton label="Accepted tasks" variant="secondary" onPress={() => navigation.navigate("HelperAccepted")} />
      </BigieColumn>
    </Screen>
  );
}
