import { Prisma } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { quoteDutsManagedPrice } from "./international-finance.service.js";
import { capacityMismatch, remainingCapacity, reservedGrams, routeMismatch } from "./route-match.js";

const QUEUES = [
  "UNMATCHED",
  "ARRANGING",
  "ASSIGNED",
  "AWAITING_CUSTOMER_APPROVAL",
  "AWAITING_PAYMENT",
  "ACTIVE",
  "COMPLETED",
  "CANCELLED"
] as const;

export type DeliveryOpsQueue = (typeof QUEUES)[number];

async function audit(caseId: string, adminId: string, action: string, detail?: Record<string, unknown>) {
  await prisma.bigieDeliveryOpsAudit.create({
    data: { caseId, adminId, action, detail: detail ? (detail as Prisma.InputJsonValue) : undefined }
  });
}

async function notifyAdmins(taskId: string, title: string, body: string) {
  const admins = await prisma.user.findMany({ where: { roles: { has: "ADMIN" }, accountStatus: "ACTIVE" }, select: { id: true } });
  if (!admins.length) return;
  await prisma.notification.createMany({
    data: admins.map((admin) => ({
      userId: admin.id,
      taskId,
      channel: "IN_APP",
      status: "PENDING",
      title,
      body,
      idempotencyKey: `ops:${taskId}:${admin.id}:${title}`
    })),
    skipDuplicates: true
  });
}

export async function ensureUnmatchedOpsCase(taskId: string, customerMessage?: string) {
  const existing = await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } });
  if (existing) return existing;
  const created = await prisma.bigieDeliveryOpsCase.create({
    data: {
      taskId,
      queue: "UNMATCHED",
      customerMessage:
        customerMessage ??
        "DUTS will help find a delivery option. You will not be charged until a delivery arrangement and final price are confirmed."
    }
  });
  await notifyAdmins(taskId, "Unmatched delivery request", "A delivery request needs DUTS arrangement.");
  return created;
}

export async function syncOpsQueueForTask(taskId: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    include: { cardCharges: true, opsCase: true }
  });
  if (!task) return null;
  let queue: DeliveryOpsQueue = "UNMATCHED";
  if (task.status === "CANCELLED") queue = "CANCELLED";
  else if (task.status === "COMPLETED") queue = "COMPLETED";
  else if (task.status === "IN_PROGRESS" || task.status === "AWAITING_CUSTOMER_CONFIRMATION") queue = "ACTIVE";
  else if (task.opsCase?.proposedCustomerTotalMinor && !task.opsCase.customerApprovedAt) queue = "AWAITING_CUSTOMER_APPROVAL";
  else if (task.acceptedOfferId && task.cardCharges.every((charge) => charge.status !== "PAID") && task.deliveryScope === "INTERNATIONAL") {
    queue = "AWAITING_PAYMENT";
  } else if (task.acceptedHelperId || task.opsCase?.assignedHelperId || task.opsCase?.partnerId) queue = "ASSIGNED";
  else if (task.opsCase?.ownerAdminId) queue = "ARRANGING";
  else if (!task.acceptedHelperId) queue = "UNMATCHED";
  if (!task.opsCase && queue === "UNMATCHED") return ensureUnmatchedOpsCase(taskId);
  if (!task.opsCase) return null;
  if (task.opsCase.queue !== queue) {
    return prisma.bigieDeliveryOpsCase.update({ where: { id: task.opsCase.id }, data: { queue } });
  }
  return task.opsCase;
}

async function reconcileCancelledOpsCases() {
  const stale = await prisma.bigieDeliveryOpsCase.findMany({
    where: { queue: { not: "CANCELLED" }, task: { status: "CANCELLED" } },
    select: { taskId: true }
  });
  for (const row of stale) {
    await syncOpsQueueForTask(row.taskId);
  }
}

