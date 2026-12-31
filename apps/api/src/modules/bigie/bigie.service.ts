import { Prisma, type BigieTask, type BigieTaskStatus } from "@prisma/client";
import {
  refusalInBigiePatch,
  validateBigieConfirm,
  bigieDeliveryOnlyRejection,
  BIGIE_DELIVERY_ONLY_COPY,
  bigieHelperPublicName,
  bigieOfferPricePosition,
  parseBigieContactNumber,
  parseBigieOfferCents,
  parseNewDeliveryFeeCents,
  bigiePublicTextOrNull,
  BIGIE_CONFIRMED_COPY,
  BIGIE_HANDLING_UNSAFE,
  BIGIE_LEGACY_PRICE_COPY,
  bigieLooksLikeGoodsMovement,
  bigiePackageCustodyNote,
  type BigiePatchInput,
  type BigiePlaceInput,
  normalizeCountryCode,
  classifyDeliveryReach,
  isZimbabwe,
  realCoordinates,
  stripePresentmentSupported
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { configuredMinDeliveryFeeCents } from "./min-delivery-fee.js";
import { assertLocalDeliveryAvailable, assertZimbabweLinkedInternational, classifyStoredBigieTask, internationalFulfilmentOpen } from "../country/country.service.js";
import { issueBigiePins } from "./bigie-pins.js";
import { fulfillmentBlock, NO_BIGIE_AVAILABLE_COPY } from "./coverage.service.js";
import { AppError } from "../../lib/errors.js";
import { classifyServiceability, scheduleFields, zimbabweCityFallback } from "./serviceability.js";
import { assertDeclarationComplete, declarationMissingForPaidDelivery, declarationSelect, openCustomsByTask, presentCustomsDeclaration, presentLocationConfirmation } from "./delivery-assist.js";
import { bigieMaxOpenDrafts, bigieMaxTranscriptEntries } from "./bigie-guard.js";
import { loadCustodySummary } from "./custody.service.js";
import { describeInternationalPayment } from "./international-checkout.service.js";
import { describeLocalPayment } from "./local-electronic-payment.service.js";

type CustomerOfferRow = {
  id: string;
  amountCents: number;
  currency: string;
  status: "PROPOSED" | "REJECTED" | "CONFIRMED" | "SUPERSEDED" | "WITHDRAWN";
  transportMethod: string | null;
  kind: "MATCH" | "COUNTER" | null;
  revision: number;
  createdAt: Date;
  helper: {
    id: string;
    fullName: string;
    helperProfile: { status: string; identityVerifiedAt: Date | null; publicProfilePhotoKey: string | null } | null;
  } | null;
};

type TaskWithTranscript = BigieTask & {
  transcript?: Array<{
    id: string;
    step: string;
    speaker: "SCRIPT" | "CUSTOMER";
    body: string;
    optionKey: string | null;
    createdAt: Date;
  }>;
  offers?: CustomerOfferRow[];
  _count?: { offers: number };
};

function decimalToNumber(value: Prisma.Decimal | number | null | undefined): number | null {
  if (value == null) return null;
  return typeof value === "number" ? value : value.toNumber();
}

export function bigieTaskPlace(
  task: BigieTask,
  kind: "location" | "destination"
): (Omit<BigiePlaceInput, "country"> & { country: string | null }) | null {
  return placeFrom(task, kind);
}

function placeFrom(
  task: BigieTask,
  kind: "location" | "destination"
): (Omit<BigiePlaceInput, "country"> & { country: string | null }) | null {
  const label = kind === "location" ? task.locationLabel : task.destinationLabel;
  if (!label) return null;
  return {
    label,
    area: (kind === "location" ? task.locationArea : task.destinationArea) ?? null,
    line: (kind === "location" ? task.locationLine : task.destinationLine) ?? null,
    city: (kind === "location" ? task.locationCity : task.destinationCity) ?? null,
    region: (kind === "location" ? task.locationRegion : task.destinationRegion) ?? null,
    country: normalizeCountryCode(kind === "location" ? task.locationCountry : task.destinationCountry),
    lat: decimalToNumber(kind === "location" ? task.locationLat : task.destinationLat),
    lng: decimalToNumber(kind === "location" ? task.locationLng : task.destinationLng)
  };
}

function listingFor(status: BigieTaskStatus): "draft" | "open" | "closed" {
  if (status === "DRAFT") return "draft";
  if (status === "OPEN_FOR_OFFERS") return "open";
  return "closed";
}

export function presentBigieTask(task: TaskWithTranscript, includeTranscript: boolean) {
  return {
    id: task.id,
    status: task.status,
    listing: listingFor(task.status),
    category: task.category,
    otherKind: task.otherKind,
    description: task.description,
    publicDescription: task.publicDescription,
    instructions: task.instructions,
    privateInstructions: task.privateInstructions,
    contactShareConsent: task.contactShareConsent,
    contactShareConsentAt: task.contactShareConsentAt?.toISOString() ?? null,
    contactNumber: task.contactShareConsent === true ? task.contactNumber : null,
    preferredTime: task.preferredTime,
    handoff: task.handoff,
    itemCategory: task.itemCategory,
    parcelSize: task.parcelSize,
    sizeDeclared: task.sizeDeclared,
    weightBand: task.weightBand,
    handlingNotes: task.handlingNotes,
    preferredMethod: task.preferredMethod,
    recommendTransport: task.recommendTransport,
    acceptedTransportMethod: task.acceptedTransportMethod,
    customerOfferCents: task.customerOfferCents,
    legacyPricingMessage:
      task.status === "OPEN_FOR_OFFERS" && task.customerOfferCents == null ? BIGIE_LEGACY_PRICE_COPY : null,
    location: placeFrom(task, "location"),
    destination: placeFrom(task, "destination"),
    deliveryScope: task.deliveryScope,
    deliveryReach: task.deliveryReach,
    awaitingAvailability: task.awaitingAvailability,
    requestKind: task.requestKind,
    pickupArrangement: task.pickupArrangement,
    deliveryArrangement: task.deliveryArrangement,
    serviceability: task.serviceability,
    timingMode: task.timingMode,
    scheduledStart: task.scheduledStart?.toISOString() ?? null,
    scheduledEnd: task.scheduledEnd?.toISOString() ?? null,
    parcelQuantity: task.parcelQuantity,
    declaredValueCents: task.declaredValueCents,
    crossBorderAcknowledged: task.crossBorderAcknowledged,
    ...(task.deliveryScope === "INTERNATIONAL" ? { customsDeclaration: presentCustomsDeclaration(task, task.description) } : {}),
    ...(task.status === "OFFER_ACCEPTED" ? { locationConfirmation: presentLocationConfirmation(task) } : {}),
    fragile: task.fragile,
    pickupConfirmedAt: task.pickupConfirmedAt?.toISOString() ?? null,
    deliveryConfirmedAt: task.deliveryConfirmedAt?.toISOString() ?? null,
    idempotencyKey: task.idempotencyKey,
    confirmedPriceCents: task.confirmedPriceCents ?? null,
    publishedTripId: task.publishedTripId ?? null,
    paymentCurrency: task.paymentCurrency ?? null,
    earningsCurrency: task.earningsCurrency ?? null,
    acceptedOfferId: task.acceptedOfferId ?? null,
    offerCount: task._count?.offers ?? task.offers?.length ?? 0,
    confirmedAt: task.confirmedAt?.toISOString() ?? null,
    startedAt: task.startedAt?.toISOString() ?? null,
    helperFinishedAt: task.helperFinishedAt?.toISOString() ?? null,
    customerConfirmedAt: task.customerConfirmedAt?.toISOString() ?? null,
    cancelledAt: task.cancelledAt?.toISOString() ?? null,
    cancellationReason: task.cancellationReason ?? null,
    completionDisagreementAt: task.completionDisagreementAt?.toISOString() ?? null,
    completionDisagreementNote: task.completionDisagreementNote ?? null,
    packageCustody: "UNKNOWN" as const,
    packageCustodyNote: bigiePackageCustodyNote(
      bigieLooksLikeGoodsMovement({
        category: task.category,
        itemCategory: task.itemCategory,
        parcelSize: task.parcelSize,
        handoff: task.handoff,
        destinationLabel: task.destinationLabel,
        destinationLine: task.destinationLine
      })
    ),
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    ...(task.offers
      ? {
          offers: task.offers.map((offer) => ({
            id: offer.id,
            amountCents: offer.amountCents,
            currency: offer.currency,
            status: offer.status,
            transportMethod: offer.transportMethod,
            kind: offer.kind,
            revision: offer.revision,
            pricePosition: bigieOfferPricePosition(offer.amountCents, task.customerOfferCents),
            submittedAt: offer.createdAt.toISOString(),
            helperName: bigieHelperPublicName(offer.helper?.fullName),
            helperVerified: offer.helper?.helperProfile?.status === "APPROVED" && Boolean(offer.helper.helperProfile.identityVerifiedAt),
            publicPhotoPath:
              offer.helper?.helperProfile?.status === "APPROVED" && offer.helper.helperProfile.publicProfilePhotoKey
                ? `bigie/helpers/${offer.helper.id}/public-photo`
                : null
          }))
        }
      : {}),
    ...(includeTranscript
      ? {
          transcript: (task.transcript ?? []).map((entry) => ({
            id: entry.id,
            step: entry.step,
            speaker: entry.speaker,
            body: entry.body,
            optionKey: entry.optionKey,
            createdAt: entry.createdAt.toISOString()
          }))
        }
      : {})
  };
}

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

const taskInclude = {
  transcript: { orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }] },
  offers: {
    orderBy: [{ createdAt: "asc" as const }, { id: "asc" as const }],
    select: {
      id: true,
      amountCents: true,
      currency: true,
      status: true,
      transportMethod: true,
      kind: true,
      revision: true,
      createdAt: true,
      helper: { select: { id: true, fullName: true, helperProfile: { select: { status: true, identityVerifiedAt: true, publicProfilePhotoKey: true } } } }
    }
  },
  _count: { select: { offers: true } }
};

