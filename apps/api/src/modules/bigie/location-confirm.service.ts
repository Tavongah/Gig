import { bigieContainsContact, firstBigiePlaceRefusal, type BigieLocationConfirmInput } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { afterOutboxCommit, enqueueOutboxEvent } from "../notifications/outbox.service.js";
import { presentLocationConfirmation } from "./delivery-assist.js";

/**
 * Either side can refine and confirm the precise meeting places before collection.
 * Cities, countries, coordinates and price stay as agreed. An edit asks the other side to confirm again.
 */
export async function confirmMeetingPlaces(actorId: string, taskId: string, input: BigieLocationConfirmInput) {
  for (const text of [input.pickup, input.delivery]) {
    if (bigieContainsContact(text)) throw new AppError("Leave phone numbers and emails out of the meeting place.", 422, "VALIDATION_ERROR");
    const refusal = firstBigiePlaceRefusal([text]);
    if (refusal) throw new AppError(refusal.message, 400, "BIGIE_NOT_ALLOWED");
  }
  const result = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "BigieTask" WHERE "id" = ${taskId} FOR UPDATE`;
    const task = await tx.bigieTask.findUnique({ where: { id: taskId } });
    const customer = task?.customerId === actorId;
    const helper = Boolean(task?.acceptedHelperId) && task?.acceptedHelperId === actorId;
    if (!task || (!customer && !helper)) throw new AppError("Request not found.", 404, "NOT_FOUND");
    if (helper) {
      const profile = await tx.helperProfile.findUnique({ where: { userId: actorId }, select: { status: true } });
      if (profile?.status !== "APPROVED") throw new AppError("Helper approval is required.", 403, "HELPER_NOT_APPROVED");
    }
    if (task.status !== "OFFER_ACCEPTED" || task.pickupConfirmedAt) {
      throw new AppError("Meeting places can be confirmed after assignment and before collection.", 409, "INVALID_STATUS_TRANSITION");
    }
    if (task.commerceOrderId || task.commerceCheckoutId) {
      throw new AppError("Marketplace orders keep the checkout address.", 409, "INVALID_STATUS_TRANSITION");
    }
    const pickup = input.pickup && input.pickup !== task.locationLine ? input.pickup : null;
    const delivery = input.delivery && task.destinationLabel && input.delivery !== task.destinationLine ? input.delivery : null;
    const changed = Boolean(pickup || delivery);
    const now = new Date();
    const updated = await tx.bigieTask.update({
      where: { id: taskId },
      data: {
        ...(pickup ? { locationLine: pickup } : {}),
        ...(delivery ? { destinationLine: delivery } : {}),
        customerLocationConfirmedAt: customer ? now : changed ? null : task.customerLocationConfirmedAt,
        helperLocationConfirmedAt: helper ? now : changed ? null : task.helperLocationConfirmedAt
      }
    });
    const other = customer ? task.acceptedHelperId : task.customerId;
    const already = customer ? task.customerLocationConfirmedAt : task.helperLocationConfirmedAt;
    if (other && (changed || !already)) {
      await tx.auditLog.create({
        data: { actorId, action: "bigie.task.location_confirm", entity: "BigieTask", entityId: taskId, metadata: { taskId, changed } }
      });
      await enqueueOutboxEvent(
        {
          eventKey: `bigie.location.${taskId}.${now.getTime()}`,
          type: "BIGIE_DELIVERY_STATUS",
          recipientUserId: other,
          taskId,
          title: changed ? "Meeting place updated" : "Meeting place confirmed",
          body: changed ? "The meeting place changed. Open the delivery to confirm it." : "The meeting place was confirmed.",
          screen: customer ? "HelperAccepted" : "BigieChat"
        },
        tx
      );
    }
    return {
      locationConfirmation: presentLocationConfirmation(updated),
      pickup: updated.locationLine,
      delivery: updated.destinationLine
    };
  });
  await afterOutboxCommit();
  return result;
}
