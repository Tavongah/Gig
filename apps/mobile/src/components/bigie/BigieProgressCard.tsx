import { useState } from "react";
import { Text, View } from "react-native";
import {
  BIGIE_AGREED_AMOUNT_COPY,
  BIGIE_CANCEL_AFTER_START_COPY,
  BIGIE_CANCEL_CONFIRM_FREEZE_COPY,
  BIGIE_CANCEL_PROGRESS_POLICY_COPY,
  BIGIE_DISAGREEMENT_COPY,
  BIGIE_REVIEW_RECORDED_COPY,
  BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY,
  BIGIE_SAFETY_COPY,
  BIGIE_SUPPORT_NO_REFUND_COPY,
  BIGIE_SUPPORT_REVIEW_COPY,
  bigieHasOpenCancelAfterStart,
  formatCurrencyAmount
} from "@gigflow/shared";
import type { BigieTaskDto } from "../../lib/api";
import { AppButton } from "../AppButton";
import { DutsCard } from "../DutsCard";
import { FormInput } from "../FormInput";
import { BigieErrorBanner } from "./BigieErrorBanner";
import { BigieSupportStatus } from "./BigieSupportStatus";

const BEFORE_WORK = new Set(["DRAFT", "OPEN_FOR_OFFERS", "OFFER_ACCEPTED"]);

