import type { Server, Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import jwt from "jsonwebtoken";
import { z } from "zod";
import { AccountStatus, UserRole, type GigSize, type GigUrgency } from "@prisma/client";
import {
  getGigMatchingRadiusMiles,
  haversineMiles,
  isWithinMatchingRadius,
  MAX_CHAT_MESSAGE_LENGTH,
  brandSanitizeText
} from "@gigflow/shared";
import { redis } from "../../config/redis.js";
import { env } from "../../config/env.js";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { peekSocketServer } from "../../lib/socket.js";
import { resolveLiveAccount } from "../../middleware/auth.js";
import {
  accessTokenFingerprint,
  isAccessTokenDenied,
  isAccessTokenFingerprintDenied
} from "../auth/token-denylist.js";
import { canPublishCourierPresence } from "../gigs/courier-authority.js";
import { activeWorkUserIds, deliveryStops, personCoversDeliveryStops } from "../bigie/coverage.service.js";

const coordsSchema = z.object({
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180)
});

const workerAvailableSchema = z.object({
  serviceCategoryIds: z.array(z.string().uuid()).max(50).optional(),
  latitude: z.number().min(-90).max(90).optional(),
  longitude: z.number().min(-180).max(180).optional()
}).refine(
  (value) =>
    (value.latitude === undefined && value.longitude === undefined) ||
    (value.latitude !== undefined && value.longitude !== undefined),
  { message: "latitude and longitude must be provided together" }
);

const gigJoinSchema = z.object({
  gigId: z.string().uuid()
});

const locationUpdateSchema = z.object({
  gigId: z.string().uuid(),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180)
});

const chatMessageSchema = z.object({
  gigId: z.string().uuid(),
  body: z.string().trim().min(1).max(MAX_CHAT_MESSAGE_LENGTH)
});

async function assertGigParticipant(userId: string, gigId: string): Promise<boolean> {
  const gig = await prisma.gig.findUnique({
    where: { id: gigId },
    select: {
      clientId: true,
      assignedWorkerId: true,
      assignments: {
        where: { cancelledAt: null },
        orderBy: { acceptedAt: "desc" },
        take: 1,
        select: { workerId: true }
      }
    }
  });

  if (!gig) {
    return false;
  }

  const activeWorkerId = gig.assignments[0]?.workerId ?? gig.assignedWorkerId;
  return userId === gig.clientId || (Boolean(activeWorkerId) && userId === activeWorkerId);
}

interface SocketAuthPayload {
  sub?: string;
  sessionVersion?: unknown;
}

export const SOCKET_AUTH_RECHECK_MS = 15_000;
let socketAuthReconcileTimer: NodeJS.Timeout | null = null;
let socketAuthReconcileInFlight = false;

function dropRestrictedSocket(socket: Socket): void {
  for (const room of [...socket.rooms]) {
    if (room !== socket.id) {
      socket.leave(room);
    }
  }
  socket.disconnect(true);
}

async function assertSocketStillLive(socket: Socket): Promise<boolean> {
  const userId = typeof socket.data.userId === "string" ? socket.data.userId : "";
  if (!userId) {
    dropRestrictedSocket(socket);
    return false;
  }
  try {
    const fingerprint = typeof socket.data.tokenFingerprint === "string" ? socket.data.tokenFingerprint : "";
    if (fingerprint && (await isAccessTokenFingerprintDenied(fingerprint))) {
      dropRestrictedSocket(socket);
      return false;
    }
    const decision = await resolveLiveAccount(userId, socket.data.tokenSessionVersion);
    if (!decision.ok) {
      dropRestrictedSocket(socket);
      return false;
    }
    socket.data.roles = decision.auth.roles;
    socket.data.accountStatus = decision.auth.accountStatus;
    socket.data.sessionVersion = decision.auth.sessionVersion;
    return true;
  } catch {
    dropRestrictedSocket(socket);
    return false;
  }
}

async function courierApprovalFor(userId: string) {
  const profile = await prisma.workerProfile.findUnique({
    where: { userId },
    select: { courierApprovalStatus: true }
  });
  return profile?.courierApprovalStatus ?? null;
}

