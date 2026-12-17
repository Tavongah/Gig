import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { BigieAuthorizationComponent, Prisma } from "@prisma/client";
import { bigieStripeChargePermitted, currencyMinorExponent, type BigieAuthorizationCreateInput } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

const PROVIDER = "STRIPE_TEST_MOCK";

/** Mock charges, webhooks, and commission activation stay inside the test process. */
export function testOnlyFinancialEffectsPermitted(): boolean {
  return process.env.NODE_ENV === "test";
}
const ACTIVE = ["REQUIRES_ACTION", "AUTHORIZED", "REFUND_REQUIRED"] as const;

function isUnique(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002";
}

function present(row: {
  id: string;
  bookingId: string | null;
  purchaseId: string | null;
  component: string;
  amountMinor: number;
  currency: string;
  currencyExponent: number;
  status: string;
  provider: string;
  providerMode: string;
  livemode: boolean;
  authorizedAt: Date | null;
  refundRequiredAmountMinor: number;
  reconciliationNote: string | null;
}) {
  return {
    id: row.id,
    bookingId: row.bookingId,
    purchaseId: row.purchaseId,
    component: row.component,
    amountMinor: row.amountMinor,
    currency: row.currency,
    currencyExponent: row.currencyExponent,
    status: row.status,
    provider: row.provider,
    providerMode: row.providerMode,
    livemode: row.livemode,
    authorizedAt: row.authorizedAt,
    refundRequiredAmountMinor: row.refundRequiredAmountMinor,
    reconciliationNote: row.reconciliationNote,
    chargeExecuted: false,
    payoutExecuted: false
  };
}

function assertChargeStaysOff() {
  if (
    bigieStripeChargePermitted({
      key: process.env.STRIPE_SECRET_KEY,
      network: process.env.BIGIE_STRIPE_NETWORK,
      charges: process.env.BIGIE_STRIPE_CHARGES
    })
  ) {
    throw new AppError("Card charges stay disabled in this phase.", 403, "LIVE_CHARGE_BLOCKED");
  }
  const key = process.env.STRIPE_SECRET_KEY?.trim() ?? "";
  if (key.startsWith("sk_live_")) throw new AppError("Live card charges are disabled.", 403, "LIVE_CHARGE_BLOCKED");
}

export async function createAuthorization(ownerUserId: string, input: BigieAuthorizationCreateInput) {
  if (!testOnlyFinancialEffectsPermitted()) throw new AppError("Not found.", 404, "NOT_FOUND");
  assertChargeStaysOff();
  const component = input.component as BigieAuthorizationComponent;
  let amountMinor = 0;
  let currency = "";
  let bookingId: string | null = null;
  let purchaseId: string | null = null;
  if (component === "DELIVERY") {
    const booking = await prisma.bigieTripBooking.findUnique({ where: { id: input.bookingId }, include: { trip: true } });
    if (!booking || booking.customerId !== ownerUserId) throw new AppError("Booking not found.", 404, "NOT_FOUND");
    if (booking.status !== "ACCEPTED" || booking.agreedPriceCents == null) {
      throw new AppError("This booking does not have an agreed delivery amount.", 409, "SETTLEMENT_NOT_READY");
    }
    amountMinor = booking.agreedPriceCents;
    currency = booking.currency.toLowerCase();
    bookingId = booking.id;
  } else {
    const purchase = await prisma.bigiePurchase.findUnique({ where: { id: input.purchaseId } });
    if (!purchase || purchase.customerId !== ownerUserId) throw new AppError("Purchase not found.", 404, "NOT_FOUND");
    if (purchase.status !== "CUSTOMER_APPROVED" || purchase.approvedProductAmountMinor == null) {
      throw new AppError("The customer has not approved a purchase amount.", 409, "PURCHASE_NOT_APPROVED");
    }
    amountMinor = purchase.approvedProductAmountMinor;
    currency = purchase.currency.toLowerCase();
    purchaseId = purchase.id;
  }
  const exponent = currencyMinorExponent(currency);
  if (exponent == null) throw new AppError("That currency has no known minor unit.", 422, "CURRENCY_EXPONENT_UNKNOWN");
  const replay = await prisma.bigieProviderAuthorization.findUnique({
    where: { ownerUserId_idempotencyKey: { ownerUserId, idempotencyKey: input.idempotencyKey } }
  });
  if (replay) {
    if (replay.amountMinor !== amountMinor || replay.currency !== currency || replay.component !== component) {
      throw new AppError("That idempotency key was used for a different amount.", 409, "IDEMPOTENCY_CONFLICT");
    }
    return { authorization: present(replay), created: false };
  }
  const open = await prisma.bigieProviderAuthorization.findFirst({
    where: {
      component,
      status: { in: [...ACTIVE] },
      ...(bookingId ? { bookingId } : { purchaseId })
    }
  });
  if (open) throw new AppError("An authorization already exists for this amount.", 409, "DUPLICATE_CHARGE_PREVENTED");
  try {
    const created = await prisma.bigieProviderAuthorization.create({
      data: {
        id: randomUUID(),
        ownerUserId,
        bookingId,
        purchaseId,
        component,
        amountMinor,
        currency,
        currencyExponent: exponent,
        status: "REQUIRES_ACTION",
        provider: PROVIDER,
        providerMode: "MOCK",
        livemode: false,
        idempotencyKey: input.idempotencyKey
      }
    });
    return { authorization: present(created), created: true };
  } catch (error) {
    if (!isUnique(error)) throw error;
    const existing = await prisma.bigieProviderAuthorization.findUnique({
      where: { ownerUserId_idempotencyKey: { ownerUserId, idempotencyKey: input.idempotencyKey } }
    });
    if (!existing) throw error;
    return { authorization: present(existing), created: false };
  }
}

