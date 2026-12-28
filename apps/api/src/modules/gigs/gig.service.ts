import type { Server } from "socket.io";

import {
  GIG_VALIDATION_MESSAGES,
  calculateApplicableTaxCents,
  calculateCustomerTotalCents,
  calculatePriceEstimate,
  calculateTimeBasedAuthorization,
  createGigSchema,
  gigEstimateSchema,
  haversineMiles,
  estimateResponseMinutes,
  getGigMatchingRadiusMiles,
  isWithinMatchingRadius,
  isTimeBasedPricing,
  resolvePricingType,
  isAssistedFulfillment,
  isAssistedPickupConfirmationRequired,
  hasFulfillmentNote,
  FULFILLMENT_NOTE,
  formatFlavorFulfillmentLine
} from "@gigflow/shared";

import type { CreateGigInput, GigEstimateInput } from "@gigflow/shared";

import { AccountStatus, AvailabilityStatus, GigStatus, LaunchPhase, PaymentLifecycle, PricingType, Prisma, UserRole } from "@prisma/client";

import { prisma } from "../../config/prisma.js";
import { deliveryStops, hasActiveWork, personCoversDeliveryStops } from "../bigie/coverage.service.js";
import { recheckCourierAuthority, recheckLiveAccount } from "./courier-authority.js";

import { AppError } from "../../lib/errors.js";
import { logDutsFlow } from "../../lib/flow-log.js";
import { broadcastGigOffer, notifyUser } from "../realtime/realtime.service.js";
import {
  processWorkerPayout,
  publishGigDevWithoutPayment,
  publishPostedGig,
  assertGigPaymentAuthorized
} from "../payments/payment.service.js";
import {
  applyClientCancellation,
  markTravelStarted,
  maybeNotifyGracePeriodExpired
} from "./cancellation-policy.service.js";
import {
  approveExtraTime,
  approveGigCompletion,
  assertWorkerNearGig,
  checkTimerThreshold,
  expressWorkerInterest
} from "./gig-workflow.service.js";
import { resolveGeocodedLocation } from "../location/geocoding.service.js";
import { sanitizeGigForViewer, toGeoPointInput } from "../location/gig-privacy.js";
import { assertClientCanPostGigs } from "../auth/access.service.js";



const SEARCHING_STATUSES: GigStatus[] = [GigStatus.POSTED, GigStatus.SEARCHING_FOR_WORKER];



export async function listCategories() {

  const categories = await prisma.serviceCategory.findMany({

    where: { isActive: true },

    orderBy: [{ launchPhase: "asc" }, { name: "asc" }]

  });



  const mvp = categories.filter((category) => category.launchPhase === LaunchPhase.MVP);

  const comingSoon = categories.filter((category) => category.launchPhase === LaunchPhase.PHASE_2);



  return { categories: mvp, mvp, comingSoon };

}



async function getMvpCategory(serviceCategoryId: string) {

  const category = await prisma.serviceCategory.findUniqueOrThrow({

    where: { id: serviceCategoryId }

  });



  if (category.launchPhase !== LaunchPhase.MVP || !category.isActive) {

    throw new AppError("CATEGORY_NOT_AVAILABLE", 422, "CATEGORY_NOT_AVAILABLE", {

      serviceType: GIG_VALIDATION_MESSAGES.serviceType

    });

  }



  return category;

}



export async function estimateGig(input: GigEstimateInput) {

  const parsed = gigEstimateSchema.parse(input);

  const category = await getMvpCategory(parsed.serviceCategoryId);

  parsed.pricingType = resolvePricingType({
    slug: category.slug,
    description: parsed.description,
    estimatedHours: parsed.estimatedHours,
    size: parsed.size
  });

  const validatedLocation = await resolveGeocodedLocation({
    latitude: parsed.location.latitude,
    longitude: parsed.location.longitude,
    formattedAddress: parsed.location.formattedAddress,
    addressLine1: parsed.location.addressLine1,
    city: parsed.location.city,
    region: parsed.location.region,
    postalCode: parsed.location.postalCode,
    country: parsed.location.country,
    query: parsed.location.formattedAddress
  });

  parsed.location = toGeoPointInput(validatedLocation);

  // Price inputs are server-owned — never trust client multipliers/distance fees.
  parsed.demandMultiplier = 1;
  parsed.distanceMiles = 0;

  const price = calculatePriceEstimate(parsed, {
    baseRateCents: category.baseRateCents,
    hourlyRateCents: category.hourlyRateCents,
    distanceRateCents: category.distanceRateCents,
    multiplier: Number(category.multiplier)
  });

  const tax = calculateApplicableTaxCents(price.totalCents, {
    region: parsed.location.region,
    country: parsed.location.country
  });
  const customerTotalCents = calculateCustomerTotalCents({
    serviceAmountCents: price.totalCents,
    taxAmountCents: tax.taxAmountCents
  });

  logDutsFlow("TAX_CALCULATED", {
    taxRateBps: tax.taxRateBps,
    taxAmountCents: tax.taxAmountCents,
    serviceAmountCents: price.totalCents,
    customerTotalCents
  });

  return {
    ...price,
    taxRateBps: tax.taxRateBps,
    taxAmountCents: tax.taxAmountCents,
    customerTotalCents
  };
}



