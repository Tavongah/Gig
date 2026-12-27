import { useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { bigieCategoryLabel, bigieTransportLabel, formatCurrencyAmount, type BigieCategory, type BigieOtherKind, type BigieTransportMethod } from "@gigflow/shared";
import { AppButton } from "../../components/AppButton";
import { DutsCard } from "../../components/DutsCard";
import { EmptyState } from "../../components/EmptyState";
import { ErrorMessage } from "../../components/ErrorMessage";
import { Screen } from "../../components/Screen";
import { api, type BigieJobDto } from "../../lib/api";
import { bigieAgeLabel } from "../../lib/bigie-offer";
import { useBigieFlag } from "../../lib/bigie-flag";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { refreshWorkerLocation } from "../../lib/refresh-worker-location";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "HelperJobs">;

function placeLine(job: BigieJobDto): string {
  const parts = [job.area, job.city].filter((part) => part && part.trim());
  return parts.join(", ");
}

export function HelperJobsScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const profile = useSessionStore((state) => state.profile);
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const canRefreshLocation = profile?.workerProfile?.courierApprovalStatus === "APPROVED";
  const { ready, enabled } = useBigieFlag();
  const [cursor, setCursor] = useState<string | null>(null);
  const [coverage, setCoverage] = useState<"board" | "manual">("board");
  const [jobs, setJobs] = useState<BigieJobDto[]>([]);
  const me = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const approved = me.data?.profile?.status === "APPROVED";
  const list = useQuery({
    queryKey: ["bigie-helper-jobs", session?.user.id, cursor, coverage],
    enabled: Boolean(session && enabled && approved),
    queryFn: () => api.bigieHelperJobs(session!.token, cursor, coverage === "manual" ? "manual" : undefined)
  });

  useEffect(() => {
    const data = list.data;
    if (!data) return;
    setJobs((current) => {
      if (!cursor) return data.jobs;
      const seen = new Set(current.map((job) => job.id));
      return [...current, ...data.jobs.filter((job) => !seen.has(job.id))];
    });
  }, [cursor, list.data]);

  useFocusEffect(
    useCallback(() => {
      if (!session || !canRefreshLocation) return;
      let live = true;
      void refreshWorkerLocation(session.token).then((result) => {
        if (!live) return;
        setLocationNote(result.ok ? null : result.message);
      });
      return () => {
        live = false;
      };
    }, [canRefreshLocation, session])
  );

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

  return (
    <Screen>
      <View className="gap-4">
        <Text className="text-2xl font-black text-ink">Helper Jobs</Text>
        <Text className="text-sm leading-5 text-muted">Open requests show the area and city only. Send one price from the job.</Text>
        {approved ? (
          <AppButton
            label={coverage === "manual" ? "Show map requests" : "Addresses without a map pin"}
            variant="secondary"
            onPress={() => {
              setJobs([]);
              setCursor(null);
              setCoverage((current) => (current === "manual" ? "board" : "manual"));
            }}
          />
        ) : null}
        {locationNote ? <Text className="text-sm leading-5 text-warning">{locationNote}</Text> : null}
        <AppButton label="My Transport Methods" variant="secondary" onPress={() => navigation.navigate("HelperApply")} />
        {approved ? <AppButton label="My Offers" variant="secondary" onPress={() => navigation.navigate("HelperOffers")} /> : null}
        {approved ? (
          <AppButton label="My Accepted Tasks" variant="secondary" onPress={() => navigation.navigate("HelperAccepted")} />
        ) : null}
        {approved ? (
          <AppButton label="Cash deliveries" variant="secondary" onPress={() => navigation.navigate("HelperCashEarnings")} />
        ) : null}
        <ErrorMessage message={list.error instanceof Error ? list.error.message : null} />
        {approved && list.isLoading && jobs.length === 0 ? <ActivityIndicator color={DUTS.purple} /> : null}
        {approved
          ? jobs.map((job) => {
              const title = bigieCategoryLabel(job.category as BigieCategory | null, job.otherKind as BigieOtherKind | null);
              const where = placeLine(job);
              return (
                <Pressable
                  key={job.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${title}. Open for offers.`}
                  onPress={() => navigation.navigate("HelperJob", { taskId: job.id })}
                >
                  <DutsCard className="gap-2 p-4">
                    <Text className="text-xs font-bold uppercase tracking-wider" style={{ color: DUTS.purple }}>
                      Open for offers
                    </Text>
                    <Text className="text-lg font-black text-ink">{title}</Text>
                    {job.description ? <Text className="text-base leading-6 text-ink">{job.description}</Text> : null}
                    {where ? <Text className="text-sm text-muted">{where}</Text> : null}
                    {job.destinationArea ? <Text className="text-sm text-muted">To {job.destinationArea}</Text> : null}
                    {job.parcelSize || job.weightBand ? (
                      <Text className="text-sm text-muted">{[job.parcelSize, job.weightBand].filter(Boolean).join(" · ")}</Text>
                    ) : null}
                    {job.recommendTransport ? (
                      <Text className="text-sm text-muted">Choose for me</Text>
                    ) : job.preferredMethod ? (
                      <Text className="text-sm text-muted">{bigieTransportLabel(job.preferredMethod as BigieTransportMethod)}</Text>
                    ) : null}
                    {job.customerOfferCents != null ? (
                      <Text className="text-base font-black text-ink">The customer is offering {formatCurrencyAmount(job.customerOfferCents, job.paymentCurrency ?? job.currency ?? "USD")}.</Text>
                    ) : null}
                    {job.serviceability === "MANUAL" ? (
                      <Text className="text-sm text-muted">Confirm you can cover both places before you offer.</Text>
                    ) : null}
                    {job.timingMode === "SCHEDULED" ? <Text className="text-sm text-muted">Scheduled pickup</Text> : null}
                    {job.preferredTime ? <Text className="text-sm text-muted">{job.preferredTime}</Text> : null}
                    {typeof job.ageSeconds === "number" ? <Text className="text-sm text-muted">{bigieAgeLabel(job.ageSeconds)}</Text> : null}
                  </DutsCard>
                </Pressable>
              );
            })
          : null}
        {approved && !list.isLoading && jobs.length === 0 ? (
          <EmptyState
            emoji="🧺"
            title="No helper jobs"
            description="When a customer confirms a request, it shows up here. You can accept their price or make another offer. You can keep shopping."
          />
        ) : null}
        {!approved ? (
          <EmptyState
            emoji="🛍️"
            title="No helper jobs"
            description="Helper jobs open after DUTS approves your application. You can keep shopping."
          />
        ) : null}
        {approved && list.data?.nextCursor ? (
          <AppButton label="More requests" variant="secondary" onPress={() => setCursor(list.data?.nextCursor ?? null)} disabled={list.isFetching} />
        ) : null}
      </View>
    </Screen>
  );
}
