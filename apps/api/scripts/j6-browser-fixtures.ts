/**
 * J6 browser fixtures. Credentials written to OS temp only, not printed.
 */
import "./local-regression-isolate.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { hashPassword } from "../src/lib/password.js";
import { prisma } from "../src/config/prisma.js";
import { enqueueOutboxEvent } from "../src/modules/notifications/outbox.service.js";
import { closeLocalTestResources } from "./local-regression-guard.js";

const password = "J6BrowserPass9x";
const passwordHash = await hashPassword(password);
const stamp = Date.now();

function email(label: string) {
  return `j6b-${stamp}-${label}@example.test`;
}

async function person(label: string, data: Parameters<typeof prisma.user.create>[0]["data"]) {
  return prisma.user.create({
    data: { ...data, email: email(label), passwordHash, emailVerified: true, profileCompleted: true },
    select: { id: true, email: true, sessionVersion: true }
  });
}

const admin = await person("admin", {
  fullName: "J6 Browser Admin",
  roles: ["ADMIN"],
  defaultRole: "ADMIN",
  accountStatus: "ACTIVE"
});
const customer = await person("customer", {
  fullName: "J6 Browser Customer",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE"
});
const helper = await person("helper", {
  fullName: "J6 Browser Helper",
  roles: ["CLIENT"],
  defaultRole: "CLIENT",
  accountStatus: "ACTIVE",
  helperProfile: { create: { status: "APPROVED" } }
});

await prisma.shoppingCart.create({
  data: {
    userId: customer.id,
    revision: 2,
    items: {
      create: {
        catalogProductId: "00000000-0000-4000-8000-000000000021",
        shopId: "00000000-0000-4000-8000-000000000022",
        identityKey: `j6b-${stamp}`,
        quantity: 2,
        name: "J6 Browser Item",
        unitPriceCents: 700
      }
    }
  }
});

const task = await prisma.bigieTask.create({
  data: {
    customerId: customer.id,
    idempotencyKey: `j6b-${stamp}-task`,
    status: "OPEN_FOR_OFFERS",
    category: "PICKUP",
    description: "J6 browser parcel",
    publicDescription: "J6 browser parcel",
    locationArea: "Avondale",
    locationCity: "Harare",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    itemCategory: "PACKAGE",
    recommendTransport: true,
    customerOfferCents: 1500,
    goodsMovement: true
  },
  select: { id: true }
});

const offer = await prisma.bigieOffer.create({
  data: {
    taskId: task.id,
    helperId: helper.id,
    amountCents: 1500,
    status: "PROPOSED",
    transportMethod: "WALKER"
  },
  select: { id: true }
});

const eventKey = `bigie.offer.${task.id}.${helper.id}.1`;
const queued = await enqueueOutboxEvent({
  eventKey,
  type: "BIGIE_OFFER",
  recipientUserId: customer.id,
  taskId: task.id,
  title: "Helper offer",
  body: "A helper sent an offer.",
  screen: "BigieChat"
});

const dir = join(tmpdir(), "duts-j6");
mkdirSync(dir, { recursive: true });
mkdirSync(join(dir, "screenshots"), { recursive: true });
writeFileSync(
  join(dir, "browser-fixtures.json"),
  JSON.stringify({
    password,
    users: {
      admin: { id: admin.id, email: admin.email },
      customer: { id: customer.id, email: customer.email },
      helper: { id: helper.id, email: helper.email }
    },
    task: { id: task.id },
    offer: { id: offer.id },
    outbox: { id: eventKey, created: queued.created },
    stamp
  })
);

console.log(
  JSON.stringify({
    ok: true,
    fixtureDir: dir,
    outboxPending: queued.created,
    userLabels: ["admin", "customer", "helper"]
  })
);
await closeLocalTestResources();