export async function createGig(
  clientId: string,
  input: CreateGigInput,
  _io: Server,
  options?: { idempotencyKey?: string | null }
) {
  const idempotencyKey = options?.idempotencyKey?.trim() || null;

  if (idempotencyKey) {
    const existing = await prisma.gig.findFirst({
      where: { clientId, idempotencyKey },
      include: { serviceCategory: true, payment: true }
    });
    if (existing) {
      logDutsFlow("GIG_CREATED", {
        gigId: existing.id,
        userId: clientId,
        userRole: "CLIENT",
        idempotentReplay: true
      });
      return existing;
    }
  }

  const parsed = createGigSchema.parse(input);

  const client = await prisma.user.findUniqueOrThrow({ where: { id: clientId } });
  assertClientCanPostGigs(client);

  const category = await getMvpCategory(parsed.serviceCategoryId);

  parsed.pricingType = resolvePricingType({
    slug: category.slug,
    description: parsed.description,
    estimatedHours: parsed.estimatedHours,
    size: parsed.size
  });

  const validatedLocation = await resolveGeocodedLocation({
    latitude: parsed.location.latitude,
    longitude: parsed.location.longitude,
    formattedAddress: parsed.location.formattedAddress,
    addressLine1: parsed.location.addressLine1,
    city: parsed.location.city,
    region: parsed.location.region,
    postalCode: parsed.location.postalCode,
    country: parsed.location.country,
    query: parsed.location.formattedAddress
  });

  parsed.location = toGeoPointInput(validatedLocation);

  // Price inputs are server-owned — never trust client multipliers/distance fees.
  parsed.demandMultiplier = 1;
  parsed.distanceMiles = 0;

  const price = await estimateGig(parsed);

  const taxAmountCents = price.taxAmountCents ?? 0;
  const customerTotalCents = price.customerTotalCents ?? price.totalCents + taxAmountCents;

  const timed = isTimeBasedPricing(String(parsed.pricingType));
  const auth = timed
    ? calculateTimeBasedAuthorization({
        estimatedTotalCents: customerTotalCents,
        estimatedLaborCents: price.laborCents ?? price.workerPayoutCents,
        hourlyRateCents: price.hourlyRateCents
      })
    : { authorizationBufferCents: 0, maximumAuthorizedAmountCents: customerTotalCents };

  logDutsFlow("REQUEST_STARTED", { userId: clientId, userRole: "CLIENT" });

  let gig;
  try {
    gig = await prisma.gig.create({
      data: {
        clientId,
        serviceCategoryId: parsed.serviceCategoryId,
        title: parsed.title,
        description: parsed.description,
        status: GigStatus.POSTED,
        paymentStatus: PaymentLifecycle.PAYMENT_PENDING,
        publishedAt: new Date(),
        pricingType: parsed.pricingType as PricingType,
        urgency: parsed.urgency,
        size: parsed.size,
        estimatedHours: parsed.estimatedHours,
        distanceMiles: parsed.distanceMiles,
        demandMultiplier: parsed.demandMultiplier,
        startsAt: new Date(parsed.startsAt),
        addressLine1: parsed.location.addressLine1,
        addressLine2: parsed.location.addressLine2,
        city: parsed.location.city,
        region: parsed.location.region,
        postalCode: parsed.location.postalCode,
        country: parsed.location.country,
        formattedAddress: parsed.location.formattedAddress,
        latitude: parsed.location.latitude,
        longitude: parsed.location.longitude,
        photoUrls: parsed.photos,
        idempotencyKey,
        taxCents: taxAmountCents,
        priceBreakdown: {
          ...price,
          taxRateBps: price.taxRateBps ?? 0,
          taxAmountCents,
          customerTotalCents,
          authorizationBufferCents: auth.authorizationBufferCents,
          maximumAuthorizedAmountCents: auth.maximumAuthorizedAmountCents,
          billingIncrementMinutes: 15
        } as unknown as Prisma.InputJsonValue,
        totalCents: price.totalCents,
        platformFeeCents: price.platformFeeCents,
        workerPayoutCents: price.workerPayoutCents,
        authorizationBufferCents: auth.authorizationBufferCents,
        maximumAuthorizedAmountCents: auth.maximumAuthorizedAmountCents,
        billingIncrementMinutes: 15,
        payment: {
          create: {
            amountCents: timed ? auth.maximumAuthorizedAmountCents : customerTotalCents,
            platformFeeCents: price.platformFeeCents,
            workerPayoutCents: price.workerPayoutCents,
            maximumAuthorizedAmountCents: auth.maximumAuthorizedAmountCents
          }
        },
        chatThread: { create: {} }
      },
      include: { serviceCategory: true, payment: true }
    });
  } catch (error) {
    // Concurrent duplicate Idempotency-Key: return the winner.
    if (
      idempotencyKey &&
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const existing = await prisma.gig.findFirst({
        where: { clientId, idempotencyKey },
        include: { serviceCategory: true, payment: true }
      });
      if (existing) {
        logDutsFlow("GIG_CREATED", {
          gigId: existing.id,
          userId: clientId,
          userRole: "CLIENT",
          idempotentReplay: true
        });
        return existing;
      }
    }
    throw error;
  }

  await publishPostedGig(gig.id);
  logDutsFlow("GIG_CREATED", { gigId: gig.id, userId: clientId, userRole: "CLIENT" });
  logDutsFlow("MATCHING_STARTED", { gigId: gig.id, userId: clientId, userRole: "CLIENT" });

  return gig;
}

export async function publishGigWithoutPayment(gigId: string, clientId: string): Promise<void> {
  await publishGigDevWithoutPayment(gigId, clientId);
}