export async function getAuthorization(ownerUserId: string, authorizationId: string) {
  const row = await prisma.bigieProviderAuthorization.findUnique({ where: { id: authorizationId } });
  if (!row || row.ownerUserId !== ownerUserId) throw new AppError("Authorization not found.", 404, "NOT_FOUND");
  return { authorization: present(row) };
}

type ProviderEvent = {
  id?: unknown;
  type?: unknown;
  created?: unknown;
  livemode?: unknown;
  data?: { authorizationId?: unknown; amountMinor?: unknown; currency?: unknown };
};

function signatureMatches(secret: string, header: string, raw: string): boolean {
  const parts = new Map(header.split(",").map((part) => {
    const index = part.indexOf("=");
    return [part.slice(0, index), part.slice(index + 1)] as const;
  }));
  const timestamp = Number(parts.get("t"));
  const given = parts.get("v1") ?? "";
  if (!Number.isFinite(timestamp) || Math.abs(Math.floor(Date.now() / 1000) - timestamp) > 300) return false;
  const expected = createHmac("sha256", secret).update(`${timestamp}.${raw}`).digest("hex");
  if (given.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(given), Buffer.from(expected));
}

export async function handleProviderWebhook(raw: Buffer, signature: string | undefined) {
  if (!testOnlyFinancialEffectsPermitted()) throw new AppError("Not found.", 404, "NOT_FOUND");
  const secret = process.env.BIGIE_PROVIDER_WEBHOOK_SECRET?.trim();
  if (!secret) throw new AppError("Provider webhooks are not configured.", 503, "PROVIDER_WEBHOOK_UNAVAILABLE");
  const body = raw.toString("utf8");
  if (!signature || !signatureMatches(secret, signature, body)) {
    throw new AppError("Webhook signature was rejected.", 400, "WEBHOOK_SIGNATURE_INVALID");
  }
  let event: ProviderEvent;
  try {
    event = JSON.parse(body) as ProviderEvent;
  } catch {
    throw new AppError("Webhook body was rejected.", 400, "WEBHOOK_BODY_INVALID");
  }
  if (event.livemode !== false) throw new AppError("Live provider events are rejected.", 403, "LIVE_CHARGE_BLOCKED");
  const eventId = typeof event.id === "string" ? event.id : "";
  const eventType = typeof event.type === "string" ? event.type : "";
  const created = typeof event.created === "number" ? event.created : NaN;
  const authorizationId = typeof event.data?.authorizationId === "string" ? event.data.authorizationId : "";
  const amountMinor = event.data?.amountMinor;
  const currency = typeof event.data?.currency === "string" ? event.data.currency.toLowerCase() : "";
  if (!eventId || !eventType || !Number.isFinite(created) || !authorizationId || typeof amountMinor !== "number" || !Number.isSafeInteger(amountMinor)) {
    throw new AppError("Webhook body was rejected.", 400, "WEBHOOK_BODY_INVALID");
  }
  const createdAt = new Date(created * 1000);
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.bigieProviderEvent.findUnique({ where: { id: eventId } });
      if (existing) return { received: true, duplicate: true, applied: false };
      const authorization = await tx.bigieProviderAuthorization.findUnique({ where: { id: authorizationId } });
      if (!authorization || authorization.livemode) {
        await tx.bigieProviderEvent.create({
          data: { id: eventId, eventType, createdAtProvider: createdAt, applied: false, reconciliation: "UNKNOWN_AUTHORIZATION" }
        });
        return { received: true, duplicate: false, applied: false };
      }
      const stale = authorization.lastEventCreatedAt != null && createdAt < authorization.lastEventCreatedAt;
      const amountMatches = amountMinor === authorization.amountMinor && currency === authorization.currency;
      let applied = false;
      let reconciliation: string | null = null;
      if (stale) reconciliation = "OUT_OF_ORDER";
      else if (!amountMatches) reconciliation = "AMOUNT_MISMATCH";
      else if (eventType === "authorization.succeeded") {
        if (authorization.status === "REQUIRES_ACTION") {
          applied = true;
          await tx.bigieProviderAuthorization.update({
            where: { id: authorization.id },
            data: { status: "AUTHORIZED", authorizedAt: new Date(), lastEventCreatedAt: createdAt, providerReference: eventId }
          });
          if (authorization.component === "DELIVERY" && authorization.bookingId) {
            const booking = await tx.bigieTripBooking.findUnique({ where: { id: authorization.bookingId } });
            if (
              booking &&
              booking.status === "ACCEPTED" &&
              booking.agreedPriceCents === authorization.amountMinor &&
              booking.currency.toLowerCase() === authorization.currency
            ) {
              await tx.bigieTripBooking.update({
                where: { id: booking.id },
                data: { settlementStatus: "PROVIDER_AUTHORIZED" }
              });
            } else {
              applied = false;
              reconciliation = "BOOKING_MISMATCH";
              await tx.bigieProviderAuthorization.update({
                where: { id: authorization.id },
                data: { status: "REQUIRES_ACTION", authorizedAt: null, providerReference: null, reconciliationNote: "BOOKING_MISMATCH" }
              });
            }
          }
        } else {
          reconciliation = "IGNORED_TERMINAL_STATE";
        }
      } else if (eventType === "authorization.failed") {
        if (authorization.status === "REQUIRES_ACTION") {
          applied = true;
          await tx.bigieProviderAuthorization.update({
            where: { id: authorization.id },
            data: { status: "FAILED", failedAt: new Date(), lastEventCreatedAt: createdAt }
          });
          if (authorization.bookingId) {
            await tx.bigieTripBooking.updateMany({
              where: { id: authorization.bookingId, settlementStatus: "UNPAID" },
              data: { settlementStatus: "PROVIDER_DECLINED" }
            });
          }
        } else {
          reconciliation = "FAILED_AFTER_AUTHORIZATION";
          await tx.bigieProviderAuthorization.update({
            where: { id: authorization.id },
            data: { reconciliationNote: "FAILED_AFTER_AUTHORIZATION", lastEventCreatedAt: createdAt }
          });
        }
      } else {
        reconciliation = "IGNORED_EVENT";
      }
      if (reconciliation && authorization.status !== "FAILED") {
        await tx.bigieProviderAuthorization.update({
          where: { id: authorization.id },
          data: { reconciliationNote: reconciliation, ...(stale ? {} : { lastEventCreatedAt: createdAt }) }
        });
      }
      await tx.bigieProviderEvent.create({
        data: { id: eventId, authorizationId: authorization.id, eventType, createdAtProvider: createdAt, applied, reconciliation }
      });
      return { received: true, duplicate: false, applied };
    });
  } catch (error) {
    if (!isUnique(error)) throw error;
    return { received: true, duplicate: true, applied: false };
  }
}

export async function listInconsistentEventsForAdmin() {
  const events = await prisma.bigieProviderEvent.findMany({
    where: { OR: [{ applied: false }, { reconciliation: { not: null } }] },
    orderBy: { receivedAt: "desc" },
    take: 100,
    select: { id: true, authorizationId: true, eventType: true, applied: true, reconciliation: true, createdAtProvider: true }
  });
  return { events };
}
