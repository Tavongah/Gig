/**
 * The next Bigie action follows the task the server returned.
 * A pickup code starts the delivery. A delivery code asks the customer to confirm completion.
 * Cash is never one of these actions.
 */
export type ActiveDeliveryStage =
  | "pickup-code"
  | "collect"
  | "delivery-code"
  | "mark-delivered"
  | "frozen"
  | "waiting-customer"
  | "completed"
  | "cancelled"
  | "unavailable";

export function activeDeliveryStage(task: {
  availability?: string | null;
  status?: string | null;
  pickupConfirmation?: "not_required" | "required" | "confirmed" | null;
  deliveryConfirmation?: "not_required" | "required" | "confirmed" | null;
  supportReviews?: Array<{ reason: string; status: string }> | null;
}): ActiveDeliveryStage {
  if (task.availability === "unavailable") return "unavailable";
  if (task.status === "CANCELLED") return "cancelled";
  if (task.status === "COMPLETED") return "completed";
  if (task.status === "AWAITING_CUSTOMER_CONFIRMATION") return "waiting-customer";
  if (task.status === "OFFER_ACCEPTED") {
    return task.pickupConfirmation === "required" ? "pickup-code" : "collect";
  }
  if (task.status === "IN_PROGRESS") {
    const frozen = task.supportReviews?.some((row) => row.reason === "CANCEL_AFTER_START" && row.status === "OPEN");
    if (frozen) return "frozen";
    return task.deliveryConfirmation === "required" ? "delivery-code" : "mark-delivered";
  }
  return "unavailable";
}

export function cashConfirmationApplies(task: {
  status?: string | null;
  confirmedPriceCents?: number | null;
  deliveryScope?: string | null;
}): boolean {
  if (task.confirmedPriceCents == null) return false;
  if (task.deliveryScope === "INTERNATIONAL") return false;
  return task.status === "OFFER_ACCEPTED" || task.status === "IN_PROGRESS" || task.status === "AWAITING_CUSTOMER_CONFIRMATION" || task.status === "COMPLETED";
}

export function isActiveDelivery(task: { status?: string | null; availability?: string | null }): boolean {
  if (task.availability === "unavailable" || task.availability === "cancelled") return false;
  return task.status === "OFFER_ACCEPTED" || task.status === "IN_PROGRESS" || task.status === "AWAITING_CUSTOMER_CONFIRMATION";
}

const DONE: Record<ActiveDeliveryStage, string[]> = {
  "pickup-code": ["Accepted"],
  collect: ["Accepted"],
  "delivery-code": ["Accepted", "Collected"],
  "mark-delivered": ["Accepted", "Collected"],
  frozen: ["Accepted", "Collected"],
  "waiting-customer": ["Accepted", "Collected", "Delivered"],
  completed: ["Accepted", "Collected", "Delivered", "Customer confirmed"],
  cancelled: [],
  unavailable: []
};

export function completedStepLabels(stage: ActiveDeliveryStage): string[] {
  return DONE[stage];
}