export async function findNearbyGigs(workerId: string) {

  const worker = await prisma.user.findUniqueOrThrow({

    where: { id: workerId },

    include: { workerProfile: { include: { serviceCategories: true } } }

  });



  if (
    !worker.roles.includes(UserRole.WORKER) ||
    !worker.workerProfile ||
    worker.accountStatus === AccountStatus.SUSPENDED ||
    worker.accountStatus === AccountStatus.DELETED ||
    worker.workerProfile.courierApprovalStatus !== "APPROVED"
  ) {
    return [];
  }

  if (worker.workerProfile.availabilityStatus !== AvailabilityStatus.AVAILABLE) {

    return [];

  }



  const workerLat = Number(worker.workerProfile.currentLatitude);
  const workerLng = Number(worker.workerProfile.currentLongitude);
  const hasLocation = Number.isFinite(workerLat) && Number.isFinite(workerLng);

  const travelRadiusMiles = Number(worker.workerProfile.travelDistanceMiles);

  const serviceCategoryIds = worker.workerProfile.serviceCategories.map((category) => category.id);
  const courierDeliveryEligible =
    Boolean(worker.workerProfile.deliveryEligible) &&
    ["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"].includes(String(worker.workerProfile.transportMode ?? ""));

  // Available deliveries are national. Distance is for sorting only.
  const deliveryGigs = courierDeliveryEligible
    ? await prisma.gig.findMany({
        where: {
          fulfillmentType: "DELIVERY",
          status: { in: SEARCHING_STATUSES },
          assignedWorkerId: null
        },
        include: { serviceCategory: true, client: true },
        orderBy: { createdAt: "desc" }
      })
    : [];

  const localGigs =
    hasLocation && serviceCategoryIds.length > 0
      ? await prisma.gig.findMany({
          where: {
            status: { in: SEARCHING_STATUSES },
            NOT: { fulfillmentType: "DELIVERY" },
            serviceCategoryId: { in: serviceCategoryIds },
            startsAt: { gte: new Date(Date.now() - 30 * 60 * 1000) }
          },
          include: { serviceCategory: true, client: true },
          orderBy: [{ createdAt: "desc" }, { workerPayoutCents: "desc" }],
          take: 50
        })
      : [];

  const distanceMilesFor = (gig: { latitude: unknown; longitude: unknown }) => {
    if (!hasLocation) return null;
    return (
      Math.round(haversineMiles(workerLat, workerLng, Number(gig.latitude), Number(gig.longitude)) * 10) / 10
    );
  };

  const { isSourceDeliveryPilotCourier } = await import("../commerce/source-delivery-pilot.js");
  const sourcePilot = isSourceDeliveryPilotCourier(worker);
  const rankedDelivery = deliveryGigs
    .filter((gig) => gig.deliveryJobKind !== "SOURCE_AND_DELIVER" || sourcePilot)
    .map((gig) => {
      const distanceMiles = distanceMilesFor(gig);
      return {
        gig,
        distanceMiles,
        estimatedResponseMinutes: distanceMiles == null ? null : estimateResponseMinutes(distanceMiles)
      };
    })
    .sort((a, b) => {
      if (a.distanceMiles == null || b.distanceMiles == null) return b.gig.workerPayoutCents - a.gig.workerPayoutCents;
      return a.distanceMiles - b.distanceMiles || b.gig.workerPayoutCents - a.gig.workerPayoutCents;
    });

  const rankedLocal = localGigs
    .map((gig) => {
      const distanceMiles = distanceMilesFor(gig)!;
      const gigRadiusMiles = getGigMatchingRadiusMiles(gig.urgency, gig.size);
      return {
        gig,
        distanceMiles,
        gigRadiusMiles,
        estimatedResponseMinutes: estimateResponseMinutes(distanceMiles)
      };
    })
    .filter((item) => item.distanceMiles <= Math.min(item.gigRadiusMiles, travelRadiusMiles))
    .sort((a, b) => a.distanceMiles - b.distanceMiles || b.gig.workerPayoutCents - a.gig.workerPayoutCents)
    .slice(0, 20);

  const busyForNewDelivery = courierDeliveryEligible ? await hasActiveWork(workerId) : false;
  const offerProfile = worker.workerProfile;
  const eligibleDelivery = busyForNewDelivery
    ? []
    : rankedDelivery.filter((item) => {
        if (item.gig.clientId === workerId) return false;
        return personCoversDeliveryStops(
          {
            userId: workerId,
            latitude: hasLocation ? workerLat : null,
            longitude: hasLocation ? workerLng : null,
            locationUpdatedAt: offerProfile?.locationUpdatedAt ?? null,
            methods: offerProfile?.transportMode ? [String(offerProfile.transportMode)] : []
          },
          deliveryStops(item.gig)
        );
      });

  const ranked = [...eligibleDelivery, ...rankedLocal];

  const { buildCourierOfferPayload } = await import("./delivery.service.js");
  const deliveryIds = ranked.filter((item) => item.gig.fulfillmentType === "DELIVERY").map((item) => item.gig.id);
  const commerceRows = deliveryIds.length
    ? await prisma.commerceOrder.findMany({
        where: { linkedDeliveryGigId: { in: deliveryIds } },
        select: {
          linkedDeliveryGigId: true,
          paymentStatus: true,
          paymentMethod: true,
          totalCents: true,
          merchant: { select: { name: true } },
          items: { select: { quantity: true } },
          checkout: { select: { pickupStops: { select: { id: true } } } }
        }
      })
    : [];
  const commerceByGig = new Map(
    commerceRows.map((row) => [
      row.linkedDeliveryGigId!,
      {
        shopName: row.merchant.name,
        itemCount: row.items.reduce((n, i) => n + i.quantity, 0),
        pickupCount: Math.max(1, row.checkout?.pickupStops.length ?? 1),
        ...commerceCourierPayment(row)
      }
    ])
  );
  const { presentSourceDelivery, resolveSupportedPackagePricingCity } = await import("@gigflow/shared");
  const sourceIds = ranked
    .filter((item) => item.gig.fulfillmentType === "DELIVERY" && item.gig.deliveryJobKind === "SOURCE_AND_DELIVER")
    .map((item) => item.gig.id);
  const sourceRows = sourceIds.length
    ? await prisma.commerceCheckout.findMany({
        where: { linkedDeliveryGigId: { in: sourceIds } },
        select: {
          linkedDeliveryGigId: true,
          deliveryLabel: true,
          deliveryLatitude: true,
          deliveryLongitude: true,
          deliveryFeeCents: true,
          paymentMethod: true,
          lines: { select: { productNameSnapshot: true, quantity: true, unitPriceCents: true } },
          sourcePriceProposals: {
            where: { status: { in: ["PROPOSED", "CONFIRMED"] } },
            orderBy: { createdAt: "desc" },
            select: { merchandiseCents: true, status: true }
          }
        }
      })
    : [];
  const sourceByGig = new Map(
    sourceRows.flatMap((row) => {
      if (!row.linkedDeliveryGigId) return [];
      const city =
        resolveSupportedPackagePricingCity({
          deliveryLabel: row.deliveryLabel,
          typedAddress: row.deliveryLabel,
          customerLatitude: Number(row.deliveryLatitude),
          customerLongitude: Number(row.deliveryLongitude)
        }) ?? "Harare";
      return [
        [
          row.linkedDeliveryGigId,
          presentSourceDelivery({
            deliveryLabel: row.deliveryLabel,
            city,
            deliveryFeeCents: row.deliveryFeeCents,
            paymentMethod: row.paymentMethod,
            confirmedMerchandiseCents: row.sourcePriceProposals.find((item) => item.status === "CONFIRMED")?.merchandiseCents ?? null,
            proposal: row.sourcePriceProposals.find((item) => item.status === "PROPOSED")
              ? {
                  merchandiseCents: row.sourcePriceProposals.find((item) => item.status === "PROPOSED")!.merchandiseCents,
                  confirmed: false
                }
              : row.sourcePriceProposals.find((item) => item.status === "CONFIRMED")
                ? {
                    merchandiseCents: row.sourcePriceProposals.find((item) => item.status === "CONFIRMED")!.merchandiseCents,
                    confirmed: true
                  }
                : null,
            lines: row.lines.map((line) => ({
              name: line.productNameSnapshot,
              quantity: line.quantity,
              unitPriceCents: line.unitPriceCents
            }))
          })
        ] as const
      ];
    })
  );

  return ranked.map((item) => {
    const sanitized = sanitizeGigForViewer(item.gig, workerId, {
      distanceMiles: item.distanceMiles ?? undefined,
      viewerRoles: [UserRole.WORKER]
    });

    if (item.gig.fulfillmentType === "DELIVERY") {
      const commerce = commerceByGig.get(item.gig.id) ?? null;
      const sourceDelivery =
        item.gig.deliveryJobKind === "SOURCE_AND_DELIVER" ? sourceByGig.get(item.gig.id) : undefined;
      return {
        ...sanitized,
        distanceMiles: item.distanceMiles,
        estimatedResponseMinutes: item.estimatedResponseMinutes,
        offer: buildCourierOfferPayload(item.gig, item.distanceMiles ?? undefined, commerce),
        sourceDelivery,
        commercePickup: commerce
          ? {
              shopName: commerce.shopName,
              items: [],
              merchantConfirmed: true,
              confirmationRequired: false,
              itemsConfirmed: false,
              problemReported: false,
              pickupCount: commerce.pickupCount,
              paid: commerce.paid,
              collectCash: commerce.collectCash,
              collectCents: commerce.collectCash ? undefined : 0,
              paymentLabel: commerce.paymentLabel
            }
          : undefined
      };
    }

    return {
      ...sanitized,
      distanceMiles: item.distanceMiles,
      estimatedResponseMinutes: item.estimatedResponseMinutes
    };
  });

}

