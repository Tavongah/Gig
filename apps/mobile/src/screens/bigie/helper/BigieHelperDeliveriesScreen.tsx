import { useEffect } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { Screen } from "../../../components/Screen";
import { useBigieLocalSearch } from "../../../hooks/useBigieLocalSearch";
import { api } from "../../../lib/api";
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
  const vehicles = useQuery({
    queryKey: ["bigie-helper-vehicles", session?.user.id],
    enabled: Boolean(session && enabled && approved && search.searching),
    queryFn: () => api.bigieMyVehicles(session!.token)
  });
  const jobs = visibleJobIds(search.query.data?.jobs ?? [], hiddenIds);
  const hiddenSome = (search.query.data?.jobs.length ?? 0) > jobs.length;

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
        <Text className="text-base text-muted">Any direction · local requests</Text>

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
            onOpen={() => navigation.navigate("HelperJob", { taskId: job.id })}
            onHide={() => void hideRequest(job.id)}
          />
        ))}

        <AppButton label="Helper Jobs" variant="secondary" onPress={() => navigation.navigate("HelperJobs")} />
        <AppButton label="My Offers" variant="secondary" onPress={() => navigation.navigate("HelperOffers")} />
        <AppButton label="Accepted tasks" variant="secondary" onPress={() => navigation.navigate("HelperAccepted")} />
      </BigieColumn>
    </Screen>
  );
}
