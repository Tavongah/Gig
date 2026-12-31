import { useState } from "react";
import { ActivityIndicator, Text, View } from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  BIGIE_AGREED_AMOUNT_COPY,
  BIGIE_CANCEL_FINISH_FREEZE_COPY,
  BIGIE_CANCEL_PROGRESS_POLICY_COPY,
  BIGIE_HELPER_SUSPENDED_READONLY_COPY,
  bigieCategoryLabel,
  formatCurrencyAmount,
  type BigieCategory,
  type BigieOtherKind
} from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { DeliveryAssist } from "../../../components/bigie/DeliveryAssist";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { FormInput } from "../../../components/FormInput";
import { Screen } from "../../../components/Screen";
import { api, type BigieJobDto } from "../../../lib/api";
import { activeDeliveryStage, cashConfirmationApplies, completedStepLabels } from "../../../lib/bigie-active-delivery";
import { itemLabel, placeLine, requestTimings, sizeLabel, weightLabel, type RequestTiming } from "../../../lib/bigie-request-card";
import { useBigieFlag } from "../../../lib/bigie-flag";
import { useDeviceOnline } from "../../../hooks/useDeviceOnline";
import { DUTS } from "../../../lib/theme";
import type { RootStackParamList } from "../../../navigation/types";
import { useSessionStore } from "../../../stores/session.store";
import { BigieColumn } from "./BigieColumn";

type Props = NativeStackScreenProps<RootStackParamList, "BigieActiveDelivery">;