export async function acceptGig(gigId: string, workerId: string, io?: Server) {
  return expressWorkerInterest(gigId, workerId, undefined, io);
}



const workerTransitions: Partial<Record<GigStatus, GigStatus>> = {

  WORKER_ASSIGNED: GigStatus.WORKER_EN_ROUTE,

  WORKER_EN_ROUTE: GigStatus.WORKER_ARRIVED,

  WORKER_ARRIVED: GigStatus.IN_PROGRESS,

  IN_PROGRESS: GigStatus.WAITING_CUSTOMER_CONFIRMATION

};



const CANCELLABLE_STATUSES: GigStatus[] = [

  GigStatus.POSTED,

  GigStatus.SEARCHING_FOR_WORKER,

  GigStatus.WORKER_SELECTED,

  GigStatus.WORKER_ASSIGNED,

  /** Client may cancel after Start Travel (grace / fee handled in applyClientCancellation). */
  GigStatus.WORKER_EN_ROUTE

];



function notificationForStatus(
  status: GigStatus,
  gigTitle: string,
  fulfillmentType?: string
): NotificationPayload | null {
  const isDelivery = fulfillmentType === "DELIVERY";

  switch (status) {
    case GigStatus.WORKER_EN_ROUTE:
      if (isDelivery) return null;
      return {
            type: "WORKER_EN_ROUTE",
            title: "Worker on the way",
            body: `Your worker is heading to "${gigTitle}".`,
            gigId: undefined
          };

    case GigStatus.WORKER_ARRIVED:
      if (isDelivery) return null;
      return {
            type: "WORKER_ARRIVED",
            title: "Worker arrived",
            body: `Your worker has arrived for "${gigTitle}".`,
            gigId: undefined
          };

    case GigStatus.IN_PROGRESS:
      return {
        type: "GIG_STARTED",
        title: "Gig started",
        body: `Work has started on "${gigTitle}".`,
        gigId: undefined
      };

    case GigStatus.WAITING_CUSTOMER_CONFIRMATION:
      return isDelivery
        ? {
            type: "DELIVERY_AWAITING_CONFIRMATION",
            title: "Package delivered",
            body: "Confirm your delivery is complete, or we’ll finish it automatically shortly.",
            gigId: undefined
          }
        : {
            type: "GIG_REVIEW",
            title: "Review completion",
            body: `Please review and approve completion for "${gigTitle}".`,
            gigId: undefined
          };

    case GigStatus.WAITING_EXTRA_TIME_APPROVAL:
      return {
        type: "ESTIMATED_TIME_REACHED",
        title: "Booked time reached",
        body: `Approve extra time or finish "${gigTitle}".`,
        gigId: undefined
      };

    case GigStatus.COMPLETED:
      return isDelivery
        ? {
            type: "DELIVERY_COMPLETED",
            title: "Delivery complete",
            body: "Your delivery is complete. Thank you for using DUTS Delivery.",
            gigId: undefined
          }
        : {
            type: "GIG_COMPLETED",
            title: "Gig completed",
            body: `"${gigTitle}" was completed successfully.`,
            gigId: undefined
          };

    default:
      return null;
  }
}



