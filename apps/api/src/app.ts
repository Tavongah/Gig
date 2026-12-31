import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import helmet from "helmet";
import rateLimit, { ipKeyGenerator } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import type { Server } from "socket.io";
import { env, resolveCorsOrigin } from "./config/env.js";
import { redis } from "./config/redis.js";
import { mapErrorToResponse } from "./lib/errors.js";
import { getHealthStatus } from "./lib/health.js";
import { authRouter } from "./modules/auth/auth.routes.js";
import { onboardingRouter } from "./modules/onboarding/onboarding.routes.js";
import { createGigRouter } from "./modules/gigs/gig.routes.js";
import { workerRouter } from "./modules/workers/worker.routes.js";
import { adminRouter } from "./modules/admin/admin.routes.js";
import { reviewRouter } from "./modules/reviews/review.routes.js";
import { paymentRouter } from "./modules/payments/payment.routes.js";
import { locationRouter } from "./modules/location/location.routes.js";
import { pushRouter } from "./modules/notifications/push.routes.js";
import { inboxRouter } from "./modules/notifications/inbox.routes.js";
import { createWhatsAppRouter, commerceAdminRouter } from "./modules/whatsapp/whatsapp.routes.js";
import { catalogAdminRouter } from "./modules/commerce/catalog.routes.js";
import { sellerAdminRouter } from "./modules/commerce/seller.routes.js";
import { sellerCustomerRouter } from "./modules/commerce/seller-customer.routes.js";
import { catalogMediaRouter } from "./modules/commerce/catalog-media.routes.js";
import { customerCommerceRouter } from "./modules/commerce/customer-commerce.routes.js";
import { createCommercePaymentsRouter } from "./modules/commerce/payments/payments.routes.js";
import { createCrossBorderRouter, crossBorderAdminRouter } from "./modules/cross-border/routes.js";
import { bigieRouter } from "./modules/bigie/bigie.routes.js";
import { countryAdminRouter } from "./modules/country/country-admin.routes.js";
import { bigieAdminRouter } from "./modules/bigie/bigie-admin.routes.js";
import { launchAdminRouter } from "./modules/bigie/launch-admin.routes.js";
import { manualDeliveryAdminRouter } from "./modules/commerce/manual-delivery.routes.js";
import { customsAdminRouter } from "./modules/bigie/customs.routes.js";
import { accountRouter } from "./modules/account/account.routes.js";
import { safetyRouter } from "./modules/safety/safety.routes.js";
import { raw } from "express";

export function createApp(io: Server) {
  const app = express();

  if (env.TRUST_PROXY) {
    app.set("trust proxy", 1);
  }

  // Helmet's default CORP same-origin blocks Expo web (another loopback origin)
  // from reading API JSON. Production keeps same-origin; local/test allow
  // cross-origin reads so the isolated Expo web client can talk to loopback API.
  app.use(
    helmet(
      env.NODE_ENV === "production"
        ? undefined
        : { crossOriginResourcePolicy: { policy: "cross-origin" } }
    )
  );

  const corsOrigin = resolveCorsOrigin();
  app.use(
    cors({
      origin: corsOrigin,
      credentials: true
    })
  );

  app.use("/v1/payments/webhook", raw({ type: "application/json" }));
  app.use("/v1/payments/bigie-provider-webhook", raw({ type: "application/json" }));
  app.use("/v1/whatsapp/webhook", raw({ type: "application/json" }));
  // Twilio WhatsApp inbound is application/x-www-form-urlencoded
  app.use("/v1/whatsapp/twilio", express.urlencoded({ extended: false }));
  // Paynow result callbacks are application/x-www-form-urlencoded
  app.use("/v1/commerce/payments/paynow/callback", express.urlencoded({ extended: false }));
  app.use("/v1/commerce/payments/webhook/paynow", express.urlencoded({ extended: false }));

  app.use(express.json({ limit: "30mb" }));

  // Register before rate limiting so Render health checks pass while Redis is still connecting.
  app.get("/health", (_req, res) => {
    res.json({ ok: true, uptime: process.uptime(), timestamp: new Date().toISOString() });
  });

  app.get("/", (_req, res) => {
    res.json({
      name: "DUTS API",
      version: "0.1.0",
      health: "/health",
      ready: "/ready",
      docs: "https://github.com/Tavongah/Gig/blob/main/README.md"
    });
  });

  app.get("/ready", async (_req, res) => {
    const health = await getHealthStatus();
    if (!health.ok) {
      res.status(503).json({ ready: false, checks: health.checks });
      return;
    }
    res.json({ ready: true, checks: health.checks });
  });

  app.use("/v1/media", catalogMediaRouter);

  const rateLimitMax =
    env.NODE_ENV === "production"
      ? 120
      : Number.parseInt(process.env.RATE_LIMIT_MAX || "300", 10) || 300;
  const rateLimitPrefix =
    env.NODE_ENV === "production" ? "rl:" : process.env.RATE_LIMIT_KEY_PREFIX || "rl:";

  app.use(
    rateLimit({
      windowMs: 60_000,
      limit: rateLimitMax,
      standardHeaders: true,
      legacyHeaders: false,
      keyGenerator: (req) => {
        if (env.NODE_ENV !== "production") {
          const ns = req.header("x-duts-test-ns") ?? "";
          if (/^[a-zA-Z0-9:_-]{1,80}$/.test(ns)) return `testns:${ns}`;
        }
        return ipKeyGenerator(req.ip ?? "127.0.0.1");
      },
      store: new RedisStore({
        prefix: rateLimitPrefix,
        sendCommand: (command: string, ...args: string[]) => redis.call(command, ...args) as Promise<number>
      })
    })
  );

  app.use("/v1/auth", authRouter);
  app.use("/v1/onboarding", onboardingRouter);
  app.use("/v1/payments", paymentRouter);
  app.use("/v1/location", locationRouter);
  app.use("/v1/push", pushRouter);
  app.use("/v1/notifications", inboxRouter);
  app.use("/v1/gigs", createGigRouter(io));
  app.use("/v1/workers", workerRouter);
  app.use("/v1", reviewRouter);
  app.use("/v1/admin/bigie/customs", customsAdminRouter);
  app.use("/v1/admin/manual-deliveries", manualDeliveryAdminRouter);
  app.use("/v1/admin/bigie", bigieAdminRouter);
  app.use("/v1/admin/bigie", launchAdminRouter);
  app.use("/v1/admin", adminRouter);
  app.use("/v1/admin", countryAdminRouter);
  app.use("/v1/admin/cross-border", crossBorderAdminRouter);
  app.use("/v1/cross-border", createCrossBorderRouter());
  app.use("/v1/admin/commerce", commerceAdminRouter);
  app.use("/v1/admin/commerce", catalogAdminRouter);
  app.use("/v1/admin/commerce", sellerAdminRouter);
  app.use("/v1/commerce", customerCommerceRouter);
  app.use("/v1/commerce", sellerCustomerRouter);
  app.use("/v1/commerce/payments", createCommercePaymentsRouter());
  app.use("/v1/whatsapp", createWhatsAppRouter(io));
  app.use("/v1/bigie", bigieRouter);
  app.use("/v1/account", accountRouter);
  app.use("/v1/safety", safetyRouter);

  const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
    const { status, body } = mapErrorToResponse(error);
    if (status >= 500) {
      console.error(error);
    }
    res.status(status).json(body);
  };

  app.use(errorHandler);

  return app;
}
