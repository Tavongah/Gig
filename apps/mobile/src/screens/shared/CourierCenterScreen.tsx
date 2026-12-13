import { useCallback, useState, type ReactNode } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { CompositeNavigationProp } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import { AppButton } from "../../components/AppButton";
import { DutsCard } from "../../components/DutsCard";
import { EmptyState } from "../../components/EmptyState";
import { NearbyGigCard } from "../../components/NearbyGigCard";
import { Screen } from "../../components/Screen";
import { useWorkerFlowRecovery } from "../../hooks/useGigFlowRecovery";
import { useWorkerOnline } from "../../hooks/useWorkerOnline";
import { api } from "../../lib/api";
import { courierCenterAccess } from "../../lib/courier-center";
import { transportModeLabel } from "../../lib/delivery-status";
import { formatCents } from "../../lib/format";
import { openGigForRole } from "../../lib/open-gig";
import { refreshWorkerLocation } from "../../lib/refresh-worker-location";
import { DUTS } from "../../lib/theme";
import type { AccountStackParamList, ClientTabParamList, RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type NavigationProp = CompositeNavigationProp<
  NativeStackNavigationProp<AccountStackParamList, "CourierCenter">,
  CompositeNavigationProp<
    BottomTabNavigationProp<ClientTabParamList>,
    NativeStackNavigationProp<RootStackParamList>
  >
>;

function restrictedCopy(state: string): { title: string; body: string } {
  if (state === "PENDING") {
    return {
      title: "Application under review",
      body: "Courier tools stay closed until DUTS approves this application. Shopping remains available."
    };
  }
  if (state === "REJECTED") {
    return {
      title: "Application not approved",
      body: "This courier application was not approved. There is no automatic resubmit."
    };
  }
  if (state === "SUSPENDED") {
    return {
      title: "Courier access is restricted",
      body: "Courier actions are closed. Shopping and the cart stay available."
    };
  }
  if (state === "NEEDS_REVIEW") {
    return {
      title: "This profile needs review",
      body: "An existing courier profile needs review. Nothing will be overwritten."
    };
  }
  if (state === "UNKNOWN") {
    return {
      title: "Courier status didn't load",
      body: "Refresh before opening courier tools. Nothing was approved from this screen."
    };
  }
  return {
    title: "Courier Center is not available",
    body: "Become a courier from Account when you are ready. Shopping stays as it is."
  };
}

/**
 * DUTS courier home inside the customer Account stack.
 * ClientTabs stay mounted. This does not switch to WorkerTabs.
 */
export function CourierCenterScreen() {
  const session = useSessionStore((state) => state.session)!;
  const profile = useSessionStore((state) => state.profile);
  const setProfile = useSessionStore((state) => state.setProfile);
  const navigation = useNavigation<NavigationProp>();
  const queryClient = useQueryClient();

  const capQuery = useQuery({
    queryKey: ["account-capabilities", session.user.id],
    queryFn: () => api.accountCapabilities(session.token)
  });

  const refresh = useCallback(async () => {
    const epoch = useSessionStore.getState().sessionEpoch;
    const expectedUserId = session.user.id;
    try {
      const { user } = await api.getMe(session.token);
      const live = useSessionStore.getState();
      if (live.sessionEpoch !== epoch || live.session?.user.id !== expectedUserId) return;
      setProfile(user);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "AUTH_REQUIRED" || code === "INVALID_TOKEN") return;
      /* Network/transient failures keep the current session. */
    }
    const live = useSessionStore.getState();
    if (live.sessionEpoch !== epoch || live.session?.user.id !== expectedUserId) return;
    await capQuery.refetch();
    await queryClient.invalidateQueries({ queryKey: ["my-gigs", "WORKER"] });
    await queryClient.invalidateQueries({ queryKey: ["worker-earnings"] });
    await queryClient.invalidateQueries({ queryKey: ["nearby-gigs"] });
  }, [capQuery, queryClient, session.token, session.user.id, setProfile]);

  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh])
  );

  useFocusEffect(
    useCallback(() => {
      if (!isOnline) return;
      let live = true;
      void refreshWorkerLocation(session.token).then((result) => {
        if (!live) return;
        setLocationNote(result.ok ? null : result.message);
        if (result.ok) void queryClient.invalidateQueries({ queryKey: ["nearby-gigs"] });
      });
      return () => {
        live = false;
      };
    }, [isOnline, queryClient, session.token])
  );

  const capFailed = capQuery.isError && !capQuery.data;
  const access = courierCenterAccess(
    capQuery.data,
    capFailed,
    profile?.workerProfile?.courierApprovalStatus
  );
  const user = profile ?? session.user;
  const worker = user.workerProfile;
  const { isOnline, isGoingOnline, goOnline, goOffline } = useWorkerOnline();
  const [locationNote, setLocationNote] = useState<string | null>(null);
  const recovery = useWorkerFlowRecovery(access.openCenter);
  const earningsQuery = useQuery({
    queryKey: ["worker-earnings"],
    queryFn: () => api.getWorkerEarnings(session.token),
    enabled: access.earningsAndHistory
  });
  const nearbyQuery = useQuery({
    queryKey: ["nearby-gigs"],
    queryFn: () => api.nearbyGigs(session.token),
    enabled: access.assignmentTools && isOnline,
    refetchInterval: access.assignmentTools && isOnline ? 10_000 : false
  });

  const offers = nearbyQuery.data?.gigs ?? [];
  const earnings = earningsQuery.data?.earnings;
  const transport = transportModeLabel(worker?.transportMode);
  const eligibilityNote = access.goOnline
    ? null
    : access.openCenter
      ? "Approved. Delivery matching stays off until courier setup turns it on. This is not document verification."
      : null;

  if (capQuery.isPending && !capQuery.data) {
    return (
      <Screen>
        <View className="flex-1 items-center justify-center py-16" testID="courier-center-loading">
          <ActivityIndicator color={DUTS.purple} />
        </View>
      </Screen>
    );
  }

  if (capFailed && access.state === "UNKNOWN") {
    return (
      <Screen>
        <View className="gap-4" testID="courier-center-load-failed">
          <Text className="text-2xl font-black text-ink">Courier Center</Text>
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">Courier status didn't load</Text>
            <Text className="text-sm leading-5 text-muted">
              Refresh before opening courier tools. Nothing was approved from this screen.
            </Text>
            <AppButton label="Refresh" onPress={() => void refresh()} />
            <AppButton label="Back to Account" variant="secondary" onPress={() => navigation.navigate("AccountHome")} />
          </DutsCard>
        </View>
      </Screen>
    );
  }

  if (!access.openCenter) {
    const copy = restrictedCopy(access.state);
    return (
      <Screen>
        <View className="gap-4" testID="courier-center-restricted">
          <Text className="text-2xl font-black text-ink">Courier Center</Text>
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">{copy.title}</Text>
            <Text className="text-sm leading-5 text-muted">{copy.body}</Text>
            <AppButton label="Back to Account" variant="secondary" onPress={() => navigation.navigate("AccountHome")} />
          </DutsCard>
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingBottom: 24 }}>
        <View className="gap-1" testID="courier-center-home">
          <Text className="text-2xl font-black text-ink">Courier Center</Text>
          <Text className="text-sm leading-5 text-muted">
            Shopping tabs stay open. This does not log you out or clear your cart.
          </Text>
        </View>

        <DutsCard className="gap-3 p-5" testID="courier-center-status">
          <Text className="text-xs font-bold uppercase tracking-wider text-muted">Courier status</Text>
          <Text className="text-lg font-black text-ink">
            {access.state === "APPROVED" ? "Approved" : access.state === "SUSPENDED" ? "Suspended" : "Restricted"}
          </Text>
          <Text className="text-sm text-muted">
            Delivery matching: {access.goOnline ? "On" : "Off"}
          </Text>
          <Text className="text-sm text-muted">Transport: {worker?.transportMode ? transport : "Not set"}</Text>
          <Text className="text-sm text-muted">
            Availability: {isOnline ? "Online" : "Offline"}
          </Text>
          {eligibilityNote ? <Text className="text-sm leading-5 text-warning">{eligibilityNote}</Text> : null}
          <Pressable onPress={() => void refresh()} accessibilityRole="button" accessibilityLabel="Refresh courier status">
            <Text className="font-bold text-brand">{capQuery.isFetching ? "Refreshing" : "Refresh"}</Text>
          </Pressable>
        </DutsCard>

        {recovery.activeGig ? (
          <DutsCard className="gap-3 border border-brand/20 p-5" testID="courier-center-active">
            <Text className="text-xs font-bold uppercase tracking-wider text-brand">Active delivery</Text>
            <Text className="text-lg font-black text-ink">
              {recovery.activeGig.fulfillmentType === "DELIVERY"
                ? `${recovery.activeGig.city}${recovery.activeGig.dropoffCity ? ` → ${recovery.activeGig.dropoffCity}` : ""}`
                : (recovery.activeGig.serviceCategory?.name ?? recovery.activeGig.title)}
            </Text>
            <AppButton
              label="Continue assignment"
              onPress={() => openGigForRole(navigation, recovery.activeGig!, "WORKER")}
            />
          </DutsCard>
        ) : null}

        {access.goOnline ? (
          <DutsCard className="gap-3 p-5" testID="courier-center-availability">
            <Text className="text-lg font-black text-ink">{isOnline ? "You're online" : "You're offline"}</Text>
            <Text className="text-sm text-muted">
              {isOnline
                ? "Listening for nearby DUTS delivery offers. Browsing the shop does not take you offline."
                : "Go online to see available deliveries. Location is used when you go online, open jobs, or accept."}
            </Text>
            {locationNote ? <Text className="text-sm leading-5 text-warning">{locationNote}</Text> : null}
            {isOnline ? (
              <AppButton label="Go offline" variant="secondary" onPress={() => void goOffline()} />
            ) : (
              <AppButton
                label={isGoingOnline ? "Going online..." : "Go online"}
                onPress={() => void goOnline()}
                loading={isGoingOnline}
                disabled={isGoingOnline}
              />
            )}
          </DutsCard>
        ) : (
          <DutsCard className="gap-3 p-5" testID="courier-center-ineligible">
            <Text className="text-lg font-black text-ink">Not ready for assignments</Text>
            <Text className="text-sm leading-5 text-muted">
              Go online stays closed until delivery matching is turned on. Open courier setup to choose Walking, Bicycle, or Public Transport. Documents are not marked verified from this screen.
            </Text>
            <AppButton
              label="Courier setup"
              variant="secondary"
              onPress={() => navigation.navigate("WorkerDeliverySetup")}
            />
          </DutsCard>
        )}

        {access.assignmentTools && isOnline ? (
          <View className="gap-3" testID="courier-center-available">
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-bold uppercase tracking-wider text-muted">Available deliveries</Text>
              <Pressable onPress={() => navigation.navigate("CourierNearby")} accessibilityRole="button">
                <Text className="text-sm font-bold text-brand">See all</Text>
              </Pressable>
            </View>
            {nearbyQuery.isPending ? <ActivityIndicator color={DUTS.purple} /> : null}
            {nearbyQuery.isError ? (
              <DutsCard className="p-5">
                <Text className="text-sm text-muted">Available deliveries didn't load. Refresh and try again.</Text>
              </DutsCard>
            ) : null}
            {!nearbyQuery.isPending && offers.length === 0 ? (
              <EmptyState emoji="📡" title="No delivery offers right now" description="You're online. New matching requests will show here." />
            ) : (
              offers.slice(0, 3).map((gig) => (
                <NearbyGigCard
                  key={gig.id}
                  gig={gig}
                  onView={() => openGigForRole(navigation, gig, "WORKER")}
                  onAccept={() => openGigForRole(navigation, gig, "WORKER")}
                  onDecline={() => undefined}
                />
              ))
            )}
          </View>
        ) : null}

        {access.earningsAndHistory ? (
          <DutsCard className="gap-3 p-5" testID="courier-center-earnings">
            <Text className="text-sm font-bold uppercase tracking-wider text-muted">Earnings</Text>
            <Text className="text-lg font-black text-ink">{formatCents(earnings?.availableBalanceCents ?? 0)}</Text>
            <Text className="text-sm text-muted">Available from completed work. This is not a new wallet.</Text>
            <AppButton label="View earnings" variant="secondary" onPress={() => navigation.navigate("CourierEarnings")} />
          </DutsCard>
        ) : null}

        <DutsCard className="gap-3 p-5">
          <Text className="text-sm font-bold uppercase tracking-wider text-muted">Tools</Text>
          {access.assignmentTools ? (
            <AppButton label="Available deliveries" variant="secondary" onPress={() => navigation.navigate("CourierNearby")} />
          ) : null}
          {access.earningsAndHistory ? (
            <AppButton label="Delivery history" variant="secondary" onPress={() => navigation.navigate("CourierNearby")} />
          ) : null}
          <AppButton
            label="Work preferences"
            variant="secondary"
            onPress={() => navigation.navigate("WorkerWorkPreferences")}
          />
          <AppButton label="Verification" variant="secondary" onPress={() => navigation.navigate("IdentityVerification")} />
          <AppButton label="Help and support" variant="secondary" onPress={() => navigation.navigate("Faq")} />
          <AppButton label="Back to Account" variant="secondary" onPress={() => navigation.navigate("AccountHome")} />
        </DutsCard>
      </ScrollView>
    </Screen>
  );
}