interface NotificationPayload {

  type: string;

  title: string;

  body: string;

  gigId?: string;

}



export async function updateGigStatus(
  gigId: string,
  userId: string,
  nextStatus: GigStatus,
  io?: Server,
  location?: { latitude: number; longitude: number; accuracyMeters?: number | null; confirmNearby?: boolean },
  options?: { cancellationReason?: string | null }
) {

  const gig = await prisma.gig.findUniqueOrThrow({

    where: { id: gigId },

    include: { assignments: true }

  });



  const assignment = gig.assignments.find((item) => item.workerId === userId);

  const isClient = gig.clientId === userId;

  const isAssignedWorker = Boolean(assignment);



  if (!isClient && !isAssignedWorker) {

    throw new Error("FORBIDDEN");

  }



  if (isAssignedWorker) {

    if (gig.fulfillmentType === "DELIVERY") {
      // Delivery uses dedicated PIN / drop-off endpoints after arrival at pickup.
      if (
        nextStatus === GigStatus.IN_PROGRESS ||
        nextStatus === GigStatus.WAITING_CUSTOMER_CONFIRMATION ||
        nextStatus === GigStatus.PACKAGE_COLLECTED ||
        nextStatus === GigStatus.EN_ROUTE_TO_DROPOFF ||
        nextStatus === GigStatus.ARRIVED_AT_DROPOFF ||
        nextStatus === GigStatus.COMPLETED
      ) {
        throw new AppError(
          "Use the delivery verification endpoints for this action.",
          409,
          "USE_DELIVERY_ENDPOINTS"
        );
      }
    }

    const expected = workerTransitions[gig.status];

    if (expected !== nextStatus) {

      throw new AppError("This step is not available for the current delivery state.", 409, "INVALID_STATUS_TRANSITION");

    }

    if (nextStatus === GigStatus.WORKER_EN_ROUTE) {
      await assertGigPaymentAuthorized(gigId);
    }

    if (nextStatus === GigStatus.WORKER_ARRIVED || nextStatus === GigStatus.IN_PROGRESS) {
      if (!location) {
        throw new AppError("GPS_REQUIRED", 400, "GPS_REQUIRED", { location: "Location is required for this action." });
      }
      await assertWorkerNearGig(
        gigId,
        location.latitude,
        location.longitude,
        nextStatus === GigStatus.WORKER_ARRIVED ? "arrive" : "start",
        location.accuracyMeters,
        location.confirmNearby
      );
    }

  } else if (nextStatus === GigStatus.CANCELLED) {

    if (gig.fulfillmentType === "DELIVERY") {
      const { assertDeliveryClientCancelAllowed } = await import("./delivery.service.js");
      assertDeliveryClientCancelAllowed(gig.status);
      const deliveryCancellable: GigStatus[] = [
        ...CANCELLABLE_STATUSES,
        GigStatus.WORKER_ARRIVED
      ];
      if (!deliveryCancellable.includes(gig.status)) {
        throw new AppError("CANCEL_NOT_ALLOWED", 409, "CANCEL_NOT_ALLOWED", {
          status: "This delivery can no longer be cancelled."
        });
      }
    } else if (!CANCELLABLE_STATUSES.includes(gig.status)) {

      throw new AppError("CANCEL_NOT_ALLOWED", 409, "CANCEL_NOT_ALLOWED", {

        status: "This gig can no longer be cancelled."

      });

    }

  } else {

    throw new AppError("This step is not available for the current delivery state.", 409, "INVALID_STATUS_TRANSITION");

  }



  if (isClient && nextStatus === GigStatus.CANCELLED && gig.assignments[0]) {

    await prisma.gigAssignment.update({

      where: { id: gig.assignments[0]!.id },

      data: { cancelledAt: new Date() }

    });

  }



  let travelStarted = false;



  if (isClient && nextStatus === GigStatus.CANCELLED) {
    await applyClientCancellation({
      gigId,
      clientId: userId,
      previousStatus: gig.status,
      reason: options?.cancellationReason,
      io
    });
  }



  const updatedGig = await prisma.$transaction(async (tx) => {
    if (isAssignedWorker) {
      await recheckCourierAuthority(tx, userId, { delivery: gig.fulfillmentType === "DELIVERY", gigId });
      if (assignment && nextStatus === GigStatus.WORKER_EN_ROUTE) {
        await tx.gigAssignment.update({ where: { id: assignment.id }, data: { enRouteAt: new Date() } });
        travelStarted = true;
      }
      if (assignment && nextStatus === GigStatus.WORKER_ARRIVED) {
        await tx.gigAssignment.update({
          where: { id: assignment.id },
          data: { arrivedAt: new Date(), startLatitude: location?.latitude, startLongitude: location?.longitude }
        });
      }
      if (assignment && nextStatus === GigStatus.IN_PROGRESS) {
        await tx.gigAssignment.update({
          where: { id: assignment.id },
          data: { startedAt: new Date(), startLatitude: location?.latitude, startLongitude: location?.longitude }
        });
      }
      if (assignment && nextStatus === GigStatus.WAITING_CUSTOMER_CONFIRMATION) {
        await tx.gigAssignment.update({
          where: { id: assignment.id },
          data: {
            endedAt: new Date(),
            completedAt: new Date(),
            endLatitude: location?.latitude,
            endLongitude: location?.longitude
          }
        });
        await tx.gig.update({
          where: { id: gigId },
          data: { autoApproveAt: new Date(Date.now() + 24 * 60 * 60 * 1000) }
        });
      }
      if (assignment && nextStatus === GigStatus.COMPLETED) {
        await tx.gigAssignment.update({ where: { id: assignment.id }, data: { completedAt: new Date() } });
        await tx.workerProfile.updateMany({ where: { userId }, data: { completedGigCount: { increment: 1 } } });
      }
    } else if (isClient) {
      await recheckLiveAccount(tx, userId);
    }
    const updated = await tx.gig.update({

    where: { id: gigId },

    data: { status: nextStatus },

    include: {

      client: true,

      serviceCategory: true,

      assignments: {

        include: {

          worker: {

            select: {

              id: true,

              fullName: true,

              email: true,

              phoneNumber: true,

              workerProfile: {

                select: {

                  ratingAverage: true,

                  completedGigCount: true,

                  currentLatitude: true,

                  currentLongitude: true

                }

              }

            }

          }

        }

      },

      payment: true

    }

  });
    if (nextStatus === GigStatus.CANCELLED) {
      const { cancelLinkedSourceCheckout } = await import("../commerce/source-delivery.service.js");
      await cancelLinkedSourceCheckout(tx, gigId);
    }
    return updated;
  });

  if (travelStarted) {
    await markTravelStarted(gigId, io);
  }
  if (assignment && nextStatus === GigStatus.WORKER_ARRIVED) {
    logDutsFlow("COURIER_ARRIVAL", {
      gigId,
      userId,
      userRole: "WORKER",
      fulfillmentType: gig.fulfillmentType,
      stop: "pickup",
      accuracyMeters: location?.accuracyMeters ?? null
    });
  }

  if (nextStatus === GigStatus.COMPLETED) {
    await processWorkerPayout(gigId);
  }



  if (nextStatus === GigStatus.IN_PROGRESS && io) {
    void checkTimerThreshold(gigId, io);
  }

  // Never broadcast verification PINs over generic status channels.
  const { pickupPin: _pickupPin, deliveryPin: _deliveryPin, ...safeGig } = updatedGig as typeof updatedGig & {
    pickupPin?: string | null;
    deliveryPin?: string | null;
  };
  const gigWithoutPins = {
    ...safeGig,
    pickupPin: undefined,
    deliveryPin: undefined
  };

  if (io) {

    const notice = notificationForStatus(nextStatus, updatedGig.title, updatedGig.fulfillmentType);

    if (notice) {

      notifyUser(io, updatedGig.clientId, { ...notice, gigId: updatedGig.id });

    }

    io.to(`gig:${updatedGig.id}`).to(`user:${updatedGig.clientId}`).emit("gig:status", { gig: gigWithoutPins });

  }



  return gigWithoutPins;

}



