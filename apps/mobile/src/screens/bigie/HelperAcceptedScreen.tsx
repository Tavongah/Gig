import { useEffect, useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  BIGIE_AGREED_AMOUNT_COPY,
  BIGIE_CANCEL_FINISH_FREEZE_COPY,
  BIGIE_CANCEL_PROGRESS_POLICY_COPY,
  BIGIE_HELPER_SUSPENDED_READONLY_COPY,
  BIGIE_NO_BUILTIN_CHAT_COPY,
  BIGIE_NO_INSURANCE_GUARANTEE_COPY,
  BIGIE_PILOT_PAYMENT_DISCLOSURE,
  BIGIE_PROVIDER_PROBLEM_COPY,
  BIGIE_PROVIDER_SUPPORT_REASONS,
  BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY,
  BIGIE_SAFETY_COPY,
  BIGIE_SUPPORT_NO_REFUND_COPY,
  bigieHasOpenCancelAfterStart,
  bigieCategoryLabel,
  formatCurrencyAmount,
  type BigieCategory,
  type BigieOtherKind
} from "@gigflow/shared";
import { BigieSupportStatus } from "../../components/bigie/BigieSupportStatus";
import { AppButton } from "../../components/AppButton";
import { BigieErrorBanner } from "../../components/bigie/BigieErrorBanner";
import { DutsCard } from "../../components/DutsCard";
import { DeliveryAssist } from "../../components/bigie/DeliveryAssist";
import { EmptyState } from "../../components/EmptyState";
import { ErrorMessage } from "../../components/ErrorMessage";
import { FormInput } from "../../components/FormInput";
import { Screen } from "../../components/Screen";
import { api, type BigieJobDto } from "../../lib/api";
import { useBigieFlag } from "../../lib/bigie-flag";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "HelperAccepted">;

function statusLabel(status: BigieJobDto["status"]): string {
  if (status === "OFFER_ACCEPTED") return "Accepted";
  if (status === "IN_PROGRESS") return "In progress";
  if (status === "AWAITING_CUSTOMER_CONFIRMATION") return "Waiting for the customer";
  if (status === "COMPLETED") return "Completed";
  if (status === "CANCELLED") return "Cancelled";
  return status ?? "Accepted";
}