const listInclude = {
  _count: { select: { offers: true } }
};

async function ownTask(customerId: string, taskId: string) {
  const task = await prisma.bigieTask.findFirst({
    where: { id: taskId, customerId },
    include: taskInclude
  });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  return task;
}

export async function releaseAwaitingInternationalTask(taskId: string) {
  const task = await prisma.bigieTask.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      customerId: true,
      status: true,
      deliveryScope: true,
      awaitingAvailability: true,
      locationCountry: true,
      destinationCountry: true,
      ...declarationSelect
    }
  });
  if (!task?.awaitingAvailability || task.deliveryScope !== "INTERNATIONAL" || task.status === "CANCELLED" || task.status === "DRAFT") {
    return false;
  }
  if (!(await internationalFulfilmentOpen(task.customerId, task.locationCountry ?? "", task.destinationCountry ?? ""))) {
    return false;
  }
  // Requests saved by an older app stay unreleased. The customer submits again with a full declaration.
  if (await declarationMissingForPaidDelivery(task)) return false;
  const released = await prisma.bigieTask.updateMany({
    where: { id: task.id, awaitingAvailability: true },
    data: { awaitingAvailability: false }
  });
  if (released.count !== 1) return false;
  const updated = await prisma.bigieTask.findUnique({ where: { id: task.id } });
  if (updated) {
    const { enqueueEligibleDeliveryRequest } = await import("./bigie-request-notify.js");
    await prisma.$transaction(async (tx) => {
      await enqueueEligibleDeliveryRequest(tx, updated);
    });
  }
  return true;
}