export async function syncCustomerCancelledOpsCase(taskId: string, customerId: string, reason: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    include: { opsCase: true }
  });
  if (!task || task.status !== "CANCELLED") return task?.opsCase ?? null;
  const opsCase =
    task.opsCase ??
    (await prisma.bigieDeliveryOpsCase.create({
      data: {
        taskId,
        queue: "CANCELLED",
        customerMessage: "This delivery request was cancelled."
      }
    }));
  const alreadyCancelled = Boolean(task.opsCase) && opsCase.queue === "CANCELLED";
  const updated = await prisma.bigieDeliveryOpsCase.update({
    where: { id: opsCase.id },
    data: {
      queue: "CANCELLED",
      customerMessage: "This delivery request was cancelled."
    }
  });
  if (!alreadyCancelled) {
    await prisma.bigieDeliveryOpsAudit.create({
      data: {
        caseId: updated.id,
        adminId: customerId,
        action: "CUSTOMER_CANCEL",
        detail: { reason: reason.trim().slice(0, 500) }
      }
    });
    const helperIds = Array.from(
      new Set([task.acceptedHelperId, opsCase.assignedHelperId].filter((value): value is string => Boolean(value)))
    );
    if (helperIds.length) {
      const notify = await import("../notifications/participant-notify.js");
      for (const helperId of helperIds) {
        await notify.noticeDeliveryStatus(prisma, {
          recipientUserId: helperId,
          taskId,
          eventKey:
            helperId === task.acceptedHelperId
              ? `bigie.delivery.cancelled.${taskId}`
              : `bigie.delivery.cancelled.${taskId}.${helperId}`
        });
      }
    }
  }
  return updated;
}

export async function listDeliveryOps(queue?: string) {
  await reconcileCancelledOpsCases();
  const where = queue && QUEUES.includes(queue as DeliveryOpsQueue) ? { queue } : {};
  const cases = await prisma.bigieDeliveryOpsCase.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      partner: true,
      notes: { orderBy: { createdAt: "desc" }, take: 20 },
      audit: { orderBy: { createdAt: "desc" }, take: 20 },
      task: {
        select: {
          id: true,
          status: true,
          customerId: true,
          acceptedHelperId: true,
          locationCountry: true,
          destinationCountry: true,
          locationCity: true,
          destinationCity: true,
          description: true,
          customerOfferCents: true,
          confirmedPriceCents: true,
          deliveryScope: true,
          awaitingAvailability: true,
          publishedTripId: true,
          paymentCurrency: true,
          earningsCurrency: true
        }
      }
    }
  });
  return { queues: QUEUES, cases };
}

export async function getDeliveryOpsCase(taskId: string) {
  await syncOpsQueueForTask(taskId);
  const opsCase = await prisma.bigieDeliveryOpsCase.findUnique({
    where: { taskId },
    include: {
      partner: true,
      notes: { orderBy: { createdAt: "asc" } },
      audit: { orderBy: { createdAt: "asc" } },
      task: true
    }
  });
  if (!opsCase) throw new AppError("Delivery operations case not found.", 404, "NOT_FOUND");
  return { case: opsCase };
}

export async function takeOpsResponsibility(adminId: string, taskId: string) {
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId }, select: { status: true } });
  if (task?.status === "CANCELLED") {
    await syncOpsQueueForTask(taskId);
    throw new AppError("This request is already cancelled.", 409, "INVALID_STATUS_TRANSITION");
  }
  const opsCase = (await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } })) ?? (await ensureUnmatchedOpsCase(taskId));
  const updated = await prisma.bigieDeliveryOpsCase.update({
    where: { id: opsCase.id },
    data: { ownerAdminId: adminId, queue: opsCase.assignedHelperId || opsCase.partnerId ? opsCase.queue : "ARRANGING" }
  });
  await audit(updated.id, adminId, "TAKE_RESPONSIBILITY");
  return { case: updated };
}

