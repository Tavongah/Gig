import { useCallback, useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import { useFocusEffect, useNavigation } from "@react-navigation/native";
import type { CompositeNavigationProp } from "@react-navigation/native";
import type { BottomTabNavigationProp } from "@react-navigation/bottom-tabs";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { Ionicons } from "@expo/vector-icons";
import { bigieTransportLabel } from "@gigflow/shared";
import { AppButton } from "../../components/AppButton";
import { TabScreen } from "../../components/TabScreen";
import { DutsCard } from "../../components/DutsCard";
import { VerifiedBadge } from "../../components/VerifiedBadge";
import { disconnectSocket } from "../../hooks/useSocket";
import { api, type AccountCapabilities, type CapabilityState } from "../../lib/api";
import { initials } from "../../lib/format";
import { DUTS } from "../../lib/theme";
import { needsProfilePhoto } from "../../lib/auth";
import { shouldOfferWebAppDownload } from "../../lib/native-app";
import { showConfirm } from "../../lib/confirm";
import { useBigieFlag } from "../../lib/bigie-flag";
import type { AccountStackParamList, ClientTabParamList, RootStackParamList } from "../../navigation/types";
import { courierCenterAccess, courierRowDetail } from "../../lib/courier-center";
import { useSessionStore } from "../../stores/session.store";

type NavigationProp = CompositeNavigationProp<
  NativeStackNavigationProp<AccountStackParamList>,
  CompositeNavigationProp<
    BottomTabNavigationProp<ClientTabParamList>,
    NativeStackNavigationProp<RootStackParamList>
  >
>;

/**
 * Customer Account dashboard.
 * A customer can apply for courier on this same account. That form does not open worker registration.
 * Seller management routes are admin-only, so Seller Center does not pretend to manage a shop.
 * The capability summary is not authorization. A failed load does not open Bigie or provider tools.
 */

function stateLabel(state: CapabilityState | undefined): string {
  switch (state) {
    case "NOT_APPLIED":
      return "Not applied";
    case "NEEDS_REVIEW":
      return "Needs review";
    case "PENDING":
      return "Pending review";
    case "APPROVED":
      return "Approved";
    case "REJECTED":
      return "Not approved";
    case "SUSPENDED":
      return "Suspended";
    default:
      return "Not available";
  }
}

function stateTone(state: CapabilityState | undefined): string {
  if (state === "APPROVED") return "text-verified-text";
  if (state === "PENDING" || state === "NEEDS_REVIEW") return "text-warning";
  if (state === "REJECTED" || state === "SUSPENDED") return "text-danger";
  return "text-muted";
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <DutsCard className="overflow-hidden p-4">
      <Text className="mb-1 text-xs font-bold uppercase tracking-wider text-muted">{title}</Text>
      {children}
    </DutsCard>
  );
}

