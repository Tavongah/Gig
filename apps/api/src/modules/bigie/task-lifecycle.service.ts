import { Prisma, type BigieSupportReview } from "@prisma/client";
import {
  BIGIE_CANCEL_CONFIRM_FREEZE_COPY,
  BIGIE_CANCEL_FINISH_FREEZE_COPY,
  BIGIE_REVIEW_RECORDED_COPY,
  DELIVERY_PIN_LOCK_MINUTES,
  DELIVERY_PIN_MAX_ATTEMPTS
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { getDeliveryPinLockMinutes, getDeliveryPinMaxAttempts } from "../../lib/production-guards.js";
import { bigiePinMatches, issueBigiePins } from "./bigie-pins.js";
import { presentOwnedBigieTask } from "./bigie.service.js";
import { presentAcceptedHelperTask } from "./offer.service.js";
import { ensureOpenSupportReview, presentCustomerSupportReview } from "./support-review.service.js";
import { loadCustodySummary } from "./custody.service.js";
import { assertNoCustomsHold } from "./delivery-assist.js";

/**
 * Stage D progress for one accepted Bigie task.
 * Disagreement stays on the task and also opens one OPEN COMPLETION_DISAGREEMENT review.
 * The status remains AWAITING_CUSTOMER_CONFIRMATION and the agreed price does not change.
 * Cancel after work has started opens one OPEN CANCEL_AFTER_START review and does not cancel.
 * A repeated successful action reuses the open review and does not write another audit.
 */

type LockedTask = {
  id: string;
  status: string;
  customerId: string;
  acceptedHelperId: string | null;
  completionDisagreementAt: Date | null;
};

const CANCELLABLE = new Set(["DRAFT", "OPEN_FOR_OFFERS", "OFFER_ACCEPTED"]);
const CANCEL_OPENS_REVIEW = new Set(["IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"]);

function cleanNote(value: string | undefined): string | null {
  const note = value?.trim() ?? "";
  return note ? note.slice(0, 500) : null;
}

async function lockTask(tx: Prisma.TransactionClient, taskId: string): Promise<LockedTask | null> {
  const rows = await tx.$queryRaw<LockedTask[]>`
    SELECT "id",
           "status"::text AS "status",
           "customerId",
           "acceptedHelperId",
           "completionDisagreementAt"
    FROM "BigieTask"
    WHERE "id" = ${taskId}
    FOR UPDATE
  `;
  return rows[0] ?? null;
}

async function assertTripSettlement(tx: Prisma.TransactionClient, taskId: string) {
  const booking = await tx.bigieTripBooking.findFirst({ where: { taskId } });
  if (!booking) return;
  if (booking.settlementStatus === "ROUTE_RESERVED") return;
  if (booking.status === "EXPIRED" || booking.status === "CANCELLED" || booking.status === "REJECTED") {
    throw new AppError("This parcel is not ready to dispatch.", 409, "SETTLEMENT_NOT_READY");
  }
  if (booking.settlementStatus !== "PROVIDER_AUTHORIZED" || booking.agreedPriceCents == null) {
    throw new AppError("This parcel is not ready to dispatch. Settlement is not recorded.", 409, "SETTLEMENT_NOT_READY");
  }
  const authorization = await tx.bigieProviderAuthorization.findFirst({
    where: { bookingId: booking.id, component: "DELIVERY", status: "AUTHORIZED", livemode: false }
  });
  if (
    !authorization ||
    authorization.amountMinor !== booking.agreedPriceCents ||
    authorization.currency.toLowerCase() !== booking.currency.toLowerCase()
  ) {
    throw new AppError("This parcel is not ready to dispatch. Settlement is not recorded.", 409, "SETTLEMENT_NOT_READY");
  }
}

async function assertActiveHelper(tx: Prisma.TransactionClient, userId: string) {
  const rows = await tx.$queryRaw<Array<{ status: string }>>`
    SELECT "status"::text AS "status"
    FROM "HelperProfile"
    WHERE "userId" = ${userId}
    FOR UPDATE
  `;
  const status = rows[0]?.status;
  if (status === "SUSPENDED") {
    throw new AppError("This helper profile is suspended.", 403, "HELPER_SUSPENDED");
  }
  if (status !== "APPROVED") {
    throw new AppError("Helper approval is required.", 403, "HELPER_NOT_APPROVED");
  }
  const { assertBigieWorkEligible } = await import("./identity.service.js");
  await assertBigieWorkEligible(userId);
}

async function writeTaskAudit(
  tx: Prisma.TransactionClient,
  input: { actorId: string; action: string; taskId: string; status: string }
) {
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      action: input.action,
      entity: "BigieTask",
      entityId: input.taskId,
      metadata: { taskId: input.taskId, status: input.status }
    }
  });
}