async function assertProviderCapacity(task: {
  id: string;
  publishedTripId: string | null;
  deliveryScope: string | null;
  locationCountry: string | null;
  destinationCountry: string | null;
  locationCity: string | null;
  destinationCity: string | null;
  parcelQuantity: number | null;
  weightBand: string | null;
  parcelSize: string | null;
  itemCategory: string | null;
  preferredMethod: string | null;
  timingMode: string | null;
  scheduledStart: Date | null;
  scheduledEnd: Date | null;
  preferredTime: string | null;
}, helperId: string) {
  const trips = await prisma.bigiePublishedTrip.findMany({
    where: {
      travellerId: helperId,
      status: "PUBLISHED",
      ...(task.publishedTripId ? { id: task.publishedTripId } : {})
    },
    include: { stops: true, bookings: { select: { status: true, reservedWeightGrams: true, reservedParcels: true } } }
  });
  if (task.deliveryScope !== "INTERNATIONAL" && !task.publishedTripId) return;
  if (!trips.length) {
    if (task.publishedTripId) throw new AppError("This trip does not have enough capacity left.", 409, "CAPACITY_FULL");
    return;
  }
  const quantity = task.parcelQuantity ?? 1;
  const grams = reservedGrams(task.weightBand, quantity);
  const fitting = trips.filter((trip) => routeMismatch(trip, task, [trip.transportMethod]) == null);
  if (!fitting.length) throw new AppError("This request is not on that journey.", 409, "ROUTE_MISMATCH");
  const open = fitting.find((trip) => {
    const full = grams == null ? "PARCEL_NOT_ELIGIBLE" : capacityMismatch(remainingCapacity(trip, trip.bookings), grams, quantity);
    return !full;
  });
  if (!open) throw new AppError("This trip does not have enough capacity left.", 409, "CAPACITY_FULL");
}

export async function listEligibleProviders(taskId: string) {
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const helpers = await prisma.helperProfile.findMany({
    where: { status: "APPROVED", identityVerifiedAt: { not: null } },
    take: 100,
    include: { user: { select: { id: true, fullName: true, country: true } } }
  });
  const providers = [];
  for (const helper of helpers) {
    try {
      await assertProviderCapacity(task, helper.userId);
      providers.push({
        id: helper.userId,
        name: helper.user.fullName,
        country: helper.user.country
      });
    } catch {
      continue;
    }
  }
  return { providers };
}

export async function assignVerifiedProvider(adminId: string, taskId: string, helperId: string) {
  const helper = await prisma.helperProfile.findUnique({
    where: { userId: helperId },
    select: { status: true, identityVerifiedAt: true }
  });
  if (!helper || helper.status !== "APPROVED" || !helper.identityVerifiedAt) {
    throw new AppError("Assign an eligible verified delivery provider.", 409, "PROVIDER_NOT_VERIFIED");
  }
  const preview = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!preview) throw new AppError("Request not found.", 404, "NOT_FOUND");
  await (await import("./delivery-assist.js")).assertAssignableDeclaration(preview);
  if (preview.locationCountry && preview.destinationCountry && preview.locationCountry !== preview.destinationCountry) {
    const { assertInternationalWork } = await import("./identity.service.js");
    const now = new Date();
    await assertInternationalWork(helperId, {
      originCountryCode: preview.locationCountry,
      destinationCountryCode: preview.destinationCountry,
      departureAt: now,
      arrivalAt: now
    });
  }
  await assertProviderCapacity(preview, helperId);
  const result = await prisma.$transaction(async (tx) => {
    const task = await tx.bigieTask.findUnique({ where: { id: taskId } });
    if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
    if (task.acceptedHelperId && task.acceptedHelperId !== helperId) {
      throw new AppError("This request is already assigned.", 409, "ALREADY_ASSIGNED");
    }
    const opsCase = await tx.bigieDeliveryOpsCase.findUnique({ where: { taskId } });
    if (opsCase?.assignedHelperId && opsCase.assignedHelperId !== helperId) {
      throw new AppError("This request is already assigned.", 409, "ALREADY_ASSIGNED");
    }
    if (opsCase?.partnerId) throw new AppError("This request is already assigned to a logistics partner.", 409, "ALREADY_ASSIGNED");
    await tx.bigieTask.update({
      where: { id: taskId },
      data: { acceptedHelperId: helperId, awaitingAvailability: false }
    });
    const updated = opsCase
      ? await tx.bigieDeliveryOpsCase.update({
          where: { id: opsCase.id },
          data: { assignedHelperId: helperId, ownerAdminId: adminId, queue: "ASSIGNED" }
        })
      : await tx.bigieDeliveryOpsCase.create({
          data: { taskId, assignedHelperId: helperId, ownerAdminId: adminId, queue: "ASSIGNED" }
        });
    return updated;
  });
  await audit(result.id, adminId, "ASSIGN_PROVIDER", { helperId });
  return { case: result };
}

