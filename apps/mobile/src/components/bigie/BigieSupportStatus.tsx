import { Text, View } from "react-native";
import {
  BIGIE_CANCEL_REQUEST_RECEIVED_COPY,
  BIGIE_PARTICIPANT_STATUS_OPEN_COPY,
  BIGIE_PARTICIPANT_STATUS_RESOLVED_COPY
} from "@gigflow/shared";

export type ParticipantSupportReview = { id: string; reason: string; status: "OPEN" | "RESOLVED" };

function reasonLabel(reason: string): string {
  if (reason === "CANCEL_AFTER_START") return "Cancellation request";
  if (reason === "COMPLETION_DISAGREEMENT") return "Problem report";
  return reason.replace(/_/g, " ").toLowerCase();
}

function statusCopy(review: ParticipantSupportReview): string {
  if (review.reason === "CANCEL_AFTER_START" && review.status === "OPEN") {
    return BIGIE_CANCEL_REQUEST_RECEIVED_COPY;
  }
  if (review.status === "OPEN") return BIGIE_PARTICIPANT_STATUS_OPEN_COPY;
  return BIGIE_PARTICIPANT_STATUS_RESOLVED_COPY;
}

export function BigieSupportStatus({ reviews }: { reviews?: ParticipantSupportReview[] }) {
  if (!reviews?.length) return null;
  return (
    <View testID="bigie-support-status" className="gap-2">
      {reviews.map((review) => (
        <View key={review.id} className="gap-1">
          <Text className="text-sm font-semibold text-ink">
            {reasonLabel(review.reason)} · {review.status === "OPEN" ? "Open" : "Closed"}
          </Text>
          <Text className="text-sm leading-5 text-muted">{statusCopy(review)}</Text>
        </View>
      ))}
    </View>
  );
}