export async function listClientGigs(clientId: string) {
  const gigs = await prisma.gig.findMany({
    where: { clientId },
    include: {
      serviceCategory: true,
      payment: { select: { status: true, amountCents: true } },
      assignments: { where: { cancelledAt: null }, include: { worker: true } }
    },
    orderBy: { createdAt: "desc" },
    take: 50
  });

  return gigs.map((gig) =>
    sanitizeGigForViewer(gig, clientId, { viewerRoles: [UserRole.CLIENT] })
  );
}



export async function listWorkerGigs(workerId: string) {
  const gigs = await prisma.gig.findMany({
    where: {
      OR: [
        { assignments: { some: { workerId, cancelledAt: null } } },
        {
          assignedWorkerId: workerId,
          status: {
            in: [
              GigStatus.WORKER_SELECTED,
              GigStatus.WORKER_ASSIGNED,
              GigStatus.WORKER_EN_ROUTE,
              GigStatus.WORKER_ARRIVED,
              GigStatus.PACKAGE_COLLECTED,
              GigStatus.EN_ROUTE_TO_DROPOFF,
              GigStatus.ARRIVED_AT_DROPOFF,
              GigStatus.IN_PROGRESS,
              GigStatus.WAITING_EXTRA_TIME_APPROVAL,
              GigStatus.WAITING_CUSTOMER_CONFIRMATION,
              GigStatus.COMPLETED,
              GigStatus.DISPUTED
            ]
          }
        }
      ]
    },
    include: {
      serviceCategory: true,
      client: true,
      assignments: { where: { workerId, cancelledAt: null }, include: { worker: true } }
    },
    orderBy: { createdAt: "desc" },
    take: 50
  });

  return gigs.map((gig) =>
    sanitizeGigForViewer(gig, workerId, { viewerRoles: [UserRole.WORKER] })
  );
}



const gigDetailInclude = {

  serviceCategory: true,

  client: { select: { id: true, fullName: true, email: true, phoneNumber: true } },

  assignments: {

    where: { cancelledAt: null },

    orderBy: { acceptedAt: "desc" },

    include: {

      worker: {

        select: {

          id: true,

          fullName: true,

          email: true,

          phoneNumber: true,

          workerProfile: {

            select: {

              ratingAverage: true,

              completedGigCount: true,

              currentLatitude: true,

              currentLongitude: true

            }

          }

        }

      }

    }

  },

  payment: { select: { status: true, amountCents: true } },

  chatThread: { select: { id: true } }

} as const;



