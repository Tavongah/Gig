/**
 * Marketplace delivery for a Zimbabwean address without reliable coordinates.
 * The request is stored with no coordinates and no fee. DUTS operations set the fee,
 * the customer confirms it through the existing quote approval, and only then can pay.
 * Operations arrange the delivery by hand. No courier job is created automatically.
 */
import { randomUUID } from "node:crypto";
import { CommerceCheckoutStatus, CommerceOrderStatus, Prisma, type CommerceCheckout } from "@prisma/client";
import {
  canPurchaseStorefrontCategory,
  cleanPlaceText,
  commerceShopUiStatusLabel,
  isPublicStorefrontCatalogProduct,
  MANUAL_CHECKOUT_WAITING_COPY,
  manualAddressLabel,
  parseAlcoholCommerceEnabled,
  type ManualCheckoutInput,
  type ManualDeliveryAction
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { normalizePhoneNumber } from "../auth/access.service.js";
import { assertAppShoppingAllowed, assertMarketplaceAvailable } from "../country/country.service.js";
import { afterOutboxCommit, enqueueOutboxEvent } from "../notifications/outbox.service.js";
import { isAppStoreReviewer } from "../safety/reviewer.service.js";
import {
  assertCartCoversCheckoutLines,
  getAuthenticatedCart,
  isAuthenticatedCartEnabled,
  reconcilePurchasedCartItems
} from "./authenticated-cart.service.js";
import { ensureAppCommerceCustomer } from "./commerce-customer.service.js";
import { getMarketplaceSettings, type BasketLine } from "./merchant.service.js";

type Tx = Prisma.TransactionClient;
type CatalogItem = { catalogProductId: string; productName: string; quantity: number };
export type ManualDeliveryData = {
  city: string;
  merchantId: string | null;
  lines: BasketLine[];
  items: CatalogItem[];
  arrangement?: string;
  quotedById?: string;
  cancelReason?: string;
};

const QUOTE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_OPEN_REQUESTS = 5;
const BEFORE_ORDER: CommerceCheckoutStatus[] = ["AWAITING_FULFILLMENT", "PRICE_PROPOSED", "CUSTOMER_APPROVED"];
const IN_PROGRESS: CommerceCheckoutStatus[] = ["CONFIRMED", "PAYMENT_PENDING", "FULFILLING", "NEEDS_ATTENTION", "OUT_FOR_DELIVERY", "PAYMENT_FAILED"];
const PAID_OR_CASH = new Set(["DUE_ON_DELIVERY", "PAID", "CAPTURED", "AUTHORIZED", "NOT_REQUIRED"]);

export function manualData(row: Pick<CommerceCheckout, "manualDeliveryData">): ManualDeliveryData {
  const data = (row.manualDeliveryData ?? {}) as unknown as Partial<ManualDeliveryData>;
  return { ...data, city: data.city ?? "", merchantId: data.merchantId ?? null, lines: data.lines ?? [], items: data.items ?? [] };
}

const json = (data: ManualDeliveryData) => JSON.parse(JSON.stringify(data)) as Prisma.InputJsonObject;

function conflict(message: string, code = "INVALID_ORDER_STATE"): never {
  throw new AppError(message, 409, code);
}

async function notice(tx: Tx, to: string, key: string, title: string, body: string, screen = "Orders") {
  await enqueueOutboxEvent({ eventKey: `commerce.manual.${key}`, type: "ORDER_STATUS", recipientUserId: to, title, body, screen }, tx);
}

async function priceLines(lines: Array<{ productId: string; quantity: number; flavorOptionId?: string | null; flavorPreference?: string | null; variationId?: string | null }>) {
  const { quoteCart } = await import("./customer-commerce.service.js");
  const quote = await quoteCart({ deferDelivery: true, lines });
  if ((quote.shopCount ?? 1) > 1) conflict("For this address, keep one shop per order.", "MULTI_STORE_BASKET");
  const { hiddenListingIds } = await import("../safety/safety.service.js");
  const hidden = await hiddenListingIds();
  if (quote.lines.some((line) => hidden.has(line.productId))) conflict("Some items are no longer available.", "PRODUCT_UNAVAILABLE");
  const foreign = await prisma.product.count({ where: { id: { in: quote.lines.map((line) => line.productId) }, NOT: { currency: { equals: "usd", mode: "insensitive" } } } });
  if (foreign) conflict("Some items are no longer available.", "PRODUCT_UNAVAILABLE");
  return { merchantId: quote.merchant.id, lines: quote.lines as BasketLine[], subtotalCents: quote.subtotalCents };
}

async function catalogItems(items: NonNullable<ManualCheckoutInput["items"]>): Promise<CatalogItem[]> {
  const rows = await prisma.catalogProduct.findMany({ where: { id: { in: items.map((item) => item.catalogProductId) } } });
  const alcohol = parseAlcoholCommerceEnabled(process.env.ALCOHOL_COMMERCE_ENABLED);
  return items.map((item) => {
    const row = rows.find((candidate) => candidate.id === item.catalogProductId);
    if (!row || !isPublicStorefrontCatalogProduct(row)) throw new AppError("I couldn't identify that product on DUTS.", 404, "PRODUCT_NOT_FOUND");
    if (!canPurchaseStorefrontCategory(row.category, alcohol)) conflict("Alcohol ordering isn't available yet.", "ALCOHOL_DISABLED");
    return { catalogProductId: row.id, productName: row.name, quantity: item.quantity };
  });
}

function accepted(row: CommerceCheckout) {
  return { acceptedRequest: true as const, payable: false as const, checkoutId: row.id, checkoutNumber: row.checkoutNumber, status: row.status, message: MANUAL_CHECKOUT_WAITING_COPY };
}

export async function requestManualDelivery(userId: string, input: ManualCheckoutInput) {
  await assertMarketplaceAvailable("ZW");
  await assertAppShoppingAllowed(userId);
  if (await isAppStoreReviewer(userId)) conflict("The review demonstration does not create an order.", "REVIEW_DEMONSTRATION");
  const idempotencyKey = `manual:${userId}:${input.idempotencyKey}`;
  const replay = await prisma.commerceCheckout.findUnique({ where: { idempotencyKey } });
  if (replay) return accepted(replay);

  const city = cleanPlaceText(input.city, 80);
  const label = manualAddressLabel(input.address, city);
  if (city.length < 2) throw new AppError("Enter the city, town or village.", 400, "LOCATION_REQUIRED");
  if ((await prisma.commerceCheckout.count({ where: { customerId: userId, manualDelivery: true, status: { in: BEFORE_ORDER } } })) >= MAX_OPEN_REQUESTS) {
    conflict("You already have several requests waiting. Finish or cancel one first.", "TOO_MANY_REQUESTS");
  }

  const data: ManualDeliveryData = { city, merchantId: null, lines: [], items: [] };
  if (input.lines) {
    if (isAuthenticatedCartEnabled()) assertCartCoversCheckoutLines(await getAuthenticatedCart(userId), input.lines);
    const priced = await priceLines(input.lines);
    data.merchantId = priced.merchantId;
    data.lines = priced.lines;
  } else {
    data.items = await catalogItems(input.items ?? []);
  }
  const customer = await ensureAppCommerceCustomer(userId);

  let row: CommerceCheckout;
  try {
    row = await prisma.$transaction(async (tx) => {
      const created = await tx.commerceCheckout.create({
        data: {
          customerId: userId,
          commerceCustomerId: customer.id,
          status: "AWAITING_FULFILLMENT",
          paymentStatus: "PENDING",
          paymentMethod: "CASH",
          orderSource: "APP",
          fulfillmentOwner: "SHOP",
          // The columns are required. Zero here is a placeholder that is never shown or charged.
          itemsSubtotalCents: 0,
          deliveryFeeCents: 0,
          serviceFeeCents: 0,
          totalCents: 0,
          deliveryLabel: label,
          deliveryLatitude: null,
          deliveryLongitude: null,
          manualDelivery: true,
          manualDeliveryData: json(data),
          customerWhatsAppPhone: input.contactPhone ? normalizePhoneNumber(input.contactPhone) : customer.whatsappPhone,
          pickupSequence: [],
          allocations: { merchants: [], manualDelivery: true },
          idempotencyKey
        }
      });
      const admins = await tx.user.findMany({ where: { roles: { has: "ADMIN" }, accountStatus: "ACTIVE" }, select: { id: true } });
      for (const admin of admins) {
        await notice(tx, admin.id, `${created.id}.new.${admin.id}`, "Delivery fee needed", `Marketplace request #${created.checkoutNumber} needs a delivery fee.`, "AdminManualDelivery");
      }
      return created;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return accepted(await prisma.commerceCheckout.findUniqueOrThrow({ where: { idempotencyKey } }));
    }
    throw error;
  }
  await afterOutboxCommit().catch(() => undefined);
  if (data.lines.length) {
    await reconcilePurchasedCartItems(userId, data.lines.map((line) => ({ productId: line.productId, quantity: line.quantity, flavorOptionId: line.flavorOptionId })), `checkout:${row.id}`);
  }
  return accepted(row);
}

// ---------- hooks used by quote approval ----------

/** Throws QUOTE_SOURCE_CHANGED when the confirmed basket can no longer be supplied at that price. */
export async function revalidateManualQuote(row: CommerceCheckout) {
  const data = manualData(row);
  const sum = data.lines.reduce((total, line) => total + line.unitPriceCents * line.quantity, 0);
  if (!data.merchantId || row.deliveryFeeCents <= 0 || sum !== row.itemsSubtotalCents || sum + row.deliveryFeeCents + row.serviceFeeCents !== row.totalCents) {
    conflict("This quote total does not match its lines.", "QUOTE_INTEGRITY");
  }
  const fresh = await priceLines(data.lines).catch((error) => {
    if (error instanceof AppError) conflict("Some items or prices changed. DUTS will send you a new total.", "QUOTE_SOURCE_CHANGED");
    throw error;
  });
  if (fresh.merchantId !== data.merchantId || fresh.lines.some((line, i) => line.unitPriceCents !== data.lines[i]?.unitPriceCents)) {
    conflict("Some items or prices changed. DUTS will send you a new total.", "QUOTE_SOURCE_CHANGED");
  }
  return { merchantId: data.merchantId, lines: data.lines };
}

// ---------- customer view ----------

function viewLines(data: ManualDeliveryData, priced: boolean) {
  if (!data.lines.length) return data.items.map((item) => ({ name: item.productName, quantity: item.quantity, unitPriceCents: null, lineTotalCents: null }));
  const show = priced || !data.items.length;
  return data.lines.map((line) => ({
    name: line.variationLabel ? `${line.productName} (${line.variationLabel})` : line.productName,
    quantity: line.quantity,
    unitPriceCents: show ? line.unitPriceCents : null,
    lineTotalCents: show ? line.lineTotalCents : null
  }));
}

const expired = (row: CommerceCheckout) =>
  (row.status === "PRICE_PROPOSED" || row.status === "CUSTOMER_APPROVED") && (!row.quoteExpiresAt || row.quoteExpiresAt.getTime() <= Date.now());

export function isManualRequest(row: CommerceCheckout & { orders: unknown[] }) {
  return row.manualDelivery && (BEFORE_ORDER.includes(row.status) || (row.status === "CANCELLED" && !row.orders.length));
}

export function presentManualRequest(row: CommerceCheckout) {
  const data = manualData(row);
  const lapsed = expired(row);
  const proposed = row.status === "PRICE_PROPOSED" && !lapsed;
  const approved = row.status === "CUSTOMER_APPROVED" && !lapsed;
  const cancelled = row.status === "CANCELLED";
  const quoted = proposed || approved;
  return {
    manualDelivery: true as const,
    canCancel: !cancelled,
    deliveryLabel: row.deliveryLabel,
    acceptedRequest: !quoted && !cancelled,
    priceProposed: proposed,
    customerApproved: approved,
    sourceDelivery: false,
    gigId: null,
    payable: false as const,
    expired: lapsed,
    approvalId: quoted ? row.approvalId : null,
    quoteVersion: quoted ? row.quoteVersion : 0,
    quoteExpiresAt: quoted ? row.quoteExpiresAt!.toISOString() : null,
    itemsSubtotalCents: quoted ? row.itemsSubtotalCents : 0,
    deliveryFeeCents: quoted ? row.deliveryFeeCents : 0,
    serviceFeeCents: quoted ? row.serviceFeeCents : 0,
    totalCents: quoted ? row.totalCents : 0,
    lines: viewLines(data, quoted),
    order: null,
    message: cancelled
      ? `This request was cancelled.${data.cancelReason ? ` ${data.cancelReason}` : ""}`
      : approved
        ? "Total confirmed. Choose cash on delivery or EcoCash to continue."
        : proposed
          ? "DUTS arranged your delivery. Confirm the delivery fee and total to continue."
          : lapsed
            ? "That delivery fee expired. DUTS will send you a new one."
            : MANUAL_CHECKOUT_WAITING_COPY
  };
}

export function presentManualListItem(row: CommerceCheckout) {
  const view = presentManualRequest(row);
  return {
    id: row.id,
    orderNumber: row.checkoutNumber,
    status: row.status,
    statusLabel: view.priceProposed ? "Confirm delivery fee" : view.customerApproved ? "Choose how to pay" : row.status === "CANCELLED" ? "Cancelled" : "Arranging delivery",
    fulfillmentHint: view.message,
    totalCents: view.totalCents,
    hideMerchandiseTotal: !view.totalCents,
    currency: row.currency,
    merchantName: "DUTS",
    itemCount: view.lines.reduce((sum, line) => sum + line.quantity, 0),
    productSummary: view.lines.map((line) => `${line.name} × ${line.quantity}`).join(", "),
    createdAt: row.createdAt,
    paymentStatus: row.paymentStatus,
    shopCount: 0
  };
}

export function manualOrderStatusLabel(row: CommerceCheckout & { orders: Array<{ status: CommerceOrderStatus }> }) {
  if (row.status === "NEEDS_ATTENTION") return "Needs attention";
  if (row.status === "CANCELLED") return "Cancelled";
  const status = row.orders[0]?.status;
  return status ? commerceShopUiStatusLabel(status) : "Order confirmed";
}

export async function cancelManualRequest(userId: string, id: string) {
  const moved = await prisma.commerceCheckout.updateMany({
    where: { id, customerId: userId, manualDelivery: true, status: { in: BEFORE_ORDER }, orders: { none: {} } },
    data: { status: "CANCELLED", cancelledAt: new Date(), approvalId: null }
  });
  if (moved.count !== 1) conflict("This request can no longer be cancelled here.");
  return { ok: true as const };
}

// ---------- operations ----------

const include = {
  customer: { select: { id: true, fullName: true, email: true, phoneNumber: true } },
  orders: { include: { merchant: { select: { id: true, name: true, locationLabel: true, phone: true } } } }
} satisfies Prisma.CommerceCheckoutInclude;
type Row = Prisma.CommerceCheckoutGetPayload<{ include: typeof include }>;

/** Shops that stock every requested catalog item. Operations choose one. */
async function candidateShops(items: CatalogItem[]) {
  const needed = new Map<string, number>();
  for (const item of items) needed.set(item.catalogProductId, (needed.get(item.catalogProductId) ?? 0) + item.quantity);
  const products = await prisma.product.findMany({
    where: { catalogProductId: { in: [...needed.keys()] }, available: true, archived: false, merchant: { isActive: true, acceptsOrders: true } },
    include: { merchant: { select: { id: true, name: true, locationLabel: true } } },
    orderBy: { priceCents: "asc" }
  });
  const shops = new Map<string, { id: string; name: string; locationLabel: string; byCatalog: Map<string, string>; subtotalCents: number }>();
  for (const product of products) {
    const quantity = needed.get(product.catalogProductId!)!;
    if (product.currency.toLowerCase() !== "usd" || product.priceCents < 1 || (product.quantityApprox != null && product.quantityApprox < quantity)) continue;
    const shop = shops.get(product.merchantId) ?? { ...product.merchant, byCatalog: new Map<string, string>(), subtotalCents: 0 };
    if (shop.byCatalog.has(product.catalogProductId!)) continue;
    shop.byCatalog.set(product.catalogProductId!, product.id);
    shop.subtotalCents += product.priceCents * quantity;
    shops.set(shop.id, shop);
  }
  return [...shops.values()].filter((shop) => shop.byCatalog.size === needed.size);
}

async function presentForAdmin(row: Row) {
  const data = manualData(row);
  const before = BEFORE_ORDER.includes(row.status);
  const shop = row.orders[0]?.merchant ?? (data.merchantId ? await prisma.merchant.findUnique({ where: { id: data.merchantId }, select: { id: true, name: true, locationLabel: true, phone: true } }) : null);
  const quoted = row.status !== "AWAITING_FULFILLMENT" && row.deliveryFeeCents > 0;
  return {
    id: row.id,
    number: row.checkoutNumber,
    status: row.status,
    orderStatus: row.orders[0]?.status ?? null,
    beforeOrder: before,
    expired: expired(row),
    createdAt: row.createdAt.toISOString(),
    deliveryLabel: row.deliveryLabel,
    city: data.city,
    customer: row.customer,
    contactPhone: row.customerWhatsAppPhone ?? row.customer?.phoneNumber ?? null,
    shop,
    chooseShop: before && data.items.length > 0,
    candidates: before && data.items.length ? (await candidateShops(data.items)).map(({ byCatalog: _skip, ...rest }) => rest) : [],
    lines: viewLines(data, true),
    itemsSubtotalCents: quoted ? row.itemsSubtotalCents : data.lines.length ? data.lines.reduce((sum, line) => sum + line.lineTotalCents, 0) : null,
    deliveryFeeCents: quoted ? row.deliveryFeeCents : null,
    serviceFeeCents: quoted ? row.serviceFeeCents : null,
    totalCents: quoted ? row.totalCents : null,
    paymentMethod: before ? null : row.paymentMethod,
    paymentStatus: row.paymentStatus,
    arrangement: data.arrangement ?? null,
    cancelReason: data.cancelReason ?? null
  };
}

export async function listManualDeliveries(filter?: string) {
  const open = [...BEFORE_ORDER, ...IN_PROGRESS];
  const rows = await prisma.commerceCheckout.findMany({
    where: { manualDelivery: true, ...(filter === "ALL" ? {} : { status: { in: open } }) },
    include,
    orderBy: { createdAt: "desc" },
    take: 100
  });
  const requests = await Promise.all(rows.map(presentForAdmin));
  const needsAction = requests.filter((r) => r.status === "AWAITING_FULFILLMENT" || r.expired || r.status === "NEEDS_ATTENTION" || r.orderStatus === "READY_FOR_PICKUP").length;
  return { needsAction, requests };
}

async function move(tx: Tx, row: Row, data: Prisma.CommerceCheckoutUpdateManyMutationInput) {
  const moved = await tx.commerceCheckout.updateMany({ where: { id: row.id, status: row.status, quoteVersion: row.quoteVersion }, data });
  if (moved.count !== 1) conflict("This request just changed. Refresh and try again.");
}

export async function actOnManualDelivery(adminId: string, id: string, input: ManualDeliveryAction) {
  const row = (await prisma.commerceCheckout.findFirst({ where: { id, manualDelivery: true }, include })) ?? conflict("Request not found.", "NOT_FOUND");
  const data = manualData(row);
  const before = BEFORE_ORDER.includes(row.status) && !row.orders.length;
  const order = row.orders[0];
  const tell = (tx: Tx, title: string, body: string) => (row.customerId ? notice(tx, row.customerId, `${id}.${randomUUID()}`, title, body) : undefined);
  const audit = (tx: Tx, metadata: Prisma.InputJsonObject) =>
    tx.auditLog.create({ data: { actorId: adminId, action: `commerce.manual_delivery.${input.action.toLowerCase()}`, entity: "CommerceCheckout", entityId: id, metadata } });

  switch (input.action) {
    case "QUOTE": {
      if (!before) conflict("This request is no longer waiting for a delivery fee.");
      let source: Parameters<typeof priceLines>[0] = data.lines;
      if (data.items.length) {
        const shop = (await candidateShops(data.items)).find((candidate) => candidate.id === (input.merchantId ?? data.merchantId));
        if (!shop) conflict("Choose a shop that stocks every item.", "SHOP_REQUIRED");
        source = data.items.map((item) => ({ productId: shop.byCatalog.get(item.catalogProductId)!, quantity: item.quantity }));
      }
      const priced = await priceLines(source);
      const { serviceFeeCents } = await getMarketplaceSettings();
      const totalCents = priced.subtotalCents + input.deliveryFeeCents + serviceFeeCents;
      await prisma.$transaction(async (tx) => {
        await move(tx, row, {
          status: "PRICE_PROPOSED",
          itemsSubtotalCents: priced.subtotalCents,
          deliveryFeeCents: input.deliveryFeeCents,
          serviceFeeCents,
          totalCents,
          quoteVersion: row.quoteVersion + 1,
          approvalId: randomUUID(),
          approvedAt: null,
          quoteExpiresAt: new Date(Date.now() + QUOTE_TTL_MS),
          manualDeliveryData: json({ ...data, merchantId: priced.merchantId, lines: priced.lines, arrangement: input.arrangement, quotedById: adminId })
        });
        await audit(tx, { deliveryFeeCents: input.deliveryFeeCents, totalCents, merchantId: priced.merchantId, quoteVersion: row.quoteVersion + 1 });
        await tell(tx, "Confirm your delivery fee", `Your delivery fee for request #${row.checkoutNumber} is ready. Confirm it to continue.`);
      });
      break;
    }
    case "DISPATCH": {
      if (!order || !["CONFIRMED", "FULFILLING"].includes(row.status) || !PAID_OR_CASH.has(row.paymentStatus)) conflict("This order is not ready for delivery.");
      await prisma.$transaction(async (tx) => {
        await move(tx, row, { status: "OUT_FOR_DELIVERY", manualDeliveryData: json({ ...data, arrangement: input.arrangement }) });
        const moved = await tx.commerceOrder.updateMany({
          where: { id: order.id, status: { in: ["MERCHANT_ACCEPTED", "READY_FOR_PICKUP"] } },
          data: { status: "OUT_FOR_DELIVERY", readyAt: order.readyAt ?? new Date() }
        });
        if (moved.count !== 1) conflict("The shop has not accepted this order yet.");
        await audit(tx, { orderId: order.id });
        await tell(tx, "Order update", `Order #${row.checkoutNumber} is on its way.`);
      });
      break;
    }
    case "DELIVERED": {
      if (!order || row.status !== "OUT_FOR_DELIVERY") conflict("Dispatch this order first.");
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await move(tx, row, { status: "DELIVERED", deliveredAt: now });
        await tx.commerceOrder.update({ where: { id: order.id }, data: { status: "DELIVERED", deliveredAt: now } });
        await audit(tx, { orderId: order.id });
        await tell(tx, "Order update", `Order #${row.checkoutNumber} was delivered.`);
      });
      break;
    }
    case "CANCEL": {
      if (!before && !["CONFIRMED", "FULFILLING", "NEEDS_ATTENTION", "PAYMENT_FAILED"].includes(row.status)) conflict("This order can no longer be cancelled.");
      // A paid order keeps its PAID status. Refunds are handled outside this flow, as for other orders.
      if (row.paymentStatus === "PAYMENT_PENDING") conflict("Wait for the EcoCash payment to finish before cancelling.", "PAYMENT_PENDING");
      const now = new Date();
      await prisma.$transaction(async (tx) => {
        await move(tx, row, { status: "CANCELLED", cancelledAt: now, manualDeliveryData: json({ ...data, cancelReason: input.reason }) });
        await tx.commerceOrder.updateMany({ where: { checkoutId: id }, data: { status: "CANCELLED", cancelledAt: now } });
        await audit(tx, { reason: input.reason, paymentStatus: row.paymentStatus });
        await tell(tx, "Request cancelled", `DUTS cancelled request #${row.checkoutNumber}. Open your orders for details.`);
      });
      break;
    }
  }
  await afterOutboxCommit().catch(() => undefined);
  return { request: await presentForAdmin(await prisma.commerceCheckout.findUniqueOrThrow({ where: { id }, include })) };
}