export function BigieProgressCard({
  task,
  busy,
  error,
  onConfirmCompletion,
  onConfirmReceipt,
  onDisagree,
  onCancel,
  onRetry
}: {
  task: BigieTaskDto;
  busy: boolean;
  error: string | null;
  onConfirmCompletion: () => void;
  onConfirmReceipt?: () => void;
  onDisagree: (note: string) => void;
  onCancel: (reason: string) => void;
  onRetry?: () => void;
}) {
  const [reason, setReason] = useState("");
  const [showCancel, setShowCancel] = useState(false);
  const [note, setNote] = useState("");
  const [showDisagree, setShowDisagree] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const awaiting = task.status === "AWAITING_CUSTOMER_CONFIRMATION";
  const completed = task.status === "COMPLETED";
  const canCancel = BEFORE_WORK.has(task.status);
  const needsSupport = task.status === "IN_PROGRESS" || awaiting;
  const reviewRecorded = (task.supportReviews?.length ?? 0) > 0;
  const disagreed = Boolean(task.completionDisagreementAt);
  const cancelReview = task.supportReviews?.find((row) => row.reason === "CANCEL_AFTER_START");
  const cancelOpen = bigieHasOpenCancelAfterStart(task.supportReviews);

  if (!canCancel && !needsSupport && !completed) return null;

  return (
    <DutsCard className="mb-3 gap-3 p-4">
      {task.confirmedPriceCents != null ? (
        <Text className="text-base font-black text-ink">Agreed price {formatCurrencyAmount(task.confirmedPriceCents, task.paymentCurrency ?? "USD")}</Text>
      ) : null}
      {task.confirmedPriceCents != null || awaiting || completed ? (
        <Text className="text-sm leading-5 text-muted">{BIGIE_AGREED_AMOUNT_COPY}</Text>
      ) : null}
      {task.timingMode === "SCHEDULED" && task.scheduledStart && task.scheduledEnd ? (
        <Text className="text-sm leading-5 text-muted">
          Pickup window {new Date(task.scheduledStart).toLocaleString()} to {new Date(task.scheduledEnd).toLocaleString()}
        </Text>
      ) : null}
      {task.serviceability === "MANUAL" ? (
        <Text className="text-sm leading-5 text-muted">A delivery person confirms they can cover both places before taking this delivery.</Text>
      ) : null}
      {task.pickupConfirmedAt ? <Text className="text-sm leading-5 text-muted">Pickup confirmed</Text> : null}
      {task.deliveryConfirmedAt ? <Text className="text-sm leading-5 text-muted">Delivery confirmed</Text> : null}
      {reviewRecorded ? <Text className="text-sm leading-5 text-muted">{BIGIE_REVIEW_RECORDED_COPY}</Text> : null}
      {needsSupport && !reviewRecorded ? <Text className="text-sm leading-5 text-muted">{BIGIE_SUPPORT_REVIEW_COPY}</Text> : null}
      <BigieSupportStatus reviews={task.supportReviews} />
      {task.packageCustodyNote ? <Text className="text-sm leading-5 text-muted">{task.packageCustodyNote}</Text> : null}
      {onConfirmReceipt &&
      task.packageCustody &&
      task.packageCustody !== "HANDOVER_CUSTOMER_CONFIRMED" &&
      task.packageCustody !== "NOT_APPLICABLE" &&
      task.packageCustody !== "UNKNOWN" ? (
        <View className="gap-2">
          <Text className="text-sm leading-5 text-muted">{BIGIE_HANDOVER_NO_RECIPIENT_PIN_COPY}</Text>
          <AppButton
            label="Confirm receipt"
            variant="secondary"
            onPress={onConfirmReceipt}
            loading={busy}
            disabled={busy}
          />
        </View>
      ) : null}
      {awaiting ? (
        <View testID="bigie-report-problem" className="gap-3">
          <Text className="text-base font-black text-ink">Report a problem</Text>
          {cancelOpen ? <Text className="text-sm leading-5 text-muted">{BIGIE_CANCEL_CONFIRM_FREEZE_COPY}</Text> : null}
          {cancelOpen ? <Text className="text-sm leading-5 text-muted">{BIGIE_CANCEL_PROGRESS_POLICY_COPY}</Text> : null}
          <AppButton
            label="Confirm Completion"
            onPress={onConfirmCompletion}
            loading={busy}
            disabled={busy || cancelOpen}
          />
          {disagreed ? (
            <Text className="text-sm leading-5 text-muted">
              {BIGIE_DISAGREEMENT_COPY}
              {task.completionDisagreementNote ? ` ${task.completionDisagreementNote}` : ""}
            </Text>
          ) : null}
          {showDisagree ? (
            <>
              <FormInput
                label="What still needs doing?"
                value={note}
                onChangeText={setNote}
                placeholder="Optional"
                accessibilityLabel="What still needs doing?"
              />
              <AppButton
                label="It's not finished"
                variant="secondary"
                disabled={busy}
                loading={busy}
                onPress={() => onDisagree(note.trim())}
              />
            </>
          ) : (
            <AppButton label="It's not finished" variant="secondary" disabled={busy} onPress={() => setShowDisagree(true)} />
          )}
        </View>
      ) : null}
      {needsSupport ? (
        cancelReview ? (
          <View testID="bigie-cancel-received" className="gap-2">
            <Text className="text-sm leading-5 text-muted">{BIGIE_SUPPORT_NO_REFUND_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_SAFETY_COPY}</Text>
          </View>
        ) : showCancel ? (
          <View testID="bigie-cancel-after-start" className="gap-3">
            <Text className="text-base font-black text-ink">Request cancellation</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_CANCEL_AFTER_START_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_SUPPORT_NO_REFUND_COPY}</Text>
            <Text className="text-sm leading-5 text-muted">{BIGIE_SAFETY_COPY}</Text>
            <FormInput
              label="Reason"
              value={reason}
              onChangeText={setReason}
              placeholder="Why do you need to cancel?"
              accessibilityLabel="Cancellation request reason"
              testID="bigie-cancel-after-start-reason"
            />
            <AppButton
              label="Send cancellation request"
              variant="secondary"
              disabled={busy}
              loading={busy}
              onPress={() => {
                if (!reason.trim()) {
                  setLocalError("Add a reason before cancelling.");
                  return;
                }
                setLocalError(null);
                onCancel(reason.trim());
              }}
            />
          </View>
        ) : (
          <View testID="bigie-cancel-after-start">
            <AppButton
              label="Request cancellation"
              variant="secondary"
              disabled={busy}
              onPress={() => setShowCancel(true)}
            />
          </View>
        )
      ) : null}
      {canCancel ? (
        showCancel ? (
          <>
            <FormInput
              label="Reason"
              value={reason}
              onChangeText={setReason}
              placeholder="Why are you cancelling?"
              accessibilityLabel="Cancellation reason"
            />
            <AppButton
              label="Cancel this request"
              variant="secondary"
              disabled={busy}
              loading={busy}
              onPress={() => {
                if (!reason.trim()) {
                  setLocalError("Add a reason before cancelling.");
                  return;
                }
                setLocalError(null);
                onCancel(reason.trim());
              }}
            />
          </>
        ) : (
          <AppButton label="Cancel request" variant="secondary" disabled={busy} onPress={() => setShowCancel(true)} />
        )
      ) : null}
      {localError || error ? <BigieErrorBanner message={localError || error || ""} onRetry={error ? onRetry : undefined} /> : null}
    </DutsCard>
  );
}