async function markTripParcelCollected(tx: Prisma.TransactionClient, taskId: string) {
  await tx.bigieTripBooking.updateMany({
    where: { taskId, status: "ACCEPTED" },
    data: { status: "COLLECTED" }
  });
}

async function completeTripParcel(tx: Prisma.TransactionClient, taskId: string) {
  await tx.bigieTripBooking.updateMany({
    where: { taskId, status: { in: ["ACCEPTED", "COLLECTED"] } },
    data: { status: "COMPLETED" }
  });
  const booking = await tx.bigieTripBooking.findFirst({ where: { taskId }, select: { tripId: true } });
  if (!booking) return;
  const open = await tx.bigieTripBooking.count({
    where: { tripId: booking.tripId, status: { in: ["PROPOSED", "COUNTERED", "ACCEPTED", "COLLECTED"] } }
  });
  if (open === 0) {
    await tx.bigiePublishedTrip.updateMany({
      where: { id: booking.tripId, status: { in: ["PUBLISHED", "CLOSED"] } },
      data: { status: "COMPLETED" }
    });
  }
}

async function helperView(tx: Prisma.TransactionClient, taskId: string) {
  const task = await tx.bigieTask.findUnique({ where: { id: taskId } });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const reviews = await tx.bigieSupportReview.findMany({
    where: { taskId },
    select: { id: true, reason: true, status: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  });
  const custody = await loadCustodySummary(tx, task);
  return presentAcceptedHelperTask(task, reviews, custody);
}

function mismatch(): never {
  throw new AppError("That action doesn't match this request.", 409, "INVALID_STATUS_TRANSITION");
}

async function assertNoOpenCancelAfterStart(
  tx: Prisma.TransactionClient,
  taskId: string,
  message: string
) {
  const open = await tx.bigieSupportReview.findFirst({
    where: { taskId, reason: "CANCEL_AFTER_START", status: "OPEN" },
    select: { id: true }
  });
  if (open) throw new AppError(message, 409, "SUPPORT_CANCEL_FREEZE");
}

export async function startBigieTask(helperId: string, taskId: string) {
  return prisma.$transaction(
    async (tx) => {
      const task = await lockTask(tx, taskId);
      if (!task || task.acceptedHelperId !== helperId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      await assertActiveHelper(tx, helperId);
      if (task.status === "IN_PROGRESS") return { task: await helperView(tx, taskId) };
      const pins = await tx.bigieTask.findUnique({
        where: { id: taskId },
        select: { pickupPin: true, pickupConfirmedAt: true }
      });
      if (pins?.pickupPin && !pins.pickupConfirmedAt) {
        throw new AppError("Enter the pickup code from the customer.", 409, "PICKUP_PIN_REQUIRED");
      }
      if (task.status !== "OFFER_ACCEPTED") mismatch();
      const { assertMarketplaceDispatchAllowed } = await import("../commerce/marketplace-delivery.service.js");
      await assertMarketplaceDispatchAllowed(tx, taskId);

      const moved = await tx.bigieTask.updateMany({
        where: { id: taskId, acceptedHelperId: helperId, status: "OFFER_ACCEPTED" },
        data: { status: "IN_PROGRESS", startedAt: new Date() }
      });
      if (moved.count !== 1) {
        const current = await tx.bigieTask.findUnique({ where: { id: taskId } });
        if (current?.status === "IN_PROGRESS" && current.acceptedHelperId === helperId) {
          return { task: presentAcceptedHelperTask(current) };
        }
        mismatch();
      }
      await writeTaskAudit(tx, { actorId: helperId, action: "bigie.task.start", taskId, status: "IN_PROGRESS" });
      await (await import("../notifications/participant-notify.js")).noticeDeliveryStatus(tx, {
        recipientUserId: task.customerId,
        taskId,
        eventKey: `bigie.delivery.started.${taskId}`
      });
      return { task: await helperView(tx, taskId) };
    },
    { timeout: 15000 }
  );
}

export async function finishBigieTask(helperId: string, taskId: string) {
  return prisma.$transaction(
    async (tx) => {
      const task = await lockTask(tx, taskId);
      if (!task || task.acceptedHelperId !== helperId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      await assertActiveHelper(tx, helperId);
      if (task.status === "AWAITING_CUSTOMER_CONFIRMATION") return { task: await helperView(tx, taskId) };
      const pins = await tx.bigieTask.findUnique({
        where: { id: taskId },
        select: { deliveryPin: true, deliveryConfirmedAt: true }
      });
      if (pins?.deliveryPin && !pins.deliveryConfirmedAt) {
        throw new AppError("Enter the delivery code from the recipient.", 409, "DELIVERY_PIN_REQUIRED");
      }
      if (task.status !== "IN_PROGRESS") mismatch();
      await assertNoOpenCancelAfterStart(tx, taskId, BIGIE_CANCEL_FINISH_FREEZE_COPY);
      await assertNoCustomsHold(tx, taskId);

      const moved = await tx.bigieTask.updateMany({
        where: { id: taskId, acceptedHelperId: helperId, status: "IN_PROGRESS" },
        data: { status: "AWAITING_CUSTOMER_CONFIRMATION", helperFinishedAt: new Date() }
      });
      if (moved.count !== 1) {
        const current = await tx.bigieTask.findUnique({ where: { id: taskId } });
        if (current?.status === "AWAITING_CUSTOMER_CONFIRMATION" && current.acceptedHelperId === helperId) {
          return { task: presentAcceptedHelperTask(current) };
        }
        mismatch();
      }
      await writeTaskAudit(tx, {
        actorId: helperId,
        action: "bigie.task.finish",
        taskId,
        status: "AWAITING_CUSTOMER_CONFIRMATION"
      });
      await (await import("../notifications/participant-notify.js")).noticeDeliveryStatus(tx, {
        recipientUserId: task.customerId,
        taskId,
        eventKey: `bigie.delivery.finished.${taskId}`
      });
      return { task: await helperView(tx, taskId) };
    },
    { timeout: 15000 }
  );
}

export async function confirmBigieCompletion(customerId: string, taskId: string) {
  return prisma.$transaction(
    async (tx) => {
      const task = await lockTask(tx, taskId);
      if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (task.status === "COMPLETED") return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
      const pins = await tx.bigieTask.findUnique({
        where: { id: taskId },
        select: { deliveryPin: true, deliveryConfirmedAt: true }
      });
      if (pins?.deliveryPin && !pins.deliveryConfirmedAt) {
        throw new AppError("Delivery confirmation is still required.", 409, "DELIVERY_CONFIRMATION_REQUIRED");
      }
      if (task.status !== "AWAITING_CUSTOMER_CONFIRMATION") mismatch();
      await assertNoOpenCancelAfterStart(tx, taskId, BIGIE_CANCEL_CONFIRM_FREEZE_COPY);
      await assertNoCustomsHold(tx, taskId);

      const moved = await tx.bigieTask.updateMany({
        where: { id: taskId, customerId, status: "AWAITING_CUSTOMER_CONFIRMATION" },
        data: { status: "COMPLETED", customerConfirmedAt: new Date() }
      });
      if (moved.count !== 1) {
        const current = await tx.bigieTask.findFirst({ where: { id: taskId, customerId } });
        if (current?.status === "COMPLETED") return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
        mismatch();
      }
      await writeTaskAudit(tx, { actorId: customerId, action: "bigie.task.complete", taskId, status: "COMPLETED" });
      const { syncMarketplaceOrder } = await import("../commerce/marketplace-delivery.service.js");
      await syncMarketplaceOrder(tx, taskId, "DELIVERED");
      await completeTripParcel(tx, taskId);
      const { markDeliveryCompleted } = await import("./finance.service.js");
      await markDeliveryCompleted(tx, taskId);
      const { noteDeliveryCompletedForPurchase } = await import("./purchase-settlement.service.js");
      await noteDeliveryCompletedForPurchase(tx, taskId);
      if (task.acceptedHelperId) {
        await (await import("../notifications/participant-notify.js")).noticeDeliveryStatus(tx, {
          recipientUserId: task.acceptedHelperId,
          taskId,
          eventKey: `bigie.delivery.completed.${taskId}`
        });
      }
      return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
    },
    { timeout: 15000 }
  );
}

async function withRecordedReview(
  tx: Prisma.TransactionClient,
  customerId: string,
  taskId: string,
  review: Pick<BigieSupportReview, "id" | "reason" | "status">
) {
  const task = await presentOwnedBigieTask(customerId, taskId, tx);
  return {
    task,
    supportReview: presentCustomerSupportReview(review),
    reviewRecorded: true as const,
    message: BIGIE_REVIEW_RECORDED_COPY
  };
}

export async function disagreeBigieCompletion(customerId: string, taskId: string, note: string | undefined) {
  return prisma.$transaction(
    async (tx) => {
      const task = await lockTask(tx, taskId);
      if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (task.status !== "AWAITING_CUSTOMER_CONFIRMATION") mismatch();

      if (!task.completionDisagreementAt) {
        const moved = await tx.bigieTask.updateMany({
          where: {
            id: taskId,
            customerId,
            status: "AWAITING_CUSTOMER_CONFIRMATION",
            completionDisagreementAt: null
          },
          data: {
            completionDisagreementAt: new Date(),
            completionDisagreementNote: cleanNote(note)
          }
        });
        if (moved.count !== 1) {
          const current = await tx.bigieTask.findFirst({ where: { id: taskId, customerId } });
          if (!(current?.status === "AWAITING_CUSTOMER_CONFIRMATION" && current.completionDisagreementAt)) mismatch();
        } else {
          await writeTaskAudit(tx, {
            actorId: customerId,
            action: "bigie.task.completion_disagreement",
            taskId,
            status: "AWAITING_CUSTOMER_CONFIRMATION"
          });
        }
      }

      const { review } = await ensureOpenSupportReview(tx, {
        taskId,
        reason: "COMPLETION_DISAGREEMENT",
        openedByUserId: customerId,
        openedByRole: "CUSTOMER",
        participantNote: cleanNote(note)
      });
      return withRecordedReview(tx, customerId, taskId, review);
    },
    { timeout: 15000 }
  );
}

export async function cancelBigieTask(customerId: string, taskId: string, reason: string) {
  const cancellationReason = reason.trim().slice(0, 500);
  if (!cancellationReason) throw new AppError("Add a reason before cancelling.", 422, "VALIDATION_ERROR");

  const result = await prisma.$transaction(
    async (tx) => {
      const task = await lockTask(tx, taskId);
      if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (task.status === "CANCELLED") return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
      if (CANCEL_OPENS_REVIEW.has(task.status)) {
        const { review } = await ensureOpenSupportReview(tx, {
          taskId,
          reason: "CANCEL_AFTER_START",
          openedByUserId: customerId,
          openedByRole: "CUSTOMER",
          participantNote: cancellationReason
        });
        return withRecordedReview(tx, customerId, taskId, review);
      }
      if (task.status === "COMPLETED") {
        throw new AppError("This request is already finished. It was not cancelled.", 409, "INVALID_STATUS_TRANSITION");
      }
      if (!CANCELLABLE.has(task.status)) mismatch();

      const moved = await tx.bigieTask.updateMany({
        where: {
          id: taskId,
          customerId,
          status: { in: ["DRAFT", "OPEN_FOR_OFFERS", "OFFER_ACCEPTED"] }
        },
        data: {
          status: "CANCELLED",
          cancelledAt: new Date(),
          cancellationReason,
          cancelledByUserId: customerId
        }
      });
      if (moved.count !== 1) {
        const current = await tx.bigieTask.findFirst({ where: { id: taskId, customerId } });
        if (current?.status === "CANCELLED") return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
        if (current && CANCEL_OPENS_REVIEW.has(current.status)) {
          const { review } = await ensureOpenSupportReview(tx, {
            taskId,
            reason: "CANCEL_AFTER_START",
            openedByUserId: customerId,
            openedByRole: "CUSTOMER",
            participantNote: cancellationReason
          });
          return withRecordedReview(tx, customerId, taskId, review);
        }
        if (current?.status === "COMPLETED") {
          throw new AppError("This request is already finished. It was not cancelled.", 409, "INVALID_STATUS_TRANSITION");
        }
        mismatch();
      }
      await tx.bigieTripBooking.updateMany({
        where: { taskId, status: "ACCEPTED", settlementStatus: "ROUTE_RESERVED" },
        data: { status: "CANCELLED", reservedWeightGrams: 0, reservedParcels: 0 }
      });
      await writeTaskAudit(tx, { actorId: customerId, action: "bigie.task.cancel", taskId, status: "CANCELLED" });
      if (task.acceptedHelperId) {
        await (await import("../notifications/participant-notify.js")).noticeDeliveryStatus(tx, {
          recipientUserId: task.acceptedHelperId,
          taskId,
          eventKey: `bigie.delivery.cancelled.${taskId}`
        });
      }
      return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
    },
    { timeout: 15000 }
  );
  if (result.task && "status" in result.task && result.task.status === "CANCELLED") {
    await (await import("./delivery-ops.service.js")).syncCustomerCancelledOpsCase(taskId, customerId, cancellationReason);
  }
  return result;
}

function assertPinUnlocked(lockedUntil: Date | null, kind: "pickup" | "delivery") {
  if (lockedUntil && lockedUntil.getTime() > Date.now()) {
    throw new AppError(
      `Too many failed ${kind} verification attempts. Try again later.`,
      429,
      kind === "pickup" ? "PICKUP_PIN_LOCKED" : "DELIVERY_PIN_LOCKED"
    );
  }
}

async function notePinFailure(
  tx: Prisma.TransactionClient,
  taskId: string,
  kind: "pickup" | "delivery",
  currentFails: number
) {
  const maxAttempts = getDeliveryPinMaxAttempts(DELIVERY_PIN_MAX_ATTEMPTS);
  const lockMinutes = getDeliveryPinLockMinutes(DELIVERY_PIN_LOCK_MINUTES);
  const nextFails = currentFails + 1;
  const locked = nextFails >= maxAttempts;
  const lockedUntil = locked ? new Date(Date.now() + lockMinutes * 60_000) : null;
  await tx.bigieTask.update({
    where: { id: taskId },
    data:
      kind === "pickup"
        ? { pickupPinFailCount: nextFails, ...(locked ? { pickupPinLockedUntil: lockedUntil } : {}) }
        : { deliveryPinFailCount: nextFails, ...(locked ? { deliveryPinLockedUntil: lockedUntil } : {}) }
  });
  if (locked) {
    return {
      message: `Too many failed ${kind} verification attempts. Verification is temporarily locked.`,
      status: 429,
      code: kind === "pickup" ? "PICKUP_PIN_LOCKED" : "DELIVERY_PIN_LOCKED"
    };
  }
  return {
    message: "That code is not correct.",
    status: 400,
    code: kind === "pickup" ? "PICKUP_PIN_INVALID" : "DELIVERY_PIN_INVALID"
  };
}

export async function confirmBigiePickupPin(
  helperId: string,
  taskId: string,
  pin: string,
  access?: { skipHelperApproval?: boolean }
) {
  const result = await prisma.$transaction(
    async (tx) => {
      const task = await lockTask(tx, taskId);
      if (!task || task.acceptedHelperId !== helperId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (!access?.skipHelperApproval) await assertActiveHelper(tx, helperId);
      await assertTripSettlement(tx, taskId);
      const row = await tx.bigieTask.findUnique({ where: { id: taskId } });
      if (!row) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (row.pickupConfirmedAt) {
        await markTripParcelCollected(tx, taskId);
        return { task: await helperView(tx, taskId) };
      }
      if (task.status !== "OFFER_ACCEPTED") mismatch();
      if (!row.pickupPin) throw new AppError("This request does not use a pickup code.", 409, "PIN_NOT_ISSUED");
      assertPinUnlocked(row.pickupPinLockedUntil, "pickup");
      if (!bigiePinMatches(row.pickupPin, pin, taskId)) {
        return { failure: await notePinFailure(tx, taskId, "pickup", row.pickupPinFailCount) };
      }
      const { assertMarketplaceDispatchAllowed } = await import("../commerce/marketplace-delivery.service.js");
      await assertMarketplaceDispatchAllowed(tx, taskId);
      const moved = await tx.bigieTask.updateMany({
        where: { id: taskId, acceptedHelperId: helperId, status: "OFFER_ACCEPTED", pickupConfirmedAt: null },
        data: {
          status: "IN_PROGRESS",
          startedAt: new Date(),
          pickupConfirmedAt: new Date(),
          pickupPinFailCount: 0,
          pickupPinLockedUntil: null
        }
      });
      if (moved.count !== 1) {
        const current = await tx.bigieTask.findUnique({ where: { id: taskId } });
        if (current?.pickupConfirmedAt && current.acceptedHelperId === helperId) {
          await markTripParcelCollected(tx, taskId);
          return { task: await helperView(tx, taskId) };
        }
        mismatch();
      }
      await markTripParcelCollected(tx, taskId);
      const { syncMarketplaceOrder } = await import("../commerce/marketplace-delivery.service.js");
      await syncMarketplaceOrder(tx, taskId, "PICKED_UP");
      await writeTaskAudit(tx, { actorId: helperId, action: "bigie.task.pickup_confirm", taskId, status: "IN_PROGRESS" });
      return { task: await helperView(tx, taskId) };
    },
    { timeout: 15000 }
  );
  if ("failure" in result && result.failure) {
    throw new AppError(result.failure.message, result.failure.status, result.failure.code);
  }
  return result;
}

export async function confirmBigieDeliveryPin(
  helperId: string,
  taskId: string,
  pin: string,
  access?: { skipHelperApproval?: boolean }
) {
  const result = await prisma.$transaction(
    async (tx) => {
      const task = await lockTask(tx, taskId);
      if (!task || task.acceptedHelperId !== helperId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (!access?.skipHelperApproval) await assertActiveHelper(tx, helperId);
      await assertTripSettlement(tx, taskId);
      const row = await tx.bigieTask.findUnique({ where: { id: taskId } });
      if (!row) throw new AppError("Request not found.", 404, "NOT_FOUND");
      if (row.deliveryConfirmedAt) return { task: await helperView(tx, taskId) };
      if (task.status !== "IN_PROGRESS") mismatch();
      await assertNoOpenCancelAfterStart(tx, taskId, BIGIE_CANCEL_FINISH_FREEZE_COPY);
      await assertNoCustomsHold(tx, taskId);
      if (row.pickupPin && !row.pickupConfirmedAt) {
        throw new AppError("Confirm pickup before delivery.", 409, "PICKUP_CONFIRMATION_REQUIRED");
      }
      if (!row.deliveryPin) throw new AppError("This request does not use a delivery code.", 409, "PIN_NOT_ISSUED");
      assertPinUnlocked(row.deliveryPinLockedUntil, "delivery");
      if (!bigiePinMatches(row.deliveryPin, pin, taskId)) {
        return { failure: await notePinFailure(tx, taskId, "delivery", row.deliveryPinFailCount) };
      }
      const moved = await tx.bigieTask.updateMany({
        where: { id: taskId, acceptedHelperId: helperId, status: "IN_PROGRESS", deliveryConfirmedAt: null },
        data: {
          status: "AWAITING_CUSTOMER_CONFIRMATION",
          helperFinishedAt: new Date(),
          deliveryConfirmedAt: new Date(),
          deliveryPinFailCount: 0,
          deliveryPinLockedUntil: null
        }
      });
      if (moved.count !== 1) {
        const current = await tx.bigieTask.findUnique({ where: { id: taskId } });
        if (current?.deliveryConfirmedAt && current.acceptedHelperId === helperId) {
          return { task: await helperView(tx, taskId) };
        }
        mismatch();
      }
      const { syncMarketplaceOrder } = await import("../commerce/marketplace-delivery.service.js");
      await syncMarketplaceOrder(tx, taskId, "OUT_FOR_DELIVERY");
      await writeTaskAudit(tx, {
        actorId: helperId,
        action: "bigie.task.delivery_confirm",
        taskId,
        status: "AWAITING_CUSTOMER_CONFIRMATION"
      });
      return { task: await helperView(tx, taskId) };
    },
    { timeout: 15000 }
  );
  if ("failure" in result && result.failure) {
    throw new AppError(result.failure.message, result.failure.status, result.failure.code);
  }
  return result;
}

export async function regenerateBigiePins(customerId: string, taskId: string) {
  return prisma.$transaction(async (tx) => {
    const task = await lockTask(tx, taskId);
    if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
    const row = await tx.bigieTask.findUnique({ where: { id: taskId } });
    if (!row?.pickupPin || !row.deliveryPin) {
      throw new AppError("This request does not use delivery codes.", 409, "PIN_NOT_ISSUED");
    }
    if (row.pickupConfirmedAt) throw new AppError("Pickup is already confirmed.", 409, "PICKUP_ALREADY_CONFIRMED");
    if (task.status !== "OPEN_FOR_OFFERS" && task.status !== "OFFER_ACCEPTED") mismatch();
    const pins = issueBigiePins(taskId);
    await tx.bigieTask.update({
      where: { id: taskId },
      data: {
        pickupPin: pins.pickupHash,
        deliveryPin: pins.deliveryHash,
        pickupPinFailCount: 0,
        deliveryPinFailCount: 0,
        pickupPinLockedUntil: null,
        deliveryPinLockedUntil: null
      }
    });
    return { secrets: { pickupPin: pins.pickupPin, deliveryPin: pins.deliveryPin } };
  });
}
