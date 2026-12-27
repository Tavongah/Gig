import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { bigieTransportLabel, formatMoney, type BigieTransportMethod } from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { Screen } from "../../../components/Screen";
import { useBigieLocalSearch } from "../../../hooks/useBigieLocalSearch";
import { api } from "../../../lib/api";
import { courierMatchingLabel, todayConfirmedNet } from "../../../lib/bigie-helper-earnings";
import { visibleJobIds } from "../../../lib/bigie-request-card";
import { useBigieFlag } from "../../../lib/bigie-flag";
import { DUTS } from "../../../lib/theme";
import type { RootStackParamList } from "../../../navigation/types";
import { useHiddenBigieRequests } from "../../../stores/bigie-hidden-requests.store";
import { useSessionStore } from "../../../stores/session.store";
import { BigieColumn } from "./BigieColumn";
import { BigieRequestCard } from "./BigieRequestCard";

export function BigieHelperHomeScreen() {
  const session = useSessionStore((state) => state.session);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { ready, enabled } = useBigieFlag();
  const helper = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const capabilities = useQuery({
    queryKey: ["account-capabilities", session?.user.id],
    enabled: Boolean(session),
    queryFn: () => api.accountCapabilities(session!.token)
  });
  const earnings = useQuery({
    queryKey: ["bigie-helper-earnings", session?.user.id],
    enabled: Boolean(session && enabled && helper.data?.profile?.status === "APPROVED" && helper.data.profile.workEligible !== false),
    queryFn: () => api.bigieCashEarnings(session!.token)
  });
  const approved = helper.data?.profile?.status === "APPROVED" && helper.data.profile.workEligible !== false;
  const helperStatus = helper.data?.profile?.status ?? null;
  const documentsComplete = helper.data?.profile?.identityDocumentsComplete === true;
  const search = useBigieLocalSearch(session?.token, session?.user.id, Boolean(approved));
  const hiddenIds = useHiddenBigieRequests((state) => state.ids);
  const hydrateHidden = useHiddenBigieRequests((state) => state.hydrate);
  const transports = (helper.data?.profile?.transports ?? []).filter((row) => row.status === "APPROVED");
  const summary = earnings.data?.summary as
    | {
        completedDeliveries?: number;
        netEarningsMinor?: number;
        receipts?: Array<{
          confirmed?: boolean;
          status?: string;
          agreedServiceMinor?: number;
          applicableCommissionMinor?: number | null;
          bigieConfirmedAt?: string | null;
        }>;
      }
    | undefined;
  const today = todayConfirmedNet(summary?.receipts);
  const requestCount = search.query.data ? visibleJobIds(search.query.data.jobs, hiddenIds).length : undefined;
  const jobs = visibleJobIds(search.query.data?.jobs ?? [], hiddenIds);
  const hideRequest = useHiddenBigieRequests((state) => state.hide);
  const [choosingMode, setChoosingMode] = useState(false);
  const trips = useQuery({
    queryKey: ["bigie-my-trips", session?.user.id],
    enabled: Boolean(session && enabled && approved && (choosingMode || search.mode === "along")),
    queryFn: () => api.bigieMyTrips(session!.token)
  });
  const vehicles = useQuery({
    queryKey: ["bigie-helper-vehicles", session?.user.id],
    enabled: Boolean(session && enabled && approved && search.searching),
    queryFn: () => api.bigieMyVehicles(session!.token)
  });

  useEffect(() => {
    if (session?.user.id) void hydrateHidden(session.user.id);
  }, [hydrateHidden, session?.user.id]);

  if (!ready || !session || helper.isLoading) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center py-16">
          <ActivityIndicator color={DUTS.purple} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <BigieColumn>
        <View className="gap-1">
          <Text className="text-3xl font-black text-ink">Bigie</Text>
          <Text className="text-base text-muted">{search.mode === "along" ? "Along my way" : "Any direction"}</Text>
        </View>

        {!approved ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-lg font-black text-ink">
              {helperStatus === "PENDING"
                ? documentsComplete
                  ? "Awaiting admin review"
                  : "Documents required"
                : helperStatus === "CORRECTIONS_REQUIRED"
                  ? "Corrections required"
                  : helperStatus === "REJECTED"
                    ? "Application not approved"
                    : helperStatus === "SUSPENDED"
                      ? "Helper profile suspended"
                      : helperStatus === "DRAFT"
                        ? "Application started"
                        : "Verification required"}
            </Text>
            <Text className="text-sm leading-5 text-ink">
              {helperStatus === "PENDING"
                ? documentsComplete
                  ? "Your application is awaiting admin review. You cannot go online until DUTS approves it."
                  : "Your application is saved. Identification is still required before DUTS can approve delivery work."
                : helperStatus === "SUSPENDED"
                  ? "This helper profile is suspended. Shopping stays available."
                  : "Complete verification before going online. Shopping stays available."}
            </Text>
            {helperStatus !== "SUSPENDED" ? (
              <AppButton label="Continue verification" onPress={() => navigation.navigate("HelperApply")} />
            ) : null}
          </DutsCard>
        ) : null}
        <DutsCard className="gap-4 p-5">
          <View className="gap-1">
            <Text className="text-sm font-bold text-muted">This phone</Text>
            <Text className="text-xl font-black text-ink" testID="bigie-phone-search">
              {search.paused ? "Offline" : search.searching ? "Searching" : "Not searching"}
            </Text>
          </View>
          <View className="gap-1">
            <Text className="text-sm font-bold text-muted">Courier matching</Text>
            <Text className="text-xl font-black text-ink" testID="bigie-courier-matching">
              {courierMatchingLabel({
                failed: capabilities.isError,
                state: capabilities.data?.courier.state,
                deliveryEligible: capabilities.data?.courier.deliveryEligible
              })}
            </Text>
          </View>
          {choosingMode && !search.searching ? (
            <View className="gap-2">
              <Text className="text-sm font-bold text-ink">Choose how you want to receive requests</Text>
              <View className="flex-row gap-2">
                <Pressable accessibilityRole="button" accessibilityLabel="Any direction" onPress={() => search.setMode("any")} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border px-3" style={{ backgroundColor: search.mode === "any" ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
                  <Text className="text-sm font-bold" style={{ color: search.mode === "any" ? "#FFFFFF" : DUTS.ink }}>Any direction</Text>
                </Pressable>
                <Pressable accessibilityRole="button" accessibilityLabel="Along my way" onPress={() => search.setMode("along")} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border px-3" style={{ backgroundColor: search.mode === "along" ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
                  <Text className="text-sm font-bold" style={{ color: search.mode === "along" ? "#FFFFFF" : DUTS.ink }}>Along my way</Text>
                </Pressable>
              </View>
              {search.mode === "along" ? (
                <View className="gap-2">
                  {(trips.data?.trips ?? []).filter((trip) => trip.status === "PUBLISHED").map((trip) => (
                    <Pressable key={trip.id} accessibilityRole="button" accessibilityLabel={`${trip.originCity} to ${trip.destinationCity}`} onPress={() => search.setTripId(trip.id)} className="min-h-[44px] justify-center rounded-2xl border px-3 py-2" style={{ borderColor: search.tripId === trip.id ? DUTS.purple : DUTS.border }}>
                      <Text className="text-base font-bold text-ink">{trip.originCity} to {trip.destinationCity}</Text>
                    </Pressable>
                  ))}
                  <AppButton label="Register this journey" variant="secondary" onPress={() => navigation.navigate("BigieTrips", { mode: "publish", scope: "local" })} />
                </View>
              ) : null}
              <AppButton
                label="Go online"
                onPress={() => {
                  search.setSearching(true);
                  setChoosingMode(false);
                }}
                disabled={!approved || search.paused || (search.mode === "along" && !search.tripId)}
              />
            </View>
          ) : (
            <AppButton
              label={search.searching ? "Go offline" : "Go online"}
              onPress={() => {
                if (search.searching) search.setSearching(false);
                else setChoosingMode(true);
              }}
              disabled={!approved || search.paused}
            />
          )}
          <Text className="text-sm leading-5 text-muted">
            Go online shows eligible delivery requests on this phone.
          </Text>
        </DutsCard>
        {search.searching && !search.paused ? (
          <>
            {search.query.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
            <ErrorMessage message={search.query.error instanceof Error ? search.query.error.message : null} />
            {!search.query.isLoading && !search.query.error && jobs.length === 0 ? (
              <DutsCard className="p-5">
                <Text className="text-lg font-black text-ink">No delivery requests right now</Text>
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
          </>
        ) : null}

        <DutsCard className="gap-3 p-5">
          {earnings.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
          <ErrorMessage message={earnings.error instanceof Error ? earnings.error.message : null} />
          {summary ? (
            <>
              <View className="gap-1">
                <Text className="text-sm font-bold text-muted">Completed deliveries</Text>
                <Text className="text-3xl font-black text-ink" testID="bigie-completed-count">
                  {summary.completedDeliveries ?? 0}
                </Text>
              </View>
              <View className="gap-1">
                <Text className="text-sm font-bold text-muted">Confirmed net</Text>
                <Text className="text-xl font-black text-ink">
                  {formatMoney(summary.netEarningsMinor ?? 0)}
                </Text>
                <Text className="text-sm text-muted">All confirmed cash, after commission.</Text>
              </View>
              <View className="gap-1" testID="bigie-today-net">
                <Text className="text-sm font-bold text-muted">Today</Text>
                {today.supported ? (
                  <Text className="text-xl font-black text-ink">{formatMoney(today.netMinor)}</Text>
                ) : (
                  <Text className="text-base leading-5 text-ink">Not available from these receipts.</Text>
                )}
              </View>
            </>
          ) : null}
          {!earnings.isLoading && !summary && !earnings.error ? (
            <Text className="text-base text-ink">Earnings didn't load.</Text>
          ) : null}
        </DutsCard>

        <DutsCard className="gap-3 p-5">
          <Text className="text-sm font-bold text-muted">Saved transport</Text>
          {transports.length ? (
            <Text className="text-base font-black text-ink">
              {transports.map((row) => bigieTransportLabel(row.method as BigieTransportMethod)).join(" · ")}
            </Text>
          ) : (
            <Text className="text-base text-ink">No approved transport yet.</Text>
          )}
          {search.searching && !search.paused ? (
            <Text className="text-sm text-muted" testID="bigie-request-count">
              {search.query.isLoading
                ? "Looking for local requests."
                : search.query.isError
                  ? "Requests didn't load."
                  : requestCount
                    ? `${requestCount} local ${requestCount === 1 ? "request" : "requests"}.`
                    : "No local requests right now."}
            </Text>
          ) : null}
        </DutsCard>

        <AppButton label="Switch to Shopping" variant="secondary" onPress={() => navigation.navigate("MainTabs", { screen: "Home" })} />
      </BigieColumn>
    </Screen>
  );
}
