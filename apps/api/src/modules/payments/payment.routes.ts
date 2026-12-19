import { Router } from "express";
import type { Request, Response } from "express";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { env } from "../../config/env.js";
import { requireAuth, requireApprovedWorker, requireRole } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { checkoutWalletAvailability, type CheckoutPlatform } from "@gigflow/shared";
import { applyBigieCheckoutEvent, bigieCheckoutReturnUrl } from "../bigie/international-checkout.service.js";
import { getStripe, getStripePublishableKey, isStripeConfigured } from "../../lib/stripe.js";
import {
  createCheckoutSession,
  createConnectAccountLink,
  createCustomerBillingPortalSession,
  createPaymentIntentForGig,
  detachCustomerPaymentMethod,
  getPaymentStatusForGig,
  getWorkerConnectStatus,
  handleAccountUpdated,
  handleChargeDisputeCreated,
  handleChargeRefunded,
  handleCheckoutSessionAsyncPaymentFailed,
  handleCheckoutSessionCompleted,
  handleCheckoutSessionExpired,
  handlePaymentIntentAuthorized,
  handlePaymentIntentFailed,
  listCustomerPaymentMethods,
  setDefaultCustomerPaymentMethod
} from "./payment.service.js";

const gigIdSchema = z.object({ gigId: z.string().uuid() });

export const paymentRouter = Router();

paymentRouter.get("/config", (req, res) => {
  const requested = typeof req.query.platform === "string" ? req.query.platform : "web";
  const platform: CheckoutPlatform = requested === "ios" || requested === "android" ? requested : "web";
  const publishableKey = getStripePublishableKey();
  res.json({
    stripeConfigured: isStripeConfigured(),
    publishableKey,
    wallets: checkoutWalletAvailability({
      purpose: "COURIER_GIG",
      platform,
      stripeConfigured: isStripeConfigured(),
      publishableKeyPresent: Boolean(publishableKey),
      applePayEnabled: process.env.STRIPE_APPLE_PAY === "enabled",
      googlePayEnabled: process.env.STRIPE_GOOGLE_PAY === "enabled",
      paymentSheetEnabled: process.env.STRIPE_PAYMENT_SHEET === "enabled",
      appleMerchantIdPresent: Boolean(process.env.STRIPE_APPLE_MERCHANT_ID?.trim()),
      paymentSheetNativePresent: false
    })
  });
});

paymentRouter.get("/return/success", (req, res) => {
  const gigId = typeof req.query.gigId === "string" ? req.query.gigId : "";
  const encoded = encodeURIComponent(gigId);
  const deepLink = `gigflow://payment-success?gigId=${encoded}`;
  const webFallback = `${env.MOBILE_PUBLIC_URL}/payment-success?gigId=${encoded}`;
  // Prefer opening the app via custom scheme; browsers that cannot handle it stay on webFallback when configured.
  res.redirect(deepLink || webFallback);
});

paymentRouter.get("/bigie/return/success", (req, res) => {
  const taskId = typeof req.query.taskId === "string" ? req.query.taskId : "";
  res.redirect(bigieCheckoutReturnUrl(taskId, "success"));
});

paymentRouter.get("/bigie/return/cancel", (req, res) => {
  const taskId = typeof req.query.taskId === "string" ? req.query.taskId : "";
  res.redirect(bigieCheckoutReturnUrl(taskId, "cancel"));
});

paymentRouter.get("/return/cancel", (req, res) => {
  const gigId = typeof req.query.gigId === "string" ? req.query.gigId : "";
  const encoded = encodeURIComponent(gigId);
  res.redirect(`gigflow://payment-failed?gigId=${encoded}`);
});

paymentRouter.get("/connect/return/refresh", (_req, res) => {
  res.redirect(`${env.MOBILE_PUBLIC_URL}/connect-return?refresh=1`);
});

paymentRouter.post("/bigie-provider-webhook", async (req: Request, res: Response, next) => {
  try {
    const { handleProviderWebhook } = await import("../bigie/provider-authorization.service.js");
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from("");
    res.json(await handleProviderWebhook(raw, req.header("x-duts-provider-signature") ?? undefined));
  } catch (error) {
    next(error);
  }
});

