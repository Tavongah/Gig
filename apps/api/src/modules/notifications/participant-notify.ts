/**
 * Bigie producers enqueue OutboxEvent inside the business transaction.
 * Delivery (in-app, socket, mock push) happens in the worker after commit.
 * Direct persistInAppNotification is disabled for these events.
 */
import type { Server } from "socket.io";
import {
  NOTIFICATION_CUSTODY_CONFIRMED_RECEIPT_COPY,
  NOTIFICATION_CUSTODY_REPORTED_COLLECTION_COPY,
  NOTIFICATION_CUSTODY_REPORTED_HANDOVER_COPY,
  NOTIFICATION_CUSTODY_UNCERTAIN_COPY,
  NOTIFICATION_DOCUMENT_CHECK_COPY,
  NOTIFICATION_APPLICATION_SUBMITTED_COPY,
  NOTIFICATION_APPLICATION_APPROVED_COPY,
  NOTIFICATION_APPLICATION_CORRECTIONS_COPY,
  NOTIFICATION_APPLICATION_REJECTED_COPY,
  NOTIFICATION_APPLICATION_SUSPENDED_COPY,
  NOTIFICATION_APPLICATION_REVOKED_COPY,
  NOTIFICATION_INTERNATIONAL_ELIGIBLE_COPY,
  NOTIFICATION_COUNTEROFFER_COPY,
  NOTIFICATION_DELIVERY_STATUS_COPY,
  NOTIFICATION_OFFER_ACCEPTED_COPY,
  NOTIFICATION_OFFER_COPY,
  NOTIFICATION_OFFER_UPDATED_COPY,
  NOTIFICATION_ORDER_STATUS_COPY,
  NOTIFICATION_PROBLEM_REPORTED_COPY,
  NOTIFICATION_REQUEST_AVAILABLE_COPY
} from "@gigflow/shared";
import type { DbClient } from "./inbox.service.js";
import { enqueueOutboxEvent, shouldBoundOfferPush as boundFromOutbox } from "./outbox.service.js";
import { sendPushToUser } from "./push.service.js";

export function recipientCanReceiveRequest(input: {
  eligible: boolean;
  pushEnabled: boolean;
  socketConnected: boolean;
}): boolean {
  return input.eligible && (input.pushEnabled || input.socketConnected);
}

export function deliveryRequestNotice(): { type: string; title: string; body: string } {
  return {
    type: "BIGIE_REQUEST_AVAILABLE",
    title: "New delivery request",
    body: NOTIFICATION_REQUEST_AVAILABLE_COPY
  };
}

export async function noticeOfferSubmitted(
  db: DbClient,
  input: { customerId: string; helperId: string; taskId: string; revision: number; created: boolean; kind?: string }
) {
  const counter = input.kind === "COUNTER";
  const title = counter ? "New counteroffer" : "Helper offer";
  const body = counter ? NOTIFICATION_COUNTEROFFER_COPY : input.created ? NOTIFICATION_OFFER_COPY : NOTIFICATION_OFFER_UPDATED_COPY;
  const type = counter ? "BIGIE_COUNTEROFFER" : input.created ? "BIGIE_OFFER" : "BIGIE_OFFER_UPDATED";
  const queued = await enqueueOutboxEvent(
    {
      eventKey: `bigie.offer.${input.taskId}.${input.helperId}.${input.revision}`,
      type,
      recipientUserId: input.customerId,
      taskId: input.taskId,
      title,
      body,
      screen: "BigieChat"
    },
    db
  );
  const bound = await boundFromOutbox(input.customerId, input.taskId, db);
  if (!bound && queued.created) {
    await db.outboxEvent.update({ where: { id: queued.event.id }, data: { boundPush: false } });
  }
  return { queued, title, body, type };
}

export async function shouldBoundOfferPush(customerId: string, taskId: string): Promise<boolean> {
  return boundFromOutbox(customerId, taskId);
}

export async function noticeOfferAccepted(db: DbClient, input: { helperId: string; taskId: string; offerId: string }) {
  return enqueueOutboxEvent(
    {
      eventKey: `bigie.offer.accepted.${input.offerId}`,
      type: "BIGIE_OFFER_ACCEPTED",
      recipientUserId: input.helperId,
      taskId: input.taskId,
      title: "Offer accepted",
      body: NOTIFICATION_OFFER_ACCEPTED_COPY,
      screen: "HelperAccepted"
    },
    db
  );
}

export function custodyNoticeCopy(kind: string, confirmed: boolean): { title: string; body: string; type: string } {
  if (kind === "COLLECTION") {
    return {
      title: "Collection reported",
      body: NOTIFICATION_CUSTODY_REPORTED_COLLECTION_COPY,
      type: "BIGIE_COLLECTION_REPORTED"
    };
  }
  if (kind === "HANDOVER" && confirmed) {
    return {
      title: "Receipt confirmed",
      body: NOTIFICATION_CUSTODY_CONFIRMED_RECEIPT_COPY,
      type: "BIGIE_RECEIPT_CONFIRMED"
    };
  }
  if (kind === "HANDOVER") {
    return {
      title: "Handover reported",
      body: NOTIFICATION_CUSTODY_REPORTED_HANDOVER_COPY,
      type: "BIGIE_HANDOVER_REPORTED"
    };
  }
  return {
    title: "Custody uncertain",
    body: NOTIFICATION_CUSTODY_UNCERTAIN_COPY,
    type: "BIGIE_CUSTODY_UNCERTAIN"
  };
}