function clock(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function timingText(row: RequestTiming): string {
  if (row.kind === "asap") return "As soon as possible";
  if (row.kind === "note") return row.text;
  const start = clock(row.start);
  const end = clock(row.end);
  if (start && end) return `${start} – ${end}`;
  return start ?? "Scheduled";
}

function addressLines(place: BigieJobDto["location"]): string[] {
  if (!place) return [];
  return [place.label, place.line].filter((line): line is string => Boolean(line?.trim()));
}

export function BigieActiveDeliveryScreen({ route }: Props) {
  const session = useSessionStore((state) => state.session);
  const { enabled } = useBigieFlag();
  const online = useDeviceOnline();
  const queryClient = useQueryClient();
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cashError, setCashError] = useState<string | null>(null);
  const taskId = route.params.taskId;
  const helper = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const approved = helper.data?.profile?.status === "APPROVED";
  const job = useQuery({
    queryKey: ["bigie-helper-job", taskId, session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperJob(session!.token, taskId)
  });
  const task = job.data?.job;
  const showCash = task ? cashConfirmationApplies(task) : false;
  const cash = useQuery({
    queryKey: ["bigie-cash", taskId, session?.user.id],
    enabled: Boolean(session && showCash),
    queryFn: () => api.bigieCash(session!.token, taskId)
  });

  async function refresh() {
    await Promise.all([
      job.refetch(),
      queryClient.invalidateQueries({ queryKey: ["bigie-accepted-tasks", session?.user.id] }),
      showCash ? cash.refetch() : Promise.resolve()
    ]);
  }

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setPin("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That update was not saved.");
    } finally {
      setBusy(false);
    }
  }

  if (!session || helper.isLoading || job.isLoading) {
    return (
      <Screen>
        <View className="items-center py-16">
          <ActivityIndicator color={DUTS.purple} />
        </View>
      </Screen>
    );
  }

  if (!task || task.availability === "unavailable") {
    return (
      <Screen>
        <BigieColumn>
          <Text className="text-3xl font-black text-ink">Delivery</Text>
          <ErrorMessage message={job.error instanceof Error ? job.error.message : task?.message ?? "This delivery is not available."} />
        </BigieColumn>
      </Screen>
    );
  }

  const stage = activeDeliveryStage(task);
  const title = bigieCategoryLabel((task.category ?? null) as BigieCategory | null, (task.otherKind ?? null) as BigieOtherKind | null);
  const description = task.publicDescription?.trim() || task.description?.trim() || "";
  const pickupStreet = addressLines(task.location);
  const dropoffStreet = addressLines(task.destination);
  const pickupArea = placeLine(task.area, task.city);
  const dropoffArea = placeLine(task.destinationArea, task.destinationCity);
  const cashView = cash.data?.cash as
    | {
        statusLabel?: string;
        bigieConfirmed?: boolean;
        confirmed?: boolean;
        disputeOpen?: boolean;
        applicableCommissionMinor?: number | null;
        receivedByDuts?: boolean;
      }
    | undefined;
  const pinReady = /^\d{4}$/.test(pin);

  return (
    <Screen>
      <BigieColumn>
        <View className="gap-1">
          <Text className="text-sm font-bold text-muted">{title}</Text>
          <Text className="text-3xl font-black text-ink">{description || title}</Text>
        </View>

        {online === false ? (
          <DutsCard className="gap-2 p-5" testID="bigie-active-offline">
            <Text className="text-lg font-black text-ink">This phone is offline</Text>
            <Text className="text-sm leading-5 text-muted">The last saved delivery is shown. Updates wait for a connection.</Text>
          </DutsCard>
        ) : null}

        {helper.data?.profile?.status === "SUSPENDED" ? (
          <Text className="text-sm leading-5 text-muted">{BIGIE_HELPER_SUSPENDED_READONLY_COPY}</Text>
        ) : null}

        <DutsCard className="gap-3 p-5">
          {completedStepLabels(stage).map((label) => (
            <Text key={label} className="text-sm text-muted">
              {label}
            </Text>
          ))}
          <Text className="text-xl font-black text-ink" testID="bigie-active-stage">
            {stage === "pickup-code"
              ? "Pickup code"
              : stage === "collect"
                ? "Collect"
                : stage === "delivery-code"
                  ? "Delivery code"
                  : stage === "mark-delivered"
                    ? "Deliver"
                    : stage === "frozen"
                      ? "Paused"
                      : stage === "waiting-customer"
                        ? "Waiting for the customer"
                        : stage === "completed"
                          ? "Complete"
                          : stage === "cancelled"
                            ? "Cancelled"
                            : "Unavailable"}
          </Text>
          {task.confirmedPriceCents != null ? (
            <View className="gap-1">
              <Text className="text-sm font-bold text-muted">Agreed delivery fee</Text>
              <Text className="text-2xl font-black text-ink">{formatCurrencyAmount(task.confirmedPriceCents, task.paymentCurrency ?? task.currency ?? "USD")}</Text>
              <Text className="text-sm leading-5 text-muted">{BIGIE_AGREED_AMOUNT_COPY}</Text>
            </View>
          ) : null}
        </DutsCard>

        <DutsCard className="gap-3 p-5">
          <Text className="text-sm font-bold text-muted">Pickup</Text>
          {pickupStreet.map((line) => (
            <Text key={line} className="text-base text-ink">
              {line}
            </Text>
          ))}
          {pickupArea && !pickupStreet.includes(pickupArea) ? <Text className="text-base text-ink">{pickupArea}</Text> : null}
          <Text className="text-sm font-bold text-muted">Drop-off</Text>
          {dropoffStreet.map((line) => (
            <Text key={line} className="text-base text-ink">
              {line}
            </Text>
          ))}
          {dropoffArea && !dropoffStreet.includes(dropoffArea) ? <Text className="text-base text-ink">{dropoffArea}</Text> : null}
          {task.contactNumber ? <Text className="text-base text-ink">{task.contactNumber}</Text> : null}
          {task.privateInstructions ? <Text className="text-sm leading-5 text-muted">{task.privateInstructions}</Text> : null}
          {[itemLabel(task.itemCategory), sizeLabel(task.parcelSize), weightLabel(task.weightBand), task.parcelQuantity ? `Quantity ${task.parcelQuantity}` : null, task.fragile === true ? "Fragile" : null]
            .filter(Boolean)
            .map((line) => (
              <Text key={line} className="text-base text-ink">
                {line}
              </Text>
            ))}
          {requestTimings(task).map((row) => (
            <Text key={`${row.kind}-${row.kind === "note" ? row.text : ""}`} className="text-base text-ink">
              {timingText(row)}
            </Text>
          ))}
        </DutsCard>

        <DeliveryAssist token={session.token} task={task} role="helper" readOnly={!approved} onSaved={() => void refresh()} />

        <ErrorMessage message={error} />

        {approved && stage === "pickup-code" ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base leading-6 text-ink">Enter the pickup code from the customer. That confirms collection and starts the delivery.</Text>
            <FormInput label="Pickup code" value={pin} onChangeText={setPin} keyboardType="number-pad" maxLength={4} accessibilityLabel="Pickup code" />
            <AppButton
              label="Confirm pickup"
              disabled={busy || !pinReady}
              loading={busy}
              onPress={() => void run(() => api.bigieConfirmPickup(session.token, taskId, pin))}
            />
          </DutsCard>
        ) : null}

        {approved && stage === "collect" ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base leading-6 text-ink">This request has no pickup code.</Text>
            <AppButton label="Collect" disabled={busy} loading={busy} onPress={() => void run(() => api.bigieStartTask(session.token, taskId))} />
          </DutsCard>
        ) : null}

        {approved && stage === "delivery-code" ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base leading-6 text-ink">Enter the delivery code from the person receiving the parcel. Cash is confirmed separately.</Text>
            <FormInput label="Delivery code" value={pin} onChangeText={setPin} keyboardType="number-pad" maxLength={4} accessibilityLabel="Delivery code" />
            <AppButton
              label="Confirm delivery"
              disabled={busy || !pinReady}
              loading={busy}
              onPress={() => void run(() => api.bigieConfirmDelivery(session.token, taskId, pin))}
            />
          </DutsCard>
        ) : null}

        {approved && stage === "mark-delivered" ? (
          <DutsCard className="gap-3 p-5">
            <Text className="text-base leading-6 text-ink">This request has no delivery code.</Text>
            <AppButton label="Mark delivered" disabled={busy} loading={busy} onPress={() => void run(() => api.bigieFinishTask(session.token, taskId))} />
          </DutsCard>
        ) : null}

        {stage === "frozen" ? (
          <DutsCard className="gap-2 p-5">
            <Text className="text-base leading-6 text-ink">{BIGIE_CANCEL_FINISH_FREEZE_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_CANCEL_PROGRESS_POLICY_COPY}</Text>
          </DutsCard>
        ) : null}

        {stage === "waiting-customer" ? (
          <DutsCard className="p-5">
            <Text className="text-base leading-6 text-ink">The customer confirms that the delivery is complete.</Text>
          </DutsCard>
        ) : null}

        {showCash ? (
          <DutsCard className="gap-3 p-5" testID="bigie-active-cash">
            <Text className="text-sm font-bold text-muted">Cash confirmation</Text>
            <Text className="text-base leading-6 text-ink">
              {cashView?.statusLabel ?? "Waiting for both of you to confirm the cash."}
            </Text>
            <Text className="text-sm leading-5 text-muted">The cash is paid to you. DUTS does not receive it. This does not replace the delivery code.</Text>
            {cashView?.applicableCommissionMinor != null ? (
              <Text className="text-sm leading-5 text-muted">Commission on this delivery {formatCurrencyAmount(cashView.applicableCommissionMinor, "USD")}.</Text>
            ) : null}
            {cashView?.receivedByDuts === false ? <Text className="text-sm text-muted">Received by DUTS $0.00</Text> : null}
            <ErrorMessage message={cashError ?? (cash.error instanceof Error ? cash.error.message : null)} />
            {approved && !cashView?.bigieConfirmed && !cashView?.confirmed && !cashView?.disputeOpen ? (
              <AppButton
                label="I received the cash"
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setCashError(null);
                  void api
                    .bigieConfirmCash(session.token, taskId)
                    .then(() => cash.refetch())
                    .catch((err: unknown) => setCashError(err instanceof Error ? err.message : "The cash confirmation could not be saved."));
                }}
              />
            ) : null}
            {approved && !cashView?.disputeOpen ? (
              <AppButton
                label="The cash does not match"
                variant="secondary"
                disabled={busy}
                onPress={() => {
                  setCashError(null);
                  void api
                    .bigieDisputeCash(session.token, taskId, "The cash does not match the agreed delivery fee.")
                    .then(() => cash.refetch())
                    .catch((err: unknown) => setCashError(err instanceof Error ? err.message : "The disagreement could not be saved."));
                }}
              />
            ) : null}
          </DutsCard>
        ) : null}

        {task.deliveryScope === "INTERNATIONAL" ? (
          <DutsCard className="p-5">
            <Text className="text-base leading-6 text-ink">International cash confirmation is not available.</Text>
          </DutsCard>
        ) : null}
      </BigieColumn>
    </Screen>
  );
}