async function socketIsApprovedCourier(socket: Socket): Promise<boolean> {
  const roles = Array.isArray(socket.data.roles) ? (socket.data.roles as UserRole[]) : [];
  const accountStatus =
    socket.data.accountStatus === AccountStatus.SUSPENDED
      ? AccountStatus.SUSPENDED
      : socket.data.accountStatus === AccountStatus.DELETED
        ? AccountStatus.DELETED
        : AccountStatus.ACTIVE;
  return canPublishCourierPresence({
    roles,
    accountStatus,
    courierApprovalStatus: await courierApprovalFor(String(socket.data.userId ?? ""))
  });
}

/**
 * Courier-only suspend drops courier rooms, availability, and location publishing.
 * A socket that also has CLIENT or ADMIN stays connected so shopping and Bigie can continue.
 * A worker-only socket is disconnected because this process has no separate courier namespace.
 * Reconnect still uses the live account row: global SUSPENDED is rejected, courier SUSPENDED can connect
 * and shop when the account has a customer role. Cross-instance revoke was not run against a second API.
 * Logout does not call this.
 */
export async function revokeCourierSocketAccess(userId: string): Promise<void> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { roles: true } });
  await prisma.workerProfile.updateMany({
    where: { userId },
    data: { availabilityStatus: "OFFLINE" }
  });
  await redis.del(`worker:available:${userId}`).catch(() => undefined);
  const io = peekSocketServer();
  if (!io || !userId) return;
  const sockets = await io.in(`user:${userId}`).fetchSockets();
  for (const socket of sockets) {
    for (const room of [...socket.rooms]) {
      if (room.startsWith("category:") || room.startsWith("gig:")) {
        socket.leave(room);
      }
    }
  }
  const keepsSession = Boolean(user?.roles.includes(UserRole.CLIENT) || user?.roles.includes(UserRole.ADMIN));
  if (!keepsSession) await disconnectUserSockets(userId);
}

const ACCESS_REVOKE_CHANNEL = "duts:access-revoke";

function disconnectLocalUserSockets(userId: string): void {
  const io = peekSocketServer();
  if (!io || !userId) return;
  io.local.in(`user:${userId}`).disconnectSockets(true);
}

/**
 * Closes sockets for this user on this process and publishes a Redis revoke so
 * other loopback instances sharing isolated Redis drop the same user rooms.
 * Logout uses disconnectSocketsForAccessToken (this device) instead of this helper.
 */
export async function disconnectUserSockets(userId: string): Promise<void> {
  if (!userId) return;
  const io = peekSocketServer();
  if (io) {
    try {
      const sockets = await io.in(`user:${userId}`).fetchSockets();
      console.log(`[realtime] revoke fetched=${sockets.length}`);
      for (const socket of sockets) {
        for (const room of [...socket.rooms]) {
          if (room !== socket.id) socket.leave(room);
        }
        socket.disconnect(true);
      }
    } catch {
      io.in(`user:${userId}`).disconnectSockets(true);
    }
    disconnectLocalUserSockets(userId);
  }
  const published = await redis.publish(ACCESS_REVOKE_CHANNEL, userId).catch(() => 0);
  console.log(`[realtime] revoke published=${typeof published === "number" ? published : 0}`);
}

function disconnectLocalSocketsForFingerprint(fingerprint: string): void {
  const io = peekSocketServer();
  if (!io || !fingerprint) return;
  void io.local.fetchSockets().then((sockets) => {
    for (const socket of sockets) {
      if (socket.data.tokenFingerprint === fingerprint) {
        for (const room of [...socket.rooms]) {
          if (room !== socket.id) socket.leave(room);
        }
        socket.disconnect(true);
      }
    }
  });
}

/**
 * Disconnect sockets that presented this access token on this process, then
 * publish a token fingerprint revoke so other instances sharing isolated Redis
 * drop matching sockets. Other devices that hold a different token stay connected.
 */
export async function disconnectSocketsForAccessToken(token: string): Promise<void> {
  if (!token) return;
  const fingerprint = accessTokenFingerprint(token);
  disconnectLocalSocketsForFingerprint(fingerprint);
  const io = peekSocketServer();
  if (io) {
    try {
      const sockets = await io.fetchSockets();
      for (const socket of sockets) {
        if (socket.data.tokenFingerprint === fingerprint) {
          for (const room of [...socket.rooms]) {
            if (room !== socket.id) socket.leave(room);
          }
          socket.disconnect(true);
        }
      }
    } catch {
      // local drop already ran
    }
  }
  await redis.publish(ACCESS_REVOKE_CHANNEL, `token:${fingerprint}`).catch(() => 0);
}