export async function getGigDetail(gigId: string, userId: string) {

  const gig = await prisma.gig.findUniqueOrThrow({

    where: { id: gigId },

    include: gigDetailInclude

  });



  const isClient = gig.clientId === userId;

  const isAssignedWorker = gig.assignments.some((assignment) => assignment.workerId === userId);

  const isSearchingGig = SEARCHING_STATUSES.includes(gig.status);

  const viewer = await prisma.user.findUnique({

    where: { id: userId },

    include: { workerProfile: true }

  });

  const isApprovedWorker =
    Boolean(viewer?.roles.includes(UserRole.WORKER)) &&
    viewer?.accountStatus !== AccountStatus.SUSPENDED &&
    viewer?.accountStatus !== AccountStatus.DELETED &&
    viewer?.workerProfile?.courierApprovalStatus === "APPROVED";

  if (gig.deliveryJobKind === "SOURCE_AND_DELIVER" && !isClient && !isAssignedWorker) {
    const { isSourceDeliveryPilotCourier } = await import("../commerce/source-delivery-pilot.js");
    const sourceEligible =
      isApprovedWorker &&
      Boolean(viewer?.workerProfile?.deliveryEligible) &&
      ["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"].includes(String(viewer?.workerProfile?.transportMode ?? ""));
    if (!viewer || !isSourceDeliveryPilotCourier(viewer) || !sourceEligible) {
      throw new Error("FORBIDDEN");
    }
  }



  if (!isClient && !isAssignedWorker) {

    if (!(isApprovedWorker && isSearchingGig)) {

      throw new Error("FORBIDDEN");

    }

    const workerLat = Number(viewer!.workerProfile!.currentLatitude);
    const workerLng = Number(viewer!.workerProfile!.currentLongitude);
    const travelRadiusMiles = Number(viewer!.workerProfile!.travelDistanceMiles);
    const deliveryOpen =
      gig.fulfillmentType === "DELIVERY" &&
      Boolean(viewer!.workerProfile!.deliveryEligible) &&
      ["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"].includes(String(viewer!.workerProfile!.transportMode ?? ""));

    if (deliveryOpen) {
      if (gig.clientId === userId) {
        throw new AppError("You can't accept your own job.", 403, "OWN_JOB");
      }
      if (await hasActiveWork(userId, prisma, gig.id)) {
        throw new AppError("Finish your current delivery before taking another.", 409, "GIG_NOT_AVAILABLE", {
          gig: "Finish your current delivery before taking another."
        });
      }
      const covers = personCoversDeliveryStops(
        {
          userId,
          latitude: Number.isFinite(workerLat) ? workerLat : null,
          longitude: Number.isFinite(workerLng) ? workerLng : null,
          locationUpdatedAt: viewer?.workerProfile?.locationUpdatedAt ?? null,
          methods: viewer?.workerProfile?.transportMode ? [String(viewer.workerProfile.transportMode)] : []
        },
        deliveryStops(gig)
      );
      if (!covers) {
        throw new AppError("This delivery is no longer available.", 409, "GIG_NOT_AVAILABLE", {
          gig: "This gig is no longer available."
        });
      }
      const distanceMiles =
        Number.isFinite(workerLat) && Number.isFinite(workerLng)
          ? Math.round(haversineMiles(workerLat, workerLng, Number(gig.latitude), Number(gig.longitude)) * 10) / 10
          : undefined;
      return attachCommercePickupContext(
        sanitizeGigForViewer(gig, userId, {
          distanceMiles,
          viewerRoles: viewer?.roles,
          isAdmin: viewer?.roles.includes(UserRole.ADMIN)
        })
      );
    }

    if (!Number.isFinite(workerLat) || !Number.isFinite(workerLng)) {
      throw new AppError("WORKER_LOCATION_REQUIRED", 400, "WORKER_LOCATION_REQUIRED", {
        location: "Set your current location before viewing nearby gigs."
      });
    }

    const gigRadiusMiles = getGigMatchingRadiusMiles(gig.urgency, gig.size);
    if (
      !isWithinMatchingRadius(
        workerLat,
        workerLng,
        Number(gig.latitude),
        Number(gig.longitude),
        gigRadiusMiles,
        travelRadiusMiles
      )
    ) {
      throw new AppError("GIG_TOO_FAR", 403, "GIG_TOO_FAR", {
        location: "This gig is outside your travel radius."
      });
    }

    const distanceMiles = Math.round(
      haversineMiles(workerLat, workerLng, Number(gig.latitude), Number(gig.longitude)) * 10
    ) / 10;

    return attachCommercePickupContext(
      sanitizeGigForViewer(gig, userId, {
        distanceMiles,
        viewerRoles: viewer?.roles,
        isAdmin: viewer?.roles.includes(UserRole.ADMIN)
      })
    );

  }

  if (isClient) {
    void maybeNotifyGracePeriodExpired(gigId, userId);
  }

  return attachCommercePickupContext(
    sanitizeGigForViewer(gig, userId, {
      viewerRoles: viewer?.roles,
      isAdmin: viewer?.roles.includes(UserRole.ADMIN)
    })
  );

}



export async function listChatMessages(gigId: string, userId: string) {
  await getGigDetail(gigId, userId);

  const thread = await prisma.chatThread.upsert({
    where: { gigId },
    create: { gigId },
    update: {},
    include: {
      messages: {
        include: { sender: { select: { id: true, fullName: true } } },
        orderBy: { createdAt: "asc" },
        take: 200
      }
    }
  });

  return thread.messages;
}

export async function sendChatMessage(gigId: string, userId: string, body: string, io: Server) {
  const { persistAndBroadcastChatMessage } = await import("../realtime/realtime.service.js");
  return persistAndBroadcastChatMessage(io, { gigId, senderId: userId, body });
}

function commerceCourierPayment(order: {
  paymentStatus: string;
  paymentMethod: string;
  totalCents: number;
}) {
  const paid = order.paymentStatus === "PAID";
  return {
    paid,
    collectCash: !paid,
    collectCents: paid ? 0 : order.totalCents,
    paymentLabel: paid ? "PAID ✓" : "CASH ON DELIVERY"
  };
}

function commerceCourierWarning(order: {
  notes: string | null;
  merchantAcceptedAt: Date | null;
}): string | null {
  const merchantConfirmed = Boolean(order.merchantAcceptedAt);
  if (hasFulfillmentNote(order.notes, FULFILLMENT_NOTE.MERCHANT_NOTIFY_FAILED) && !merchantConfirmed) {
    return "SHOP HAS NOT RECEIVED/CONFIRMED THE DIGITAL ORDER. Please confirm the items with the shop before collecting.";
  }
  if (isAssistedFulfillment(order.notes) && !merchantConfirmed) {
    return "SHOP HAS NOT CONFIRMED THIS ORDER. Please confirm the items with the shop before collecting.";
  }
  return null;
}