export function CourierToolsGate({
  children,
  requireEligible
}: {
  children: ReactNode;
  requireEligible?: boolean;
}) {
  const session = useSessionStore((state) => state.session)!;
  const navigation = useNavigation<NavigationProp>();
  const capQuery = useQuery({
    queryKey: ["account-capabilities", session.user.id],
    queryFn: () => api.accountCapabilities(session.token)
  });
  const profile = useSessionStore((state) => state.profile);
  const capFailed = capQuery.isError && !capQuery.data;
  const access = courierCenterAccess(
    capQuery.data,
    capFailed,
    profile?.workerProfile?.courierApprovalStatus
  );
  const allowed = requireEligible ? access.assignmentTools : access.earningsAndHistory || access.openCenter;

  useFocusEffect(
    useCallback(() => {
      void capQuery.refetch();
    }, [capQuery.refetch])
  );

  if (capQuery.isPending && !capQuery.data) {
    return (
      <View className="flex-1 items-center justify-center bg-background" testID="courier-tools-loading">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }
  if (capFailed) {
    return (
      <Screen>
        <View className="gap-4" testID="courier-tools-load-failed">
          <Text className="text-2xl font-black text-ink">Courier status didn't load</Text>
          <Text className="text-sm leading-5 text-muted">
            Refresh before opening courier tools. Nothing was approved from this screen.
          </Text>
          <AppButton label="Refresh" onPress={() => void capQuery.refetch()} />
          <AppButton label="Back to Account" variant="secondary" onPress={() => navigation.navigate("AccountHome")} />
        </View>
      </Screen>
    );
  }
  if (!allowed) {
    const copy = restrictedCopy(access.state);
    return (
      <Screen>
        <View className="gap-4" testID="courier-tools-denied">
          <Text className="text-2xl font-black text-ink">{copy.title}</Text>
          <Text className="text-sm leading-5 text-muted">{copy.body}</Text>
          <AppButton label="Back to Account" variant="secondary" onPress={() => navigation.navigate("AccountHome")} />
        </View>
      </Screen>
    );
  }
  return <>{children}</>;
}
