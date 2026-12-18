import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { bigieCategoryLabel, formatMoney, type BigieCategory, type BigieOtherKind } from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { Screen } from "../../../components/Screen";
import { useBigieLocalSearch } from "../../../hooks/useBigieLocalSearch";
import { api, type BigieJobDto } from "../../../lib/api";
import { useBigieFlag } from "../../../lib/bigie-flag";
import { DUTS } from "../../../lib/theme";
import type { RootStackParamList } from "../../../navigation/types";
import { useSessionStore } from "../../../stores/session.store";
import { BigieColumn } from "./BigieColumn";

function place(job: BigieJobDto): string {
  const from = [job.area, job.city].filter(Boolean).join(", ");
  const to = [job.destinationArea, job.destinationCity].filter(Boolean).join(", ");
  if (from && to) return `${from} to ${to}`;
  return from || to;
}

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
  const jobs = search.query.data?.jobs ?? [];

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
          <DutsCard className="p-5">
            <Text className="text-lg font-black text-ink">No local requests</Text>
          </DutsCard>
        ) : null}

        {jobs.map((job) => {
          const title = bigieCategoryLabel(
            (job.category ?? null) as BigieCategory | null,
            (job.otherKind ?? null) as BigieOtherKind | null
          );
          const parcel = [job.parcelSize, job.weightBand, job.parcelQuantity ? `${job.parcelQuantity}` : null]
            .filter(Boolean)
            .join(" · ");
          return (
            <Pressable
              key={job.id}
              accessibilityRole="button"
              accessibilityLabel={title}
              onPress={() => navigation.navigate("HelperJob", { taskId: job.id })}
            >
              <DutsCard className="gap-2 p-5">
                <Text className="text-lg font-black text-ink">{title}</Text>
                {place(job) ? <Text className="text-base text-ink">{place(job)}</Text> : null}
                {parcel ? <Text className="text-sm text-muted">{parcel}</Text> : null}
                {job.customerOfferCents != null ? (
                  <Text className="text-base font-black text-ink">{formatMoney(job.customerOfferCents)} · Cash</Text>
                ) : null}
              </DutsCard>
            </Pressable>
          );
        })}

        <AppButton label="Helper Jobs" variant="secondary" onPress={() => navigation.navigate("HelperJobs")} />
        <AppButton label="My Offers" variant="secondary" onPress={() => navigation.navigate("HelperOffers")} />
        <AppButton label="Accepted tasks" variant="secondary" onPress={() => navigation.navigate("HelperAccepted")} />
      </BigieColumn>
    </Screen>
  );
}
