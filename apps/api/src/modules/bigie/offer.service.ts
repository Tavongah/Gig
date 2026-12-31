import { Prisma, type BigieOffer, type BigieTask, type BigieTransportMethod } from "@prisma/client";
import {
  BIGIE_LEGACY_PRICE_COPY,
  BIGIE_OFFER_CHANGED_COPY,
  BIGIE_OFFER_CURRENCY,
  bigieContainsContact,
  bigieLooksLikeGoodsMovement,
  bigiePackageCustodyNote,
  bigiePublicTextOrNull,
  bigieSuitableTransportMethods,
  firstBigieRefusal,
  firstBigiePlaceRefusal,
  isProductRequestKind,
  isBigieTransportMethod,
  normalizeBigieOfferCurrency,
  parseBigieContactNumber,
  parseBigieOfferCents,
  type BigieOfferAcceptInput,
  type BigieOfferCreateInput,
  type BigiePlaceInput
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { helperCanSeeNewTask, helperFulfillmentBlock, loadHelperForNewOffers, NO_BIGIE_AVAILABLE_COPY } from "./coverage.service.js";
import { boardCountryFor, localTaskMatchesBoard } from "../country/country.service.js";
import { AppError } from "../../lib/errors.js";
import { bigieTaskPlace, presentOwnedBigieTask } from "./bigie.service.js";
import { requireApprovedHelper, requireHelperHistoricalRead } from "./helper.service.js";
import { operationalMethods, assertVehicleEligibleForOffer, isPersonalTransportMethod } from "./eligibility.service.js";
import { capacityMismatch, remainingCapacity, reservedGrams, routeMismatch } from "./route-match.js";
import { reserveAcceptedRoute } from "./trip.service.js";
import { loadCustodySummary } from "./custody.service.js";
import { walkingUnsuitable } from "./serviceability.js";
import {
  declaredContents,
  helperCities,
  helperCityMatches,
  openCustomsByTask,
  presentCustomsDeclaration,
  presentLocationConfirmation
} from "./delivery-assist.js";

/**
 * One row per helper per task. A still-PROPOSED offer on an OPEN task can be revised.
 * The same amount, kind, and transport does not advance revision and does not write another audit.
 * Lock the task row, then the offer row. Accept uses that same order.
 * Any status other than PROPOSED returns 409 OFFER_EXISTS.
 * Rate limit: BIGIE_RATE_OFFER_SUBMIT, default 60 posts per user per hour, including revisions.
 */

type Cursor = { createdAt: Date; id: string };

type OfferSnapshot = Pick<
  BigieOffer,
  | "id"
  | "taskId"
  | "amountCents"
  | "currency"
  | "status"
  | "createdAt"
  | "updatedAt"
  | "transportMethod"
  | "kind"
  | "revision"
  | "selectedVehicleId"
  | "acceptedPickupArrangement"
  | "acceptedDeliveryArrangement"
>;

function isUniqueConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function prohibited(task: BigieTask): boolean {
  return (
    firstBigieRefusal([
      task.category,
      task.otherKind,
      task.description,
      task.publicDescription,
      task.instructions,
      task.privateInstructions,
      task.contactNumber,
      task.preferredTime
    ], { allowProductRequest: isProductRequestKind(task.requestKind) }) != null ||
    firstBigiePlaceRefusal([
      task.locationLabel,
      task.locationArea,
      task.locationLine,
      task.locationCity,
      task.locationRegion,
      task.destinationLabel,
      task.destinationArea,
      task.destinationLine,
      task.destinationCity,
      task.destinationRegion
    ]) != null
  );
}

function ageSeconds(createdAt: Date): number {
  return Math.max(0, Math.floor((Date.now() - createdAt.getTime()) / 1000));
}

function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ t: createdAt.toISOString(), i: id }), "utf8").toString("base64url");
}

function parseCursor(value: unknown): Cursor | null {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > 200) {
    throw new AppError("That page cursor is not valid.", 400, "VALIDATION_ERROR");
  }
  try {
    const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as { t?: unknown; i?: unknown };
    if (typeof parsed.t !== "string" || typeof parsed.i !== "string" || !/^[0-9a-f-]{36}$/i.test(parsed.i)) {
      throw new Error("bad");
    }
    const createdAt = new Date(parsed.t);
    if (Number.isNaN(createdAt.getTime())) throw new Error("bad");
    return { createdAt, id: parsed.i };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError("That page cursor is not valid.", 400, "VALIDATION_ERROR");
  }
}

function parseLimit(value: unknown): number {
  if (value == null || value === "") return 20;
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== "string" || !/^[1-9]\d{0,2}$/.test(raw)) {
    throw new AppError("Limit must be a whole number from 1 to 50.", 400, "VALIDATION_ERROR");
  }
  const limit = Number(raw);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    throw new AppError("Limit must be a whole number from 1 to 50.", 400, "VALIDATION_ERROR");
  }
  return limit;
}

function presentOffer(offer: OfferSnapshot) {
  return {
    id: offer.id,
    taskId: offer.taskId,
    amountCents: offer.amountCents,
    currency: offer.currency,
    status: offer.status,
    transportMethod: offer.transportMethod,
    selectedVehicleId: offer.selectedVehicleId,
    kind: offer.kind,
    revision: offer.revision,
    acceptedPickupArrangement: offer.acceptedPickupArrangement,
    acceptedDeliveryArrangement: offer.acceptedDeliveryArrangement,
    submittedAt: offer.createdAt.toISOString(),
    updatedAt: offer.updatedAt.toISOString()
  };
}

function transportFitInput(task: BigieTask) {
  return {
    parcelSize: task.parcelSize,
    sizeDeclared: task.sizeDeclared === true,
    weightBand: task.weightBand,
    itemCategory: task.itemCategory
  };
}

function taskHasTransportSelection(task: BigieTask): boolean {
  if (task.recommendTransport === true && !task.preferredMethod) return true;
  if (task.preferredMethod && task.recommendTransport === false) return true;
  return false;
}

function suitableMethods(task: BigieTask): BigieTransportMethod[] {
  if (!taskHasTransportSelection(task)) return [];
  const suitable = bigieSuitableTransportMethods(transportFitInput(task));
  if (task.recommendTransport === true) return suitable;
  if (task.preferredMethod && suitable.includes(task.preferredMethod)) return [task.preferredMethod];
  return [];
}

function methodsForHelper(task: BigieTask, approved: BigieTransportMethod[]): BigieTransportMethod[] {
  const suitable = new Set(suitableMethods(task));
  return approved.filter((method) => suitable.has(method));
}

type ProviderPhase = "open" | "active" | "awaiting" | "completed" | "cancelled";

function providerPhase(task: BigieTask, helperId: string): ProviderPhase | "hidden" {
  if (prohibited(task) || task.customerId === helperId || task.status === "DRAFT") return "hidden";
  if (task.status === "OPEN_FOR_OFFERS") return "open";
  if (task.acceptedHelperId !== helperId) return "hidden";
  if (task.status === "OFFER_ACCEPTED" || task.status === "IN_PROGRESS") return "active";
  if (task.status === "AWAITING_CUSTOMER_CONFIRMATION") return "awaiting";
  if (task.status === "COMPLETED") return "completed";
  if (task.status === "CANCELLED") return "cancelled";
  return "hidden";
}

function providerPrivateNote(task: BigieTask): string | null {
  const source = task.privateInstructions != null ? task.privateInstructions : task.instructions;
  const text = source?.trim() ?? "";
  if (!text || bigieContainsContact(text)) return null;
  return text;
}

function providerContact(task: BigieTask): string | null {
  if (task.contactShareConsent !== true) return null;
  return parseBigieContactNumber(task.contactNumber);
}