export interface GigOfferPayload {
  gigId: string;
  title: string;
  serviceCategoryId: string;
  serviceCategoryName: string;
  latitude: number;
  longitude: number;
  city: string;
  region: string;
  size: GigSize;
  totalCents: number;
  workerPayoutCents: number;
  startsAt: string;
  urgency: GigUrgency | string;
  estimatedHours: number;
  distanceMiles?: number;
  locationSummary?: string;
  fulfillmentType?: string;
}

export interface NotificationPayload {
  type: string;
  title: string;
  body: string;
  gigId?: string;
}

async function resolveWorkerCategoryIds(userId: string, provided: string[]): Promise<string[]> {
  if (provided.length > 0) {
    return provided;
  }

  const profile = await prisma.workerProfile.findUnique({
    where: { userId },
    include: { serviceCategories: true }
  });

  return profile?.serviceCategories.map((category) => category.id) ?? [];
}

export function notifyUser(io: Server, userId: string, payload: NotificationPayload): void {
  const sanitized: NotificationPayload = {
    ...payload,
    title: brandSanitizeText(payload.title),
    body: brandSanitizeText(payload.body)
  };
  void persistThenNotify(io, userId, sanitized);
}

async function persistThenNotify(io: Server, userId: string, sanitized: NotificationPayload): Promise<void> {
  try {
    const { persistInAppNotification } = await import("../notifications/inbox.service.js");
    await persistInAppNotification({
      userId,
      title: sanitized.title,
      body: sanitized.body,
      type: sanitized.type,
      gigId: sanitized.gigId ?? null,
      idempotencyKey: `gig.${sanitized.type}.${sanitized.gigId ?? "none"}`
    });
  } catch (error) {
    console.warn("[notify] persist in-app failed", error);
  }
  io.to(`user:${userId}`).emit("notification", sanitized);
  void import("../notifications/push.service.js")
    .then(({ sendPushToUser }) => sendPushToUser(userId, sanitized))
    .catch((error) => console.warn("[push] notifyUser push failed", error));
}

export interface ChatMessagePayload {
  id: string;
  gigId: string;
  senderId: string;
  body: string;
  createdAt: string;
  sender?: { id: string; fullName: string };
}

/** Persist a gig chat message and deliver it to both participants (room + user sockets). */
export async function persistAndBroadcastChatMessage(
  io: Server,
  params: { gigId: string; senderId: string; body: string }
): Promise<ChatMessagePayload> {
  const body = params.body.trim();
  if (!body) {
    throw new AppError("MESSAGE_REQUIRED", 400, "MESSAGE_REQUIRED", {
      body: "Message cannot be empty."
    });
  }
  if (body.length > MAX_CHAT_MESSAGE_LENGTH) {
    throw new AppError("MESSAGE_TOO_LONG", 400, "MESSAGE_TOO_LONG", {
      body: `Message cannot exceed ${MAX_CHAT_MESSAGE_LENGTH} characters.`
    });
  }
  const { assertAcceptablePublicText } = await import("../safety/safety.service.js");
  assertAcceptablePublicText(body);

  const senderAccount = await resolveLiveAccount(params.senderId, undefined, { ignoreSessionVersion: true });
  if (!senderAccount.ok) {
    throw new AppError(
      senderAccount.message ?? "Your account has been suspended.",
      senderAccount.status,
      senderAccount.error
    );
  }

  const gig = await prisma.gig.findUnique({
    where: { id: params.gigId },
    include: {
      assignments: {
        where: { cancelledAt: null },
        orderBy: { acceptedAt: "desc" },
        take: 1,
        select: { workerId: true }
      }
    }
  });

  if (!gig) {
    throw new AppError("GIG_NOT_FOUND", 404, "GIG_NOT_FOUND");
  }

  const activeWorkerId = gig.assignments[0]?.workerId ?? gig.assignedWorkerId ?? null;
  const isClient = params.senderId === gig.clientId;
  const isWorker = Boolean(activeWorkerId && params.senderId === activeWorkerId);
  if (!isClient && !isWorker) {
    throw new AppError("FORBIDDEN", 403, "FORBIDDEN");
  }
  if (isWorker && (await courierApprovalFor(params.senderId)) !== "APPROVED") {
    throw new AppError("Courier access is suspended.", 403, "COURIER_SUSPENDED");
  }
  const counterpartId = isClient ? activeWorkerId : gig.clientId;
  const { assertDirectMessageAllowed } = await import("../safety/safety.service.js");
  await assertDirectMessageAllowed(params.senderId, counterpartId, gig.status);

  const thread = await prisma.chatThread.upsert({
    where: { gigId: params.gigId },
    create: { gigId: params.gigId },
    update: {}
  });

  const sender = await prisma.user.findUnique({
    where: { id: params.senderId },
    select: { id: true, fullName: true }
  });

  const message = await prisma.chatMessage.create({
    data: {
      threadId: thread.id,
      senderId: params.senderId,
      body
    }
  });

  const chatPayload: ChatMessagePayload = {
    id: message.id,
    gigId: params.gigId,
    senderId: message.senderId,
    body: message.body,
    createdAt: message.createdAt.toISOString(),
    sender: sender ?? undefined
  };

  // Gig room (anyone currently viewing) + both participants' personal rooms.
  io.to(`gig:${params.gigId}`).emit("chat:message", chatPayload);
  io.to(`user:${gig.clientId}`).emit("chat:message", chatPayload);
  if (activeWorkerId) {
    io.to(`user:${activeWorkerId}`).emit("chat:message", chatPayload);
  }

  const recipientId = isClient ? activeWorkerId : gig.clientId;
  if (recipientId && recipientId !== params.senderId) {
    notifyUser(io, recipientId, {
      type: "NEW_MESSAGE",
      title: "New message",
      body: body.length > 80 ? `${body.slice(0, 77)}...` : body,
      gigId: params.gigId
    });
  }

  return chatPayload;
}

