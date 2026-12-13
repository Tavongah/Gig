import "./local-regression-isolate.js";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { prisma } from "../src/config/prisma.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-j6", "browser-fixtures.json"), "utf8")) as {
  users: { customer: { id: string } };
  outbox: { id: string };
};
const outbox = await prisma.outboxEvent.findUnique({
  where: { id: fixtures.outbox.id },
  select: { status: true }
});
const inbox = await prisma.notification.count({
  where: { userId: fixtures.users.customer.id, channel: "IN_APP" }
});
const cart = await prisma.shoppingCart.findUnique({
  where: { userId: fixtures.users.customer.id },
  include: { items: true }
});
const version = await prisma.user.findUnique({
  where: { id: fixtures.users.customer.id },
  select: { sessionVersion: true }
});
console.log(
  JSON.stringify({
    outboxStatus: outbox?.status ?? null,
    inbox,
    cartQty: cart?.items.reduce((n, item) => n + item.quantity, 0) ?? 0,
    cartRevision: cart?.revision ?? null,
    sessionVersion: version?.sessionVersion ?? null
  })
);
await closeLocalTestResources();
