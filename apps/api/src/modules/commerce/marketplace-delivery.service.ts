import { randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { CommerceOrderStatus, type CommerceCheckout, type CommerceOrder } from "@prisma/client";
import { classifyDeliveryReach, deliveryPriceGuidance, distanceKmBetween, formatBigieUsd, type PriceGuidance } from "@gigflow/shared";
import { configuredMinDeliveryFeeCents, parseConfiguredNewDeliveryFeeCents, parseConfiguredNewDeliveryUsdToCents } from "../bigie/min-delivery-fee.js";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { issueBigiePins } from "../bigie/bigie-pins.js";
import { DUTS_CITY_SEEDS, SHOPPING_AREA_MATCH_KM } from "./shopping-areas.js";

/**
 * Off unless BIGIE_MARKETPLACE_ORDERS=true.
 * Production is left unset, so an older checkout keeps its calculated delivery fee and courier gig.
 * A marketplace order uses the existing Bigie task. It does not open a second delivery lifecycle.
 */
export function bigieMarketplaceOrdersEnabled(): boolean {
  return process.env.BIGIE_MARKETPLACE_ORDERS === "true";
}

const DISPATCHABLE = new Set<string>([
  CommerceOrderStatus.READY_FOR_PICKUP,
  CommerceOrderStatus.COURIER_ASSIGNED,
  CommerceOrderStatus.PICKED_UP,
  CommerceOrderStatus.OUT_FOR_DELIVERY
]);

const PAYABLE = new Set(["DUE_ON_DELIVERY", "PAID", "CAPTURED", "AUTHORIZED", "NOT_REQUIRED"]);

type Db = Prisma.TransactionClient | typeof prisma;

type MerchantPoint = {
  name: string;
  locationLabel: string;
  latitude: unknown;
  longitude: unknown;
};

type ItemLine = { productNameSnapshot: string; quantity: number };

export function explicitProposedDeliveryFee(value: unknown): number | null {
  if (!bigieMarketplaceOrdersEnabled()) return null;
  return parseConfiguredNewDeliveryFeeCents(value);
}

/** Reply 1 accepts the suggestion. Any other reply must be a dollar amount. */
export function whatsAppDeliveryFeeReply(text: string, suggestionCents: number | null): number | null {
  const trimmed = text.trim();
  const minCents = configuredMinDeliveryFeeCents();
  if (trimmed === "1" && suggestionCents != null && suggestionCents >= minCents) return suggestionCents;
  return parseConfiguredNewDeliveryUsdToCents(trimmed);
}

export function whatsAppDeliveryFeePrompt(suggestionCents: number | null): string {
  const minCents = configuredMinDeliveryFeeCents();
  const suggestion = suggestionCents != null && suggestionCents >= minCents ? suggestionCents : null;
  if (suggestion == null) {
    return `Confirm the delivery fee before this order is placed. Send an amount of at least ${formatBigieUsd(minCents)}.`;
  }
  const amount = formatBigieUsd(suggestion);
  return `Confirm the delivery fee before this order is placed.\nSuggested fee: ${amount}.\nReply 1 to use ${amount}, or send your own amount such as 5.00.`;
}

function finite(value: unknown): number | null {
  if (value == null) return null;
  const parsed = typeof value === "number" ? value : typeof value === "object" && value && "toNumber" in value ? (value as { toNumber: () => number }).toNumber() : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function cityNear(lat: number | null, lng: number | null, label: string | null | undefined): string | null {
  const text = label?.trim().toLowerCase() ?? "";
  const named = DUTS_CITY_SEEDS.find((city) => text.includes(city.name.toLowerCase()));
  if (named) return named.name;
  if (lat == null || lng == null) return null;
  const near = DUTS_CITY_SEEDS.find(
    (city) => distanceKmBetween({ latitude: lat, longitude: lng }, { latitude: city.lat, longitude: city.lng }) <= SHOPPING_AREA_MATCH_KM
  );
  return near?.name ?? null;
}

export function marketplaceReach(input: {
  merchant: MerchantPoint;
  deliveryLabel: string;
  deliveryLat: number | null;
  deliveryLng: number | null;
}): { pickupCity: string | null; destinationCity: string | null; reach: "LOCAL" | "CITY_TO_CITY" | null } {
  const pickupCity = cityNear(finite(input.merchant.latitude), finite(input.merchant.longitude), input.merchant.locationLabel);
  const destinationCity = cityNear(input.deliveryLat, input.deliveryLng, input.deliveryLabel);
  return { pickupCity, destinationCity, reach: classifyDeliveryReach(pickupCity, destinationCity) };
}

export async function marketplaceCheckoutGuidance(input: {
  merchantId: string | null;
  deliveryLabel: string | null;
  deliveryLat: number;
  deliveryLng: number;
  subtotalCents: number;
}): Promise<{ enabled: true; guidance: PriceGuidance; productSubtotalCents: number } | null> {
  if (!bigieMarketplaceOrdersEnabled() || !input.merchantId) return null;
  const merchant = await prisma.merchant.findUnique({
    where: { id: input.merchantId },
    select: { name: true, locationLabel: true, latitude: true, longitude: true }
  });
  if (!merchant) return null;
  const settings = await prisma.platformSetting.findUnique({ where: { id: "default" } });
  const reach = marketplaceReach({
    merchant,
    deliveryLabel: input.deliveryLabel ?? "",
    deliveryLat: input.deliveryLat,
    deliveryLng: input.deliveryLng
  });
  return {
    enabled: true,
    productSubtotalCents: input.subtotalCents,
    guidance: deliveryPriceGuidance({
      reach: reach.reach,
      pickup: { lat: finite(merchant.latitude), lng: finite(merchant.longitude) },
      destination: { lat: input.deliveryLat, lng: input.deliveryLng },
      distance: settings
        ? {
            baseFeeCents: settings.deliveryBaseFeeCents,
            pricePerKmCents: settings.deliveryPricePerKmCents,
            minimumFeeCents: settings.deliveryMinimumFeeCents,
            maxDistanceKm: Number(settings.deliveryMaxDistanceKm)
          }
        : null,
      localGuidanceCents: settings?.bigieLocalGuidanceCents ?? null,
      cityGuidanceCents: settings?.bigieCityGuidanceCents ?? null
    })
  };
}

function publicSummary(items: ItemLine[]): string {
  const count = items.reduce((sum, item) => sum + item.quantity, 0);
  return count > 0 ? `Marketplace delivery, ${count} item${count === 1 ? "" : "s"}` : "Marketplace delivery";
}

async function writeTask(
  db: Db,
  input: {
    customerId: string;
    idempotencyKey: string;
    proposedCents: number;
    productSubtotalCents: number;
    quantity: number;
    merchant: MerchantPoint;
    deliveryLabel: string;
    deliveryLat: number | null;
    deliveryLng: number | null;
    commerceOrderId?: string;
    commerceCheckoutId?: string;
    items: ItemLine[];
  }
) {
  if (input.commerceOrderId && input.commerceCheckoutId) {
    throw new AppError("A delivery can belong to one order.", 409, "MARKETPLACE_TASK_CONFLICT");
  }
  const existing = await db.bigieTask.findUnique({
    where: { customerId_idempotencyKey: { customerId: input.customerId, idempotencyKey: input.idempotencyKey } }
  });
  if (existing) return existing;
  const id = randomUUID();
  const pins = issueBigiePins(id);
  const reach = marketplaceReach({
    merchant: input.merchant,
    deliveryLabel: input.deliveryLabel,
    deliveryLat: input.deliveryLat,
    deliveryLng: input.deliveryLng
  });
  const pickupLat = finite(input.merchant.latitude);
  const pickupLng = finite(input.merchant.longitude);
  const coordinate = pickupLat != null && pickupLng != null && input.deliveryLat != null && input.deliveryLng != null;
  return db.bigieTask.create({
    data: {
      id,
      customerId: input.customerId,
      idempotencyKey: input.idempotencyKey,
      status: "OPEN_FOR_OFFERS",
      category: "PICKUP",
      handoff: true,
      publicDescription: publicSummary(input.items),
      description: publicSummary(input.items),
      preferredTime: "As soon as possible",
      timingMode: "ASAP",
      locationArea: input.merchant.locationLabel.slice(0, 120),
      locationCity: reach.pickupCity,
      locationCountry: "ZW",
      locationLat: pickupLat,
      locationLng: pickupLng,
      destinationCity: reach.destinationCity,
      destinationCountry: "ZW",
      destinationLat: input.deliveryLat,
      destinationLng: input.deliveryLng,
      destinationLine: input.deliveryLabel.slice(0, 200),
      deliveryScope: "LOCAL",
      deliveryReach: reach.reach,
      serviceability: coordinate ? "COORDINATE" : "MANUAL",
      customerOfferCents: input.proposedCents,
      declaredValueCents: input.productSubtotalCents,
      parcelQuantity: Math.min(99, Math.max(1, input.quantity)),
      itemCategory: "OTHER",
      recommendTransport: true,
      sizeDeclared: false,
      goodsMovement: true,
      commerceOrderId: input.commerceOrderId ?? null,
      commerceCheckoutId: input.commerceCheckoutId ?? null,
      confirmedAt: new Date(),
      pickupPin: pins.pickupHash,
      deliveryPin: pins.deliveryHash
    }
  });
}

export async function attachOrderMarketplaceTask(
  db: Db,
  order: CommerceOrder & { merchant: MerchantPoint; items: ItemLine[] },
  proposedCents: number,
  idempotencyKey?: string | null
) {
  if (!order.customerId || order.checkoutId) return null;
  const task = await writeTask(db, {
    customerId: order.customerId,
    idempotencyKey: idempotencyKey ? `marketplace:${idempotencyKey}` : `marketplace-order:${order.id}`,
    proposedCents,
    productSubtotalCents: order.subtotalCents,
    quantity: order.items.reduce((sum, item) => sum + item.quantity, 0),
    merchant: order.merchant,
    deliveryLabel: order.deliveryLabel,
    deliveryLat: finite(order.deliveryLatitude),
    deliveryLng: finite(order.deliveryLongitude),
    commerceOrderId: order.id,
    items: order.items
  });
  if (order.proposedDeliveryFeeCents !== proposedCents) {
    await db.commerceOrder.update({
      where: { id: order.id },
      data: { proposedDeliveryFeeCents: proposedCents }
    });
  }
  return task;
}

export async function attachCheckoutMarketplaceTask(
  db: Db,
  checkout: CommerceCheckout,
  merchant: MerchantPoint,
  items: ItemLine[],
  proposedCents: number,
  idempotencyKey?: string | null
) {
  if (!checkout.customerId) return null;
  const task = await writeTask(db, {
    customerId: checkout.customerId,
    idempotencyKey: idempotencyKey ? `marketplace:${idempotencyKey}` : `marketplace-checkout:${checkout.id}`,
    proposedCents,
    productSubtotalCents: checkout.itemsSubtotalCents,
    quantity: items.reduce((sum, item) => sum + item.quantity, 0),
    merchant,
    deliveryLabel: checkout.deliveryLabel,
    deliveryLat: finite(checkout.deliveryLatitude),
    deliveryLng: finite(checkout.deliveryLongitude),
    commerceCheckoutId: checkout.id,
    items
  });
  await db.commerceCheckout.update({
    where: { id: checkout.id },
    data: { proposedDeliveryFeeCents: proposedCents }
  });
  return task;
}

export async function findMarketplaceReplay(customerId: string, idempotencyKey: string) {
  return prisma.bigieTask.findUnique({
    where: { customerId_idempotencyKey: { customerId, idempotencyKey: `marketplace:${idempotencyKey}` } },
    select: { id: true, commerceOrderId: true, commerceCheckoutId: true }
  });
}

const CANCEL_INSTEAD = new Set(["DRAFT", "OPEN_FOR_OFFERS", "OFFER_ACCEPTED"]);

export async function cancelMarketplaceDelivery(db: Db, taskId: string | null | undefined, reason: string) {
  if (!taskId) return;
  const task = await db.bigieTask.findUnique({ where: { id: taskId }, select: { id: true, status: true, customerId: true } });
  if (!task || !CANCEL_INSTEAD.has(task.status)) return;
  await db.bigieTask.update({
    where: { id: task.id },
    data: { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: reason, cancelledByUserId: task.customerId }
  });
  await db.bigieTripBooking.updateMany({
    where: { taskId: task.id, status: "ACCEPTED", settlementStatus: "ROUTE_RESERVED" },
    data: { status: "CANCELLED", reservedWeightGrams: 0, reservedParcels: 0 }
  });
}

export async function assertMarketplaceDispatchAllowed(db: Db, taskId: string) {
  const task = await db.bigieTask.findUnique({
    where: { id: taskId },
    select: { commerceOrderId: true, commerceCheckoutId: true }
  });
  if (!task?.commerceOrderId && !task?.commerceCheckoutId) return;
  const orders = task.commerceOrderId
    ? [await db.commerceOrder.findUnique({ where: { id: task.commerceOrderId } })]
    : await db.commerceOrder.findMany({ where: { checkoutId: task.commerceCheckoutId } });
  const checkout = task.commerceCheckoutId
    ? await db.commerceCheckout.findUnique({ where: { id: task.commerceCheckoutId } })
    : null;
  const live = orders.filter((order): order is CommerceOrder => order != null && order.status !== CommerceOrderStatus.MERCHANT_REJECTED);
  if (!live.length) throw new AppError("This order is not ready for delivery.", 409, "ORDER_NOT_READY");
  const payment = checkout?.paymentStatus ?? live[0]?.paymentStatus;
  if (!payment || !PAYABLE.has(payment)) {
    throw new AppError("This order is not ready for delivery.", 409, "ORDER_NOT_READY");
  }
  if (live.some((order) => !DISPATCHABLE.has(order.status))) {
    throw new AppError("The shop has not released this order for delivery.", 409, "ORDER_NOT_READY");
  }
}

export async function syncMarketplaceOrder(db: Db, taskId: string, next: "COURIER_ASSIGNED" | "PICKED_UP" | "OUT_FOR_DELIVERY" | "DELIVERED", agreedCents?: number) {
  const task = await db.bigieTask.findUnique({
    where: { id: taskId },
    select: { commerceOrderId: true, commerceCheckoutId: true }
  });
  if (!task?.commerceOrderId && !task?.commerceCheckoutId) return;
  const orders = task.commerceOrderId
    ? [await db.commerceOrder.findUnique({ where: { id: task.commerceOrderId } })].filter((order): order is CommerceOrder => Boolean(order))
    : await db.commerceOrder.findMany({ where: { checkoutId: task.commerceCheckoutId ?? undefined } });
  for (const order of orders) {
    if (order.status === CommerceOrderStatus.CANCELLED || order.status === CommerceOrderStatus.MERCHANT_REJECTED) continue;
    if (next === "DELIVERED") {
      await db.commerceOrder.update({
        where: { id: order.id },
        data: { status: CommerceOrderStatus.DELIVERED, deliveredAt: new Date() }
      });
      continue;
    }
    if (next === "COURIER_ASSIGNED" && agreedCents != null && !order.checkoutId) {
      const total = order.subtotalCents + agreedCents + order.serviceFeeCents;
      await db.commerceOrder.update({
        where: { id: order.id },
        data: {
          deliveryFeeCents: agreedCents,
          totalCents: total,
          ...(order.status === CommerceOrderStatus.READY_FOR_PICKUP ? { status: CommerceOrderStatus.COURIER_ASSIGNED } : {})
        }
      });
      continue;
    }
    if (order.status === CommerceOrderStatus.READY_FOR_PICKUP && next === "COURIER_ASSIGNED") {
      await db.commerceOrder.update({ where: { id: order.id }, data: { status: CommerceOrderStatus.COURIER_ASSIGNED } });
      continue;
    }
    if (
      (next === "PICKED_UP" || next === "OUT_FOR_DELIVERY") &&
      (order.status === CommerceOrderStatus.COURIER_ASSIGNED || order.status === CommerceOrderStatus.READY_FOR_PICKUP || order.status === CommerceOrderStatus.PICKED_UP)
    ) {
      await db.commerceOrder.update({ where: { id: order.id }, data: { status: next } });
    }
  }
  if (task.commerceCheckoutId && next === "DELIVERED") {
    await db.commerceCheckout.update({
      where: { id: task.commerceCheckoutId },
      data: { status: "DELIVERED", deliveredAt: new Date() }
    });
  }
  if (task.commerceCheckoutId && agreedCents != null && next === "COURIER_ASSIGNED") {
    const checkout = await db.commerceCheckout.findUnique({ where: { id: task.commerceCheckoutId } });
    if (checkout) {
      await db.commerceCheckout.update({
        where: { id: checkout.id },
        data: {
          deliveryFeeCents: agreedCents,
          totalCents: checkout.itemsSubtotalCents + agreedCents + checkout.serviceFeeCents
        }
      });
    }
  }
}

export async function marketplaceJobDetails(taskIds: string[]) {
  const details = new Map<string, { marketplace: true; marketplaceLabel: string; merchantName: string; items: Array<{ name: string; quantity: number }>; collectionNote: string }>();
  if (!taskIds.length) return details;
  const tasks = await prisma.bigieTask.findMany({
    where: { id: { in: taskIds }, OR: [{ commerceOrderId: { not: null } }, { commerceCheckoutId: { not: null } }] },
    select: { id: true, commerceOrderId: true, commerceCheckoutId: true }
  });
  const orderIds = tasks.map((task) => task.commerceOrderId).filter((id): id is string => Boolean(id));
  const checkoutIds = tasks.map((task) => task.commerceCheckoutId).filter((id): id is string => Boolean(id));
  const orders = orderIds.length
    ? await prisma.commerceOrder.findMany({
        where: { id: { in: orderIds } },
        include: { merchant: { select: { name: true } }, items: { select: { productNameSnapshot: true, quantity: true } } }
      })
    : [];
  const checkouts = checkoutIds.length
    ? await prisma.commerceCheckout.findMany({
        where: { id: { in: checkoutIds } },
        include: { orders: { include: { merchant: { select: { name: true } }, items: { select: { productNameSnapshot: true, quantity: true } } } } }
      })
    : [];
  const orderById = new Map(orders.map((order) => [order.id, order]));
  const checkoutById = new Map(checkouts.map((checkout) => [checkout.id, checkout]));
  for (const task of tasks) {
    const order = task.commerceOrderId ? orderById.get(task.commerceOrderId) : null;
    const checkout = task.commerceCheckoutId ? checkoutById.get(task.commerceCheckoutId) : null;
    const items = order
      ? order.items.map((item) => ({ name: item.productNameSnapshot, quantity: item.quantity }))
      : (checkout?.orders ?? []).flatMap((child) => child.items.map((item) => ({ name: item.productNameSnapshot, quantity: item.quantity })));
    const merchantName = order?.merchant.name ?? checkout?.orders[0]?.merchant.name ?? "Shop";
    details.set(task.id, {
      marketplace: true,
      marketplaceLabel: "Marketplace delivery",
      merchantName,
      items,
      collectionNote: `Collect from ${merchantName}`
    });
  }
  return details;
}

export async function withMarketplaceJobs<T extends { id: string }>(jobs: T[]) {
  const details = await marketplaceJobDetails(jobs.map((job) => job.id));
  return jobs.map((job) => ({ ...job, ...(details.get(job.id) ?? { marketplace: false as const }) }));
}