export async function createFulfillmentPartner(adminId: string, input: { name: string; countryCode: string; confirmationMethod: string; contactChannel?: string }) {
  const partner = await prisma.bigieFulfillmentPartner.create({
    data: {
      name: input.name.trim(),
      countryCode: input.countryCode.trim().toUpperCase(),
      confirmationMethod: input.confirmationMethod.trim(),
      contactChannel: input.contactChannel?.trim() || null,
      approved: true,
      createdById: adminId
    }
  });
  return { partner };
}

export async function assignLogisticsPartner(adminId: string, taskId: string, partnerId: string) {
  const partner = await prisma.bigieFulfillmentPartner.findUnique({ where: { id: partnerId } });
  if (!partner?.approved) throw new AppError("Use an approved logistics partner.", 409, "PARTNER_NOT_APPROVED");
  const preview = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!preview) throw new AppError("Request not found.", 404, "NOT_FOUND");
  await (await import("./delivery-assist.js")).assertAssignableDeclaration(preview);
  if (preview.publishedTripId) {
    const trip = await prisma.bigiePublishedTrip.findUnique({
      where: { id: preview.publishedTripId },
      include: { bookings: { select: { status: true, reservedWeightGrams: true, reservedParcels: true } } }
    });
    if (trip) {
      const quantity = preview.parcelQuantity ?? 1;
      const grams = reservedGrams(preview.weightBand, quantity);
      const full = grams == null ? "PARCEL_NOT_ELIGIBLE" : capacityMismatch(remainingCapacity(trip, trip.bookings), grams, quantity);
      if (full) throw new AppError("This trip does not have enough capacity left.", 409, full);
    }
  }
  const result = await prisma.$transaction(async (tx) => {
    const task = await tx.bigieTask.findUnique({ where: { id: taskId } });
    if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
    if (task.acceptedHelperId) throw new AppError("This request is already assigned.", 409, "ALREADY_ASSIGNED");
    const opsCase = await tx.bigieDeliveryOpsCase.findUnique({ where: { taskId } });
    if (opsCase?.assignedHelperId || (opsCase?.partnerId && opsCase.partnerId !== partnerId)) {
      throw new AppError("This request is already assigned.", 409, "ALREADY_ASSIGNED");
    }
    const updated = opsCase
      ? await tx.bigieDeliveryOpsCase.update({
          where: { id: opsCase.id },
          data: { partnerId, ownerAdminId: adminId, queue: "ASSIGNED" }
        })
      : await tx.bigieDeliveryOpsCase.create({
          data: { taskId, partnerId, ownerAdminId: adminId, queue: "ASSIGNED" }
        });
    return updated;
  });
  await audit(result.id, adminId, "ASSIGN_PARTNER", { partnerId });
  return { case: result };
}

