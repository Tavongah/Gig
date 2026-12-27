import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

async function paymentConfirmed(taskId: string): Promise<boolean> {
  const paid = await prisma.bigieCardCharge.findFirst({ where: { taskId, status: "PAID" } });
  if (paid) return true;
  const local = await prisma.bigieLocalPayment.findFirst({ where: { taskId, status: "PAID" } });
  return Boolean(local);
}

async function cashRulesApply(taskId: string): Promise<boolean> {
  const cash = await prisma.bigieCashReceipt.findUnique({ where: { taskId } });
  return Boolean(cash);
}

export async function messagingAccess(actorId: string, taskId: string, admin = false) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: { customerId: true, acceptedHelperId: true, deliveryScope: true, contactShareConsent: true }
  });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const participant = actorId === task.customerId || actorId === task.acceptedHelperId;
  if (!participant && !admin) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (admin) return { allowed: true, reason: "SUPPORT" as const };
  if (await cashRulesApply(taskId)) return { allowed: true, reason: "CASH" as const };
  if (task.deliveryScope !== "INTERNATIONAL") {
    return { allowed: task.contactShareConsent === true, reason: "LOCAL_CONTACT" as const };
  }
  if (await paymentConfirmed(taskId)) return { allowed: true, reason: "PAID" as const };
  return { allowed: false, reason: "PAYMENT_REQUIRED" as const };
}

export async function listDeliveryMessages(actorId: string, taskId: string, admin = false) {
  const access = await messagingAccess(actorId, taskId, admin);
  if (!access.allowed && !admin) {
    const supportMessages = await prisma.bigieDeliveryMessage.findMany({
      where: { taskId, support: true },
      orderBy: { createdAt: "asc" },
      take: 200
    });
    return {
      locked: true,
      reason: access.reason,
      messages: supportMessages.map((row) => ({
        id: row.id,
        senderId: row.senderId,
        body: row.body,
        support: row.support,
        createdAt: row.createdAt.toISOString()
      })),
      copy: "Private messaging stays locked until electronic payment is confirmed. Offers and counteroffers remain available."
    };
  }
  const messages = await prisma.bigieDeliveryMessage.findMany({
    where: { taskId },
    orderBy: { createdAt: "asc" },
    take: 200
  });
  return {
    locked: false,
    reason: access.reason,
    messages: messages.map((row) => ({
      id: row.id,
      senderId: row.senderId,
      body: row.body,
      support: row.support,
      createdAt: row.createdAt.toISOString()
    }))
  };
}

export async function sendDeliveryMessage(actorId: string, taskId: string, body: string, admin = false) {
  const text = body.trim();
  if (text.length < 1 || text.length > 2000) throw new AppError("Enter a message.", 422, "VALIDATION_ERROR");
  const access = await messagingAccess(actorId, taskId, admin);
  if (!access.allowed) {
    throw new AppError("Private messaging stays locked until payment is confirmed.", 409, "MESSAGING_LOCKED");
  }
  const message = await prisma.bigieDeliveryMessage.create({
    data: { taskId, senderId: actorId, body: text, support: admin }
  });
  return {
    message: {
      id: message.id,
      senderId: message.senderId,
      body: message.body,
      support: message.support,
      createdAt: message.createdAt.toISOString()
    }
  };
}
