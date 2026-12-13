import { NotificationChannel, NotificationStatus, Prisma } from "@prisma/client";
import { brandSanitizeText } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import type { NotificationPayload } from "../realtime/realtime.service.js";
import { notificationTransportMode, recordMockDelivery, refusePaidSmsFallback } from "./mock-transport.js";

const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const EXPO_TOKEN_PREFIX = "ExponentPushToken[";

type RegisterPushTokenInput = {
  token: string;
  platform: "ios" | "android" | "web";
};

function isExpoPushToken(token: string): boolean {
  return token.startsWith(EXPO_TOKEN_PREFIX) && token.endsWith("]");
}

export async function registerDevicePushToken(userId: string, input: RegisterPushTokenInput) {
  const token = input.token.trim();
  if (!isExpoPushToken(token)) {
    throw new Error("INVALID_PUSH_TOKEN");
  }

  return prisma.devicePushToken.upsert({
    where: { token },
    create: {
      userId,
      token,
      platform: input.platform,
      enabled: true,
      disabledAt: null
    },
    update: {
      userId,
      platform: input.platform,
      enabled: true,
      disabledAt: null,
      updatedAt: new Date()
    }
  });
}

export async function unregisterDevicePushToken(userId: string, token: string) {
  const existing = await prisma.devicePushToken.findUnique({ where: { token: token.trim() } });
  if (!existing || existing.userId !== userId) {
    return { ok: true as const };
  }
  await prisma.devicePushToken.update({
    where: { token: token.trim() },
    data: { enabled: false, disabledAt: new Date() }
  });
  return { ok: true as const };
}

export async function disableAllPushTokensForUser(userId: string): Promise<void> {
  await prisma.devicePushToken.updateMany({
    where: { userId, enabled: true },
    data: { enabled: false, disabledAt: new Date() }
  });
}

async function markInvalidTokens(tokens: string[]): Promise<void> {
  if (tokens.length === 0) return;
  await prisma.devicePushToken.updateMany({
    where: { token: { in: tokens } },
    data: { enabled: false, disabledAt: new Date() }
  });
}

function lockScreenCopy(payload: NotificationPayload): { title: string; body: string } {
  return {
    title: brandSanitizeText(payload.title).slice(0, 80),
    body: brandSanitizeText(payload.body).slice(0, 120)
  };
}

/**
 * Mock by default. Live Expo is never used during local J5.
 * Failed mock push does not send SMS.
 */
export async function sendPushToUser(
  userId: string,
  payload: NotificationPayload,
  options?: { persistPushRow?: boolean; recheckOwnership?: boolean }
): Promise<void> {
  try {
    const { title, body } = lockScreenCopy(payload);
    const devices = await prisma.devicePushToken.findMany({
      where: {
        userId,
        enabled: true,
        disabledAt: null
      },
      select: { token: true, userId: true }
    });
    const owned = options?.recheckOwnership === false
      ? devices
      : devices.filter((device) => device.userId === userId);

    if (notificationTransportMode() !== "live" || owned.length === 0) {
      recordMockDelivery({
        kind: "push",
        userId,
        title,
        body,
        type: payload.type,
        status: "mocked",
        reason: owned.length === 0 ? "no-enabled-device" : "mock-transport"
      });
      if (options?.persistPushRow !== false) {
        await prisma.notification.create({
          data: {
            userId,
            gigId: payload.gigId,
            channel: NotificationChannel.PUSH,
            status: NotificationStatus.SENT,
            title,
            body,
            payload: {
              type: payload.type,
              gigId: payload.gigId ?? null,
              transport: "mock"
            } as Prisma.InputJsonValue
          }
        });
      }
      return;
    }

    const messages = owned.map((device) => ({
      to: device.token,
      sound: "default" as const,
      title,
      body,
      data: {
        type: payload.type,
        gigId: payload.gigId ?? null
      },
      channelId: "duts-default"
    }));

    const response = await fetch(EXPO_PUSH_URL, {
      method: "POST",
      headers: {
        Accept: "application/json",
        "Accept-Encoding": "gzip, deflate",
        "Content-Type": "application/json"
      },
      body: JSON.stringify(messages)
    });

    const result = (await response.json().catch(() => null)) as
      | { data?: Array<{ status?: string; details?: { error?: string }; message?: string }> }
      | null;

    const invalid: string[] = [];
    for (let i = 0; i < (result?.data?.length ?? 0); i += 1) {
      const ticket = result!.data![i];
      if (ticket?.status === "error") {
        const err = ticket.details?.error ?? ticket.message ?? "";
        if (err === "DeviceNotRegistered" || err.includes("not a registered")) {
          invalid.push(owned[i]!.token);
        }
      }
    }
    await markInvalidTokens(invalid);
    if (!response.ok) refusePaidSmsFallback();

    if (options?.persistPushRow !== false) {
      await prisma.notification.create({
        data: {
          userId,
          gigId: payload.gigId,
          channel: NotificationChannel.PUSH,
          status: response.ok ? NotificationStatus.SENT : NotificationStatus.FAILED,
          title,
          body,
          payload: {
            type: payload.type,
            gigId: payload.gigId ?? null
          } as Prisma.InputJsonValue
        }
      });
    }
  } catch (error) {
    refusePaidSmsFallback();
    console.warn("[push] sendPushToUser failed", userId, error);
  }
}