export async function noticeCustody(
  db: DbClient,
  input: { recipientUserId: string; taskId: string; eventId: string; kind: string; confirmed: boolean }
) {
  const copy = custodyNoticeCopy(input.kind, input.confirmed);
  return enqueueOutboxEvent(
    {
      eventKey: `bigie.custody.${input.eventId}`,
      type: copy.type,
      recipientUserId: input.recipientUserId,
      taskId: input.taskId,
      title: copy.title,
      body: copy.body,
      screen: "BigieChat"
    },
    db
  );
}

export async function noticeProblemReported(
  db: DbClient,
  input: { recipientUserId: string; taskId: string; reviewId: string }
) {
  return enqueueOutboxEvent(
    {
      eventKey: `bigie.support.${input.reviewId}`,
      type: "BIGIE_PROBLEM_REPORTED",
      recipientUserId: input.recipientUserId,
      taskId: input.taskId,
      title: "Problem reported",
      body: NOTIFICATION_PROBLEM_REPORTED_COPY,
      screen: "BigieChat"
    },
    db
  );
}

export async function noticeDeliveryStatus(
  db: DbClient,
  input: { recipientUserId: string; taskId: string; eventKey: string }
) {
  return enqueueOutboxEvent(
    {
      eventKey: input.eventKey,
      type: "BIGIE_DELIVERY_STATUS",
      recipientUserId: input.recipientUserId,
      taskId: input.taskId,
      title: "Delivery update",
      body: NOTIFICATION_DELIVERY_STATUS_COPY,
      screen: "BigieChat"
    },
    db
  );
}

export async function noticeOrderStatus(
  db: DbClient,
  input: { recipientUserId: string; orderId: string; status: string }
) {
  return enqueueOutboxEvent(
    {
      eventKey: `commerce.order.${input.orderId}.${input.status}`,
      type: "ORDER_STATUS",
      recipientUserId: input.recipientUserId,
      title: "Order update",
      body: NOTIFICATION_ORDER_STATUS_COPY,
      screen: "Orders"
    },
    db
  );
}

export async function noticeHelperDecision(
  db: DbClient,
  input: {
    helperUserId: string;
    profileId: string;
    decision: "submitted" | "approved" | "corrections" | "rejected" | "suspended" | "revoked" | "international";
  }
) {
  const copy = {
    submitted: { type: "BIGIE_APPLICATION_SUBMITTED", title: "Application received", body: NOTIFICATION_APPLICATION_SUBMITTED_COPY },
    approved: { type: "BIGIE_APPLICATION_APPROVED", title: "Application approved", body: NOTIFICATION_APPLICATION_APPROVED_COPY },
    corrections: { type: "BIGIE_APPLICATION_CORRECTIONS", title: "Corrections needed", body: NOTIFICATION_APPLICATION_CORRECTIONS_COPY },
    rejected: { type: "BIGIE_APPLICATION_REJECTED", title: "Application not approved", body: NOTIFICATION_APPLICATION_REJECTED_COPY },
    suspended: { type: "BIGIE_APPLICATION_SUSPENDED", title: "Helper profile suspended", body: NOTIFICATION_APPLICATION_SUSPENDED_COPY },
    revoked: { type: "BIGIE_APPLICATION_REVOKED", title: "Verification revoked", body: NOTIFICATION_APPLICATION_REVOKED_COPY },
    international: { type: "BIGIE_INTERNATIONAL_ELIGIBLE", title: "International trips approved", body: NOTIFICATION_INTERNATIONAL_ELIGIBLE_COPY }
  }[input.decision];
  return enqueueOutboxEvent(
    {
      eventKey: `bigie.helper.${input.profileId}.${input.decision}.${Date.now()}`,
      type: copy.type,
      recipientUserId: input.helperUserId,
      title: copy.title,
      body: copy.body,
      screen: "HelperApply"
    },
    db
  );
}

export async function noticeDocumentCheck(
  db: DbClient,
  input: { helperUserId: string; documentId: string; status: string }
) {
  return enqueueOutboxEvent(
    {
      eventKey: `bigie.document.${input.documentId}.${input.status}`,
      type: "BIGIE_DOCUMENT_CHECK",
      recipientUserId: input.helperUserId,
      title: "Document check updated",
      body: NOTIFICATION_DOCUMENT_CHECK_COPY,
      screen: "HelperApply"
    },
    db
  );
}

/** Gig/commerce leftover. Bigie producers must not use this. */
export function emitNotice(io: Server | null | undefined, userId: string, title: string, body: string, type: string, gigId?: string) {
  const payload = { type, title, body, gigId };
  if (io) io.to(`user:${userId}`).emit("notification", payload);
  void sendPushToUser(userId, payload);
}
