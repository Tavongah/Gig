import http from "node:http";
import { Server } from "socket.io";
import { env, resolveCorsOrigin } from "./config/env.js";
import { prisma } from "./config/prisma.js";
import { connectRedis, redis } from "./config/redis.js";
import { createApp } from "./app.js";
import { logProductionReadinessWarnings, assertGigOwnedDatabase } from "./lib/production-guards.js";
import { assertBigieIdentityConfiguration } from "./modules/bigie/identity.service.js";
import { assertBigiePrivateStorageConfiguration } from "./modules/bigie/private-storage.js";
import { assertStripeConfiguredForProduction } from "./lib/stripe.js";
import { setSocketServer } from "./lib/socket.js";
import { configureRealtime } from "./modules/realtime/realtime.service.js";

const corsOrigin = resolveCorsOrigin();

const httpServer = http.createServer();
const io = new Server(httpServer, {
  cors: {
    origin: corsOrigin,
    credentials: true
  }
});

configureRealtime(io);
setSocketServer(io);
const app = createApp(io);
httpServer.removeAllListeners("request");
httpServer.on("request", app);

async function shutdown(): Promise<void> {
  console.log("Shutting down...");
  const { stopOutboxWorker } = await import("./modules/notifications/outbox-worker.js");
  const { stopNotificationScheduler } = await import("./modules/notifications/scheduler-runtime.js");
  await stopOutboxWorker();
  await stopNotificationScheduler();
  await new Promise<void>((resolve) => {
    httpServer.close(() => resolve());
  });
  io.close();
  await redis.quit();
  await prisma.$disconnect();
  process.exit(0);
}

async function connectRedisWithRetry(maxAttempts = 30, delayMs = 5000): Promise<void> {
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      await connectRedis();
      console.log("Redis connected");
      return;
    } catch (error) {
      console.error(`Redis connection failed (attempt ${attempt}/${maxAttempts}):`, error);
      if (attempt === maxAttempts) {
        console.error("Continuing without Redis — rate limiting and realtime may be degraded.");
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}

async function bootstrap(): Promise<void> {
  assertGigOwnedDatabase();
  assertBigieIdentityConfiguration();
  assertBigiePrivateStorageConfiguration();
  assertStripeConfiguredForProduction();
  logProductionReadinessWarnings();

  httpServer.listen(env.PORT, "0.0.0.0", () => {
    console.log(
      `DUTS API listening on 0.0.0.0:${env.PORT} (NODE_ENV=${env.NODE_ENV}, APP_ENV=${process.env.APP_ENV ?? env.NODE_ENV})`
    );
  });

  void connectRedisWithRetry();

  // Delivery auto-approve is often ~60s — poll frequently enough for pilot.
  setInterval(() => {
    void import("./modules/gigs/gig-workflow.service.js").then(({ autoApproveStaleGigs }) => autoApproveStaleGigs());
  }, 30 * 1000);

  // Commerce: merchant timeout + guaranteed intake rematch (bounded, 60s).
  setInterval(() => {
    void import("./modules/commerce/order.service.js").then(({ runGuaranteedOrderIntakeJobs }) =>
      runGuaranteedOrderIntakeJobs(io).catch(() => undefined)
    );
  }, 60 * 1000);

  // Merchant WhatsApp outbox — bounded retry, never blocks order persistence.
  setInterval(() => {
    void import("./modules/commerce/merchant-notification.service.js").then(({ processDueMerchantNotifications }) =>
      processDueMerchantNotifications().catch(() => undefined)
    );
  }, 30 * 1000);

  // Expire unfinished WhatsApp checkout drafts (never placed orders / payments).
  setInterval(() => {
    void import("./modules/whatsapp/conversation.service.js").then(({ expireStaleCheckoutConversations }) =>
      expireStaleCheckoutConversations().catch(() => undefined)
    );
  }, 5 * 60 * 1000);
  setInterval(() => {
    void import("./modules/commerce/unlisted-item.service.js").then(({ expireStaleUnlistedRequests }) =>
      expireStaleUnlistedRequests().catch(() => undefined)
    );
  }, 60 * 1000);
  const { startOutboxWorker } = await import("./modules/notifications/outbox-worker.js");
  const { startNotificationScheduler } = await import("./modules/notifications/scheduler-runtime.js");
  startOutboxWorker();
  startNotificationScheduler();
  const sweepCustoms = () =>
    void import("./modules/bigie/customs-retention.js")
      .then(({ sweepCustomsRetention }) => sweepCustomsRetention())
      .catch((error) => console.error("[customs-retention] sweep failed", error instanceof Error ? error.name : "unknown"));
  setInterval(sweepCustoms, 60 * 60 * 1000);
  sweepCustoms();
  if ((process.env.BIGIE_IDENTITY_RETENTION_ENFORCEMENT ?? "") === "enabled") {
    setInterval(() => {
      void import("./modules/bigie/identity.service.js").then(({ sweepExpiredIdentityDocuments }) =>
        sweepExpiredIdentityDocuments().catch(() => undefined)
      );
    }, 60 * 60 * 1000);
    void import("./modules/bigie/identity.service.js").then(({ sweepExpiredIdentityDocuments }) =>
      sweepExpiredIdentityDocuments().catch(() => undefined)
    );
  }

  setInterval(() => {
    void import("./modules/gigs/gig-workflow.service.js").then(async ({ checkTimerThreshold }) => {
      const { prisma } = await import("./config/prisma.js");
      const { GigStatus } = await import("@prisma/client");
      const active = await prisma.gig.findMany({
        where: { status: GigStatus.IN_PROGRESS },
        select: { id: true },
        take: 100
      });
      for (const gig of active) {
        await checkTimerThreshold(gig.id).catch(() => undefined);
      }
    });
  }, 60 * 1000);
}

bootstrap().catch((error) => {
  console.error("Failed to start API:", error);
  process.exit(1);
});

process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
