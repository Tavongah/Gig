/**
 * Temporary API for local auth checks. Listens on 127.0.0.1 only.
 * Does not start merchant-notification, delivery auto-approve, or other outbound jobs.
 * Outbound provider credentials are blanked in this process only.
 * BIGIE_ENABLED is allowed only when already set in this process environment.
 */
import http from "node:http";
import { Server } from "socket.io";
import { config as loadEnv } from "dotenv";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertLocalRegressionDatabase,
  blankOutboundCredentials,
  installLocalTestNetworkGuard,
  pinIsolatedLocalRedis,
  restoreProcessOnlyBigieFlags,
  restoreProcessOnlyCartFlags,
  snapshotProcessBigieFlags,
  snapshotProcessCartFlags
} from "./local-regression-guard.js";

const processBigie = snapshotProcessBigieFlags();
const processCart = snapshotProcessCartFlags();
const here = dirname(fileURLToPath(import.meta.url));
loadEnv({ path: resolve(here, "../../../.env") });
loadEnv({ path: resolve(here, "../.env") });
restoreProcessOnlyBigieFlags(processBigie);
restoreProcessOnlyCartFlags(processCart);
assertLocalRegressionDatabase();
blankOutboundCredentials();
installLocalTestNetworkGuard();
pinIsolatedLocalRedis();
process.env.NODE_ENV = "development";
process.env.APP_ENV = "development";
if (!process.env.PORT) process.env.PORT = "4000";

// Expo web in this workflow uses http://127.0.0.1:8081. .env lists localhost:8081
// only, which browsers treat as a different origin. Append loopback Expo origins
// in this isolated process so CORS reflects 127.0.0.1 without changing .env.
{
  const extra = [
    "http://127.0.0.1:8081",
    "http://localhost:8081",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
    "http://127.0.0.1:5174",
    "http://localhost:5174",
    "http://127.0.0.1:5176",
    "http://localhost:5176"
  ];
  const current = (process.env.CORS_ORIGINS ?? "").trim();
  if (current !== "*") {
    const seen = new Set(
      current
        .split(",")
        .map((origin) => origin.trim())
        .filter(Boolean)
    );
    for (const origin of extra) seen.add(origin);
    process.env.CORS_ORIGINS = [...seen].join(",");
  }
}

const { env } = await import("../src/config/env.js");
const { prisma } = await import("../src/config/prisma.js");
const { connectRedis, redis } = await import("../src/config/redis.js");
const { createApp } = await import("../src/app.js");
const { setSocketServer } = await import("../src/lib/socket.js");
const { configureRealtime } = await import("../src/modules/realtime/realtime.service.js");
const { assertGigOwnedDatabase } = await import("../src/lib/production-guards.js");
const { assertBigieIdentityConfiguration } = await import("../src/modules/bigie/identity.service.js");
const { assertBigiePrivateStorageConfiguration } = await import("../src/modules/bigie/private-storage.js");

assertGigOwnedDatabase();
assertBigieIdentityConfiguration();
assertBigiePrivateStorageConfiguration();

const httpServer = http.createServer();
const io = new Server(httpServer, {
  cors: { origin: true, credentials: true }
});
try {
  await connectRedis();
} catch (error: unknown) {
  const message = error instanceof Error ? error.message : "unavailable";
  console.error(`Redis connection failed: ${message.slice(0, 160)}`);
}
await configureRealtime(io);
setSocketServer(io);
const app = createApp(io);
httpServer.removeAllListeners("request");
httpServer.on("request", app);

if (!process.env.OUTBOX_INLINE_DRAIN) process.env.OUTBOX_INLINE_DRAIN = "true";
process.env.NOTIFICATION_TRANSPORT = process.env.NOTIFICATION_TRANSPORT || "mock";
const { startOutboxWorker } = await import("../src/modules/notifications/outbox-worker.js");
const { startNotificationScheduler } = await import("../src/modules/notifications/scheduler-runtime.js");
startOutboxWorker();
startNotificationScheduler();

const port = Number(process.env.PORT || env.PORT || 4000);
const bindHost = process.env.LOCAL_BIND_HOST === "0.0.0.0" ? "0.0.0.0" : "127.0.0.1";
httpServer.listen(port, bindHost, () => {
  console.log(`DUTS local API listening on ${bindHost}:${port}`);
});

async function shutdown(): Promise<void> {
  const { stopOutboxWorker } = await import("../src/modules/notifications/outbox-worker.js");
  const { stopNotificationScheduler } = await import("../src/modules/notifications/scheduler-runtime.js");
  await stopOutboxWorker();
  await stopNotificationScheduler();
  await new Promise<void>((done) => httpServer.close(() => done()));
  io.close();
  await redis.quit().catch(() => undefined);
  await prisma.$disconnect().catch(() => undefined);
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