export async function createBigieDraft(customerId: string, idempotencyKey: string) {
  const existing = await prisma.bigieTask.findUnique({
    where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
    include: taskInclude
  });
  if (existing) {
    const { markReviewerTask } = await import("../safety/reviewer.service.js");
    await markReviewerTask(existing.id, customerId);
    return presentBigieTask(existing, true);
  }

  try {
    const created = await prisma.$transaction(async (tx) => {
      const again = await tx.bigieTask.findUnique({
        where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
        include: taskInclude
      });
      if (again) return again;
      const browser = await tx.user.findUnique({ where: { id: customerId }, select: { browsingCountry: true } });
      const locationCountry = normalizeCountryCode(browser?.browsingCountry) ?? "ZW";
      const openDrafts = await tx.bigieTask.count({ where: { customerId, status: "DRAFT" } });
      if (openDrafts >= bigieMaxOpenDrafts()) {
        throw new AppError("You already have the maximum number of open drafts.", 409, "DRAFT_CAP_EXCEEDED");
      }
      return tx.bigieTask.create({
        data: {
          customerId,
          idempotencyKey,
          status: "DRAFT",
          locationCountry
        },
        include: taskInclude
      });
    });
    const { markReviewerTask } = await import("../safety/reviewer.service.js");
    await markReviewerTask(created.id, customerId);
    return presentBigieTask(created, true);
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    const raced = await prisma.bigieTask.findUnique({
      where: { customerId_idempotencyKey: { customerId, idempotencyKey } },
      include: taskInclude
    });
    if (!raced || raced.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
    const { markReviewerTask } = await import("../safety/reviewer.service.js");
    await markReviewerTask(raced.id, customerId);
    return presentBigieTask(raced, true);
  }
}

function placeColumns(kind: "location" | "destination", place: BigiePlaceInput | null) {
  const country = place ? place.country || (kind === "location" ? "ZW" : null) : null;
  const point = isZimbabwe(country) ? realCoordinates(place?.lat, place?.lng) : { lat: place?.lat ?? null, lng: place?.lng ?? null };
  return {
    [`${kind}Label`]: place?.label ?? null,
    [`${kind}Area`]: place?.area ?? null,
    [`${kind}Line`]: place?.line ?? null,
    [`${kind}City`]: place?.city ?? null,
    [`${kind}Region`]: place?.region ?? null,
    [`${kind}Country`]: country,
    [`${kind}Lat`]: point?.lat ?? null,
    [`${kind}Lng`]: point?.lng ?? null
  };
}

export async function updateBigieDraft(customerId: string, taskId: string, patch: BigiePatchInput) {
  const refusal = refusalInBigiePatch(patch);
  if (refusal) throw new AppError(refusal.message, 400, "BIGIE_NOT_ALLOWED");
  const blocked = bigieDeliveryOnlyRejection({ category: patch.category, otherKind: patch.otherKind });
  if (blocked) throw new AppError(BIGIE_DELIVERY_ONLY_COPY, 400, "BIGIE_DELIVERY_ONLY");

  return prisma.$transaction(async (tx) => {
    const task = await tx.bigieTask.findFirst({ where: { id: taskId, customerId } });
    if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
    if (task.status !== "DRAFT") {
      throw new AppError("Only a draft can be edited.", 409, "INVALID_STATUS_TRANSITION");
    }

    const data: Prisma.BigieTaskUpdateInput = {};
    if (patch.category !== undefined) data.category = patch.category;
    if (patch.otherKind !== undefined) data.otherKind = patch.otherKind;
    const { assertAcceptablePublicText } = await import("../safety/safety.service.js");
    for (const value of [patch.description, patch.publicDescription, patch.instructions, patch.privateInstructions, patch.handlingNotes]) {
      if (value !== undefined) assertAcceptablePublicText(value);
    }
    if (patch.description !== undefined) data.description = patch.description;
    if (patch.publicDescription !== undefined) data.publicDescription = patch.publicDescription;
    if (patch.instructions !== undefined) data.instructions = patch.instructions;
    if (patch.privateInstructions !== undefined) data.privateInstructions = patch.privateInstructions;
    if (patch.contactShareConsent === true) {
      const number = parseBigieContactNumber(patch.contactNumber ?? "");
      if (!number) throw new AppError("Enter one phone number to share.", 400, "VALIDATION_ERROR");
      data.contactShareConsent = true;
      data.contactShareConsentAt = new Date();
      data.contactNumber = number;
    } else if (patch.contactShareConsent === false) {
      data.contactShareConsent = false;
      data.contactShareConsentAt = new Date();
      data.contactNumber = null;
    } else if (typeof patch.contactNumber === "string" && patch.contactNumber.trim()) {
      data.contactNumber = null;
    }
    if (patch.preferredTime !== undefined) data.preferredTime = patch.preferredTime;
    if (patch.handoff !== undefined) data.handoff = patch.handoff;
    if (patch.handlingNotes !== undefined) {
      if (patch.handlingNotes && !bigiePublicTextOrNull(patch.handlingNotes)) {
        throw new AppError(BIGIE_HANDLING_UNSAFE, 400, "BIGIE_NOT_ALLOWED");
      }
      data.handlingNotes = patch.handlingNotes;
    }
    if (patch.itemCategory !== undefined) data.itemCategory = patch.itemCategory;
    if (patch.parcelSize !== undefined) data.parcelSize = patch.parcelSize;
    if (patch.sizeDeclared !== undefined) data.sizeDeclared = patch.sizeDeclared;
    if (patch.weightBand !== undefined) data.weightBand = patch.weightBand;
    if (patch.preferredMethod !== undefined) data.preferredMethod = patch.preferredMethod;
    if (patch.recommendTransport !== undefined) data.recommendTransport = patch.recommendTransport;
    if (patch.customerOfferCents !== undefined) {
      const cents = parseNewDeliveryFeeCents(patch.customerOfferCents, configuredMinDeliveryFeeCents());
      if (cents == null) {
        throw new AppError(
          `Enter a delivery fee of at least $${(configuredMinDeliveryFeeCents() / 100).toFixed(2)}.`,
          400,
          "INVALID_AMOUNT"
        );
      }
      data.customerOfferCents = cents;
    }
    if (patch.parcelQuantity !== undefined) data.parcelQuantity = patch.parcelQuantity;
    if (patch.declaredValueCents !== undefined) data.declaredValueCents = patch.declaredValueCents;
    if (patch.declaredCurrency !== undefined) data.declaredCurrency = patch.declaredCurrency;
    if (patch.declaredItemQuantity !== undefined) data.declaredItemQuantity = patch.declaredItemQuantity;
    if (patch.approxWeightGrams !== undefined) data.approxWeightGrams = patch.approxWeightGrams;
    if (patch.crossBorderAcknowledged !== undefined) data.crossBorderAcknowledged = patch.crossBorderAcknowledged;
    if (patch.fragile !== undefined) data.fragile = patch.fragile;
    if (patch.requestKind !== undefined) {
      if (patch.requestKind === "BUY_AND_DELIVER") {
        const { assertBuyAndDeliverIntakeOpen } = await import("./commercial-activation.service.js");
        await assertBuyAndDeliverIntakeOpen();
      }
      data.requestKind = patch.requestKind;
    }
    if (patch.pickupArrangement !== undefined) data.pickupArrangement = patch.pickupArrangement;
    if (patch.deliveryArrangement !== undefined) data.deliveryArrangement = patch.deliveryArrangement;
    if (patch.timingMode !== undefined || patch.scheduledStart !== undefined || patch.scheduledEnd !== undefined) {
      const mode = (patch.timingMode ?? task.timingMode) === "SCHEDULED" ? "SCHEDULED" : "ASAP";
      if (mode === "ASAP") {
        data.timingMode = "ASAP";
        data.scheduledStart = null;
        data.scheduledEnd = null;
      } else {
        const startValue = patch.scheduledStart !== undefined ? patch.scheduledStart : task.scheduledStart;
        const endValue = patch.scheduledEnd !== undefined ? patch.scheduledEnd : task.scheduledEnd;
        const start = startValue ? new Date(startValue) : null;
        const end = endValue ? new Date(endValue) : null;
        if ((startValue && (!start || Number.isNaN(start.getTime()))) || (endValue && (!end || Number.isNaN(end.getTime())))) {
          throw new AppError("Choose a pickup window with a start and an end.", 400, "SCHEDULE_INVALID");
        }
        data.timingMode = "SCHEDULED";
        data.scheduledStart = start;
        data.scheduledEnd = end;
      }
    }
    if (patch.location !== undefined) Object.assign(data, placeColumns("location", patch.location));
    if (patch.destination !== undefined) Object.assign(data, placeColumns("destination", patch.destination));
    if (patch.publishedTripId !== undefined) {
      if (patch.publishedTripId) {
        const trip = await tx.bigiePublishedTrip.findUnique({ where: { id: patch.publishedTripId } });
        if (!trip || trip.status !== "PUBLISHED") {
          throw new AppError("That published trip is not available.", 409, "TRIP_NOT_AVAILABLE");
        }
        data.publishedTripId = trip.id;
      } else {
        data.publishedTripId = null;
      }
    }
    if (patch.paymentCurrency !== undefined) {
      const paymentCurrency = patch.paymentCurrency.trim().toUpperCase();
      if (!stripePresentmentSupported(paymentCurrency)) {
        throw new AppError("That payment currency is not available.", 422, "CURRENCY_UNAVAILABLE");
      }
      const origin = (patch.location?.country ?? task.locationCountry ?? "").trim().toUpperCase();
      const destination = (patch.destination?.country ?? task.destinationCountry ?? "").trim().toUpperCase();
      const international = Boolean(origin && destination && origin !== destination);
      if (!international && paymentCurrency !== "USD") {
        throw new AppError("Local deliveries stay in USD.", 422, "UNSUPPORTED_CURRENCY");
      }
      data.paymentCurrency = paymentCurrency;
    }

    if (Object.keys(data).length > 0) {
      await tx.bigieTask.update({ where: { id: task.id }, data });
    }

    if (patch.transcript && patch.transcript.length > 0) {
      const existingEntries = await tx.bigieTranscriptEntry.count({ where: { taskId: task.id } });
      if (existingEntries + patch.transcript.length > bigieMaxTranscriptEntries()) {
        throw new AppError("This request already has the maximum number of messages.", 409, "TRANSCRIPT_CAP_EXCEEDED");
      }
      const base = Date.now();
      await tx.bigieTranscriptEntry.createMany({
        data: patch.transcript.map((entry, index) => ({
          taskId: task.id,
          step: entry.step,
          speaker: entry.speaker,
          body: entry.body,
          optionKey: entry.optionKey ?? null,
          createdAt: new Date(base + index)
        }))
      });
    }

    const updated = await tx.bigieTask.findFirstOrThrow({
      where: { id: task.id, customerId },
      include: taskInclude
    });
    return presentBigieTask(updated, true);
  });
}

function agreedArrangement(
  task: {
    pickupArrangement: string | null;
    deliveryArrangement: string | null;
    locationCountry: string | null;
    destinationCountry: string | null;
  },
  end: "pickup" | "delivery"
): string {
  const current = end === "pickup" ? task.pickupArrangement : task.deliveryArrangement;
  if (current === "HOME" || current === "MEETING_POINT") return current;
  const origin = task.locationCountry?.trim().toUpperCase() ?? "";
  const destination = task.destinationCountry?.trim().toUpperCase() ?? "";
  if (origin && destination && origin !== destination) return "MEETING_POINT";
  return "HOME";
}

export async function confirmBigieTask(customerId: string, taskId: string) {
  return prisma.$transaction(async (tx) => {
    const task = await tx.bigieTask.findFirst({ where: { id: taskId, customerId } });
    if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
    if (task.status === "OPEN_FOR_OFFERS") {
      const current = await tx.bigieTask.findFirstOrThrow({
        where: { id: task.id, customerId },
        include: taskInclude
      });
      return { task: presentBigieTask(current, true), secrets: null };
    }
    if (task.status !== "DRAFT") {
      throw new AppError("This request can no longer be confirmed.", 409, "INVALID_STATUS_TRANSITION");
    }
    if (task.requestKind === "BUY_AND_DELIVER") {
      const { assertBuyAndDeliverIntakeOpen } = await import("./commercial-activation.service.js");
      await assertBuyAndDeliverIntakeOpen();
    }

    const verdict = validateBigieConfirm({
      category: task.category,
      otherKind: task.otherKind,
      description: task.description,
      publicDescription: task.publicDescription,
      instructions: task.instructions,
      privateInstructions: task.privateInstructions,
      contactShareConsent: task.contactShareConsent,
      contactNumber: task.contactShareConsent === true ? task.contactNumber : null,
      preferredTime: task.preferredTime,
      handoff: task.handoff,
      location: placeFrom(task, "location"),
      destination: placeFrom(task, "destination"),
      itemCategory: task.itemCategory,
      parcelSize: task.parcelSize,
      sizeDeclared: task.sizeDeclared === true ? true : undefined,
      weightBand: task.weightBand,
      handlingNotes: task.handlingNotes,
      preferredMethod: task.preferredMethod,
      recommendTransport: task.recommendTransport,
      customerOfferCents: task.customerOfferCents ?? undefined,
      requestKind: task.requestKind,
      pickupArrangement: task.pickupArrangement,
      deliveryArrangement: task.deliveryArrangement
    });
    if (!verdict.ok && (verdict.code === "BIGIE_NOT_ALLOWED" || verdict.code === "BIGIE_DELIVERY_ONLY")) {
      throw new AppError(verdict.message, 400, verdict.code);
    }
    const scope = classifyStoredBigieTask(task);
    if (!scope.ok) throw new AppError(scope.message, 400, scope.code);
    if (!verdict.ok) throw new AppError(verdict.message, 400, verdict.code);
    if (parseNewDeliveryFeeCents(task.customerOfferCents, configuredMinDeliveryFeeCents()) == null) {
      throw new AppError(
        `Enter a delivery fee of at least $${(configuredMinDeliveryFeeCents() / 100).toFixed(2)}.`,
        400,
        "INVALID_AMOUNT"
      );
    }
    if (scope.scope === "INTERNATIONAL") {
      if (task.crossBorderAcknowledged !== true) {
        throw new AppError(
          "Confirm the contents, restricted goods, baggage limits, and that customs charges are the sender's responsibility.",
          400,
          "CROSS_BORDER_ACKNOWLEDGEMENT_REQUIRED"
        );
      }
      if (task.declaredValueCents == null) throw new AppError("Enter the declared value in US dollars.", 400, "DECLARED_VALUE_REQUIRED");
      if (await declarationMissingForPaidDelivery(task)) assertDeclarationComplete(task);
      // While paid checkout is off, older apps may still save unpaid demand with the earlier minimum.
      if (task.declaredCurrency && (!task.declaredItemQuantity || !task.approxWeightGrams)) {
        throw new AppError("Enter the quantity and approximate weight.", 400, "DECLARATION_INCOMPLETE");
      }
      if (!task.weightBand || task.sizeDeclared !== true) throw new AppError("Enter the weight and carrying size.", 400, "SIZE_REQUIRED");
      if (!task.description?.trim()) throw new AppError("Describe the parcel contents.", 400, "CONTENTS_REQUIRED");
      await assertZimbabweLinkedInternational(task.locationCountry ?? "", task.destinationCountry ?? "");
    } else {
      await assertLocalDeliveryAvailable(scope.country, tx);
    }

    const awaitingAvailability =
      scope.scope === "INTERNATIONAL" &&
      !(await internationalFulfilmentOpen(customerId, task.locationCountry ?? "", task.destinationCountry ?? "", tx));

    if (task.contactShareConsent === true && !parseBigieContactNumber(task.contactNumber)) {
      throw new AppError("Enter one phone number to share.", 400, "VALIDATION_ERROR");
    }

    if (task.timingMode === "SCHEDULED") {
      const window = scheduleFields({
        timingMode: task.timingMode,
        scheduledStart: task.scheduledStart,
        scheduledEnd: task.scheduledEnd
      });
      if ("error" in window) throw new AppError(window.error, 400, "SCHEDULE_INVALID");
    }

    const location = placeFrom(task, "location");
    const destination = placeFrom(task, "destination");
    const serviceability = classifyServiceability(location, destination);
    const pickupCity = serviceability === "MANUAL" ? zimbabweCityFallback(location) : null;
    const dropCity = serviceability === "MANUAL" ? zimbabweCityFallback(destination) : null;
    let unmatched = awaitingAvailability;
    if (serviceability !== "MANUAL" && !awaitingAvailability) {
      const coverage = await fulfillmentBlock(
        {
          deliveryLabel: [location?.label, location?.city, destination?.label, destination?.city].filter(Boolean).join(", "),
          latitude: location?.lat,
          longitude: location?.lng,
          destinationLatitude: destination?.lat,
          destinationLongitude: destination?.lng,
          excludeUserId: customerId,
          pool: "bigie",
          pickupDiscovery: true
        },
        tx
      );
      if (coverage === NO_BIGIE_AVAILABLE_COPY) {
        unmatched = true;
      } else if (coverage) {
        throw new AppError(coverage, 409, "LOCATION_CONFIRM_REQUIRED");
      }
    }
    const pins = issueBigiePins(task.id);

    const existingEntries = await tx.bigieTranscriptEntry.count({ where: { taskId: task.id } });
    if (existingEntries + 1 > bigieMaxTranscriptEntries()) {
      throw new AppError("This request already has the maximum number of messages.", 409, "TRANSCRIPT_CAP_EXCEEDED");
    }

    const opened = await tx.bigieTask.updateMany({
      where: { id: task.id, customerId, status: "DRAFT" },
      data: {
        status: "OPEN_FOR_OFFERS",
        confirmedAt: new Date(),
        deliveryScope: scope.scope,
        ...(pickupCity ? { locationCity: pickupCity } : {}),
        ...(dropCity ? { destinationCity: dropCity } : {}),
        deliveryReach:
          scope.scope === "INTERNATIONAL"
            ? "INTERNATIONAL"
            : classifyDeliveryReach(pickupCity ?? task.locationCity, dropCity ?? task.destinationCity),
        awaitingAvailability,
        serviceability: serviceability === "MANUAL" ? "MANUAL" : "COORDINATE",
        pickupPin: pins.pickupHash,
        deliveryPin: pins.deliveryHash,
        pickupArrangement: agreedArrangement(task, "pickup"),
        deliveryArrangement: agreedArrangement(task, "delivery"),
        goodsMovement: bigieLooksLikeGoodsMovement({
          category: task.category,
          itemCategory: task.itemCategory,
          parcelSize: task.parcelSize,
          handoff: task.handoff,
          destinationLabel: task.destinationLabel,
          destinationLine: task.destinationLine
        }),
        ...(task.contactShareConsent === true ? {} : { contactNumber: null })
      }
    });
    if (opened.count !== 1) {
      const current = await tx.bigieTask.findFirst({
        where: { id: task.id, customerId },
        include: taskInclude
      });
      if (current?.status === "OPEN_FOR_OFFERS") return { task: presentBigieTask(current, true), secrets: null };
      throw new AppError("This request can no longer be confirmed.", 409, "INVALID_STATUS_TRANSITION");
    }

    await tx.bigieTranscriptEntry.create({
      data: {
        taskId: task.id,
        step: "summary",
        speaker: "SCRIPT",
        body: unmatched
          ? "Your request is saved. DUTS will help find a delivery option. You will not be charged until a delivery arrangement and final price are confirmed."
          : BIGIE_CONFIRMED_COPY,
        optionKey: "confirm"
      }
    });

    const updated = await tx.bigieTask.findFirstOrThrow({
      where: { id: task.id, customerId },
      include: taskInclude
    });
    if (!unmatched) {
      const { enqueueEligibleDeliveryRequest } = await import("./bigie-request-notify.js");
      await enqueueEligibleDeliveryRequest(tx, updated);
    }
    return {
      task: presentBigieTask(updated, true),
      secrets: unmatched ? null : { pickupPin: pins.pickupPin, deliveryPin: pins.deliveryPin },
      unmatched
    };
  }).then(async (result) => {
    if (result.unmatched) {
      const { ensureUnmatchedOpsCase } = await import("./delivery-ops.service.js");
      await ensureUnmatchedOpsCase(result.task.id);
    }
    return { task: result.task, secrets: result.secrets };
  });
}

type SupportReviewSummary = { id: string; reason: string; status: "OPEN" | "RESOLVED" };

async function supportReviewSummaries(db: Prisma.TransactionClient | typeof prisma, taskIds: string[]) {
  const summaries = new Map<string, SupportReviewSummary[]>();
  if (!taskIds.length) return summaries;
  const rows = await db.bigieSupportReview.findMany({
    where: { taskId: { in: taskIds } },
    select: { id: true, taskId: true, reason: true, status: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  });
  for (const row of rows) {
    const list = summaries.get(row.taskId) ?? [];
    list.push({ id: row.id, reason: row.reason, status: row.status });
    summaries.set(row.taskId, list);
  }
  return summaries;
}

function withSupportReviews<T extends { id: string }>(
  task: T,
  reviews: SupportReviewSummary[] | undefined,
  extra?: Record<string, unknown>
) {
  return {
    ...task,
    ...(reviews?.length ? { supportReviews: reviews } : {}),
    ...(extra ?? {})
  };
}

export async function listOwnBigieTasks(customerId: string) {
  const tasks = await prisma.bigieTask.findMany({
    where: { customerId },
    include: listInclude,
    orderBy: { updatedAt: "desc" }
  });
  const reviews = await supportReviewSummaries(
    prisma,
    tasks.map((task) => task.id)
  );
  const customs = await openCustomsByTask(
    prisma,
    tasks.filter((task) => task.deliveryScope === "INTERNATIONAL").map((task) => task.id)
  );
  const presented = [];
  for (const task of tasks) {
    if (task.awaitingAvailability) await releaseAwaitingInternationalTask(task.id);
    const current = task.awaitingAvailability
      ? ((await prisma.bigieTask.findFirst({ where: { id: task.id }, include: listInclude })) ?? task)
      : task;
    const custody = await loadCustodySummary(prisma, current);
    presented.push(
      withSupportReviews(presentBigieTask(current, false), reviews.get(current.id), {
        ...(customs.has(current.id) ? { customsAssistance: customs.get(current.id) } : {}),
        packageCustody: custody.packageCustody,
        packageCustodyNote: custody.packageCustodyNote,
        handoverConfirmationMethod: custody.handoverConfirmationMethod,
        goodsMovement: current.goodsMovement,
        acceptedVehicleId: current.acceptedVehicleId,
        acceptedVehicleNote: current.acceptedVehicleNote
      })
    );
  }
  return presented;
}

export async function getOwnBigieTask(customerId: string, taskId: string) {
  await releaseAwaitingInternationalTask(taskId);
  const task = await ownTask(customerId, taskId);
  const reviews = await supportReviewSummaries(prisma, [task.id]);
  const custody = await loadCustodySummary(prisma, task);
  return withSupportReviews(presentBigieTask(task, true), reviews.get(task.id), {
    packageCustody: custody.packageCustody,
    packageCustodyNote: custody.packageCustodyNote,
    handoverConfirmationMethod: custody.handoverConfirmationMethod,
    goodsMovement: task.goodsMovement,
    acceptedVehicleId: task.acceptedVehicleId,
    acceptedVehicleNote: task.acceptedVehicleNote,
    custodyEvents: custody.events,
    internationalPayment: await describeInternationalPayment(task.id),
    localPayment: task.deliveryScope === "INTERNATIONAL" ? null : await describeLocalPayment(customerId, task.id)
  });
}

export async function presentOwnedBigieTask(customerId: string, taskId: string, db: Prisma.TransactionClient | typeof prisma = prisma) {
  const task = await db.bigieTask.findFirst({
    where: { id: taskId, customerId },
    include: taskInclude
  });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const reviews = await supportReviewSummaries(db, [task.id]);
  const custody = await loadCustodySummary(db, task);
  return withSupportReviews(presentBigieTask(task, true), reviews.get(task.id), {
    packageCustody: custody.packageCustody,
    packageCustodyNote: custody.packageCustodyNote,
    handoverConfirmationMethod: custody.handoverConfirmationMethod,
    goodsMovement: task.goodsMovement,
    acceptedVehicleId: task.acceptedVehicleId,
    acceptedVehicleNote: task.acceptedVehicleNote,
    custodyEvents: custody.events
  });
}
