/**
 * Phase 5: Buy & Deliver accounting and provider authorization.
 * Refuses every database except the isolated regression database.
 *
 * Run: npx tsx scripts/test-bigie-buy-deliver.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import {
  INTERNATIONAL_BOOKING_AVAILABLE,
  addMinor,
  bigieStripeChargePermitted,
  classifyStripeKey,
  currencyMinorExponent,
  formatMinorUnits
} from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_PROVIDER_WEBHOOK_SECRET = "phase5-buy-webhook-secret";
process.env.BIGIE_STRIPE_NETWORK = "";
process.env.BIGIE_STRIPE_CHARGES = "";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");
  const { handleProviderWebhook } = await import("../src/modules/bigie/provider-authorization.service.js");
  const { paymentStatusForMethod, resolveCommercePaymentMethod } = await import("../src/modules/commerce/payment-mode.js");
  const { CommercePaymentMethod } = await import("@prisma/client");

  let server: Server | undefined;
  const emails = [
    "phase5-buy-customer@example.com",
    "phase5-buy-helper@example.com",
    "phase5-buy-stranger@example.com",
    "phase5-buy-admin@example.com",
    "phase5-buy-traveller@example.com",
    "phase5-buy-unapproved@example.com"
  ];
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  let key = 0;
  function nextKey() {
    key += 1;
    return `phase5-buy-${key}`;
  }
  const place = {
    label: "Avondale counter",
    line: "Avondale counter",
    city: "Harare",
    country: "ZW"
  };

  try {
    assert.equal(INTERNATIONAL_BOOKING_AVAILABLE, false);
    assert.equal(currencyMinorExponent("usd"), 2);
    assert.equal(currencyMinorExponent("jpy"), 0);
    assert.equal(currencyMinorExponent("xxx"), null);
    assert.equal(addMinor(250, 400), 650);
    assert.equal(formatMinorUnits(250, 2), "2.50");
    assert.equal(formatMinorUnits(250, 0), "250");
    assert.equal(bigieStripeChargePermitted({ key: "sk_live_abcdefghijklmnopqrst" }), false);
    assert.equal(bigieStripeChargePermitted({ key: "sk_test_abcdefghijklmnopqrst" }), false);
    assert.equal(bigieStripeChargePermitted({ key: "sk_test_abcdefghijklmnopqrst", network: "test", charges: "enabled" }), true);
    assert.equal(classifyStripeKey("sk_live_abcdefghijklmnopqrst"), "live");
    assert.equal(paymentStatusForMethod(CommercePaymentMethod.CASH), "DUE_ON_DELIVERY");
    assert.equal(resolveCommercePaymentMethod("ECOCASH"), "ECOCASH");
    check("currency, cash, and card gates stay explicit");

    const app = express();
    app.use(
      express.json({
        verify: (req, _res, buf) => {
          (req as { rawBody?: Buffer }).rawBody = Buffer.from(buf);
        }
      })
    );
    app.post("/v1/payments/bigie-provider-webhook", async (req, res, next) => {
      try {
        const raw = (req as { rawBody?: Buffer }).rawBody ?? Buffer.from("");
        res.json(await handleProviderWebhook(raw, req.header("x-duts-provider-signature")));
      } catch (error) {
        next(error);
      }
    });
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin", adminRouter);
    app.use((error: unknown, _req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
      const text = await response.text();
      let parsed: Json | null = null;
      if (text) {
        try {
          parsed = JSON.parse(text) as Json;
        } catch {
          parsed = null;
        }
      }
      return { status: response.status, body: parsed };
    }

    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    function sign(payload: string, timestamp = Math.floor(Date.now() / 1000)) {
      const signature = createHmac("sha256", process.env.BIGIE_PROVIDER_WEBHOOK_SECRET ?? "")
        .update(`${timestamp}.${payload}`)
        .digest("hex");
      return { timestamp, header: `t=${timestamp},v1=${signature}` };
    }

    async function postWebhook(payload: string, header: string) {
      return call("/v1/payments/bigie-provider-webhook", {
        method: "POST",
        headers: { "content-type": "application/json", "x-duts-provider-signature": header },
        body: payload
      });
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const market = await prisma.countryMarket.findUniqueOrThrow({ where: { code: "ZW" } });
    const currency = market.defaultCurrency.toLowerCase();
    const paymentsBefore = await prisma.payment.count();
    const ordersBefore = await prisma.commerceOrder.count();
    const attemptsBefore = await prisma.commercePaymentAttempt.count();
    const importsBefore = await prisma.crossBorderRequest.count();
    const earningsBefore = await prisma.workerEarningsTransaction.count();
    const historical = await prisma.payment.findFirst({ select: { id: true, amountCents: true, currency: true } });

    async function person(email: string, name: string, roles: Array<"CLIENT" | "ADMIN"> = ["CLIENT"]) {
      return prisma.user.create({
        data: { email, fullName: name, roles, defaultRole: roles[0], accountStatus: "ACTIVE", country: "ZW" }
      });
    }
    const customer = await person(emails[0]!, "Phase5 Customer");
    const helper = await person(emails[1]!, "Phase5 Helper");
    await prisma.helperProfile.create({ data: { userId: helper.id, status: "APPROVED" } });
    const stranger = await person(emails[2]!, "Phase5 Stranger");
    const admin = await person(emails[3]!, "Phase5 Admin", ["ADMIN"]);
    const traveller = await person(emails[4]!, "Phase5 Traveller");
    await prisma.helperProfile.create({ data: { userId: traveller.id, status: "APPROVED" } });
    const unapproved = await person(emails[5]!, "Phase5 Unapproved");
    process.env.BIGIE_PILOT_USER_IDS = helper.id;
    const customerHeader = authHeader(customer.id);
    const helperHeader = authHeader(helper.id);
    const strangerHeader = authHeader(stranger.id);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);
    const travellerHeader = authHeader(traveller.id);
    const { openBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
    await openBuyAndDeliverIntakeForIsolatedTest(admin.id);

    async function openTask(header: Record<string, string>, idempotencyKey: string, destinationCountry = "ZW") {
      const created = await call("/v1/bigie/drafts", { method: "POST", headers: header, body: JSON.stringify({ idempotencyKey }) });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      const taskId = String((created.body?.task as Json).id);
      const patched = await call(`/v1/bigie/tasks/${taskId}`, {
        method: "PATCH",
        headers: header,
        body: JSON.stringify({
          category: "PICKUP",
          handoff: true,
          description: "Collect a sealed parcel from the counter for Tendai.",
          publicDescription: "Collect a sealed parcel in Avondale.",
          preferredTime: "As soon as possible",
          location: place,
          destination: { label: "Borrowdale", line: "Borrowdale", city: "Harare", country: destinationCountry },
          itemCategory: "FOOD",
          parcelSize: "SMALL",
          sizeDeclared: true,
          weightBand: "LIGHT",
          handlingNotes: "",
          preferredMethod: "WALKER",
          recommendTransport: false,
          customerOfferCents: 400
        })
      });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: header, body: "{}" });
      return { taskId, confirmed };
    }

    const international = await openTask(customerHeader, nextKey(), "US");
    assert.equal(international.confirmed.status, 400);
    assert.equal(international.confirmed.body?.code, "CROSS_BORDER_ACKNOWLEDGEMENT_REQUIRED");
    check("an international purchase request stays closed until customs are acknowledged");

    const opened = await openTask(customerHeader, nextKey());
    assert.equal(opened.confirmed.status, 200, JSON.stringify(opened.confirmed.body));
    assert.equal((opened.confirmed.body?.task as Json).serviceability, "MANUAL");
    const rolesAfterOpen = await prisma.user.findUniqueOrThrow({ where: { id: customer.id }, select: { roles: true } });
    assert.deepEqual(rolesAfterOpen.roles, ["CLIENT"]);
    check("manual addresses still confirm a local delivery");

    const fractional = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        taskId: opened.taskId,
        productDescription: "Two litres of milk",
        quantity: 1,
        estimatedProductAmountMinor: 10.5,
        currency
      })
    });
    assert.equal(fractional.status, 422);
    const wrongCurrency = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        taskId: opened.taskId,
        productDescription: "Two litres of milk",
        quantity: 2,
        estimatedProductAmountMinor: 500,
        currency: "jpy"
      })
    });
    assert.equal(wrongCurrency.status, 422);
    assert.equal(wrongCurrency.body?.code, "CURRENCY_NOT_ALLOWED");
    check("currency validation rejects an unknown minor unit and a float");

    const created = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        taskId: opened.taskId,
        productDescription: "Two litres of milk",
        quantity: 2,
        shopName: "Corner shop",
        estimatedProductAmountMinor: 500,
        currency
      })
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const purchase = created.body?.purchase as Json;
    assert.equal(purchase.estimatedProductAmountMinor, 500);
    assert.equal(purchase.agreedDeliveryAmountMinor, 400);
    assert.equal(purchase.approvedProductAmountMinor, null);
    assert.equal(purchase.currencyExponent, 2);
    assert.equal(purchase.purchasePermitted, false);
    assert.equal(purchase.cashAccepted, false);
    assert.equal(purchase.chargeExecuted, false);
    assert.equal("merchantId" in purchase, false);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.bigieProviderAuthorization.count({ where: { purchaseId: String(purchase.id) } }), 0);
    check("an unlisted purchase request does not create a charge");

    const missingEvidence = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        taskId: opened.taskId,
        productDescription: "Bread",
        quantity: 1,
        estimatedProductAmountMinor: 100,
        currency,
        evidenceObjectKey: "missing-object-key"
      })
    });
    assert.equal(missingEvidence.status, 404);
    assert.equal(missingEvidence.body?.code, "EVIDENCE_NOT_FOUND");
    check("a product reference must already belong to the customer");

    const strangerAvailability = await call(`/v1/bigie/purchases/${String(purchase.id)}/availability`, {
      method: "POST",
      headers: strangerHeader,
      body: JSON.stringify({
        availableQuantity: 2,
        actualProductAmountMinor: 450,
        expectedDeliveryAmountMinor: 400,
        shopName: "Corner shop"
      })
    });
    assert.equal(strangerAvailability.status, 403);
    const available = await call(`/v1/bigie/purchases/${String(purchase.id)}/availability`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({
        availableQuantity: 2,
        actualProductAmountMinor: 450,
        expectedDeliveryAmountMinor: 400,
        shopName: "Corner shop"
      })
    });
    assert.equal(available.status, 200, JSON.stringify(available.body));
    const quoteId = String(((available.body?.purchase as Json).quotes as Json[])[0]?.id);
    const approved = await call(`/v1/bigie/purchases/${String(purchase.id)}/approve`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ quoteId })
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const approvedPurchase = approved.body?.purchase as Json;
    assert.equal(approvedPurchase.approvedProductAmountMinor, 450);
    assert.equal(approvedPurchase.agreedDeliveryAmountMinor, 400);
    assert.equal(approvedPurchase.customerApprovedTotalMinor, 850);
    assert.notEqual(approvedPurchase.approvedProductAmountMinor, approvedPurchase.agreedDeliveryAmountMinor);
    check("customer approval records product and delivery amounts separately");

    const raised = await call(`/v1/bigie/purchases/${String(purchase.id)}/availability`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({
        availableQuantity: 2,
        actualProductAmountMinor: 900,
        expectedDeliveryAmountMinor: 400,
        shopName: "Corner shop",
        differenceNote: "Only a larger bottle is in stock."
      })
    });
    assert.equal(raised.status, 200, JSON.stringify(raised.body));
    assert.equal((raised.body?.purchase as Json).status, "DIFFERENCE_PENDING");
    assert.equal((raised.body?.purchase as Json).approvedProductAmountMinor, 450);
    const forced = await call(`/v1/bigie/purchases/${String(purchase.id)}/approved-amount`, {
      method: "POST",
      headers: helperHeader,
      body: "{}"
    });
    assert.equal(forced.status, 409);
    assert.equal(forced.body?.code, "PRICE_INCREASE_REQUIRES_APPROVAL");
    check("a helper cannot raise an approved price");

    const partial = await call(`/v1/bigie/purchases/${String(purchase.id)}/availability`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({
        availableQuantity: 1,
        actualProductAmountMinor: 250,
        expectedDeliveryAmountMinor: 400,
        shopName: "Corner shop",
        differenceNote: "Only one bottle is left."
      })
    });
    const partialQuote = ((partial.body?.purchase as Json).quotes as Json[]).at(-1);
    const partialApproved = await call(`/v1/bigie/purchases/${String(purchase.id)}/approve`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ quoteId: partialQuote?.id })
    });
    assert.equal(partialApproved.status, 200, JSON.stringify(partialApproved.body));
    assert.equal((partialApproved.body?.purchase as Json).approvedQuantity, 1);
    assert.equal((partialApproved.body?.purchase as Json).approvedProductAmountMinor, 250);
    assert.equal((partialApproved.body?.purchase as Json).quantity, 2);
    check("partial availability changes the price only after customer approval");

    const blocked = await call(`/v1/bigie/purchases/${String(purchase.id)}/execute`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(blocked.status, 409);
    assert.equal(blocked.body?.code, "PURCHASE_FUNDING_UNAVAILABLE");
    const receipt = await call(`/v1/bigie/purchases/${String(purchase.id)}/receipt`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: "Till slip" })
    });
    assert.equal(receipt.status, 409);
    assert.equal(receipt.body?.code, "PURCHASE_NOT_PERMITTED");
    const strangerReceipt = await call(`/v1/bigie/purchases/${String(purchase.id)}/receipt`, {
      method: "POST",
      headers: strangerHeader,
      body: JSON.stringify({ note: "Till slip" })
    });
    assert.equal(strangerReceipt.status, 404);
    check("an unfunded purchase cannot be executed or receipted");

    const authBody = { purchaseId: purchase.id, component: "PRODUCT", idempotencyKey: nextKey() };
    const firstAuth = await call("/v1/bigie/authorizations", { method: "POST", headers: customerHeader, body: JSON.stringify(authBody) });
    const replayAuth = await call("/v1/bigie/authorizations", { method: "POST", headers: customerHeader, body: JSON.stringify(authBody) });
    assert.equal(firstAuth.status, 201, JSON.stringify(firstAuth.body));
    assert.equal(replayAuth.status, 200, JSON.stringify(replayAuth.body));
    assert.equal((firstAuth.body?.authorization as Json).id, (replayAuth.body?.authorization as Json).id);
    assert.equal((firstAuth.body?.authorization as Json).amountMinor, 250);
    assert.equal((firstAuth.body?.authorization as Json).chargeExecuted, false);
    const duplicate = await call("/v1/bigie/authorizations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ purchaseId: purchase.id, component: "PRODUCT", idempotencyKey: nextKey() })
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body?.code, "DUPLICATE_CHARGE_PREVENTED");
    const strangerAuth = await call(`/v1/bigie/authorizations/${String((firstAuth.body?.authorization as Json).id)}`, { headers: strangerHeader });
    assert.equal(strangerAuth.status, 404);
    check("authorization creation is idempotent and private");

    const authorization = firstAuth.body?.authorization as Json;
    const mismatchPayload = JSON.stringify({
      id: `evt-mismatch-${String(authorization.id)}`,
      type: "authorization.succeeded",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: { authorizationId: authorization.id, amountMinor: 999, currency: authorization.currency }
    });
    const mismatch = await postWebhook(mismatchPayload, sign(mismatchPayload).header);
    assert.equal(mismatch.status, 200, JSON.stringify(mismatch.body));
    assert.equal(mismatch.body?.applied, false);
    const badSignature = await postWebhook(mismatchPayload, "t=1,v1=deadbeef");
    assert.equal(badSignature.status, 400);
    assert.equal(badSignature.body?.code, "WEBHOOK_SIGNATURE_INVALID");
    const successPayload = JSON.stringify({
      id: `evt-ok-${String(authorization.id)}`,
      type: "authorization.succeeded",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: { authorizationId: authorization.id, amountMinor: authorization.amountMinor, currency: authorization.currency }
    });
    const success = await postWebhook(successPayload, sign(successPayload).header);
    const successAgain = await postWebhook(successPayload, sign(successPayload).header);
    assert.equal(success.status, 200, JSON.stringify(success.body));
    assert.equal(success.body?.applied, true);
    assert.equal(successAgain.body?.duplicate, true);
    const lateFailure = JSON.stringify({
      id: `evt-late-${String(authorization.id)}`,
      type: "authorization.failed",
      created: Math.floor(Date.now() / 1000) - 30,
      livemode: false,
      data: { authorizationId: authorization.id, amountMinor: authorization.amountMinor, currency: authorization.currency }
    });
    const late = await postWebhook(lateFailure, sign(lateFailure, Math.floor(Date.now() / 1000)).header);
    assert.equal(late.status, 200, JSON.stringify(late.body));
    assert.equal(late.body?.applied, false);
    const stillAuthorized = await call(`/v1/bigie/authorizations/${String(authorization.id)}`, { headers: customerHeader });
    assert.equal((stillAuthorized.body?.authorization as Json).status, "AUTHORIZED");
    const funded = await call(`/v1/bigie/purchases/${String(purchase.id)}/execute`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(funded.status, 409);
    assert.equal(funded.body?.code, "PURCHASE_FUNDING_UNAVAILABLE");
    const afterFunding = await call(`/v1/bigie/purchases/${String(purchase.id)}`, { headers: customerHeader });
    assert.equal((afterFunding.body?.purchase as Json).execution, "NOT_PERMITTED");
    assert.equal((afterFunding.body?.purchase as Json).fundingDisposition, "REFUND_REQUIRED");
    assert.equal((afterFunding.body?.purchase as Json).refundableAmountMinor, 250);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    check("a provider authorization does not fund an unregistered shop");

    const taskBeforeCancel = await prisma.bigieTask.findUniqueOrThrow({ where: { id: opened.taskId }, select: { status: true } });
    const cancelled = await call(`/v1/bigie/purchases/${String(purchase.id)}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    assert.equal(cancelled.body?.refundExecuted, false);
    assert.equal((cancelled.body?.purchase as Json).refundableAmountMinor, 250);
    const taskAfterCancel = await prisma.bigieTask.findUniqueOrThrow({ where: { id: opened.taskId }, select: { status: true } });
    assert.equal(taskAfterCancel.status, taskBeforeCancel.status);
    check("cancelling a purchase records a refund requirement and leaves the delivery");

    const departure = new Date(Date.now() + 26 * 60 * 60 * 1000);
    const arrival = new Date(Date.now() + 36 * 60 * 60 * 1000);
    const trip = await call("/v1/bigie/trips", {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZW",
        destinationCity: "Bulawayo",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Harare",
        departureAt: departure.toISOString(),
        arrivalAt: arrival.toISOString(),
        transportMethod: "CAR",
        weightCapacityGrams: 1000,
        parcelCapacity: 1,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 700,
        currency: market.defaultCurrency.toUpperCase(),
        stops: [
          { countryCode: "ZW", city: "Harare" },
          { countryCode: "ZW", city: "Bulawayo" }
        ]
      })
    });
    assert.equal(trip.status, 201, JSON.stringify(trip.body));
    const tripId = String((trip.body?.trip as Json).id);
    await call(`/v1/bigie/trips/${tripId}/publish`, { method: "POST", headers: travellerHeader, body: "{}" });
    const stops = ((trip.body?.trip as Json).stops as Json[]) ?? [];
    const { bookTrip } = await import("../src/modules/bigie/trip.service.js");
    const booking = await bookTrip(customer.id, tripId, {
      pickupStopId: String(stops[0]?.id ?? ""),
      dropoffStopId: String(stops[1]?.id ?? ""),
      parcelDescription: "Sealed documents",
      parcelQuantity: 1,
      weightGrams: 500,
      parcelSize: "SMALL",
      category: "PACKAGE",
      idempotencyKey: nextKey()
    });
    const bookingId = booking.booking.id;
    const pickupPin = String(booking.secrets?.pickupPin ?? "");
    const unpaid = await call(`/v1/bigie/trips/bookings/${bookingId}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: pickupPin })
    });
    assert.equal(unpaid.status, 409);
    assert.equal(unpaid.body?.code, "SETTLEMENT_NOT_READY");
    const clientSuccess = await call("/v1/bigie/authorizations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ bookingId, component: "DELIVERY", idempotencyKey: nextKey(), amountMinor: 1 })
    });
    assert.equal(clientSuccess.status, 422);
    const deliveryAuth = await call("/v1/bigie/authorizations", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ bookingId, component: "DELIVERY", idempotencyKey: nextKey() })
    });
    assert.equal(deliveryAuth.status, 201, JSON.stringify(deliveryAuth.body));
    const deliveryAuthorization = deliveryAuth.body?.authorization as Json;
    const failedPayload = JSON.stringify({
      id: `evt-fail-${String(deliveryAuthorization.id)}`,
      type: "authorization.failed",
      created: Math.floor(Date.now() / 1000),
      livemode: false,
      data: {
        authorizationId: deliveryAuthorization.id,
        amountMinor: deliveryAuthorization.amountMinor,
        currency: deliveryAuthorization.currency
      }
    });
    const failed = await postWebhook(failedPayload, sign(failedPayload).header);
    assert.equal(failed.body?.applied, true);
    const failedPickup = await call(`/v1/bigie/trips/bookings/${bookingId}/pickup-pin`, {
      method: "POST",
      headers: travellerHeader,
      body: JSON.stringify({ pin: pickupPin })
    });
    assert.equal(failedPickup.status, 409);
    assert.equal(failedPickup.body?.code, "SETTLEMENT_NOT_READY");
    check("a failed provider event cannot authorize pickup");

    await prisma.bigieTripBooking.update({ where: { id: bookingId }, data: { acceptedAt: new Date(Date.now() - 31 * 60 * 1000) } });
    const expiredAttempt = await bookTrip(customer.id, tripId, {
      pickupStopId: String(stops[0]?.id ?? ""),
      dropoffStopId: String(stops[1]?.id ?? ""),
      parcelDescription: "Second parcel",
      parcelQuantity: 1,
      weightGrams: 500,
      parcelSize: "SMALL",
      category: "PACKAGE",
      idempotencyKey: nextKey()
    });
    assert.equal(expiredAttempt.created, true);
    const expiredRow = await prisma.bigieTripBooking.findUniqueOrThrow({ where: { id: bookingId } });
    assert.equal(expiredRow.status, "EXPIRED");
    assert.equal(expiredRow.reservedWeightGrams, 0);
    check("an unpaid booking releases capacity when it expires");

    const unapprovedHeader = authHeader(unapproved.id);
    const unapprovedTrip = await call("/v1/bigie/trips", {
      method: "POST",
      headers: unapprovedHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZW",
        destinationCity: "Gweru",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Harare",
        departureAt: departure.toISOString(),
        arrivalAt: arrival.toISOString(),
        transportMethod: "CAR",
        weightCapacityGrams: 2000,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 300,
        currency: market.defaultCurrency.toUpperCase(),
        stops: [
          { countryCode: "ZW", city: "Harare" },
          { countryCode: "ZW", city: "Gweru" }
        ]
      })
    });
    assert.equal(unapprovedTrip.status, 201, JSON.stringify(unapprovedTrip.body));
    const unapprovedId = String((unapprovedTrip.body?.trip as Json).id);
    const unapprovedPublish = await call(`/v1/bigie/trips/${unapprovedId}/publish`, { method: "POST", headers: unapprovedHeader, body: "{}" });
    assert.equal(unapprovedPublish.status, 403, JSON.stringify(unapprovedPublish.body));
    assert.equal(unapprovedPublish.body?.code, "HELPER_NOT_APPROVED");
    const unapprovedStops = (unapprovedTrip.body?.trip as Json).stops as Json[];
    const hiddenUnapproved = await call(`/v1/bigie/trips/${unapprovedId}/bookings`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        pickupStopId: unapprovedStops[0]?.id,
        dropoffStopId: unapprovedStops[1]?.id,
        parcelDescription: "Unapproved parcel",
        parcelQuantity: 1,
        weightGrams: 200,
        parcelSize: "SMALL",
        category: "PACKAGE",
        idempotencyKey: nextKey()
      })
    });
    assert.equal(hiddenUnapproved.status, 404);
    assert.equal(hiddenUnapproved.body?.code, "NOT_FOUND");
    const { AppError } = await import("../src/lib/errors.js");
    await assert.rejects(
      () => bookTrip(customer.id, unapprovedId, {
        pickupStopId: String(unapprovedStops[0]?.id ?? ""),
        dropoffStopId: String(unapprovedStops[1]?.id ?? ""),
        parcelDescription: "Unapproved parcel",
        parcelQuantity: 1,
        weightGrams: 200,
        parcelSize: "SMALL",
        category: "PACKAGE",
        idempotencyKey: nextKey()
      }),
      (error: unknown) => error instanceof AppError && error.code === "TRIP_NOT_BOOKABLE"
    );
    const travellerRoles = await prisma.user.findUniqueOrThrow({ where: { id: traveller.id }, select: { roles: true } });
    assert.deepEqual(travellerRoles.roles, ["CLIENT"]);
    check("an unapproved traveller cannot accept a binding parcel");

    const adminPurchases = await call("/v1/admin/purchases", { headers: adminHeader });
    assert.equal(adminPurchases.status, 200, JSON.stringify(adminPurchases.body));
    const adminEvents = await call("/v1/admin/provider-events", { headers: adminHeader });
    assert.equal(adminEvents.status, 200, JSON.stringify(adminEvents.body));
    assert.equal((adminEvents.body?.events as Json[]).some((event) => event.reconciliation === "AMOUNT_MISMATCH"), true);
    const strangerAdmin = await call("/v1/admin/purchases", { headers: strangerHeader });
    assert.equal(strangerAdmin.status, 403);
    check("an administrator can inspect purchases and inconsistent provider events");

    if (historical) {
      const again = await prisma.payment.findUniqueOrThrow({ where: { id: historical.id } });
      assert.equal(again.amountCents, historical.amountCents);
      assert.equal(again.currency, historical.currency);
    }
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptsBefore);
    assert.equal(await prisma.crossBorderRequest.count(), importsBefore);
    assert.equal(await prisma.workerEarningsTransaction.count(), earningsBefore);
    check("existing commerce, imports, and historical amounts stay unchanged");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    if (server) {
      server.closeAllConnections();
      await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    }
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    const { prisma } = await import("../src/config/prisma.js");
    const intakeAdmin = await prisma.user.findUnique({ where: { email: "phase5-buy-admin@example.com" }, select: { id: true } });
    if (intakeAdmin) {
      const { closeBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
      await closeBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id).catch(() => undefined);
    }
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (ids.length) {
      await prisma.bigieProviderEvent.deleteMany({ where: { authorization: { ownerUserId: { in: ids } } } }).catch(() => undefined);
      await prisma.bigieProviderAuthorization.deleteMany({ where: { ownerUserId: { in: ids } } }).catch(() => undefined);
      await prisma.bigiePurchaseQuote.deleteMany({ where: { helperId: { in: ids } } }).catch(() => undefined);
      await prisma.bigiePurchase.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTripBooking.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { trip: { travellerId: { in: ids } } }] } }).catch(() => undefined);
      await prisma.bigiePublishedTrip.deleteMany({ where: { travellerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