function DashRow({
  icon,
  label,
  detail,
  onPress,
  testID,
  iconColor
}: {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  detail?: string;
  onPress?: () => void;
  testID?: string;
  iconColor?: string;
}) {
  const body = (
    <View className="min-h-[48px] flex-row items-center gap-3 border-b border-border px-1 py-3.5">
      <Ionicons name={icon} size={20} color={iconColor ?? DUTS.purple} />
      <View className="min-w-0 flex-1">
        <Text className="text-base font-semibold text-ink">{label}</Text>
        {detail ? <Text className={`text-sm font-semibold ${stateTone(detailTone(detail))}`}>{detail}</Text> : null}
      </View>
      {onPress ? <Ionicons name="chevron-forward" size={16} color={DUTS.navInactive} /> : null}
    </View>
  );
  if (!onPress) {
    return (
      <View accessibilityLabel={label} testID={testID}>
        {body}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      className="active:opacity-80"
    >
      {body}
    </Pressable>
  );
}

function detailTone(detail: string): CapabilityState | undefined {
  if (detail === "Approved") return "APPROVED";
  if (detail === "Pending review") return "PENDING";
  if (detail === "Not approved") return "REJECTED";
  if (detail === "Suspended") return "SUSPENDED";
  if (detail === "Not applied") return "NOT_APPLIED";
  if (detail === "Needs review") return "NEEDS_REVIEW";
  return undefined;
}

function ComingSoonRow({ label, testID }: { label: string; testID: string }) {
  return (
    <View
      accessibilityLabel={`${label}, coming soon`}
      accessibilityRole="text"
      testID={testID}
      className="min-h-[48px] flex-row items-center gap-3 border-b border-border px-1 py-3.5 opacity-70"
    >
      <Ionicons name="time-outline" size={20} color={DUTS.navInactive} />
      <View className="min-w-0 flex-1">
        <Text className="text-base font-semibold text-muted">{label}</Text>
        <Text className="text-sm text-muted">Coming soon</Text>
      </View>
    </View>
  );
}

function sellerDetail(summary: AccountCapabilities | undefined, failed: boolean, pending: boolean): string {
  if (pending) return "Loading";
  if (failed || !summary) return "Status didn't load";
  if (summary.seller.state === "NOT_APPLIED") return "Not applied";
  return stateLabel(summary.seller.state);
}

function sellerNote(summary: AccountCapabilities | undefined): string {
  if (!summary || summary.seller.state === "NOT_APPLIED") {
    return "Seller applications aren't open in the app. Shop management stays with DUTS.";
  }
  return "Shop management isn't available in the app.";
}

function courierNote(summary: AccountCapabilities | undefined, failed: boolean): string {
  if (failed || !summary) return "Refresh before opening courier tools.";
  if (summary.courier.state === "NOT_APPLIED") {
    return "Approved couriers can earn by delivering DUTS orders.";
  }
  if (summary.courier.state === "PENDING") {
    return "Your courier application is under review. Shopping remains available.";
  }
  if (summary.courier.state === "NEEDS_REVIEW") {
    return "This existing courier profile needs review. Nothing will be overwritten.";
  }
  if (summary.courier.state === "REJECTED") {
    return "This courier application was not approved.";
  }
  if (summary.courier.state === "SUSPENDED") {
    return "Courier access is restricted. Shopping remains available.";
  }
  if (summary.courier.state === "APPROVED" && !summary.courier.deliveryEligible) {
    return "Approved. Delivery matching is off until it is turned on in courier setup. Shopping and your cart stay as they are.";
  }
  if (summary.courier.state === "APPROVED") {
    return "Open Courier Center without leaving shopping. This does not log you out or clear your cart.";
  }
  return stateLabel(summary.courier.state);
}

export function CustomerAccountScreen() {
  const session = useSessionStore((state) => state.session)!;
  const profile = useSessionStore((state) => state.profile);
  const setProfile = useSessionStore((state) => state.setProfile);
  const signOut = useSessionStore((state) => state.signOut);
  const navigation = useNavigation<NavigationProp>();
  const { enabled: bigieEnabled } = useBigieFlag();
  const [providerOpen, setProviderOpen] = useState(false);
  const capQuery = useQuery({
    queryKey: ["account-capabilities", session.user.id],
    queryFn: () => api.accountCapabilities(session.token)
  });
  const reviewQuery = useQuery({
    queryKey: ["review-session", session.user.id],
    queryFn: () => api.commerceReviewSession(session.token)
  });

  const refreshAccount = useCallback(async () => {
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
      /* Network/transient failures keep the current session. Cached capabilities still do not authorize. */
    }
    const live = useSessionStore.getState();
    if (live.sessionEpoch !== epoch || live.session?.user.id !== expectedUserId) return;
    await capQuery.refetch();
  }, [capQuery.refetch, session.token, session.user.id, setProfile]);

  useFocusEffect(
    useCallback(() => {
      void refreshAccount();
    }, [refreshAccount])
  );

  const summary = capQuery.data;
  const summaryFailed = capQuery.isError;
  const summaryPending = capQuery.isPending && !summary;
  const user = profile ?? session.user;
  const courierFailed = capQuery.isError && !summary;
  const bigieCustomerReady =
    bigieEnabled &&
    !summaryFailed &&
    !summaryPending &&
    summary?.bigie.available === true &&
    summary.bigie.customer.state === "APPROVED" &&
    summary.globallyRestricted !== true;
  const providerApproved =
    !summaryFailed &&
    !summaryPending &&
    summary?.bigie.available === true &&
    summary.bigie.provider.state === "APPROVED" &&
    summary.globallyRestricted !== true;
  const providerState = summary?.bigie.provider.state;
  const canApply =
    !summaryFailed &&
    !summaryPending &&
    summary?.bigie.available === true &&
    summary.globallyRestricted !== true &&
    (providerState === "NOT_APPLIED" || providerState === "REJECTED" || providerState === "PENDING");
  const courierAccess = courierCenterAccess(
    summary,
    courierFailed,
    user.workerProfile?.courierApprovalStatus
  );
  const canOpenCourierCenter = courierAccess.openCenter;

  useEffect(() => {
    if (!providerApproved) setProviderOpen(false);
  }, [providerApproved]);

  function handleSignOut(): void {
    showConfirm(
      "Log out",
      "Are you sure you want to log out?",
      () => {
        disconnectSocket();
        void signOut();
      },
      { confirmLabel: "Log out", cancelLabel: "Cancel", destructive: true }
    );
  }

  function providerDetail(): string {
    if (summaryPending || !summary) return summaryPending ? "Loading" : "Status didn't load";
    if (summaryFailed) return "Status didn't load";
    if (!summary.bigie.available) return "Bigie is not available";
    if (providerState === "NOT_APPLIED") return "Become a helper";
    return stateLabel(providerState);
  }

  function handleDeleteAccount(): void {
    showConfirm(
      "Delete account",
      "This permanently disables your account and signs you out. This cannot be undone.",
      () => {
        showConfirm(
          "Confirm deletion",
          "Delete your DUTS account?",
          () => {
            void (async () => {
              try {
                await api.deleteAccount(session.token);
                disconnectSocket();
                await signOut();
              } catch (error) {
                showConfirm(
                  "Could not delete account",
                  error instanceof Error ? error.message : "Please try again.",
                  () => undefined,
                  { confirmLabel: "OK", cancelLabel: "Close" }
                );
              }
            })();
          },
          { confirmLabel: "Delete account", cancelLabel: "Cancel", destructive: true }
        );
      },
      { confirmLabel: "Delete", cancelLabel: "Cancel", destructive: true }
    );
  }

  return (
    <TabScreen>
      <ScrollView
        horizontal={false}
        showsVerticalScrollIndicator={false}
        style={{ width: "100%" }}
        contentContainerStyle={{ paddingBottom: 36, gap: 14, width: "100%", maxWidth: 640, alignSelf: "center" }}
      >
        <DutsCard className="gap-4 p-5" testID="account-dashboard">
          <View className="min-w-0 flex-row items-center gap-4">
            <View className="h-20 w-20 items-center justify-center overflow-hidden rounded-full bg-hero">
              {user.avatarUrl ? (
                <Image source={{ uri: user.avatarUrl }} className="h-20 w-20" accessibilityLabel="Profile photo" />
              ) : (
                <Text className="text-2xl font-black text-brand">{initials(user.fullName)}</Text>
              )}
            </View>
            <View className="min-w-0 flex-1 gap-1">
              <View className="min-w-0 flex-row flex-wrap items-center gap-2">
                <Text className="text-xl font-black text-ink">{user.fullName}</Text>
                {user.isVerified ? <VerifiedBadge /> : null}
              </View>
              <Text className="text-sm text-muted">{user.email}</Text>
              <Text className="text-sm font-semibold text-ink">Shop, sell and earn with DUTS.</Text>
            </View>
          </View>
          <AppButton label="Manage account" variant="secondary" onPress={() => navigation.navigate("EditProfile")} />
          <Pressable
            onPress={() => void refreshAccount()}
            accessibilityRole="button"
            accessibilityLabel="Refresh account"
            className="min-h-[48px] items-center justify-center rounded-2xl border border-border"
          >
            <Text className="font-bold text-brand">{capQuery.isFetching ? "Refreshing" : "Refresh"}</Text>
          </Pressable>
        </DutsCard>

        {summary?.globallyRestricted ? (
          <DutsCard className="gap-2 border border-danger/30 bg-danger/5 p-5">
            <Text className="text-base font-black text-ink">This account is suspended</Text>
            <Text className="text-sm leading-5 text-muted">
              Shopping is restricted. Other capabilities stay closed until the suspension is lifted.
            </Text>
          </DutsCard>
        ) : null}

        {summaryFailed ? (
          <DutsCard className="gap-2 p-5">
            <Text className="text-base font-black text-ink">Account status didn't load</Text>
            <Text className="text-sm leading-5 text-muted">
              Nothing was approved. Refresh to try again.
            </Text>
          </DutsCard>
        ) : null}

        {needsProfilePhoto(user) ? (
          <DutsCard className="gap-3 border border-danger/30 bg-danger/5 p-5">
            <Text className="text-base font-black text-ink">Profile photo recommended</Text>
            <Text className="text-sm leading-5 text-muted">Add a profile photo before posting local help requests.</Text>
            <AppButton label="Upload profile photo" onPress={() => navigation.navigate("EditProfile")} />
          </DutsCard>
        ) : null}

        {reviewQuery.data?.reviewer ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base font-black text-ink">App Store review demonstration</Text>
            <Text className="text-sm leading-5 text-muted">
              Open the isolated demonstration. It does not create an order, a payment, or a dispatch.
            </Text>
            <AppButton label="Open demonstration" onPress={() => navigation.navigate("ReviewDemonstration")} />
          </DutsCard>
        ) : null}

        <Section title="Shopping and services">
          <Text className="mb-2 text-sm leading-5 text-muted">Shop DUTS stays available where Zimbabwe shopping is open. From another country, send a parcel, request a product, or register a journey into or out of Zimbabwe.</Text>
          {summaryPending ? <ActivityIndicator color={DUTS.purple} /> : null}
          <DashRow
            icon="storefront-outline"
            label="Shop DUTS"
            detail={summary?.shopping.state === "SUSPENDED" ? "Shopping is restricted" : undefined}
            onPress={() => navigation.navigate("Home")}
          />
          <DashRow icon="receipt-outline" label="My Orders" onPress={() => navigation.navigate("Orders")} />
          {bigieCustomerReady ? (
            <>
              <DashRow
                icon="basket-outline"
                label="Request a product"
                detail="Ask a Bigie to collect it"
                iconColor={DUTS.bigieIcon}
                onPress={() => navigation.navigate("BigieProductRequest")}
              />
              <DashRow
                icon="chatbubble-ellipses-outline"
                label="Send a parcel"
                detail="Describe a delivery for Bigies"
                iconColor={DUTS.bigieIcon}
                onPress={() => navigation.navigate("BigieChat")}
              />
              <DashRow
                icon="list-outline"
                label="My Requests"
                detail="Your deliveries and requests"
                iconColor={DUTS.bigieIcon}
                onPress={() => navigation.navigate("BigieRequests")}
              />
            </>
          ) : (
            <>
              <DashRow
                icon="basket-outline"
                label="Request a product"
                iconColor={DUTS.bigieIcon}
                detail={summaryPending ? "Loading" : "Bigie is not available"}
              />
              <DashRow
                icon="chatbubble-ellipses-outline"
                label="Send a parcel"
                iconColor={DUTS.bigieIcon}
                detail={summaryPending ? "Loading" : "Bigie is not available"}
              />
              <DashRow
                icon="list-outline"
                label="My Requests"
                detail={summaryPending ? "Loading" : "Bigie is not available"}
              />
            </>
          )}
        </Section>

        <Section title="Earn">
          <View testID="seller-center">
            <DashRow
              icon="bag-handle-outline"
              label="Seller Center"
              detail={sellerDetail(summary, summaryFailed, summaryPending)}
              iconColor={DUTS.sellerIcon}
            />
            <Text className="px-1 pb-3 text-sm leading-5 text-muted">{sellerNote(summary)}</Text>
          </View>

          <View testID="bigie-provider-center">
            <DashRow
              icon="briefcase-outline"
              label="Bigie Provider Center"
              detail={providerDetail()}
              onPress={providerApproved ? () => setProviderOpen(true) : undefined}
            />
            {canApply && providerState === "NOT_APPLIED" ? (
              <AppButton label="Become a helper" variant="secondary" onPress={() => navigation.navigate("HelperApply")} />
            ) : null}
            {canApply && providerState !== "NOT_APPLIED" ? (
              <AppButton label="View application" variant="secondary" onPress={() => navigation.navigate("HelperApply")} />
            ) : null}
            {providerApproved ? (
              <View className="px-1 pb-2">
                <AppButton label="Open Bigie" onPress={() => navigation.navigate("BigieHelper")} />
              </View>
            ) : null}
            {providerOpen && providerApproved ? (
              <View className="gap-1 pt-2">
                <DashRow icon="briefcase-outline" label="Helper Jobs" onPress={() => navigation.navigate("HelperJobs")} />
                <DashRow icon="pricetag-outline" label="My Offers" onPress={() => navigation.navigate("HelperOffers")} />
                <DashRow
                  icon="checkmark-done-outline"
                  label="My Accepted Tasks"
                  onPress={() => navigation.navigate("HelperAccepted")}
                />
                <Text className="px-1 pt-2 text-sm font-bold text-ink">Transport methods</Text>
                {(summary?.bigie.transports ?? []).map((row) => (
                  <View key={row.method} className="min-h-[48px] justify-center border-b border-border px-1">
                    <Text className="text-base font-semibold text-ink">{bigieTransportLabel(row.method)}</Text>
                    <Text className={`text-sm font-semibold ${stateTone(row.state)}`}>{stateLabel(row.state)}</Text>
                  </View>
                ))}
                <Pressable
                  onPress={() => setProviderOpen(false)}
                  accessibilityRole="button"
                  accessibilityLabel="Back to Account"
                  className="min-h-[48px] justify-center"
                >
                  <Text className="font-bold text-brand">Back to Account</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          <View testID="courier-center">
            <DashRow
              icon="bicycle-outline"
              label="Courier Center"
              detail={courierRowDetail(summary?.courier.state, summaryPending, summaryFailed)}
              onPress={canOpenCourierCenter ? () => navigation.navigate("CourierCenter") : undefined}
            />
            <Text className="px-1 pb-3 text-sm leading-5 text-muted" testID="courier-status-copy">
              {courierNote(summary, summaryFailed)}
            </Text>
            {summary?.courier.state === "APPROVED" && !summary.courier.deliveryEligible && canOpenCourierCenter ? (
              <Text className="px-1 pb-3 text-sm leading-5 text-muted" testID="courier-eligibility-copy">
                Delivery matching is off. Eligibility is separate from approval.
              </Text>
            ) : null}
            {summary?.courier.state === "NOT_APPLIED" &&
            !summaryFailed &&
            !summary.globallyRestricted &&
            (user.roles ?? []).includes("CLIENT") ? (
              <View className="px-1 pb-3">
                <AppButton
                  label="Become a courier"
                  variant="secondary"
                  onPress={() => navigation.navigate("CourierApply")}
                />
              </View>
            ) : null}
            {canOpenCourierCenter ? (
              <View className="px-1 pb-3">
                <AppButton
                  label="Open Courier Center"
                  variant="secondary"
                  onPress={() => navigation.navigate("CourierCenter")}
                />
              </View>
            ) : null}
          </View>

          <ComingSoonRow label="Affiliate Center" testID="affiliate-center" />
          <ComingSoonRow label="Earnings Center" testID="earnings-center" />
        </Section>

        <Section title="Account">
          <DashRow icon="person-outline" label="Personal information" onPress={() => navigation.navigate("EditProfile")} />
          <DashRow icon="shield-checkmark-outline" label="Verification" onPress={() => navigation.navigate("IdentityVerification")} />
          {shouldOfferWebAppDownload() ? (
            <DashRow icon="download-outline" label="Get the app" onPress={() => navigation.navigate("GetApp")} />
          ) : null}
          <DashRow icon="notifications-outline" label="Notification Center" onPress={() => navigation.navigate("Notifications")} />
          <DashRow icon="location-outline" label="Addresses" onPress={() => navigation.navigate("Addresses")} />
          <DashRow icon="card-outline" label="Payment methods" onPress={() => navigation.navigate("PaymentMethods")} />
          <DashRow icon="key-outline" label="Password" onPress={() => navigation.navigate("ChangePassword")} />
          <DashRow icon="help-circle-outline" label="Help and support" onPress={() => navigation.navigate("Faq")} />
          <DashRow icon="document-outline" label="Privacy Policy" onPress={() => navigation.navigate("PrivacyPolicy")} />
          <DashRow icon="document-text-outline" label="Terms of Service" onPress={() => navigation.navigate("TermsOfService")} />
          <DashRow icon="settings-outline" label="Settings" onPress={() => navigation.navigate("Security")} />
          <DashRow icon="log-out-outline" label="Log out" onPress={handleSignOut} />
          <DashRow icon="trash-outline" label="Delete account" onPress={handleDeleteAccount} />
        </Section>

        <Section title="Activity">
          <DashRow icon="list-outline" label="My activity" onPress={() => navigation.navigate("MyGigsActivity")} />
          <DashRow icon="receipt-outline" label="Payment history" onPress={() => navigation.navigate("PaymentHistory")} />
          <DashRow icon="document-text-outline" label="Receipts" onPress={() => navigation.navigate("Receipts")} />
          <DashRow icon="star-outline" label="Ratings and reviews" onPress={() => navigation.navigate("RatingsReviews")} />
        </Section>
      </ScrollView>
    </TabScreen>
  );
}