export function HelperAcceptedScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  const { ready, enabled } = useBigieFlag();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState<null | { id: string; action: "start" | "finish" }>(null);
  const [providerNote, setProviderNote] = useState("");
  const [pins, setPins] = useState<Record<string, string>>({});
  const me = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const helperStatus = me.data?.profile?.status;
  const approved = helperStatus === "APPROVED";
  const canReadHistory = helperStatus === "APPROVED" || helperStatus === "SUSPENDED";
  const list = useQuery({
    queryKey: ["bigie-accepted-tasks", session?.user.id],
    enabled: Boolean(session && enabled && canReadHistory),
    queryFn: () => api.bigieAcceptedTasks(session!.token)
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

  async function run(taskId: string, action: "start" | "finish") {
    if (!session) return;
    setBusyId(taskId);
    setError(null);
    setRetry({ id: taskId, action });
    try {
      if (action === "start") await api.bigieStartTask(session.token, taskId);
      else await api.bigieFinishTask(session.token, taskId);
      setRetry(null);
      await list.refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bigie couldn't update that task.");
    } finally {
      setBusyId(null);
    }
  }

  if (!ready || !session || me.isLoading) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }

  const tasks = list.data?.tasks ?? [];

  return (
    <Screen>
      <View className="gap-4">
        <Text className="text-2xl font-black text-ink">My Accepted Tasks</Text>
        <Text className="text-sm leading-5 text-muted">
          These are requests a customer accepted from you. You can keep shopping.
        </Text>
        <AppButton label="Keep shopping" variant="secondary" onPress={() => navigation.navigate("MainTabs", { screen: "Home" })} />
        <ErrorMessage message={list.error instanceof Error ? list.error.message : null} />
        {list.isError ? (
          <AppButton label="Try again" variant="secondary" onPress={() => void list.refetch()} />
        ) : null}
        {error ? (
          <BigieErrorBanner
            message={error}
            onRetry={
              retry
                ? () => {
                    void run(retry.id, retry.action);
                  }
                : undefined
            }
          />
        ) : null}
        {helperStatus === "SUSPENDED" ? (
          <Text className="text-sm leading-5 text-muted">{BIGIE_HELPER_SUSPENDED_READONLY_COPY}</Text>
        ) : null}
        {canReadHistory && list.isLoading ? <ActivityIndicator color={DUTS.purple} /> : null}
        {canReadHistory
          ? tasks.map((task) => {
              const title = bigieCategoryLabel(task.category as BigieCategory | null, task.otherKind as BigieOtherKind | null);
              const busy = busyId === task.id;
              return (
                <DutsCard key={task.id} className="gap-2 p-4">
                  <Text className="text-xs font-bold uppercase tracking-wider" style={{ color: DUTS.purple }}>
                    {statusLabel(task.status)}
                  </Text>
                  <Text className="text-lg font-black text-ink">{title}</Text>
                  {task.description ? <Text className="text-base leading-6 text-ink">{task.description}</Text> : null}
                  {task.confirmedPriceCents != null ? (
                    <Text className="text-base font-black text-ink">Agreed price {formatCurrencyAmount(task.confirmedPriceCents, task.paymentCurrency ?? "USD")}</Text>
                  ) : null}
                  {task.confirmedPriceCents != null ||
                  task.status === "AWAITING_CUSTOMER_CONFIRMATION" ||
                  task.status === "COMPLETED" ? (
                    <Text className="text-sm leading-5 text-muted">{BIGIE_AGREED_AMOUNT_COPY}</Text>
                  ) : null}
                  {task.location?.label ? <Text className="text-base leading-6 text-ink">{task.location.label}</Text> : null}
                  {task.location?.line ? <Text className="text-base leading-6 text-ink">{task.location.line}</Text> : null}
                  {task.location?.line || task.location?.label ? null : (
                    <Text className="text-sm text-muted">{[task.area, task.city].filter(Boolean).join(", ")}</Text>
                  )}
                  {task.destination?.label ? <Text className="text-base leading-6 text-ink">Drop-off: {task.destination.label}</Text> : null}
                  {task.destination?.line ? <Text className="text-base leading-6 text-ink">{task.destination.line}</Text> : null}
                  {task.disclosure === "fulfillment" && task.privateInstructions ? (
                    <Text className="text-sm leading-5 text-muted">{task.privateInstructions}</Text>
                  ) : null}
                  {task.disclosure === "fulfillment" && task.contactNumber ? (
                    <>
                      <Text className="text-base leading-6 text-ink">{task.contactNumber}</Text>
                      <Text className="text-sm leading-5 text-muted">{BIGIE_NO_BUILTIN_CHAT_COPY}</Text>
                    </>
                  ) : null}
                  {task.preferredTime ? <Text className="text-sm text-muted">{task.preferredTime}</Text> : null}
                  {task.timingMode === "SCHEDULED" ? <Text className="text-sm text-muted">Scheduled pickup</Text> : null}
                  {task.pickupConfirmation === "confirmed" ? <Text className="text-sm text-muted">Pickup confirmed</Text> : null}
                  {task.deliveryConfirmation === "confirmed" ? <Text className="text-sm text-muted">Delivery confirmed</Text> : null}
                  <DeliveryAssist token={session.token} task={task} role="helper" readOnly={!approved} onSaved={() => void list.refetch()} />
                  {approved && (task.pickupConfirmation === "required" || task.deliveryConfirmation === "required") ? (
                    <FormInput
                      label="Pickup or delivery code"
                      value={pins[task.id] ?? ""}
                      onChangeText={(value) => setPins((current) => ({ ...current, [task.id]: value }))}
                      keyboardType="number-pad"
                    />
                  ) : null}
                  {approved && task.pickupConfirmation === "required" ? (
                    <AppButton
                      label="Confirm pickup"
                      onPress={() => {
                        if (!session) return;
                        setBusyId(task.id);
                        setError(null);
                        void api
                          .bigieConfirmPickup(session.token, task.id, pins[task.id] ?? "")
                          .then(async () => {
                            setPins((current) => ({ ...current, [task.id]: "" }));
                            await list.refetch();
                          })
                          .catch((err: unknown) => setError(err instanceof Error ? err.message : "That pickup code was not accepted."))
                          .finally(() => setBusyId(null));
                      }}
                      loading={busy}
                      disabled={busyId != null}
                    />
                  ) : null}
                  {approved && task.deliveryConfirmation === "required" ? (
                    <AppButton
                      label="Confirm delivery"
                      onPress={() => {
                        if (!session) return;
                        setBusyId(task.id);
                        setError(null);
                        void api
                          .bigieConfirmDelivery(session.token, task.id, pins[task.id] ?? "")
                          .then(async () => {
                            setPins((current) => ({ ...current, [task.id]: "" }));
                            await list.refetch();
                          })
                          .catch((err: unknown) => setError(err instanceof Error ? err.message : "That delivery code was not accepted."))
                          .finally(() => setBusyId(null));
                      }}
                      loading={busy}
                      disabled={busyId != null}
                    />
                  ) : null}
                  <BigieSupportStatus reviews={task.supportReviews} />
                  {task.status === "IN_PROGRESS" || task.status === "AWAITING_CUSTOMER_CONFIRMATION" ? (
                    <View className="gap-2">
                      <Text className="text-sm leading-5 text-muted">{BIGIE_PROVIDER_PROBLEM_COPY}</Text>
                      <FormInput label="Provider problem note" value={providerNote} onChangeText={setProviderNote} />
                      <AppButton
                        label="Report customer unavailable"
                        variant="secondary"
                        onPress={() => {
                          if (!session || !providerNote.trim()) return;
                          void api
                            .bigieProviderSupport(session.token, task.id, BIGIE_PROVIDER_SUPPORT_REASONS[0], providerNote.trim())
                            .then(async () => {
                              setProviderNote("");
                              await list.refetch();
                            })
                            .catch((err: unknown) => {
                              setError(err instanceof Error ? err.message : "Couldn't record that report.");
                            });
                        }}
                      />
                      <AppButton
                        label="Report collection"
                        variant="secondary"
                        onPress={() => {
                          if (!session) return;
                          void api.bigieReportCustody(session.token, task.id, "COLLECTION").then(() => list.refetch());
                        }}
                      />
                      <AppButton
                        label="Report handover"
                        variant="secondary"
                        onPress={() => {
                          if (!session) return;
                          void api.bigieReportCustody(session.token, task.id, "HANDOVER").then(() => list.refetch());
                        }}
                      />
                      <Text className="text-sm leading-5 text-muted">{BIGIE_SUPPORT_NO_REFUND_COPY}</Text>
                      <Text className="text-sm leading-5 text-muted">{BIGIE_SAFETY_COPY}</Text>
                      <Text className="text-sm leading-5 text-muted">{BIGIE_NO_INSURANCE_GUARANTEE_COPY}</Text>
                      <Text className="text-sm leading-5 text-muted">{BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY}</Text>
                      {task.packageCustodyNote ? (
                        <Text className="text-sm leading-5 text-muted">{task.packageCustodyNote}</Text>
                      ) : null}
                      <Text className="text-sm leading-5 text-muted">{BIGIE_PILOT_PAYMENT_DISCLOSURE}</Text>
                    </View>
                  ) : null}
                  {approved && task.status === "OFFER_ACCEPTED" && task.pickupConfirmation !== "required" ? (
                    <AppButton label="Start Task" onPress={() => void run(task.id, "start")} loading={busy} disabled={busyId != null} />
                  ) : null}
                  {approved && task.status === "IN_PROGRESS" && bigieHasOpenCancelAfterStart(task.supportReviews) ? (
                    <Text className="text-sm leading-5 text-muted">{BIGIE_CANCEL_FINISH_FREEZE_COPY}</Text>
                  ) : null}
                  {approved && task.status === "IN_PROGRESS" && bigieHasOpenCancelAfterStart(task.supportReviews) ? (
                    <Text className="text-sm leading-5 text-muted">{BIGIE_CANCEL_PROGRESS_POLICY_COPY}</Text>
                  ) : null}
                  {approved && task.status === "IN_PROGRESS" && task.deliveryConfirmation !== "required" ? (
                    <AppButton
                      label="Report Task Finished"
                      onPress={() => void run(task.id, "finish")}
                      loading={busy}
                      disabled={busyId != null || bigieHasOpenCancelAfterStart(task.supportReviews)}
                    />
                  ) : null}
                </DutsCard>
              );
            })
          : null}
        {canReadHistory && !list.isLoading && tasks.length === 0 ? (
          <EmptyState
            emoji="🧺"
            title="No accepted tasks"
            description="When a customer accepts your price, the task shows up here. You can keep shopping."
          />
        ) : null}
        {!canReadHistory ? (
          <EmptyState
            emoji="🛍️"
            title="No accepted tasks"
            description="Accepted tasks open after DUTS approves your application. You can keep shopping."
          />
        ) : null}
      </View>
    </Screen>
  );
}