paymentRouter.post("/webhook", async (req: Request, res: Response) => {
  if (!env.STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({ error: "STRIPE_WEBHOOK_SECRET_NOT_CONFIGURED" });
    return;
  }

  const signature = req.header("stripe-signature");
  if (!signature) {
    res.status(400).json({ error: "MISSING_STRIPE_SIGNATURE" });
    return;
  }

  try {
    const stripe = getStripe();
    const event = stripe.webhooks.constructEvent(req.body, signature, env.STRIPE_WEBHOOK_SECRET);
    console.info("[stripe] webhook_received", { type: event.type, id: event.id });
    const object = event.data.object as { metadata?: { bigieChargeId?: string } | null };
    if (
      object.metadata?.bigieChargeId ||
      event.type === "charge.dispute.created" ||
      event.type === "charge.refunded" ||
      event.type === "checkout.session.async_payment_succeeded" ||
      event.type === "checkout.session.async_payment_failed"
    ) {
      const result = await applyBigieCheckoutEvent(event as never);
      if (result.handled || object.metadata?.bigieChargeId) {
        res.json({ received: true });
        return;
      }
    }

    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await handleCheckoutSessionCompleted(event.data.object);
        break;
      case "checkout.session.async_payment_failed":
        await handleCheckoutSessionAsyncPaymentFailed(event.data.object);
        break;
      case "checkout.session.expired":
        await handleCheckoutSessionExpired(event.data.object);
        break;
      case "payment_intent.succeeded":
        await handlePaymentIntentAuthorized(event.data.object);
        break;
      case "payment_intent.amount_capturable_updated":
        await handlePaymentIntentAuthorized(event.data.object);
        break;
      case "payment_intent.canceled":
        await handlePaymentIntentFailed(event.data.object);
        break;
      case "payment_intent.payment_failed":
        await handlePaymentIntentFailed(event.data.object);
        break;
      case "charge.captured":
        // capture confirmation is handled via payment_intent.succeeded
        break;
      case "charge.refunded":
        await handleChargeRefunded(event.data.object);
        break;
      case "charge.dispute.created":
        await handleChargeDisputeCreated(event.data.object);
        break;
      case "account.updated":
        await handleAccountUpdated(event.data.object);
        break;
      default:
        break;
    }

    res.json({ received: true });
  } catch (error) {
    console.error("Stripe webhook error:", error);
    res.status(400).json({ error: "WEBHOOK_ERROR" });
  }
});

paymentRouter.use(requireAuth);

paymentRouter.post("/checkout-session", validateBody(gigIdSchema), async (req, res, next) => {
  try {
    const result = await createCheckoutSession(req.body.gigId, req.auth!.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

paymentRouter.post("/payment-intent", validateBody(gigIdSchema), async (req, res, next) => {
  try {
    const result = await createPaymentIntentForGig(req.body.gigId, req.auth!.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

paymentRouter.get("/gigs/:gigId/status", async (req, res, next) => {
  try {
    const payment = await getPaymentStatusForGig(String(req.params.gigId), req.auth!.userId);
    res.json({ payment });
  } catch (error) {
    next(error);
  }
});

paymentRouter.get("/methods", async (req, res, next) => {
  try {
    const result = await listCustomerPaymentMethods(req.auth!.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

paymentRouter.delete("/methods/:paymentMethodId", async (req, res, next) => {
  try {
    const result = await detachCustomerPaymentMethod(req.auth!.userId, String(req.params.paymentMethodId));
    res.json(result);
  } catch (error) {
    next(error);
  }
});

paymentRouter.post(
  "/methods/default",
  validateBody(z.object({ paymentMethodId: z.string().min(1) })),
  async (req, res, next) => {
    try {
      const result = await setDefaultCustomerPaymentMethod(req.auth!.userId, req.body.paymentMethodId);
      res.json(result);
    } catch (error) {
      next(error);
    }
  }
);

paymentRouter.post("/methods/portal", async (req, res, next) => {
  try {
    const result = await createCustomerBillingPortalSession(req.auth!.userId);
    res.json(result);
  } catch (error) {
    next(error);
  }
});

paymentRouter.post("/connect/account", requireRole(UserRole.WORKER), requireApprovedWorker, async (req, res, next) => {
  try {
    const status = await getWorkerConnectStatus(req.auth!.userId);
    res.json({ connect: status });
  } catch (error) {
    next(error);
  }
});

paymentRouter.post("/connect/account-link", requireRole(UserRole.WORKER), requireApprovedWorker, async (req, res, next) => {
  try {
    const link = await createConnectAccountLink(req.auth!.userId);
    res.json(link);
  } catch (error) {
    next(error);
  }
});

paymentRouter.get("/connect/status", requireRole(UserRole.WORKER), requireApprovedWorker, async (req, res, next) => {
  try {
    const connect = await getWorkerConnectStatus(req.auth!.userId);
    res.json({ connect });
  } catch (error) {
    next(error);
  }
});