export async function proposeOpsPrice(adminId: string, taskId: string, input: { customerTotalMinor: number; currency: string; expectedCostMinor?: number }) {
  const priced =
    input.expectedCostMinor != null
      ? await quoteDutsManagedPrice(input.expectedCostMinor, input.currency)
      : { customerTotalMinor: input.customerTotalMinor, currency: input.currency.toUpperCase() };
  const total = input.customerTotalMinor || priced.customerTotalMinor;
  const opsCase = (await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } })) ?? (await ensureUnmatchedOpsCase(taskId));
  const updated = await prisma.bigieDeliveryOpsCase.update({
    where: { id: opsCase.id },
    data: {
      proposedCustomerTotalMinor: total,
      proposedCurrency: input.currency.toUpperCase(),
      expectedCostMinor: input.expectedCostMinor ?? opsCase.expectedCostMinor,
      costCurrency: input.currency.toUpperCase(),
      customerApprovedAt: null,
      queue: "AWAITING_CUSTOMER_APPROVAL",
      ownerAdminId: adminId,
      customerMessage: "DUTS proposed a delivery price. Payment stays closed until you approve the final price."
    }
  });
  await audit(updated.id, adminId, "PROPOSE_PRICE", { total, currency: input.currency });
  return { case: updated };
}

export async function approveOpsPrice(customerId: string, taskId: string) {
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId }, include: { opsCase: true } });
  if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (!task.opsCase?.proposedCustomerTotalMinor) throw new AppError("There is no revised price to approve.", 409, "PRICE_NOT_PROPOSED");
  const updated = await prisma.$transaction(async (tx) => {
    await tx.bigieTask.update({
      where: { id: taskId },
      data: {
        confirmedPriceCents: task.opsCase!.proposedCustomerTotalMinor,
        customerOfferCents: task.opsCase!.proposedCustomerTotalMinor,
        paymentCurrency: task.opsCase!.proposedCurrency
      }
    });
    return tx.bigieDeliveryOpsCase.update({
      where: { id: task.opsCase!.id },
      data: {
        customerApprovedAt: new Date(),
        queue: "AWAITING_PAYMENT",
        customerMessage: "You approved the final price. Payment stays closed until this route is ready for paid booking."
      }
    });
  });
  return { case: updated };
}

export async function recordOpsCosts(adminId: string, taskId: string, input: { expectedCostMinor?: number; actualCostMinor?: number; currency: string }) {
  const opsCase = await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } });
  if (!opsCase) throw new AppError("Delivery operations case not found.", 404, "NOT_FOUND");
  const updated = await prisma.bigieDeliveryOpsCase.update({
    where: { id: opsCase.id },
    data: {
      expectedCostMinor: input.expectedCostMinor ?? opsCase.expectedCostMinor,
      actualCostMinor: input.actualCostMinor ?? opsCase.actualCostMinor,
      costCurrency: input.currency.toUpperCase()
    }
  });
  await audit(updated.id, adminId, "RECORD_COSTS", input);
  return { case: updated };
}

export async function addOpsNote(adminId: string, taskId: string, body: string, internal = true) {
  const opsCase = (await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } })) ?? (await ensureUnmatchedOpsCase(taskId));
  const note = await prisma.bigieDeliveryOpsNote.create({
    data: { caseId: opsCase.id, adminId, body: body.trim(), internal }
  });
  await audit(opsCase.id, adminId, internal ? "INTERNAL_NOTE" : "CUSTOMER_NOTE");
  return { note };
}

export async function listFulfillmentPartners() {
  const partners = await prisma.bigieFulfillmentPartner.findMany({ orderBy: { createdAt: "desc" }, take: 100 });
  return { partners };
}

export async function cancelOpsRequest(adminId: string, taskId: string, reason: string) {
  const cancellationReason = reason.trim().slice(0, 500);
  if (!cancellationReason) throw new AppError("Add a reason before cancelling.", 422, "VALIDATION_ERROR");
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (task.status === "COMPLETED") throw new AppError("This request is already finished.", 409, "INVALID_STATUS_TRANSITION");
  if (task.status !== "CANCELLED") {
    await prisma.bigieTask.update({
      where: { id: taskId },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason, cancelledByUserId: adminId }
    });
  }
  const opsCase = (await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } })) ?? (await ensureUnmatchedOpsCase(taskId));
  const updated = await prisma.bigieDeliveryOpsCase.update({
    where: { id: opsCase.id },
    data: { queue: "CANCELLED", ownerAdminId: adminId, customerMessage: "This delivery request was cancelled." }
  });
  await audit(updated.id, adminId, "CANCEL", { reason: cancellationReason });
  return { case: updated };
}

