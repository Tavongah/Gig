/**
 * Compatible J5.1 browser seed: one outbox-backed inbox row and one unsafe alert.
 * Does not print credentials.
 */
import "./local-regression-isolate.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prisma } from "../src/config/prisma.js";
import { enqueueOutboxEvent, drainOutboxBatch } from "../src/modules/notifications/outbox.service.js";

process.env.OUTBOX_INLINE_DRAIN = "true";
process.env.NOTIFICATION_TRANSPORT = "mock";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-j5", "browser-fixtures.json"), "utf8")) as {
  users: { customer: { id: string }; carHelper: { id: string }; admin: { id: string } };
  tasks: { car: { id: string } };
};

const taskId = fixtures.tasks.car.id;
const customerId = fixtures.users.customer.id;
const helperId = fixtures.users.carHelper.id;

await enqueueOutboxEvent({
  eventKey: `bigie.offer.${taskId}.${helperId}.1`,
  type: "BIGIE_OFFER",
  recipientUserId: customerId,
  taskId,
  title: "Helper offer",
  body: "A helper sent an offer.",
  screen: "BigieChat"
});
await drainOutboxBatch();

const existing = await prisma.bigieSupportReview.findFirst({
  where: { taskId, reason: "PROVIDER_UNSAFE", status: "OPEN" }
});
if (!existing) {
  await prisma.bigieSupportReview.create({
    data: {
      taskId,
      reason: "PROVIDER_UNSAFE",
      status: "OPEN",
      openedByUserId: helperId,
      openedByRole: "HELPER"
    }
  });
}

const inbox = await prisma.notification.count({
  where: { userId: customerId, channel: "IN_APP" }
});
const health = await prisma.outboxEvent.count({ where: { recipientUserId: customerId } });
console.log(JSON.stringify({ ok: true, inbox, outbox: health }));
await prisma.$disconnect();