function presentOpen(task: BigieTask, myOffer: OfferSnapshot | null, eligibleTransportMethods: BigieTransportMethod[] = []) {
  return {
    id: task.id,
    availability: "open" as const,
    disclosure: "redacted" as const,
    category: task.category,
    otherKind: task.otherKind,
    description: bigiePublicTextOrNull(task.publicDescription),
    publicDescription: bigiePublicTextOrNull(task.publicDescription),
    area: bigiePublicTextOrNull(task.locationArea),
    city: bigiePublicTextOrNull(task.locationCity),
    destinationArea: bigiePublicTextOrNull(task.destinationArea),
    destinationCity: bigiePublicTextOrNull(task.destinationCity),
    preferredTime: bigiePublicTextOrNull(task.preferredTime),
    instructions: null,
    privateInstructions: null,
    contactNumber: null,
    ageSeconds: ageSeconds(task.createdAt),
    preferredMethod: task.preferredMethod,
    recommendTransport: task.recommendTransport,
    parcelSize: task.parcelSize,
    weightBand: task.weightBand,
    itemCategory: task.itemCategory,
    eligibleTransportMethods,
    customerOfferCents: task.customerOfferCents,
    deliveryScope: task.deliveryScope,
    paymentCurrency: task.paymentCurrency,
    earningsCurrency: task.earningsCurrency,
    currency: task.paymentCurrency ?? BIGIE_OFFER_CURRENCY,
    serviceability: task.serviceability,
    deliveryReach: task.deliveryReach,
    timingMode: task.timingMode,
    scheduledStart: task.scheduledStart?.toISOString() ?? null,
    scheduledEnd: task.scheduledEnd?.toISOString() ?? null,
    parcelQuantity: task.parcelQuantity,
    fragile: task.fragile,
    requestKind: task.requestKind,
    requestLabel:
      task.requestKind === "PRODUCT_COLLECTION"
        ? "Product collection"
        : task.requestKind === "CUSTOM_PRODUCT_REQUEST"
          ? "Custom product request"
          : task.requestKind === "BUY_AND_DELIVER"
            ? "Buy and deliver"
            : "Send and deliver",
    pickupArrangement: task.pickupArrangement,
    deliveryArrangement: task.deliveryArrangement,
    hasCollectionNote: Boolean(task.privateInstructions?.trim()),
    ...(task.deliveryScope === "INTERNATIONAL"
      ? { customsDeclaration: presentCustomsDeclaration(task, declaredContents(task)) }
      : {}),
    myOffer: myOffer ? presentOffer(myOffer) : null
  };
}

function placeOrNull(place: (Omit<BigiePlaceInput, "country"> & { country: string | null }) | null) {
  if (!place) return null;
  return {
    label: place.label,
    area: place.area ?? null,
    line: place.line ?? null,
    city: place.city ?? null,
    region: place.region ?? null,
    country: place.country ?? null,
    lat: place.lat ?? null,
    lng: place.lng ?? null
  };
}

const HELPER_ASSIGNED_STATUSES = new Set<BigieTask["status"]>([
  "OFFER_ACCEPTED",
  "IN_PROGRESS",
  "AWAITING_CUSTOMER_CONFIRMATION",
  "COMPLETED",
  "CANCELLED"
]);

type HelperSupportSummary = { id: string; reason: string; status: "OPEN" | "RESOLVED" };

function presentKnown(
  task: BigieTask,
  phase: Exclude<ProviderPhase, "open">,
  supportReviews?: HelperSupportSummary[],
  custody?: Awaited<ReturnType<typeof loadCustodySummary>>
) {
  const showAddress = phase === "active" || phase === "awaiting";
  return {
    id: task.id,
    status: task.status,
    availability: phase === "cancelled" ? ("cancelled" as const) : ("accepted" as const),
    disclosure: phase === "completed" || phase === "cancelled" ? ("closed" as const) : ("fulfillment" as const),
    category: task.category,
    otherKind: task.otherKind,
    description: bigiePublicTextOrNull(task.publicDescription),
    publicDescription: bigiePublicTextOrNull(task.publicDescription),
    area: bigiePublicTextOrNull(task.locationArea),
    city: bigiePublicTextOrNull(task.locationCity),
    destinationArea: bigiePublicTextOrNull(task.destinationArea),
    destinationCity: bigiePublicTextOrNull(task.destinationCity),
    preferredTime: bigiePublicTextOrNull(task.preferredTime),
    instructions: null,
    privateInstructions: showAddress ? providerPrivateNote(task) : null,
    contactNumber: phase === "active" ? providerContact(task) : null,
    ageSeconds: ageSeconds(task.createdAt),
    confirmedPriceCents: task.confirmedPriceCents,
    acceptedTransportMethod: task.acceptedTransportMethod,
    deliveryScope: task.deliveryScope,
    paymentCurrency: task.paymentCurrency,
    earningsCurrency: task.earningsCurrency,
    currency: task.paymentCurrency ?? BIGIE_OFFER_CURRENCY,
    ...(showAddress
      ? {
          location: placeOrNull(bigieTaskPlace(task, "location")),
          destination: placeOrNull(bigieTaskPlace(task, "destination"))
        }
      : {}),
    startedAt: task.startedAt?.toISOString() ?? null,
    helperFinishedAt: task.helperFinishedAt?.toISOString() ?? null,
    customerConfirmedAt: task.customerConfirmedAt?.toISOString() ?? null,
    cancelledAt: task.cancelledAt?.toISOString() ?? null,
    packageCustody: custody?.packageCustody ?? "UNKNOWN",
    packageCustodyNote:
      custody?.packageCustodyNote ??
      bigiePackageCustodyNote(
        bigieLooksLikeGoodsMovement({
          category: task.category,
          itemCategory: task.itemCategory,
          parcelSize: task.parcelSize,
          handoff: task.handoff,
          destinationLabel: task.destinationLabel,
          destinationLine: task.destinationLine
        })
      ),
    handoverConfirmationMethod: custody?.handoverConfirmationMethod,
    acceptedVehicleId: task.acceptedVehicleId,
    acceptedVehicleNote: task.acceptedVehicleNote,
    serviceability: task.serviceability,
    timingMode: task.timingMode,
    scheduledStart: task.scheduledStart?.toISOString() ?? null,
    scheduledEnd: task.scheduledEnd?.toISOString() ?? null,
    parcelQuantity: task.parcelQuantity,
    fragile: task.fragile,
    pickupConfirmation: task.pickupPin ? (task.pickupConfirmedAt ? "confirmed" : "required") : "not_required",
    deliveryConfirmation: task.deliveryPin ? (task.deliveryConfirmedAt ? "confirmed" : "required") : "not_required",
    custodyEvents: custody?.events,
    ...(showAddress && task.deliveryScope === "INTERNATIONAL"
      ? { customsDeclaration: presentCustomsDeclaration(task, declaredContents(task)) }
      : {}),
    ...(task.status === "OFFER_ACCEPTED" ? { locationConfirmation: presentLocationConfirmation(task) } : {}),
    ...(supportReviews?.length ? { supportReviews } : {})
  };
}

export function presentAcceptedHelperTask(
  task: BigieTask,
  supportReviews?: HelperSupportSummary[],
  custody?: Awaited<ReturnType<typeof loadCustodySummary>>
) {
  const phase = providerPhase(task, task.acceptedHelperId ?? "");
  if (phase === "hidden" || phase === "open") return presentUnavailable(task.id);
  return presentKnown(task, phase, supportReviews, custody);
}