async function attachCommercePickupContext<T extends { id: string; status?: string }>(gig: T) {
  const { findCheckoutForGig, currentChildOrderForGig } = await import(
    "../commerce/multi-shop-checkout.service.js"
  );
  const checkout = await findCheckoutForGig(gig.id);
  const deliveryJobKind = (gig as { deliveryJobKind?: string }).deliveryJobKind;
  if (deliveryJobKind === "SOURCE_AND_DELIVER" && checkout && checkout.lines.length > 0) {
    const { presentSourceDelivery, resolveSupportedPackagePricingCity } = await import("@gigflow/shared");
    const proposals = await prisma.sourcePriceProposal.findMany({
      where: { checkoutId: checkout.id, status: { in: ["PROPOSED", "CONFIRMED"] } },
      orderBy: { createdAt: "desc" }
    });
    const pending = proposals.find((item) => item.status === "PROPOSED");
    const confirmed = proposals.find((item) => item.status === "CONFIRMED");
    const city =
      resolveSupportedPackagePricingCity({
        deliveryLabel: checkout.deliveryLabel,
        typedAddress: checkout.deliveryLabel,
        customerLatitude: Number(checkout.deliveryLatitude),
        customerLongitude: Number(checkout.deliveryLongitude)
      }) ?? "Harare";
    return {
      ...gig,
      deliveryJobKind: "SOURCE_AND_DELIVER" as const,
      sourceDelivery: presentSourceDelivery({
        deliveryLabel: checkout.deliveryLabel,
        city,
        deliveryFeeCents: checkout.deliveryFeeCents,
        lines: checkout.lines.map((line) => ({
          name: line.productNameSnapshot,
          quantity: line.quantity,
          unitPriceCents: line.unitPriceCents
        })),
        paymentMethod: checkout.paymentMethod,
        confirmedMerchandiseCents: confirmed?.merchandiseCents ?? null,
        proposal: pending
          ? { merchandiseCents: pending.merchandiseCents, confirmed: false }
          : confirmed
            ? { merchandiseCents: confirmed.merchandiseCents, confirmed: true }
            : null
      })
    };
  }
  if (checkout) {
    const current = await currentChildOrderForGig(gig.id);
    const order = current ?? checkout.orders[0];
    if (!order) return gig;
    const confirmationRequired = isAssistedPickupConfirmationRequired({
      notes: order.notes,
      merchantAcceptedAt: order.merchantAcceptedAt
    });
    const problemReported = hasFulfillmentNote(order.notes, FULFILLMENT_NOTE.PICKUP_PROBLEM);
    const merchantConfirmed = Boolean(order.merchantAcceptedAt);
    const stops = checkout.pickupStops
      .slice()
      .sort((a, b) => a.sequence - b.sequence)
      .map((s) => {
        const child = checkout.orders.find((o) => o.id === s.commerceOrderId);
        return {
          shopName: child?.merchant.name ?? "Shop",
          sequence: s.sequence,
          status: s.status,
          current: s.commerceOrderId === order.id
        };
      });
    const pickupCount = stops.length;
    const pickupIndex = (stops.find((s) => s.current)?.sequence ?? 0) + 1;
    const itemCount = checkout.orders.reduce(
      (n, o) => n + o.items.reduce((m, i) => m + i.quantity, 0),
      0
    );
    return {
      ...gig,
      commercePickup: {
        shopName: order.merchant.name,
        items: order.items.map((i) => ({
          name: i.productNameSnapshot,
          quantity: i.quantity,
          flavorLine: formatFlavorFulfillmentLine(i.flavorPreference, i.flavorNameSnapshot)
        })),
        merchantConfirmed,
        confirmationRequired,
        itemsConfirmed: hasFulfillmentNote(order.notes, FULFILLMENT_NOTE.PICKUP_CONFIRMED),
        problemReported,
        pickupIndex,
        pickupCount,
        headline: `${pickupCount} pickup${pickupCount === 1 ? "" : "s"} · ${itemCount} item${itemCount === 1 ? "" : "s"}`,
        currentLabel: `Pickup ${pickupIndex} of ${pickupCount}`,
        stops,
        warning: commerceCourierWarning(order),
        ...commerceCourierPayment(order)
      }
    };
  }

  const order = await prisma.commerceOrder.findFirst({
    where: { linkedDeliveryGigId: gig.id },
    include: {
      items: { select: { productNameSnapshot: true, quantity: true, flavorPreference: true, flavorNameSnapshot: true } },
      merchant: { select: { name: true } }
    }
  });
  if (!order) return gig;
  const confirmationRequired = isAssistedPickupConfirmationRequired({
    notes: order.notes,
    merchantAcceptedAt: order.merchantAcceptedAt
  });
  const problemReported = hasFulfillmentNote(order.notes, FULFILLMENT_NOTE.PICKUP_PROBLEM);
  const merchantConfirmed = Boolean(order.merchantAcceptedAt);
  return {
    ...gig,
    commercePickup: {
      shopName: order.merchant.name,
      items: order.items.map((i) => ({
        name: i.productNameSnapshot,
        quantity: i.quantity,
        flavorLine: formatFlavorFulfillmentLine(i.flavorPreference, i.flavorNameSnapshot)
      })),
      merchantConfirmed,
      confirmationRequired,
      itemsConfirmed: hasFulfillmentNote(order.notes, FULFILLMENT_NOTE.PICKUP_CONFIRMED),
      problemReported,
      pickupIndex: 1,
      pickupCount: 1,
      headline: `${order.items.reduce((n, i) => n + i.quantity, 0)} items`,
      warning: commerceCourierWarning(order),
      ...commerceCourierPayment(order)
    }
  };
}


