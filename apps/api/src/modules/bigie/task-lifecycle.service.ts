import { Prisma, type BigieSupportReview } from "@prisma/client";
import {
  BIGIE_CANCEL_CONFIRM_FREEZE_COPY,
  BIGIE_CANCEL_FINISH_FREEZE_COPY,
  BIGIE_REVIEW_RECORDED_COPY
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { presentOwnedBigieTask } from "./bigie.service.js";
import { presentAcceptedHelperTask } from "./offer.service.js";
import { ensureOpenSupportReview, presentCustomerSupportReview } from "./support-review.service.js";
import { loadCustodySummary } from "./custody.service.js";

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
      if (task.status !== "OFFER_ACCEPTED") mismatch();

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
      if (task.status !== "IN_PROGRESS") mismatch();
      await assertNoOpenCancelAfterStart(tx, taskId, BIGIE_CANCEL_FINISH_FREEZE_COPY);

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
      if (task.status !== "AWAITING_CUSTOMER_CONFIRMATION") mismatch();
      await assertNoOpenCancelAfterStart(tx, taskId, BIGIE_CANCEL_CONFIRM_FREEZE_COPY);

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

  return prisma.$transaction(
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
      await writeTaskAudit(tx, { actorId: customerId, action: "bigie.task.cancel", taskId, status: "CANCELLED" });
      return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
    },
    { timeout: 15000 }
  );
}