export function broadcastGigStatus(io: Server, gig: { id: string; clientId: string; status: string }, gigPayload: unknown): void {
  io.to(`gig:${gig.id}`).to(`user:${gig.clientId}`).emit("gig:status", { gig: gigPayload });
}

const realtimeAdapterClients: Array<ReturnType<typeof redis.duplicate>> = [];

/** Close Socket.IO Redis adapter duplicates so local tests do not hang on extra connections. */
export function stopSocketAuthReconcile(): void {
  if (socketAuthReconcileTimer) {
    clearInterval(socketAuthReconcileTimer);
    socketAuthReconcileTimer = null;
  }
}

async function reconcileConnectedSockets(io: Server): Promise<void> {
  if (socketAuthReconcileInFlight) return;
  socketAuthReconcileInFlight = true;
  try {
    const sockets = await io.local.fetchSockets();
    for (const socket of sockets) {
      const asSocket = socket as unknown as Socket;
      await assertSocketStillLive(asSocket);
    }
  } catch {
    // Fail closed per socket inside assertSocketStillLive.
  } finally {
    socketAuthReconcileInFlight = false;
  }
}

export function startSocketAuthReconcile(io: Server): void {
  if (socketAuthReconcileTimer) return;
  socketAuthReconcileTimer = setInterval(() => {
    void reconcileConnectedSockets(io);
  }, SOCKET_AUTH_RECHECK_MS);
}

export async function closeRealtimeAdapterClients(): Promise<void> {
  stopSocketAuthReconcile();
  const clients = realtimeAdapterClients.splice(0);
  await Promise.all(
    clients.map(async (client) => {
      try {
        if (client.status === "wait") {
          client.disconnect();
          return;
        }
        await Promise.race([
          client.quit().catch(() => client.disconnect()),
          new Promise<void>((done) => setTimeout(done, 1500))
        ]);
        if (client.status !== "close") client.disconnect();
      } catch {
        try {
          client.disconnect();
        } catch {
          // already closed
        }
      }
    })
  );
}