export async function openOpsDispute(adminId: string, taskId: string, note: string) {
  const opsCase = (await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } })) ?? (await ensureUnmatchedOpsCase(taskId));
  await addOpsNote(adminId, taskId, note.trim() || "Dispute opened by DUTS.", true);
  await prisma.bigieTask.update({
    where: { id: taskId },
    data: { completionDisagreementAt: new Date(), completionDisagreementNote: note.trim().slice(0, 500) || "Dispute opened by DUTS." }
  });
  await audit(opsCase.id, adminId, "DISPUTE", { note });
  return getDeliveryOpsCase(taskId);
}

export async function recordPartnerConfirmation(adminId: string, taskId: string, reference: string) {
  const confirmation = reference.trim().slice(0, 120);
  if (!confirmation) throw new AppError("Add the partner delivery confirmation reference.", 422, "VALIDATION_ERROR");
  const opsCase = await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } });
  if (!opsCase?.partnerId) throw new AppError("Assign an approved logistics partner before recording confirmation.", 409, "PARTNER_REQUIRED");
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (task.status === "CANCELLED" || task.status === "COMPLETED") {
    throw new AppError("This request cannot take a delivery confirmation.", 409, "INVALID_STATUS_TRANSITION");
  }
  await (await import("./delivery-assist.js")).assertNoCustomsHold(prisma, taskId);
  await prisma.bigieTask.update({
    where: { id: taskId },
    data: {
      deliveryConfirmedAt: new Date(),
      helperFinishedAt: task.helperFinishedAt ?? new Date(),
      status: task.status === "IN_PROGRESS" || task.status === "OFFER_ACCEPTED" ? "AWAITING_CUSTOMER_CONFIRMATION" : task.status
    }
  });
  await addOpsNote(adminId, taskId, `Partner delivery confirmation: ${confirmation}`, true);
  await audit(opsCase.id, adminId, "PARTNER_CONFIRMATION", { reference: confirmation });
  await syncOpsQueueForTask(taskId);
  return getDeliveryOpsCase(taskId);
}

export async function startPartnerDelivery(adminId: string, taskId: string) {
  const opsCase = await prisma.bigieDeliveryOpsCase.findUnique({ where: { taskId } });
  if (!opsCase?.partnerId) throw new AppError("Assign an approved logistics partner before starting delivery.", 409, "PARTNER_REQUIRED");
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (task.status === "CANCELLED" || task.status === "COMPLETED") {
    throw new AppError("This request cannot be started.", 409, "INVALID_STATUS_TRANSITION");
  }
  await prisma.bigieTask.update({
    where: { id: taskId },
    data: { status: "IN_PROGRESS", startedAt: task.startedAt ?? new Date() }
  });
  await audit(opsCase.id, adminId, "PARTNER_START");
  await syncOpsQueueForTask(taskId);
  return getDeliveryOpsCase(taskId);
}

export async function customerOpsView(customerId: string, taskId: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    include: { opsCase: { include: { notes: { where: { internal: false }, orderBy: { createdAt: "asc" } } } } }
  });
  if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
  return {
    taskId,
    queue: task.opsCase?.queue ?? null,
    message: task.opsCase?.customerApprovedAt
      ? "You approved the final price. Payment stays closed until this route is ready for paid booking."
      : task.opsCase?.customerMessage ??
        (task.awaitingAvailability || !task.acceptedHelperId
          ? "DUTS will help find a delivery option. You will not be charged until a delivery arrangement and final price are confirmed."
          : null),
    proposedCustomerTotalMinor: task.opsCase?.proposedCustomerTotalMinor ?? null,
    proposedCurrency: task.opsCase?.proposedCurrency ?? null,
    customerApproved: Boolean(task.opsCase?.customerApprovedAt),
    notes: task.opsCase?.notes.map((note) => ({ body: note.body, createdAt: note.createdAt.toISOString() })) ?? []
  };
}
