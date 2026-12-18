/**
 * New delivery proposals use a configurable $1.00 floor.
 * Historical stored fees and product budgets stay on the one-cent parser.
 * Run: npx tsx scripts/test-min-delivery-fee.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import {
  parseBigieOfferCents,
  parseBigieUsdToCents,
  parseMinDeliveryFeeCents,
  parseNewDeliveryFeeCents,
  parseNewDeliveryUsdToCents
} from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_MOTORIZED_ENABLED = "true";
delete process.env.BIGIE_MIN_DELIVERY_FEE_CENTS;

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  assert.equal(parseMinDeliveryFeeCents(undefined), 100);
  assert.equal(parseMinDeliveryFeeCents("150"), 150);
  assert.equal(parseBigieUsdToCents("0.50"), 50);
  assert.equal(parseBigieOfferCents(50), 50);
  assert.equal(parseNewDeliveryUsdToCents("0.50"), null);
  assert.equal(parseNewDeliveryUsdToCents("1.00"), 100);
  assert.equal(parseNewDeliveryFeeCents(50), null);
  assert.equal(parseNewDeliveryFeeCents(100), 100);
  assert.equal(parseNewDeliveryFeeCents(50, 50), 50);
  check("new delivery fees default to $1.00 while product amounts keep the one-cent parser");

  const { configuredMinDeliveryFeeCents } = await import("../src/modules/bigie/min-delivery-fee.js");
  assert.equal(configuredMinDeliveryFeeCents(), 100);
  process.env.BIGIE_MIN_DELIVERY_FEE_CENTS = "125";
  assert.equal(configuredMinDeliveryFeeCents(), 125);
  delete process.env.BIGIE_MIN_DELIVERY_FEE_CENTS;
  check("the production minimum is configurable");

  const { whatsAppDeliveryFeeReply } = await import("../src/modules/commerce/marketplace-delivery.service.js");
  process.env.BIGIE_MARKETPLACE_ORDERS = "true";
  assert.equal(whatsAppDeliveryFeeReply("0.50", 200), null);
  assert.equal(whatsAppDeliveryFeeReply("1.00", 200), 100);
  assert.equal(whatsAppDeliveryFeeReply("1", 200), 200);
  check("WhatsApp delivery-fee confirmation rejects amounts below the new minimum");

  const { prisma } = await import("../src/config/prisma.js");
  const { createBigieDraft, updateBigieDraft, confirmBigieTask } = await import("../src/modules/bigie/bigie.service.js");
  const { submitBigieOffer, acceptBigieOffer } = await import("../src/modules/bigie/offer.service.js");
  const { coverWithBicycle } = await import("./cover-fixture.js");
  const stamp = Date.now();
  const emails = [`minfee-customer-${stamp}@example.com`, `minfee-walker-${stamp}@example.com`];

  try {
    const customer = await prisma.user.create({
      data: {
        email: emails[0]!,
        fullName: "Min Fee Customer",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "ZW",
        browsingCountry: "ZW"
      }
    });
    const walker = await prisma.user.create({
      data: {
        email: emails[1]!,
        fullName: "Min Fee Walker",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        country: "ZW",
        browsingCountry: "ZW",
        latitude: -17.8252,
        longitude: 31.0335
      }
    });
    const helper = await prisma.helperProfile.create({
      data: {
        userId: walker.id,
        status: "APPROVED",
        identityVerifiedAt: new Date(),
        dateOfBirth: new Date("1990-01-01T00:00:00.000Z")
      }
    });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: helper.id, userId: walker.id, method: "WALKER", status: "APPROVED" }
    });

    await coverWithBicycle(prisma, -17.8252, 31.0335, `minfee-${stamp}`);
    const draft = await createBigieDraft(customer.id, `minfee-${stamp}`);
    await assert.rejects(
      () =>
        updateBigieDraft(customer.id, draft.id, {
          customerOfferCents: 50
        }),
      (error: unknown) => (error as { code?: string }).code === "INVALID_AMOUNT"
    );
    await updateBigieDraft(customer.id, draft.id, {
      category: "PICKUP",
      handoff: true,
      description: "Collect a sealed parcel from the counter.",
      publicDescription: "Sealed parcel.",
      preferredTime: "As soon as possible",
      recommendTransport: false,
      preferredMethod: "WALKER",
      sizeDeclared: true,
      parcelSize: "SMALL",
      weightBand: "LIGHT",
      itemCategory: "PACKAGE",
      customerOfferCents: 100,
      location: { label: "Avondale", area: "Avondale", city: "Harare", country: "ZW", lat: -17.8252, lng: 31.0335 },
      destination: { label: "Belvedere", area: "Belvedere", city: "Harare", country: "ZW", lat: -17.83, lng: 31.04 }
    });
    await confirmBigieTask(customer.id, draft.id);
    check("a new proposal below $1.00 is rejected and $1.00 is accepted");

    await assert.rejects(
      () =>
        submitBigieOffer(walker.id, draft.id, {
          amountCents: 50,
          currency: "usd",
          transportMethod: "WALKER",
          kind: "COUNTER",
          coverageConfirmed: true,
          arrangementsAccepted: true
        }),
      (error: unknown) => (error as { code?: string }).code === "INVALID_AMOUNT"
    );
    check("a new counteroffer below $1.00 is rejected");

    await prisma.bigieTask.update({ where: { id: draft.id }, data: { customerOfferCents: 50 } });
    const historical = await prisma.bigieOffer.create({
      data: {
        taskId: draft.id,
        helperId: walker.id,
        amountCents: 50,
        currency: "usd",
        status: "PROPOSED",
        transportMethod: "WALKER",
        kind: "MATCH",
        acceptedPickupArrangement: "HOME",
        acceptedDeliveryArrangement: "HOME"
      }
    });
    await acceptBigieOffer(customer.id, draft.id, historical.id, {
      offerId: historical.id,
      amountCents: 50,
      currency: "usd",
      expectedRevision: 1,
      transportMethod: "WALKER",
      arrangementsAccepted: true
    });
    const stored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: draft.id } });
    assert.equal(stored.confirmedPriceCents, 50);
    check("accepting an existing lower historical offer still works");
  } finally {
    const people = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = people.map((person) => person.id);
    if (ids.length) {
      await prisma.bigieOffer.deleteMany({ where: { OR: [{ helperId: { in: ids } }, { task: { customerId: { in: ids } } }] } });
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } });
      await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: ids } } });
      await prisma.helperProfile.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    }
    await closeLocalTestResources();
  }

  console.log(JSON.stringify({ ok: true, passed }, null, 2));
}

main().catch(async (error) => {
  console.error(error);
  await closeLocalTestResources().catch(() => undefined);
  process.exit(1);
});