export async function configureRealtime(io: Server): Promise<void> {
  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (typeof token !== "string" || token.length === 0) {
      next(new Error("AUTH_REQUIRED"));
      return;
    }

    void (async () => {
      try {
        const payload = jwt.verify(token, env.JWT_SECRET) as SocketAuthPayload;
        const userId = typeof payload.sub === "string" ? payload.sub : "";
        if (!userId) {
          next(new Error("INVALID_TOKEN"));
          return;
        }
        if (await isAccessTokenDenied(token)) {
          next(new Error("INVALID_TOKEN"));
          return;
        }
        const decision = await resolveLiveAccount(userId, payload.sessionVersion);
        if (!decision.ok) {
          next(new Error(decision.error));
          return;
        }
        socket.data.userId = decision.auth.userId;
        socket.data.roles = decision.auth.roles;
        socket.data.accountStatus = decision.auth.accountStatus;
        socket.data.sessionVersion = decision.auth.sessionVersion;
        socket.data.tokenSessionVersion = payload.sessionVersion;
        socket.data.tokenFingerprint = accessTokenFingerprint(token);
        next();
      } catch {
        next(new Error("INVALID_TOKEN"));
      }
    })();
  });

  startSocketAuthReconcile(io);

  io.on("connection", (socket: Socket) => {
    socket.join(`user:${socket.data.userId}`);

    socket.on("worker:available", async (payload: unknown) => {
      if (!(await assertSocketStillLive(socket)) || !(await socketIsApprovedCourier(socket))) {
        return;
      }
      const parsed = workerAvailableSchema.safeParse(payload ?? {});
      if (!parsed.success) {
        return;
      }

      const categoryIds = await resolveWorkerCategoryIds(socket.data.userId, parsed.data.serviceCategoryIds ?? []);

      for (const categoryId of categoryIds) {
        socket.join(`category:${categoryId}`);
      }

      const coords =
        parsed.data.latitude !== undefined && parsed.data.longitude !== undefined
          ? coordsSchema.safeParse({
              latitude: parsed.data.latitude,
              longitude: parsed.data.longitude
            })
          : null;

      await prisma.workerProfile.updateMany({
        where: { userId: socket.data.userId },
        data: {
          availabilityStatus: "AVAILABLE",
          ...(coords?.success
            ? {
                currentLatitude: coords.data.latitude,
                currentLongitude: coords.data.longitude,
                locationUpdatedAt: new Date()
              }
            : {})
        }
      });

      await redis.set(`worker:available:${socket.data.userId}`, JSON.stringify({ categoryIds, at: Date.now() }), "EX", 3600);
    });

    socket.on("worker:offline", async () => {
      if (!(await assertSocketStillLive(socket)) || !(await socketIsApprovedCourier(socket))) {
        return;
      }
      await prisma.workerProfile.updateMany({
        where: { userId: socket.data.userId },
        data: { availabilityStatus: "OFFLINE" }
      });
      await redis.del(`worker:available:${socket.data.userId}`);
    });

    socket.on("gig:join", async (payload: unknown) => {
      if (!(await assertSocketStillLive(socket))) {
        return;
      }
      const parsed = gigJoinSchema.safeParse(payload);
      if (!parsed.success) {
        return;
      }
      const allowed = await assertGigParticipant(socket.data.userId, parsed.data.gigId);
      const courier = await socketIsApprovedCourier(socket);
      const gig = await prisma.gig.findUnique({
        where: { id: parsed.data.gigId },
        select: { clientId: true }
      });
      const asClient = gig?.clientId === socket.data.userId;
      if (!allowed || (!asClient && !courier)) {
        return;
      }
      socket.join(`gig:${parsed.data.gigId}`);
    });

    socket.on("location:update", async (payload: unknown) => {
      if (!(await assertSocketStillLive(socket))) {
        return;
      }
      const parsed = locationUpdateSchema.safeParse(payload);
      if (!parsed.success) {
        return;
      }

      const allowed = await assertGigParticipant(socket.data.userId, parsed.data.gigId);
      if (!allowed || !(await socketIsApprovedCourier(socket))) {
        return;
      }

      await prisma.workerProfile.updateMany({
        where: { userId: socket.data.userId },
        data: {
          currentLatitude: parsed.data.latitude,
          currentLongitude: parsed.data.longitude,
          locationUpdatedAt: new Date()
        }
      });

      // Coordinates only. Street address stays off this event so a stale room cannot receive it.
      io.to(`gig:${parsed.data.gigId}`).emit("location:updated", {
        workerId: socket.data.userId,
        latitude: parsed.data.latitude,
        longitude: parsed.data.longitude,
        updatedAt: new Date().toISOString()
      });
    });

    socket.on("chat:message", async (payload: unknown, ack?: (result: unknown) => void) => {
      try {
        if (!(await assertSocketStillLive(socket))) {
          ack?.({ ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        const parsed = chatMessageSchema.safeParse(payload);
        if (!parsed.success) {
          ack?.({ ok: false, error: "INVALID_PAYLOAD" });
          return;
        }

        const message = await persistAndBroadcastChatMessage(io, {
          gigId: parsed.data.gigId,
          senderId: socket.data.userId,
          body: parsed.data.body
        });
        ack?.({ ok: true, message });
      } catch (error) {
        const code = error instanceof AppError ? error.code ?? error.message : "SEND_FAILED";
        ack?.({ ok: false, error: code });
        const gigId =
          payload && typeof payload === "object" && "gigId" in payload
            ? String((payload as { gigId?: string }).gigId ?? "")
            : "";
        if (gigId) {
          socket.emit("chat:error", { error: code, gigId });
        }
      }
    });

    socket.on("bigie:message", async (payload: unknown, ack?: (result: unknown) => void) => {
      try {
        if (!(await assertSocketStillLive(socket))) {
          ack?.({ ok: false, error: "AUTH_REQUIRED" });
          return;
        }
        const parsed = z.object({ taskId: z.string().uuid(), body: z.string().trim().min(1).max(2000) }).safeParse(payload);
        if (!parsed.success) {
          ack?.({ ok: false, error: "INVALID_PAYLOAD" });
          return;
        }
        const { sendDeliveryMessage } = await import("../bigie/delivery-messaging.service.js");
        const admin = Array.isArray(socket.data.roles) && (socket.data.roles as UserRole[]).includes(UserRole.ADMIN);
        const result = await sendDeliveryMessage(socket.data.userId, parsed.data.taskId, parsed.data.body, admin);
        io.to(`user:${socket.data.userId}`).emit("bigie:message", result.message);
        ack?.({ ok: true, message: result.message });
      } catch (error) {
        const code = error instanceof AppError ? error.code ?? error.message : "SEND_FAILED";
        ack?.({ ok: false, error: code });
      }
    });
  });

  const pubClient = redis.duplicate();
  const subClient = redis.duplicate();
  const revokeClient = redis.duplicate();
  realtimeAdapterClients.push(pubClient, subClient, revokeClient);
  try {
    if (pubClient.status === "wait") await pubClient.connect();
    if (subClient.status === "wait") await subClient.connect();
    if (revokeClient.status === "wait") await revokeClient.connect();
    io.adapter(createAdapter(pubClient, subClient));
    await revokeClient.subscribe(ACCESS_REVOKE_CHANNEL);
    console.log("[realtime] access-revoke subscribed");
    revokeClient.on("message", (channel, payload) => {
      if (channel === ACCESS_REVOKE_CHANNEL && payload) {
        console.log("[realtime] access-revoke received");
        if (payload.startsWith("token:")) {
          disconnectLocalSocketsForFingerprint(payload.slice("token:".length));
          return;
        }
        disconnectLocalUserSockets(payload);
      }
    });
  } catch {
    // In-process rooms still work if isolated Redis is not ready.
  }
}

export async function broadcastGigOffer(io: Server, payload: GigOfferPayload): Promise<void> {
  const gigRadiusMiles = getGigMatchingRadiusMiles(payload.urgency as GigUrgency, payload.size);
  const locationSummary = `${payload.city}, ${payload.region}`;
  const { isCommerceLinkedGig } = await import("../commerce/commerce-gig.js");
  const commerceDelivery =
    payload.fulfillmentType === "DELIVERY" && (await isCommerceLinkedGig(payload.gigId));

  const isDeliveryOffer = payload.fulfillmentType === "DELIVERY";
  const offeredGig = await prisma.gig.findUnique({
    where: { id: payload.gigId },
    select: {
      deliveryJobKind: true,
      clientId: true,
      latitude: true,
      longitude: true,
      dropoffLatitude: true,
      dropoffLongitude: true
    }
  });
  const sourceOffer = offeredGig?.deliveryJobKind === "SOURCE_AND_DELIVER";
  const deliveryJourney = deliveryStops({
    latitude: offeredGig?.latitude ?? payload.latitude,
    longitude: offeredGig?.longitude ?? payload.longitude,
    dropoffLatitude: offeredGig?.dropoffLatitude,
    dropoffLongitude: offeredGig?.dropoffLongitude
  });
  const workers = await prisma.workerProfile.findMany({
    where: isDeliveryOffer
      ? {
          availabilityStatus: "AVAILABLE",
          courierApprovalStatus: "APPROVED",
          deliveryEligible: true,
          transportMode: { in: ["WALKING", "BICYCLE", "PUBLIC_TRANSPORT"] },
          user: { accountStatus: { not: "SUSPENDED" }, roles: { has: "WORKER" } }
        }
      : {
          courierApprovalStatus: "APPROVED",
          availabilityStatus: "AVAILABLE",
          currentLatitude: { not: null },
          currentLongitude: { not: null },
          user: { accountStatus: { not: "SUSPENDED" }, roles: { has: "WORKER" } },
          serviceCategories: { some: { id: payload.serviceCategoryId } }
        },
    select: {
      userId: true,
      currentLatitude: true,
      currentLongitude: true,
      locationUpdatedAt: true,
      transportMode: true,
      travelDistanceMiles: true,
      user: { select: { id: true, email: true } }
    }
  });
  const { isSourceDeliveryPilotCourier } = await import("../commerce/source-delivery-pilot.js");
  const busyWorkers = isDeliveryOffer ? await activeWorkUserIds(workers.map((worker) => worker.userId)) : new Set<string>();

  for (const worker of workers) {
    if (isDeliveryOffer) {
      if (offeredGig?.clientId === worker.userId || busyWorkers.has(worker.userId)) continue;
      const latitude = worker.currentLatitude == null ? null : Number(worker.currentLatitude);
      const longitude = worker.currentLongitude == null ? null : Number(worker.currentLongitude);
      const covers = personCoversDeliveryStops(
        {
          userId: worker.userId,
          latitude: Number.isFinite(latitude) ? latitude : null,
          longitude: Number.isFinite(longitude) ? longitude : null,
          locationUpdatedAt: worker.locationUpdatedAt,
          methods: worker.transportMode ? [String(worker.transportMode)] : []
        },
        deliveryJourney
      );
      if (!covers) continue;
    }
    const hasLocation = worker.currentLatitude != null && worker.currentLongitude != null;
    const distanceMiles = hasLocation
      ? haversineMiles(
          Number(worker.currentLatitude),
          Number(worker.currentLongitude),
          payload.latitude,
          payload.longitude
        )
      : null;
    const travelRadiusMiles = Number(worker.travelDistanceMiles);

    if (sourceOffer && !isSourceDeliveryPilotCourier(worker.user)) {
      continue;
    }

    if (
      !isDeliveryOffer &&
      (!hasLocation ||
        !isWithinMatchingRadius(
          Number(worker.currentLatitude),
          Number(worker.currentLongitude),
          payload.latitude,
          payload.longitude,
          gigRadiusMiles,
          travelRadiusMiles
        ))
    ) {
      continue;
    }

    const roundedDistance = distanceMiles == null ? null : Math.round(distanceMiles * 10) / 10;
    const isDelivery = isDeliveryOffer;
    const distanceKm = roundedDistance == null ? null : (roundedDistance * 1.60934).toFixed(1);
    const hideCommerceEarnings = commerceDelivery || (isDelivery && payload.workerPayoutCents <= 0);
    const deliveryDistance = distanceKm == null ? locationSummary : `${distanceKm} km to pickup · ${locationSummary}`;
    const notificationBody = isDelivery
      ? hideCommerceEarnings
        ? `New delivery · ${deliveryDistance}`
        : `You earn $${(payload.workerPayoutCents / 100).toFixed(2)} · ${deliveryDistance}`
      : `$${(payload.workerPayoutCents / 100).toFixed(0)} • ${roundedDistance} miles away • ${locationSummary}`;
    const offer = {
      gigId: payload.gigId,
      title: payload.title,
      serviceCategoryId: payload.serviceCategoryId,
      serviceCategoryName: payload.serviceCategoryName,
      totalCents: payload.totalCents,
      workerPayoutCents: payload.workerPayoutCents,
      startsAt: payload.startsAt,
      urgency: payload.urgency,
      estimatedHours: payload.estimatedHours,
      distanceMiles: roundedDistance,
      locationSummary,
      fulfillmentType: payload.fulfillmentType
    };

    io.to(`user:${worker.userId}`).emit("gig:offer", offer);
    notifyUser(io, worker.userId, {
      type: "NEW_GIG_AVAILABLE",
      title: isDelivery ? "New delivery available" : `New ${payload.serviceCategoryName} Gig Available`,
      body: notificationBody,
      gigId: payload.gigId
    });
  }
}