async function helperSupportSummaries(taskIds: string[]) {
  const summaries = new Map<string, HelperSupportSummary[]>();
  if (!taskIds.length) return summaries;
  const rows = await prisma.bigieSupportReview.findMany({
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

function presentUnavailable(taskId: string) {
  return {
    id: taskId,
    availability: "unavailable" as const,
    disclosure: "unavailable" as const,
    message: "This request is no longer available."
  };
}

function jobForHelper(task: BigieTask, helperId: string, myOffer: OfferSnapshot | null) {
  const phase = providerPhase(task, helperId);
  if (phase === "hidden") return presentUnavailable(task.id);
  if (phase === "open") return presentOpen(task, myOffer);
  return presentKnown(task, phase);
}

function openWhere(
  helperId: string,
  cursor: Cursor | null,
  board: string,
  serviceability: "board" | "manual" | "route" = "board",
  internationalRoute?: { origin: string; destination: string },
  cities: string[] = []
): Prisma.BigieTaskWhereInput {
  const localBoard = [
    { locationCountry: board },
    { OR: [{ deliveryScope: null }, { deliveryScope: "LOCAL" }] },
    { OR: [{ destinationCountry: null }, { destinationCountry: board }] }
  ];
  return {
    AND: [
      { status: "OPEN_FOR_OFFERS" },
      { customerOfferCents: { not: null } },
      { customerId: { not: helperId } },
      ...(internationalRoute
        ? [{
            OR: [
              { AND: localBoard },
              {
                deliveryScope: "INTERNATIONAL",
                locationCountry: internationalRoute.origin,
                destinationCountry: internationalRoute.destination
              }
            ]
          }]
        : [{
            OR: [
              { AND: localBoard },
              { deliveryScope: "INTERNATIONAL" }
            ]
          }]),
      serviceability === "manual"
        ? { serviceability: "MANUAL" }
        : serviceability === "route"
          ? { OR: [{ serviceability: null }, { serviceability: "MANUAL" }, { serviceability: "COORDINATE" }] }
          : {
            OR: [
              { serviceability: null },
              { serviceability: "COORDINATE" },
              {
                serviceability: "MANUAL",
                requestKind: { in: ["PRODUCT_COLLECTION", "CUSTOM_PRODUCT_REQUEST", "BUY_AND_DELIVER"] }
              },
              ...cities.map((city) => ({
                serviceability: "MANUAL",
                locationCity: { contains: city, mode: "insensitive" as const }
              }))
            ]
          },
      ...(cursor
        ? [
            {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }
              ]
            }
          ]
        : [])
    ]
  };
}

async function offersFor(helperId: string, taskIds: string[]) {
  if (taskIds.length === 0) return new Map<string, OfferSnapshot>();
  const rows = await prisma.bigieOffer.findMany({
    where: { helperId, taskId: { in: taskIds } },
    select: {
      id: true,
      taskId: true,
      amountCents: true,
      currency: true,
      status: true,
      transportMethod: true,
      kind: true,
      revision: true,
      selectedVehicleId: true,
      acceptedPickupArrangement: true,
      acceptedDeliveryArrangement: true,
      createdAt: true,
      updatedAt: true
    }
  });
  return new Map(rows.map((row) => [row.taskId, row]));
}

function currencyOrThrow(value: unknown) {
  const currency = normalizeBigieOfferCurrency(value);
  if (currency) return currency;
  if (typeof value === "string" && /^[A-Za-z]{3}$/.test(value.trim())) return value.trim().toLowerCase();
  throw new AppError("Enter a supported offer currency.", 400, "UNSUPPORTED_CURRENCY");
}

function assertOfferCurrencyForTask(task: { deliveryScope?: string | null; locationCountry?: string | null; destinationCountry?: string | null }, currency: string) {
  const international =
    task.deliveryScope === "INTERNATIONAL" ||
    Boolean(task.locationCountry && task.destinationCountry && task.locationCountry !== task.destinationCountry);
  if (!international && currency !== "usd") {
    throw new AppError("Only USD offers are accepted.", 400, "UNSUPPORTED_CURRENCY");
  }
}

function centsOrThrow(value: unknown) {
  const amountCents = parseBigieOfferCents(value);
  if (amountCents == null) throw new AppError("Enter a whole price in cents.", 400, "INVALID_AMOUNT");
  return amountCents;
}

async function newOfferCentsOrThrow(value: unknown) {
  const { configuredMinDeliveryFeeCents, parseConfiguredNewDeliveryFeeCents } = await import("./min-delivery-fee.js");
  const amountCents = parseConfiguredNewDeliveryFeeCents(value);
  if (amountCents == null) {
    throw new AppError(
      `Enter a delivery fee of at least $${(configuredMinDeliveryFeeCents() / 100).toFixed(2)}.`,
      400,
      "INVALID_AMOUNT"
    );
  }
  return amountCents;
}

async function writeOfferAudit(
  tx: Prisma.TransactionClient,
  input: { actorId: string;       action: string;
      offerId: string;
      taskId: string;
      amountCents: number;
      currency: string;
      status: string;
      revision?: number;
      kind?: string | null;
      transportMethod?: string | null;
    }
) {
  await tx.auditLog.create({
    data: {
      actorId: input.actorId,
      action: input.action,
      entity: "BigieOffer",
      entityId: input.offerId,
      metadata: {
        taskId: input.taskId,
        offerId: input.offerId,
        amountCents: input.amountCents,
        currency: input.currency,
        status: input.status,
        revision: input.revision ?? null,
        kind: input.kind ?? null,
        transportMethod: input.transportMethod ?? null
      }
    }
  });
}

export async function listHelperJobs(userId: string, query: { limit?: unknown; cursor?: unknown; coverage?: unknown; tripId?: unknown }) {
  await requireApprovedHelper(userId);
  const tripId = typeof query.tripId === "string" ? query.tripId.trim() : "";
  if (tripId) return listAlongRoute(userId, tripId, query);
  const board = await boardCountryFor(userId);
  if (!board) return { jobs: [], nextCursor: null };
  const manual = query.coverage === "manual";
  const approved = await operationalMethods(userId);
  const helper = await loadHelperForNewOffers(userId);
  const cities = manual ? [] : await helperCities(userId);
  const limit = parseLimit(query.limit);
  const cursor = parseCursor(query.cursor);
  const jobs: BigieTask[] = [];
  let scan = cursor;
  let hasMore = false;

  for (let hop = 0; hop < 6 && jobs.length < limit; hop += 1) {
    const batch = await prisma.bigieTask.findMany({
      where: openWhere(userId, scan, board, manual ? "manual" : "board", undefined, cities),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1
    });
    if (batch.length === 0) break;
    const { demonstrationTaskIds } = await import("../safety/reviewer.service.js");
    const demonstrations = await demonstrationTaskIds(batch.map((task) => task.id));
    for (const task of batch) {
      scan = { createdAt: task.createdAt, id: task.id };
      if (demonstrations.has(task.id)) continue;
      const international =
        task.deliveryScope === "INTERNATIONAL" ||
        Boolean(task.locationCountry && task.destinationCountry && task.locationCountry !== task.destinationCountry);
      if (international) {
        const origin = task.locationCountry ?? "";
        const destination = task.destinationCountry ?? "";
        if (!origin || !destination || origin === destination) continue;
        try {
          const { assertApprovedInternationalCorridor } = await import("../country/country.service.js");
          await assertApprovedInternationalCorridor(origin, destination);
          if (task.awaitingAvailability) {
            const { releaseAwaitingInternationalTask } = await import("./bigie.service.js");
            if (!(await releaseAwaitingInternationalTask(task.id))) continue;
            task.awaitingAvailability = false;
          }
          const { internationalMatchingOpenForCustomer } = await import("./international-checkout.service.js");
          if (!(await internationalMatchingOpenForCustomer(task.customerId))) continue;
        } catch {
          continue;
        }
        const { internationalBoardReady } = await import("./identity.service.js");
        if (!(await internationalBoardReady(userId, origin, destination))) continue;
      } else if (!localTaskMatchesBoard(task, board)) continue;
      if (prohibited(task) || task.customerOfferCents == null || methodsForHelper(task, approved).length === 0) continue;
      const listedWithoutCoordinates =
        task.requestKind === "PRODUCT_COLLECTION" ||
        task.requestKind === "CUSTOM_PRODUCT_REQUEST" ||
        task.requestKind === "BUY_AND_DELIVER";
      const sameCityMatch =
        !international && task.serviceability === "MANUAL" && helper?.free === true && helperCityMatches(cities, task);
      if (!manual && !listedWithoutCoordinates && !sameCityMatch && (!helper || !helperCanSeeNewTask(helper, task))) continue;
      if (jobs.length === limit) {
        hasMore = true;
        break;
      }
      jobs.push(task);
    }
    if (hasMore || batch.length < limit + 1) break;
    if (jobs.length >= limit) {
      hasMore = true;
      break;
    }
  }

  const mine = await offersFor(userId, jobs.map((job) => job.id));
  const last = jobs[jobs.length - 1];
  const { withMarketplaceJobs } = await import("../commerce/marketplace-delivery.service.js");
  return {
    jobs: await withMarketplaceJobs(jobs.map((job) => presentOpen(job, mine.get(job.id) ?? null, methodsForHelper(job, approved)))),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null
  };
}

async function listAlongRoute(userId: string, tripId: string, query: { limit?: unknown; cursor?: unknown }) {
  if (!/^[0-9a-f-]{36}$/i.test(tripId)) throw new AppError("Trip not found.", 404, "NOT_FOUND");
  const board = await boardCountryFor(userId);
  if (!board) return { jobs: [], nextCursor: null, matching: "along-my-way" as const };
  const trip = await prisma.bigiePublishedTrip.findUnique({
    where: { id: tripId },
    include: { stops: true, bookings: { select: { status: true, reservedWeightGrams: true, reservedParcels: true } } }
  });
  if (!trip || trip.travellerId !== userId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
  const approved = await operationalMethods(userId);
  const journeyMethod = isBigieTransportMethod(trip.transportMethod) ? trip.transportMethod : null;
  const vehicleReady =
    journeyMethod != null &&
    (isPersonalTransportMethod(journeyMethod) ||
      Boolean(
        await prisma.bigieTransportVehicle.findFirst({
          where: { userId, method: journeyMethod, status: "APPROVED" },
          select: { id: true }
        })
      ));
  const limit = parseLimit(query.limit);
  const cursor = parseCursor(query.cursor);
  const jobs: BigieTask[] = [];
  let scan = cursor;
  let hasMore = false;
  for (let hop = 0; hop < 6 && jobs.length < limit; hop += 1) {
    const batch = await prisma.bigieTask.findMany({
      where: openWhere(userId, scan, board, "route", {
        origin: trip.originCountryCode,
        destination: trip.destinationCountryCode
      }),
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: limit + 1
    });
    if (batch.length === 0) break;
    const { demonstrationTaskIds } = await import("../safety/reviewer.service.js");
    const demonstrations = await demonstrationTaskIds(batch.map((task) => task.id));
    for (const task of batch) {
      scan = { createdAt: task.createdAt, id: task.id };
      if (demonstrations.has(task.id)) continue;
        if (task.deliveryScope === "INTERNATIONAL") {
        if (task.awaitingAvailability) {
          const { releaseAwaitingInternationalTask } = await import("./bigie.service.js");
          if (!(await releaseAwaitingInternationalTask(task.id))) continue;
          task.awaitingAvailability = false;
        }
        if (task.locationCountry !== trip.originCountryCode || task.destinationCountry !== trip.destinationCountryCode) continue;
        const { internationalMatchingOpenForCustomer } = await import("./international-checkout.service.js");
        if (!(await internationalMatchingOpenForCustomer(task.customerId))) continue;
      } else if (!localTaskMatchesBoard(task, board)) continue;
      if (prohibited(task) || task.customerOfferCents == null) continue;
      let allowed = methodsForHelper(task, approved);
      if (!vehicleReady) allowed = allowed.filter((method) => method !== journeyMethod);
      if (routeMismatch(trip, task, allowed)) continue;
      const quantity = task.parcelQuantity ?? 1;
      const grams = reservedGrams(task.weightBand, quantity);
      if (grams == null || capacityMismatch(remainingCapacity(trip, trip.bookings), grams, quantity)) continue;
      if (jobs.length === limit) {
        hasMore = true;
        break;
      }
      jobs.push(task);
    }
    if (hasMore || batch.length < limit + 1) break;
  }
  const mine = await offersFor(userId, jobs.map((job) => job.id));
  const last = jobs[jobs.length - 1];
  const { withMarketplaceJobs } = await import("../commerce/marketplace-delivery.service.js");
  return {
    jobs: await withMarketplaceJobs(
      jobs.map((job) => presentOpen(job, mine.get(job.id) ?? null, methodsForHelper(job, approved).filter((method) => method === journeyMethod)))
    ),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
    matching: "along-my-way" as const
  };
}

export async function getHelperJob(userId: string, taskId: string) {
  const access = await requireHelperHistoricalRead(userId);
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!task || task.customerId === userId || prohibited(task) || task.status === "DRAFT") {
    throw new AppError("Request not found.", 404, "NOT_FOUND");
  }
  if (task.status === "OPEN_FOR_OFFERS") {
    if (!access.workAuthorized) {
      throw new AppError("This helper profile is suspended.", 403, "HELPER_SUSPENDED");
    }
    if (task.customerOfferCents == null) throw new AppError("Request not found.", 404, "NOT_FOUND");
    const eligible = methodsForHelper(task, await operationalMethods(userId));
    if (eligible.length === 0) throw new AppError("Request not found.", 404, "NOT_FOUND");
    const board = await boardCountryFor(userId);
    if (task.deliveryScope === "INTERNATIONAL") {
      if (task.awaitingAvailability) {
        const { releaseAwaitingInternationalTask } = await import("./bigie.service.js");
        if (!(await releaseAwaitingInternationalTask(task.id))) {
          throw new AppError("Request not found.", 404, "NOT_FOUND");
        }
        task.awaitingAvailability = false;
      }
      const { internationalMatchingOpenForCustomer } = await import("./international-checkout.service.js");
      if (!(await internationalMatchingOpenForCustomer(task.customerId))) {
        throw new AppError("Request not found.", 404, "NOT_FOUND");
      }
      const trips = await prisma.bigiePublishedTrip.findMany({
        where: { travellerId: userId, status: "PUBLISHED" },
        include: { stops: true }
      });
      const ownOffer = await prisma.bigieOffer.findUnique({
        where: { taskId_helperId: { taskId: task.id, helperId: userId } },
        select: { id: true }
      });
      const fits = trips.some((trip) => routeMismatch(trip, task, eligible) == null);
      if (!fits && !ownOffer) throw new AppError("Request not found.", 404, "NOT_FOUND");
    } else if (!board || !localTaskMatchesBoard(task, board)) {
      throw new AppError("Request not found.", 404, "NOT_FOUND");
    }
    if (task.serviceability !== "MANUAL" && task.deliveryScope !== "INTERNATIONAL") {
      const helper = await loadHelperForNewOffers(userId);
      if (!helper || !helperCanSeeNewTask(helper, task)) {
        throw new AppError("Request not found.", 404, "NOT_FOUND");
      }
    }
    const offer = await prisma.bigieOffer.findUnique({
      where: { taskId_helperId: { taskId: task.id, helperId: userId } },
      select: {
      id: true,
      taskId: true,
      amountCents: true,
      currency: true,
      status: true,
      transportMethod: true,
      kind: true,
      revision: true,
      selectedVehicleId: true,
      acceptedPickupArrangement: true,
      acceptedDeliveryArrangement: true,
      createdAt: true,
      updatedAt: true
    }
    });
    const { withMarketplaceJobs } = await import("../commerce/marketplace-delivery.service.js");
    const [job] = await withMarketplaceJobs([presentOpen(task, offer, eligible)]);
    return { job };
  }
  if (task.acceptedHelperId === userId && HELPER_ASSIGNED_STATUSES.has(task.status)) {
    const reviews = await helperSupportSummaries([task.id]);
    const custody = await loadCustodySummary(prisma, task);
    return { job: presentAcceptedHelperTask(task, reviews.get(task.id), custody) };
  }
  return { job: presentUnavailable(task.id) };
}

export async function listAcceptedHelperTasks(userId: string) {
  await requireHelperHistoricalRead(userId);
  const tasks = await prisma.bigieTask.findMany({
    where: {
      acceptedHelperId: userId,
      customerId: { not: userId },
      status: { in: [...HELPER_ASSIGNED_STATUSES] }
    },
    orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    take: 50
  });
  const reviews = await helperSupportSummaries(tasks.map((task) => task.id));
  const customs = await openCustomsByTask(prisma, tasks.filter((task) => task.deliveryScope === "INTERNATIONAL").map((task) => task.id));
  const presented = [];
  for (const task of tasks) {
    const custody = await loadCustodySummary(prisma, task);
    const view = presentAcceptedHelperTask(task, reviews.get(task.id), custody);
    presented.push(customs.has(task.id) && view.availability !== "unavailable" ? { ...view, customsAssistance: customs.get(task.id) } : view);
  }
  return { tasks: presented };
}

export async function listMyOffers(userId: string, query: { limit?: unknown; cursor?: unknown }) {
  await requireApprovedHelper(userId);
  const limit = parseLimit(query.limit);
  const cursor = parseCursor(query.cursor);
  const rows = await prisma.bigieOffer.findMany({
    where: {
      helperId: userId,
      ...(cursor
        ? {
            OR: [
              { createdAt: { lt: cursor.createdAt } },
              { AND: [{ createdAt: cursor.createdAt }, { id: { lt: cursor.id } }] }
            ]
          }
        : {})
    },
    include: { task: true },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1
  });
  const page = rows.slice(0, limit);
  const last = page[page.length - 1];
  return {
    offers: page.map((row) => ({
      ...presentOffer(row),
      task: jobForHelper(row.task, userId, row)
    })),
    nextCursor: rows.length > limit && last ? encodeCursor(last.createdAt, last.id) : null
  };
}

async function existingProposed(taskId: string, helperId: string) {
  const existing = await prisma.bigieOffer.findUnique({
    where: { taskId_helperId: { taskId, helperId } }
  });
  if (!existing) return null;
  if (existing.status === "PROPOSED") return { offer: presentOffer(existing), created: false as const };
  throw new AppError("You already sent an offer for this request.", 409, "OFFER_EXISTS");
}

export async function submitBigieOffer(helperId: string, taskId: string, input: BigieOfferCreateInput) {
  await requireApprovedHelper(helperId);
  let amountCents = await newOfferCentsOrThrow(input.amountCents);
  let currency = currencyOrThrow(input.currency);
  if (input.earningsMinor && input.kind === "COUNTER") {
    const taskPreview = await prisma.bigieTask.findUnique({
      where: { id: taskId },
      select: { deliveryScope: true, paymentCurrency: true, locationCountry: true, destinationCountry: true }
    });
    const international =
      taskPreview?.deliveryScope === "INTERNATIONAL" ||
      Boolean(taskPreview?.locationCountry && taskPreview?.destinationCountry && taskPreview.locationCountry !== taskPreview.destinationCountry);
    if (international) {
      const { quoteInternationalCounteroffer } = await import("./international-finance.service.js");
      const quoted = await quoteInternationalCounteroffer({
        providerEarningsMinor: input.earningsMinor,
        providerCurrency: (input.earningsCurrency ?? "USD").toUpperCase(),
        customerCurrency: (taskPreview?.paymentCurrency ?? "USD").toUpperCase()
      });
      amountCents = quoted.customerTotalMinor;
    }
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "BigieTask" WHERE "id" = ${taskId} FOR UPDATE`;
      const task = await tx.bigieTask.findUnique({ where: { id: taskId } });
      if (!task || prohibited(task) || task.status === "DRAFT") {
        throw new AppError("Request not found.", 404, "NOT_FOUND");
      }
      const internationalTask =
        task.deliveryScope === "INTERNATIONAL" ||
        Boolean(task.locationCountry && task.destinationCountry && task.locationCountry !== task.destinationCountry);
      if (internationalTask) {
        currency = (task.paymentCurrency ?? "USD").trim().toLowerCase();
      }
      assertOfferCurrencyForTask(task, currency);
      if (task.customerId === helperId) {
        throw new AppError("You can't offer on your own request.", 403, "SELF_OFFER");
      }
      if (task.locationCountry && task.destinationCountry && task.locationCountry !== task.destinationCountry) {
        const { assertInternationalWork } = await import("./identity.service.js");
        const now = new Date();
        await assertInternationalWork(helperId, {
          originCountryCode: task.locationCountry,
          destinationCountryCode: task.destinationCountry,
          departureAt: now,
          arrivalAt: now
        });
      }
      const { assertBigieOfferAllowed } = await import("../safety/safety.service.js");
      await assertBigieOfferAllowed(task.customerId, helperId);
      if (task.status !== "OPEN_FOR_OFFERS") {
        throw new AppError("This request is no longer open for offers.", 409, "TASK_NOT_OPEN");
      }
      const { taskIsDemonstration } = await import("../safety/reviewer.service.js");
      if (await taskIsDemonstration(task.id)) {
        throw new AppError("Request not found.", 404, "NOT_FOUND");
      }
      if (task.deliveryScope === "INTERNATIONAL") {
        if (task.awaitingAvailability) {
          const { releaseAwaitingInternationalTask } = await import("./bigie.service.js");
          if (!(await releaseAwaitingInternationalTask(task.id))) {
            throw new AppError("This request is awaiting availability and confirmation.", 409, "AWAITING_AVAILABILITY");
          }
          task.awaitingAvailability = false;
        }
        const { internationalMatchingOpenForCustomer } = await import("./international-checkout.service.js");
        if (!(await internationalMatchingOpenForCustomer(task.customerId))) {
          throw new AppError("Request not found.", 404, "NOT_FOUND");
        }
        if (input.carrierAcknowledged !== true) {
          throw new AppError("Confirm that you know the contents and the baggage limits.", 409, "CARRIER_ACKNOWLEDGEMENT_REQUIRED");
        }
        if (!input.tripId) throw new AppError("Request not found.", 404, "NOT_FOUND");
      } else {
        const board = await boardCountryFor(helperId, tx);
        if (!board || !localTaskMatchesBoard(task, board)) {
          throw new AppError("Request not found.", 404, "NOT_FOUND");
        }
      }
      const customerCents = task.customerOfferCents;
      if (customerCents == null) {
        throw new AppError(BIGIE_LEGACY_PRICE_COPY, 409, "CUSTOMER_PRICE_REQUIRED");
      }
      const kind = offerKind(amountCents, customerCents, input.kind);

      const helper = await tx.helperProfile.findUnique({ where: { userId: helperId }, select: { status: true } });
      if (helper?.status === "SUSPENDED") throw new AppError("This helper profile is suspended.", 403, "HELPER_SUSPENDED");
      if (helper?.status !== "APPROVED") throw new AppError("Helper approval is required.", 403, "HELPER_NOT_APPROVED");
      const eligible = methodsForHelper(task, await operationalMethods(helperId, tx));
      if (eligible.length === 0) {
        throw new AppError("You don't have an approved transport method for this request.", 403, "TRANSPORT_NOT_APPROVED");
      }
      const requested = input.transportMethod && isBigieTransportMethod(input.transportMethod) ? input.transportMethod : null;
      const method = requested ?? (eligible.length === 1 ? eligible[0] : null);
      if (!method) {
        throw new AppError("Choose which approved transport method you will use.", 409, "TRANSPORT_METHOD_REQUIRED");
      }
      if (!eligible.includes(method)) {
        throw new AppError("That transport method is not approved for this request.", 409, "TRANSPORT_UNSUITABLE");
      }
      if (
        walkingUnsuitable({
          method,
          weightBand: task.weightBand,
          pickupCity: task.locationCity,
          destinationCity: task.destinationCity
        })
      ) {
        throw new AppError("Walking can't cover this parcel or this journey.", 409, "WALKING_NOT_SUITABLE");
      }
      const manual = task.serviceability === "MANUAL";
      if (manual && input.coverageConfirmed !== true) {
        throw new AppError("Confirm that you can cover the pickup and the destination.", 409, "COVERAGE_CONFIRMATION_REQUIRED");
      }
      let routeTripId: string | null = null;
      if (input.tripId) {
        const trip = await tx.bigiePublishedTrip.findUnique({
          where: { id: input.tripId },
          include: { stops: true, bookings: { select: { status: true, reservedWeightGrams: true, reservedParcels: true } } }
        });
        if (!trip || trip.travellerId !== helperId) throw new AppError("Trip not found.", 404, "NOT_FOUND");
        const longHaul = trip.transportMethod === "AIR" || trip.transportMethod === "TRAIN";
        if (!longHaul && trip.transportMethod !== method) {
          throw new AppError("That transport method is not the one registered for this journey.", 409, "TRANSPORT_UNSUITABLE");
        }
        const journeyApproved = await operationalMethods(helperId, tx);
        let allowed = methodsForHelper(task, journeyApproved);
        if (!isPersonalTransportMethod(trip.transportMethod)) {
          const ready = isBigieTransportMethod(trip.transportMethod)
            ? await tx.bigieTransportVehicle.findFirst({
                where: { userId: helperId, method: trip.transportMethod, status: "APPROVED" },
                select: { id: true }
              })
            : null;
          if (!ready) allowed = allowed.filter((item) => item !== trip.transportMethod);
        }
        const reason = routeMismatch(trip, task, allowed);
        if (reason) throw new AppError("This request is not on that journey.", 409, reason);
        const quantity = task.parcelQuantity ?? 1;
        const grams = reservedGrams(task.weightBand, quantity);
        const full = grams == null ? "PARCEL_NOT_ELIGIBLE" : capacityMismatch(remainingCapacity(trip, trip.bookings), grams, quantity);
        if (full) throw new AppError("This trip does not have enough capacity left.", 409, full);
        routeTripId = trip.id;
      }
      const offerCoverage = await helperFulfillmentBlock(
        {
          helperId,
          customerId: task.customerId,
          deliveryLabel: [task.locationLabel, task.locationCity, task.destinationLabel, task.destinationCity]
            .filter(Boolean)
            .join(", "),
          latitude: task.locationLat,
          longitude: task.locationLng,
          destinationLatitude: task.destinationLat,
          destinationLongitude: task.destinationLng,
          assigning: false,
          method,
          manual: manual || routeTripId != null
        },
        tx
      );
      if (offerCoverage) {
        throw new AppError(
          offerCoverage,
          409,
          offerCoverage === NO_BIGIE_AVAILABLE_COPY ? "NO_BIGIE_AVAILABLE" : "LOCATION_CONFIRM_REQUIRED"
        );
      }
      const vehicle = await assertVehicleEligibleForOffer(tx, {
        userId: helperId,
        method,
        vehicleId: input.selectedVehicleId ?? null
      });

      const lockedOffer = await tx.$queryRaw<
        Array<{
          id: string;
          amountCents: number;
          status: string;
          transportMethod: string | null;
          kind: string | null;
          revision: number;
          selectedVehicleId: string | null;
          tripId: string | null;
          acceptedPickupArrangement: string | null;
          acceptedDeliveryArrangement: string | null;
        }>
      >`
        SELECT "id", "amountCents", "status"::text AS "status", "transportMethod"::text AS "transportMethod",
               "kind"::text AS "kind", "revision", "selectedVehicleId", "tripId",
               "acceptedPickupArrangement", "acceptedDeliveryArrangement"
        FROM "BigieOffer"
        WHERE "taskId" = ${taskId} AND "helperId" = ${helperId}
        FOR UPDATE
      `;
      const existing = lockedOffer[0] ?? null;
      if (existing && existing.status !== "PROPOSED") {
        throw new AppError("You already sent an offer for this request.", 409, "OFFER_EXISTS");
      }
      const samePayload =
        existing != null &&
        existing.amountCents === amountCents &&
        existing.transportMethod === method &&
        existing.kind === kind &&
        (existing.selectedVehicleId ?? null) === (vehicle.vehicleId ?? null) &&
        (existing.tripId ?? null) === routeTripId &&
        (input.arrangementsAccepted !== true ||
          ((existing.acceptedPickupArrangement ?? null) === (task.pickupArrangement ?? null) &&
            (existing.acceptedDeliveryArrangement ?? null) === (task.deliveryArrangement ?? null)));
      if (input.expectedRevision != null && (!existing || existing.revision !== input.expectedRevision) && !samePayload) {
        throw new AppError(BIGIE_OFFER_CHANGED_COPY, 409, "OFFER_CHANGED");
      }
      if (samePayload && existing) {
        const row = await tx.bigieOffer.findUniqueOrThrow({ where: { id: existing.id } });
        return { offer: presentOffer(row), created: false as const };
      }
      if (existing) {
        const updated = await tx.bigieOffer.update({
          where: { id: existing.id },
          data: {
            amountCents,
            currency,
            kind,
            transportMethod: method,
            selectedVehicleId: vehicle.vehicleId,
            tripId: routeTripId,
            revision: existing.revision + 1,
            ...(input.arrangementsAccepted === true
              ? {
                  acceptedPickupArrangement: task.pickupArrangement,
                  acceptedDeliveryArrangement: task.deliveryArrangement
                }
              : {}),
            carrierAcknowledged: input.carrierAcknowledged === true
          }
        });
        await writeOfferAudit(tx, {
          actorId: helperId,
          action: "bigie.offer.revise",
          offerId: updated.id,
          taskId,
          amountCents,
          currency,
          status: "PROPOSED",
          revision: updated.revision,
          kind,
          transportMethod: method
        });
        const revisedNotice = await (await import("../notifications/participant-notify.js")).noticeOfferSubmitted(tx, {
        customerId: task.customerId,
        helperId,
        taskId,
        revision: updated.revision,
        created: false,
        kind
      });
      return { offer: presentOffer(updated), created: false as const, notice: revisedNotice };
      }

      const created = await tx.bigieOffer.create({
        data: {
          taskId,
          helperId,
          amountCents,
          currency,
          status: "PROPOSED",
          transportMethod: method,
          selectedVehicleId: vehicle.vehicleId,
          tripId: routeTripId,
          kind,
          revision: 1,
          ...(input.arrangementsAccepted === true
            ? {
                acceptedPickupArrangement: task.pickupArrangement,
                acceptedDeliveryArrangement: task.deliveryArrangement
              }
            : {}),
          carrierAcknowledged: input.carrierAcknowledged === true
        }
      });
      await writeOfferAudit(tx, {
        actorId: helperId,
        action: "bigie.offer.submit",
        offerId: created.id,
        taskId,
        amountCents,
        currency,
        status: "PROPOSED",
        revision: 1,
        kind,
        transportMethod: method
      });
      const submittedNotice = await (await import("../notifications/participant-notify.js")).noticeOfferSubmitted(tx, {
        customerId: task.customerId,
        helperId,
        taskId,
        revision: 1,
        created: true,
        kind
      });
      return { offer: presentOffer(created), created: true as const, notice: submittedNotice };
    });
    if (result && "notice" in result) {
      const { afterOutboxCommit } = await import("../notifications/outbox.service.js");
      await afterOutboxCommit();
      const { notice: _notice, ...rest } = result;
      return rest;
    }
    return result;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (!isUniqueConflict(error)) throw new AppError("Bigie couldn't save that offer.", 500, "BIGIE_ERROR");
    const raced = await existingProposed(taskId, helperId);
    if (raced) return raced;
    throw new AppError("You already sent an offer for this request.", 409, "OFFER_EXISTS");
  }
}

function offerKind(amountCents: number, customerOfferCents: number, requested: unknown): "MATCH" | "COUNTER" {
  const inferred = amountCents === customerOfferCents ? "MATCH" : "COUNTER";
  if (requested == null) return inferred;
  if (requested !== "MATCH" && requested !== "COUNTER") {
    throw new AppError("Choose accept price or another offer.", 400, "INVALID_OFFER_KIND");
  }
  if (requested !== inferred) {
    throw new AppError(
      requested === "MATCH" ? "A matching offer has to equal the customer's price." : "Another offer has to be a different amount.",
      409,
      requested === "MATCH" ? "MATCH_AMOUNT" : "COUNTER_AMOUNT"
    );
  }
  return inferred;
}

export async function acceptBigieOffer(customerId: string, taskId: string, offerId: string, input: BigieOfferAcceptInput) {
  if (input.offerId !== offerId) {
    throw new AppError("Confirm the same offer you are accepting.", 409, "OFFER_MISMATCH");
  }
  const amountCents = centsOrThrow(input.amountCents);
  const currency = input.currency == null ? null : currencyOrThrow(input.currency);

  try {
    const accepted = await prisma.$transaction(
      async (tx) => {
        const locked = await tx.$queryRaw<
          Array<{
            id: string;
            status: string;
            customerId: string;
            acceptedOfferId: string | null;
            confirmedPriceCents: number | null;
            acceptedTransportMethod: string | null;
          }>
        >`
          SELECT "id", "status"::text AS "status", "customerId", "acceptedOfferId", "confirmedPriceCents",
                 "acceptedTransportMethod"::text AS "acceptedTransportMethod"
          FROM "BigieTask"
          WHERE "id" = ${taskId}
          FOR UPDATE
        `;
        const task = locked[0];
        if (!task || task.customerId !== customerId) throw new AppError("Request not found.", 404, "NOT_FOUND");
        const awaiting = await tx.bigieTask.findUnique({ where: { id: taskId }, select: { awaitingAvailability: true } });
        if (awaiting?.awaitingAvailability) {
          const { releaseAwaitingInternationalTask } = await import("./bigie.service.js");
          if (!(await releaseAwaitingInternationalTask(taskId))) {
            throw new AppError("This request is awaiting availability and confirmation.", 409, "AWAITING_AVAILABILITY");
          }
        }

        const lockedOffer = await tx.$queryRaw<
          Array<{
            id: string;
            amountCents: number;
            currency: string;
            status: string;
            helperId: string;
            transportMethod: string | null;
            revision: number;
            selectedVehicleId: string | null;
            tripId: string | null;
            acceptedPickupArrangement: string | null;
            acceptedDeliveryArrangement: string | null;
          }>
        >`
          SELECT "id", "amountCents", "currency", "status"::text AS "status", "helperId",
                 "transportMethod"::text AS "transportMethod", "revision", "selectedVehicleId", "tripId",
                 "acceptedPickupArrangement", "acceptedDeliveryArrangement"
          FROM "BigieOffer"
          WHERE "id" = ${offerId} AND "taskId" = ${taskId}
          FOR UPDATE
        `;
        const offer = lockedOffer[0] ?? null;

        if (task.status === "OFFER_ACCEPTED" && task.acceptedOfferId === offerId && offer?.status === "CONFIRMED") {
          if (amountCents !== task.confirmedPriceCents || amountCents !== offer.amountCents || (currency && currency !== offer.currency)) {
            throw new AppError("The accepted price can't be changed.", 409, "PRICE_IMMUTABLE");
          }
          if (
            input.expectedRevision !== offer.revision ||
            input.transportMethod !== offer.transportMethod ||
            input.transportMethod !== task.acceptedTransportMethod ||
            (input.selectedVehicleId !== undefined && input.selectedVehicleId !== offer.selectedVehicleId)
          ) {
            throw new AppError(BIGIE_OFFER_CHANGED_COPY, 409, "OFFER_CHANGED");
          }
          return { task: await presentOwnedBigieTask(customerId, taskId, tx) };
        }

        if (task.status !== "OPEN_FOR_OFFERS" || task.acceptedOfferId) {
          throw new AppError("This request already has an accepted offer.", 409, "ACCEPT_CONFLICT");
        }
        if (!offer || offer.status !== "PROPOSED") {
          throw new AppError("That offer can't be accepted.", 409, "OFFER_NOT_OPEN");
        }
        if (offer.acceptedPickupArrangement != null || offer.acceptedDeliveryArrangement != null) {
          if (input.arrangementsAccepted !== true) {
            throw new AppError("Accept the collection and delivery arrangements with this offer.", 409, "ARRANGEMENTS_NOT_ACCEPTED");
          }
          const current = await tx.bigieTask.findUnique({
            where: { id: taskId },
            select: { pickupArrangement: true, deliveryArrangement: true }
          });
          if (
            current?.pickupArrangement !== offer.acceptedPickupArrangement ||
            current?.deliveryArrangement !== offer.acceptedDeliveryArrangement
          ) {
            throw new AppError("Those arrangements changed. Review them before accepting.", 409, "ARRANGEMENTS_CHANGED");
          }
        }
        if (
          input.expectedRevision !== offer.revision ||
          input.transportMethod !== offer.transportMethod ||
          (input.selectedVehicleId !== undefined && input.selectedVehicleId !== offer.selectedVehicleId)
        ) {
          throw new AppError(BIGIE_OFFER_CHANGED_COPY, 409, "OFFER_CHANGED");
        }
        if (amountCents !== offer.amountCents || (currency && currency !== offer.currency)) {
          throw new AppError("The price does not match this offer.", 409, "AMOUNT_MISMATCH");
        }
        const stored = await tx.bigieTask.findUnique({ where: { id: taskId } });
        if (!stored) throw new AppError("Request not found.", 404, "NOT_FOUND");
        const internationalTask =
          stored.deliveryScope === "INTERNATIONAL" ||
          Boolean(stored.locationCountry && stored.destinationCountry && stored.locationCountry !== stored.destinationCountry);
        const expectedCurrency = internationalTask
          ? (stored.paymentCurrency ?? "USD").trim().toLowerCase()
          : BIGIE_OFFER_CURRENCY;
        if (offer.currency.trim().toLowerCase() !== expectedCurrency) {
          throw new AppError(
            internationalTask ? "This offer currency does not match the request." : "Only USD offers are accepted.",
            400,
            "UNSUPPORTED_CURRENCY"
          );
        }
        if (!offer.transportMethod) {
          throw new AppError("That offer has no transport method.", 409, "TRANSPORT_NOT_APPROVED");
        }
        const provider = await tx.user.findUnique({ where: { id: offer.helperId }, select: { accountStatus: true } });
        if (provider?.accountStatus === "DELETED") {
          throw new AppError("This provider's account is deleted.", 403, "ACCOUNT_DELETED");
        }
        if (provider?.accountStatus === "SUSPENDED") {
          throw new AppError("This provider's account is suspended.", 403, "ACCOUNT_SUSPENDED");
        }
        const helper = await tx.helperProfile.findUnique({ where: { userId: offer.helperId }, select: { status: true } });
        if (helper?.status === "SUSPENDED") throw new AppError("This helper profile is suspended.", 403, "HELPER_SUSPENDED");
        if (helper?.status !== "APPROVED") throw new AppError("Helper approval is required.", 403, "HELPER_NOT_APPROVED");
        const transport = await tx.bigieTransportProfile.findUnique({
          where: { userId_method: { userId: offer.helperId, method: offer.transportMethod } },
          select: { status: true }
        });
        if (!transport || transport.status !== "APPROVED") {
          throw new AppError("That transport method is no longer approved.", 409, "TRANSPORT_NOT_APPROVED");
        }
        if (!methodsForHelper(stored, [offer.transportMethod]).includes(offer.transportMethod)) {
          throw new AppError("That transport method does not fit this request.", 409, "TRANSPORT_UNSUITABLE");
        }
        if (
          walkingUnsuitable({
            method: offer.transportMethod,
            weightBand: stored.weightBand,
            pickupCity: stored.locationCity,
            destinationCity: stored.destinationCity
          })
        ) {
          throw new AppError("Walking can't cover this parcel or this journey.", 409, "WALKING_NOT_SUITABLE");
        }
        const vehicle = await assertVehicleEligibleForOffer(tx, {
          userId: offer.helperId,
          method: offer.transportMethod,
          vehicleId: offer.selectedVehicleId
        });
        const acceptCoverage = await helperFulfillmentBlock(
          {
            helperId: offer.helperId,
            customerId,
            deliveryLabel: [stored.locationLabel, stored.locationCity, stored.destinationLabel, stored.destinationCity]
              .filter(Boolean)
              .join(", "),
            latitude: stored.locationLat,
            longitude: stored.locationLng,
            destinationLatitude: stored.destinationLat,
            destinationLongitude: stored.destinationLng,
            assigning: !(
              stored.timingMode === "SCHEDULED" &&
              stored.scheduledStart != null &&
              stored.scheduledStart.getTime() > Date.now()
            ),
            method: offer.transportMethod,
            manual: stored.serviceability === "MANUAL" || Boolean(offer.tripId)
          },
          tx
        );
        if (
          stored.timingMode === "SCHEDULED" &&
          stored.scheduledStart &&
          stored.scheduledEnd
        ) {
          const clash = await tx.bigieTask.findFirst({
            where: {
              acceptedHelperId: offer.helperId,
              id: { not: taskId },
              status: { in: ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"] },
              timingMode: "SCHEDULED",
              scheduledStart: { lt: stored.scheduledEnd },
              scheduledEnd: { gt: stored.scheduledStart }
            },
            select: { id: true }
          });
          if (clash) {
            throw new AppError("That Bigie already has a delivery in this pickup window.", 409, "SCHEDULE_CONFLICT");
          }
        }
        if (acceptCoverage) {
          throw new AppError(
            acceptCoverage,
            409,
            acceptCoverage === NO_BIGIE_AVAILABLE_COPY ? "NO_BIGIE_AVAILABLE" : "LOCATION_CONFIRM_REQUIRED"
          );
        }

        const { assertNewPaidDeliveryAllowed } = await import("./cash-delivery.service.js");
        await assertNewPaidDeliveryAllowed(tx, offer.helperId, stored.locationCountry, offer.currency);

        if (offer.tripId && offer.transportMethod) {
          await reserveAcceptedRoute(tx, {
            tripId: offer.tripId,
            helperId: offer.helperId,
            customerId,
            taskId,
            offerId: offer.id,
            agreedCents: offer.amountCents,
            currency: offer.currency,
            transportMethod: offer.transportMethod,
            task: stored
          });
        }

        const opened = await tx.bigieTask.updateMany({
          where: { id: taskId, customerId, status: "OPEN_FOR_OFFERS", acceptedOfferId: null },
          data: {
            status: "OFFER_ACCEPTED",
            confirmedPriceCents: offer.amountCents,
            acceptedOfferId: offer.id,
            acceptedHelperId: offer.helperId,
            acceptedTransportMethod: offer.transportMethod,
            acceptedVehicleId: vehicle.vehicleId,
            acceptedVehicleNote: vehicle.vehicleNote
          }
        });
        if (opened.count !== 1) throw new AppError("This request already has an accepted offer.", 409, "ACCEPT_CONFLICT");

        const confirmed = await tx.bigieOffer.updateMany({
          where: { id: offer.id, taskId, status: "PROPOSED" },
          data: { status: "CONFIRMED" }
        });
        if (confirmed.count !== 1) throw new AppError("That offer can't be accepted.", 409, "OFFER_NOT_OPEN");

        await tx.bigieOffer.updateMany({
          where: { taskId, status: "PROPOSED" },
          data: { status: "SUPERSEDED" }
        });

        await writeOfferAudit(tx, {
          actorId: customerId,
          action: "bigie.offer.accept",
          offerId: offer.id,
          taskId,
          amountCents: offer.amountCents,
          currency: offer.currency,
          status: "CONFIRMED",
          revision: offer.revision,
          transportMethod: offer.transportMethod
        });
        await (await import("../notifications/participant-notify.js")).noticeOfferAccepted(tx, {
          helperId: offer.helperId,
          taskId,
          offerId: offer.id
        });
        const { recordAgreedSnapshot } = await import("./finance.service.js");
        const linked = await tx.bigieTask.findUnique({
          where: { id: taskId },
          select: { commerceOrderId: true, commerceCheckoutId: true }
        });
        let productAmountMinor = 0;
        if (linked?.commerceOrderId) {
          productAmountMinor = (await tx.commerceOrder.findUnique({ where: { id: linked.commerceOrderId }, select: { subtotalCents: true } }))?.subtotalCents ?? 0;
        } else if (linked?.commerceCheckoutId) {
          productAmountMinor = (await tx.commerceCheckout.findUnique({ where: { id: linked.commerceCheckoutId }, select: { itemsSubtotalCents: true } }))?.itemsSubtotalCents ?? 0;
        }
        await recordAgreedSnapshot(tx, {
          service: "SEND_AND_DELIVER",
          customerId,
          helperId: offer.helperId,
          currency: offer.currency,
          agreedServiceMinor: offer.amountCents,
          productAmountMinor,
          taskId,
          countryCode: stored.locationCountry
        });
        if (linked?.commerceOrderId || linked?.commerceCheckoutId) {
          const { syncMarketplaceOrder } = await import("../commerce/marketplace-delivery.service.js");
          await syncMarketplaceOrder(tx, taskId, "COURIER_ASSIGNED", offer.amountCents);
        }
        return { task: await presentOwnedBigieTask(customerId, taskId, tx), acceptedHelperId: offer.helperId };
      },
      { timeout: 15000 }
    );
    if (accepted.acceptedHelperId) {
      const { afterOutboxCommit } = await import("../notifications/outbox.service.js");
      await afterOutboxCommit();
    }
    const { acceptedHelperId: _helper, ...rest } = accepted;
    return rest;
  } catch (error) {
    if (error instanceof AppError) throw error;
    if (isUniqueConflict(error)) {
      throw new AppError("This request already has an accepted offer.", 409, "ACCEPT_CONFLICT");
    }
    throw new AppError("Bigie couldn't accept that offer.", 500, "BIGIE_ERROR");
  }
}
