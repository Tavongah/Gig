/**
 * Isolated mock notification transports. Never contacts Expo Push, FCM, APNS,
 * Twilio SMS, WhatsApp, or email. Failed mock push does not authorize paid SMS.
 */

export type MockTransportKind = "push" | "sms" | "email" | "whatsapp";

export type MockDelivery = {
  kind: MockTransportKind;
  userId: string;
  title: string;
  body: string;
  type: string;
  at: string;
  status: "mocked" | "suppressed";
  reason?: string;
};

const deliveries: MockDelivery[] = [];

export function notificationTransportMode(): "mock" | "live" {
  if (process.env.NOTIFICATION_TRANSPORT === "live") return "live";
  return "mock";
}

export function recordMockDelivery(row: Omit<MockDelivery, "at">): MockDelivery {
  const stored: MockDelivery = { ...row, at: new Date().toISOString() };
  deliveries.push(stored);
  if (deliveries.length > 500) deliveries.splice(0, deliveries.length - 500);
  return stored;
}

export function takeMockDeliveries(): MockDelivery[] {
  return deliveries.splice(0, deliveries.length);
}

export function listMockDeliveries(): MockDelivery[] {
  return [...deliveries];
}

export function refusePaidSmsFallback(): MockDelivery {
  return recordMockDelivery({
    kind: "sms",
    userId: "n/a",
    title: "",
    body: "",
    type: "SMS_FALLBACK_REFUSED",
    status: "suppressed",
    reason: "Failed push does not authorize paid SMS."
  });
}
