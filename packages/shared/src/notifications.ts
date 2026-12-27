/** Stage J5 in-app and lock-screen copy. No private addresses, phones, or document contents. */

export const NOTIFICATION_LOCK_SCREEN_MINIMAL_COPY =
  "Open DUTS for details. This alert does not include private addresses, phone numbers, or documents.";

export const NOTIFICATION_NOT_NATIVE_PUSH_WEB_COPY =
  "Lock-screen push is available in the iOS and Android apps. This web session shows in-app alerts only.";

export const NOTIFICATION_MISSED_SOCKET_COPY =
  "If a live alert was missed, it stays in Notifications. Reconnect refreshes the list; a missed socket is not a permanent loss.";

export const NOTIFICATION_CUSTODY_REPORTED_COLLECTION_COPY =
  "The helper reported collection. This is a report, not independently verified receipt.";

export const NOTIFICATION_CUSTODY_REPORTED_HANDOVER_COPY =
  "The helper reported handover. This is not independently verified recipient identity.";

export const NOTIFICATION_CUSTODY_CONFIRMED_RECEIPT_COPY =
  "The customer confirmed receipt. That confirmation is not a third-party recipient identity check.";

export const NOTIFICATION_CUSTODY_UNCERTAIN_COPY =
  "Custody on this request is marked uncertain. DUTS has not invented collection or handover.";

export const NOTIFICATION_PROBLEM_REPORTED_COPY =
  "A problem was reported on your request. Open DUTS for the support case. This alert does not include complaint details.";

export const NOTIFICATION_OFFER_COPY = "A helper sent an offer on your request.";

export const NOTIFICATION_OFFER_UPDATED_COPY =
  "A helper updated an offer (price or vehicle). Open DUTS to review it.";

export const NOTIFICATION_OFFER_ACCEPTED_COPY = "A customer accepted your offer.";

export const NOTIFICATION_COUNTEROFFER_COPY =
  "A helper sent a different price. Open DUTS to review it. This alert has no address.";

export const NOTIFICATION_REQUEST_AVAILABLE_COPY =
  "A new delivery request is open. Open DUTS if you can offer. This alert has no address.";

export const NOTIFICATION_DELIVERY_STATUS_COPY =
  "A delivery status changed. Open DUTS for the update. This alert has no address.";

export const NOTIFICATION_ORDER_STATUS_COPY =
  "An order status changed. Open DUTS for the update. This alert has no address.";

export const NOTIFICATION_APPLICATION_SUBMITTED_COPY =
  "Your Bigie application was received. Open DUTS to see the status. This alert has no document details.";

export const NOTIFICATION_APPLICATION_APPROVED_COPY = "Your Bigie application was approved. Open DUTS to continue.";

export const NOTIFICATION_APPLICATION_CORRECTIONS_COPY =
  "Your Bigie application needs corrections. Open DUTS to update it. This alert has no document details.";

export const NOTIFICATION_APPLICATION_REJECTED_COPY =
  "Your Bigie application was not approved. Open DUTS to see the reason and next steps.";

export const NOTIFICATION_APPLICATION_SUSPENDED_COPY =
  "Your Bigie helper profile was suspended. Open DUTS for the reason.";

export const NOTIFICATION_APPLICATION_REVOKED_COPY =
  "Your Bigie identity verification was revoked. Open DUTS to see the reason and next steps.";

export const NOTIFICATION_INTERNATIONAL_ELIGIBLE_COPY =
  "Your passport was approved for international trips. Open DUTS to continue.";

export const NOTIFICATION_DOCUMENT_CHECK_COPY =
  "A DUTS document check was updated. Upload is not legal verification.";

export const NOTIFICATION_DOCUMENT_EXPIRED_COPY =
  "A DUTS document check is past its recorded expiry. Expired documents block new unauthorized motorized work. Accepted tasks are not auto-cancelled.";

export const NOTIFICATION_ACK_NOT_RESOLVE_COPY =
  "Acknowledging an operational alert does not resolve the support case and does not change custody.";

export const OPS_ALERT_PRIORITY_RULES = [
  { priority: "P0", kind: "unsafe", rule: "Open PROVIDER_UNSAFE support reviews." },
  { priority: "P1", kind: "uncertain-custody", rule: "Open PROVIDER_CUSTODY_UNCERTAINTY or UNCERTAIN custody events." },
  { priority: "P1", kind: "missing-damaged", rule: "Open PROVIDER_MISSING_DAMAGED support reviews." },
  { priority: "P2", kind: "suspend-active", rule: "Open PROVIDER_SUSPENDED on an active task." },
  { priority: "P2", kind: "cancel-after-collection", rule: "Open CANCEL_AFTER_START after collection was reported." },
  { priority: "P3", kind: "conflicting-custody", rule: "Collection or handover reports that conflict with UNCERTAIN or opposite events." },
  { priority: "P4", kind: "completion-disagreement", rule: "Open COMPLETION_DISAGREEMENT reviews." }
] as const;

export const NOTIFICATION_NEARBY_TASKS_LATER_COPY =
  "Nearby task push is a later enhancement. Matching already exists. DUTS will not add continuous location tracking or high-frequency fan-out here.";
