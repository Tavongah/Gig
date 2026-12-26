/**
 * Phase 1: new Bigie requests are Send & Deliver only.
 * Historical rows stay readable and can still be completed, cancelled, or disputed.
 * Refuses every database except the isolated regression database.
 *
 * Run: npx tsx scripts/test-bigie-delivery-only.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import { bigieCategoryLabel, bigieDeliveryOnlyRejection, isBigieNewDeliveryCategory } from "@gigflow/shared";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

assert.equal(isBigieNewDeliveryCategory("PICKUP"), true);
assert.equal(isBigieNewDeliveryCategory("DROPOFF"), true);
assert.equal(isBigieNewDeliveryCategory("ERRAND"), false);
assert.equal(bigieDeliveryOnlyRejection({ category: "TASK" }) != null, true);
assert.equal(bigieDeliveryOnlyRejection({ category: "PICKUP" }), null);
assert.equal(bigieCategoryLabel("ERRAND", null), "Run an errand");
assert.equal(bigieCategoryLabel("TASK", null), "Help me with a task");
assert.equal(bigieCategoryLabel("PICKUP", null), "Pick something up");
assert.equal(bigieCategoryLabel("DROPOFF", null), "Drop something off");
assert.equal(bigieCategoryLabel("OTHER", "QUEUE"), "Wait in a queue");
assert.equal(bigieCategoryLabel("OTHER", "WALKING_ERRAND"), "A walking errand");
assert.equal(bigieCategoryLabel("OTHER", "SMALL_TASK"), "A small defined task");
for (const file of ["multi-shop-checkout.service.ts", "unresolved-checkout.service.ts"]) {
  const source = readFileSync(resolve(here, "../src/modules/commerce", file), "utf8");
  assert.equal(source.includes("BIGIE_DELIVERY_ONLY"), false, file);
}
check("stored category labels stay historical and checkout does not use the new gate");

type Json = Record<string, unknown>;

const pickup = { label: "Avondale Post Office", city: "Harare", country: "ZW", lat: -17.804, lng: 31.036 };
const dropoff = { label: "Belvedere shops", city: "Harare", country: "ZW", lat: -17.808, lng: 31.04 };

function deliveryBody(category: "PICKUP" | "DROPOFF" = "PICKUP") {
  return {
    category,
    handoff: category === "PICKUP" ? true : null,
    description: "Collect a sealed parcel from the counter for Tendai.",
    publicDescription: "Collect a sealed parcel in Avondale.",
    instructions: "",
    preferredTime: "As soon as possible",
    location: pickup,
    destination: dropoff,
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    handlingNotes: "",
    preferredMethod: "WALKER",
    recommendTransport: false,
    customerOfferCents: 500
  };
}

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");

  let server: Server | undefined;
  const emails = [
    "bigie-delivery-only-customer@example.com",
    "bigie-delivery-only-merchant@example.com",
    "bigie-delivery-only-worker@example.com",
    "bigie-delivery-only-helper@example.com"
  ];
  const previous = {
    BIGIE_ENABLED: process.env.BIGIE_ENABLED,
    BIGIE_PILOT_USER_IDS: process.env.BIGIE_PILOT_USER_IDS
  };

  try {
    process.env.BIGIE_ENABLED = "true";
    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use((error: unknown, _req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((resolveListen) => server!.listen(0, "127.0.0.1", () => resolveListen()));
    const port = (server.address() as AddressInfo).port;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`, init);
      const text = await response.text();
      return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
    }

    function authHeader(userId: string) {
      const token = jwt.sign(
        { sub: userId, roles: ["CLIENT"], accountStatus: "ACTIVE", defaultRole: "CLIENT" },
        env.JWT_SECRET,
        { expiresIn: "1h" }
      );
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Delivery Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const merchantUser = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Delivery Merchant", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const worker = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Delivery Bigie", roles: ["WORKER"], defaultRole: "WORKER", accountStatus: "ACTIVE" }
    });
    const helper = await prisma.user.create({
      data: {
        email: emails[3]!,
        fullName: "Covering Bigie",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "ACTIVE",
        helperProfile: { create: { status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } },
        workerProfile: {
          create: {
            bio: "delivery only cover",
            availabilityStatus: "AVAILABLE",
            currentLatitude: pickup.lat,
            currentLongitude: pickup.lng,
            locationUpdatedAt: new Date()
          }
        }
      }
    });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: helperProfile.id, userId: helper.id, method: "WALKER", status: "APPROVED" }
    });
    const merchant = await prisma.merchant.create({
      data: {
        name: "Delivery Only Tuck",
        ownerUserId: merchantUser.id,
        contactName: "Delivery Merchant",
        phone: "0779000101",
        whatsappPhone: `263779000101${Date.now().toString().slice(-4)}`,
        locationLabel: "Harare",
        latitude: pickup.lat,
        longitude: pickup.lng
      }
    });
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, merchantUser.id, worker.id, helper.id].join(",");
    const customerHeader = authHeader(customer.id);
    const merchantHeader = authHeader(merchantUser.id);
    const workerHeader = authHeader(worker.id);
    const helperHeader = authHeader(helper.id);

    const untouched = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: "bigie-delivery-only-untouched",
        status: "OPEN_FOR_OFFERS",
        category: "OTHER",
        otherKind: "QUEUE",
        description: "Historical queue that must not be rewritten.",
        preferredTime: "Tomorrow",
        locationLabel: "Historical queue",
        locationCountry: "ZW",
        confirmedAt: new Date()
      }
    });
    const beforeUntouched = {
      category: untouched.category,
      otherKind: untouched.otherKind,
      description: untouched.description,
      status: untouched.status,
      updatedAt: untouched.updatedAt.getTime()
    };

    const ordersBefore = await prisma.commerceOrder.count();
    const paymentsBefore = await prisma.payment.count();
    const gigsBefore = await prisma.gig.count();

    async function openDelivery(header: Record<string, string>, key: string, category: "PICKUP" | "DROPOFF" = "PICKUP") {
      const created = await call("/v1/bigie/drafts", {
        method: "POST",
        headers: header,
        body: JSON.stringify({ idempotencyKey: key })
      });
      assert.equal(created.status, 201, key);
      const taskId = String((created.body?.task as Json).id);
      const patched = await call(`/v1/bigie/tasks/${taskId}`, {
        method: "PATCH",
        headers: header,
        body: JSON.stringify(deliveryBody(category))
      });
      assert.equal(patched.status, 200, key);
      const opened = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: header, body: "{}" });
      assert.equal(opened.status, 200, `${key} ${opened.body?.code ?? ""} ${opened.body?.error ?? ""}`);
      const task = opened.body?.task as Json;
      assert.equal(task.status, "OPEN_FOR_OFFERS");
      assert.equal(task.category, category);
      assert.equal(task.preferredMethod, "WALKER");
      return taskId;
    }

    const customerTaskId = await openDelivery(customerHeader, "bigie-delivery-only-customer");
    await openDelivery(merchantHeader, "bigie-delivery-only-merchant", "DROPOFF");
    await openDelivery(workerHeader, "bigie-delivery-only-worker");
    check("customers, merchants, and Bigies can open a walking Send & Deliver request without a role change");

    for (const person of [customer, merchantUser, worker]) {
      const again = await prisma.user.findUniqueOrThrow({ where: { id: person.id }, select: { roles: true, defaultRole: true } });
      assert.deepEqual(again.roles, person.roles);
      assert.equal(again.defaultRole, person.defaultRole);
    }
    check("creating a delivery does not switch customer, merchant, or Bigie roles");

    const draft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: "bigie-delivery-only-reject" })
    });
    const draftId = String((draft.body?.task as Json).id);
    for (const category of ["ERRAND", "TASK", "OTHER"]) {
      const blocked = await call(`/v1/bigie/tasks/${draftId}`, {
        method: "PATCH",
        headers: customerHeader,
        body: JSON.stringify({ category })
      });
      assert.equal(blocked.status, 400, category);
      assert.equal(blocked.body?.code, "BIGIE_DELIVERY_ONLY", category);
    }
    const queue = await call(`/v1/bigie/tasks/${draftId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ otherKind: "QUEUE" })
    });
    assert.equal(queue.status, 400);
    assert.equal(queue.body?.code, "BIGIE_DELIVERY_ONLY");
    const walkingErrand = await call(`/v1/bigie/tasks/${draftId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ otherKind: "WALKING_ERRAND" })
    });
    assert.equal(walkingErrand.status, 400);
    assert.equal(walkingErrand.body?.code, "BIGIE_DELIVERY_ONLY");
    const unknown = await call(`/v1/bigie/tasks/${draftId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ category: "GENERAL_TASK" })
    });
    assert.equal(unknown.status, 422);
    assert.equal(unknown.body?.error, "VALIDATION_ERROR");
    const stillEmpty = await prisma.bigieTask.findUniqueOrThrow({ where: { id: draftId } });
    assert.equal(stillEmpty.category, null);
    assert.equal(stillEmpty.otherKind, null);
    assert.equal(stillEmpty.status, "DRAFT");
    check("new unsupported categories are rejected before they are stored");

    const planted = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: "bigie-delivery-only-planted-errand",
        status: "DRAFT",
        category: "ERRAND",
        description: "Collect a sealed parcel from the counter for Tendai.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        preferredTime: "As soon as possible",
        locationLabel: pickup.label,
        locationCity: "Harare",
        locationCountry: "ZW",
        locationLat: pickup.lat,
        locationLng: pickup.lng,
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        recommendTransport: true,
        customerOfferCents: 500
      }
    });
    const plantedBefore = await prisma.bigieTask.findUniqueOrThrow({ where: { id: planted.id } });
    const plantedConfirm = await call(`/v1/bigie/tasks/${planted.id}/confirm`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(plantedConfirm.status, 400);
    assert.equal(plantedConfirm.body?.code, "BIGIE_DELIVERY_ONLY");
    const plantedAfter = await prisma.bigieTask.findUniqueOrThrow({ where: { id: planted.id } });
    assert.equal(plantedAfter.status, "DRAFT");
    assert.equal(plantedAfter.category, "ERRAND");
    assert.equal(plantedAfter.description, plantedBefore.description);
    check("an older client confirming a general task gets a controlled error and the row stays a draft");

    const manual = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: "bigie-delivery-only-manual" })
    });
    const manualId = String((manual.body?.task as Json).id);
    const manualPatch = await call(`/v1/bigie/tasks/${manualId}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({
        ...deliveryBody(),
        location: { label: "Mbare musika stall", city: "Harare", country: "ZW" },
        destination: { label: "Mabelreign shops", city: "Harare", country: "ZW" }
      })
    });
    assert.equal(manualPatch.status, 200);
    const manualConfirm = await call(`/v1/bigie/tasks/${manualId}/confirm`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(manualConfirm.status, 200, `${manualConfirm.body?.code ?? ""} ${manualConfirm.body?.error ?? ""}`);
    assert.equal((manualConfirm.body?.task as Json).status, "OPEN_FOR_OFFERS");
    assert.equal((manualConfirm.body?.task as Json).serviceability, "MANUAL");
    assert.equal(JSON.stringify(manualConfirm.body?.task).includes("pickupPin"), false);
    const manualSecrets = manualConfirm.body?.secrets as Json;
    assert.equal(typeof manualSecrets.pickupPin, "string");
    assert.equal(typeof manualSecrets.deliveryPin, "string");
    const manualRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: manualId } });
    assert.equal(manualRow.status, "OPEN_FOR_OFFERS");
    assert.equal(manualRow.category, "PICKUP");
    assert.equal(manualRow.locationLabel, "Mbare musika stall");
    assert.equal(manualRow.locationLat, null);
    assert.equal(manualRow.destinationLat, null);
    const manualBoard = await call("/v1/bigie/helpers/jobs?limit=50", { headers: helperHeader });
    assert.equal(((manualBoard.body?.jobs as Json[]) ?? []).some((job) => job.id === manualId), false);
    check("a manual address is saved and is not rejected because coordinates are missing");

    const counter = await call(`/v1/bigie/tasks/${customerTaskId}/offers`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ amountCents: 700, currency: "usd", transportMethod: "WALKER", kind: "COUNTER" })
    });
    assert.equal(counter.status, 201, `${counter.body?.code ?? ""} ${counter.body?.error ?? ""}`);
    const offer = counter.body?.offer as Json;
    const accepted = await call(`/v1/bigie/tasks/${customerTaskId}/offers/${String(offer.id)}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        offerId: String(offer.id),
        amountCents: 700,
        currency: "usd",
        expectedRevision: offer.revision ?? 1,
        transportMethod: "WALKER"
      })
    });
    assert.equal(accepted.status, 200, `${accepted.body?.code ?? ""} ${accepted.body?.error ?? ""}`);
    const negotiated = await prisma.bigieTask.findUniqueOrThrow({ where: { id: customerTaskId } });
    assert.equal(negotiated.confirmedPriceCents, 700);
    assert.equal(negotiated.category, "PICKUP");
    check("a Bigie counteroffer can still be accepted on a delivery request");

    async function legacy(key: string, status: "OPEN_FOR_OFFERS" | "OFFER_ACCEPTED" | "AWAITING_CUSTOMER_CONFIRMATION", extra: Record<string, unknown> = {}) {
      const task = await prisma.bigieTask.create({
        data: {
          customerId: customer.id,
          idempotencyKey: key,
          status,
          category: "ERRAND",
          description: "Historical errand that must stay an errand.",
          preferredTime: "As soon as possible",
          locationLabel: "Historical lane",
          locationCity: "Harare",
          locationCountry: "ZW",
          locationLat: pickup.lat,
          locationLng: pickup.lng,
          customerOfferCents: status === "OPEN_FOR_OFFERS" ? null : 1800,
          confirmedPriceCents: status === "OPEN_FOR_OFFERS" ? null : 1800,
          acceptedHelperId: status === "OPEN_FOR_OFFERS" ? null : helper.id,
          confirmedAt: new Date(),
          ...extra
        }
      });
      if (status !== "OPEN_FOR_OFFERS") {
        const offerRow = await prisma.bigieOffer.create({
          data: { taskId: task.id, helperId: helper.id, amountCents: 1800, currency: "usd", status: "CONFIRMED" }
        });
        return prisma.bigieTask.update({ where: { id: task.id }, data: { acceptedOfferId: offerRow.id } });
      }
      return task;
    }

    const readable = await legacy("bigie-delivery-only-legacy-read", "OPEN_FOR_OFFERS");
    const read = await call(`/v1/bigie/tasks/${readable.id}`, { headers: customerHeader });
    assert.equal(read.status, 200);
    assert.equal((read.body?.task as Json).category, "ERRAND");
    assert.equal((read.body?.task as Json).description, "Historical errand that must stay an errand.");
    check("a legacy errand stays readable with its original category");

    const active = await legacy("bigie-delivery-only-legacy-complete", "OFFER_ACCEPTED");
    const started = await call(`/v1/bigie/tasks/${active.id}/start`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(started.status, 200, `${started.body?.code ?? ""}`);
    const finished = await call(`/v1/bigie/tasks/${active.id}/finish`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(finished.status, 200, `${finished.body?.code ?? ""}`);
    const completed = await call(`/v1/bigie/tasks/${active.id}/confirm-completion`, {
      method: "POST",
      headers: customerHeader,
      body: "{}"
    });
    assert.equal(completed.status, 200, `${completed.body?.code ?? ""}`);
    const completedRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: active.id } });
    assert.equal(completedRow.status, "COMPLETED");
    assert.equal(completedRow.category, "ERRAND");
    check("an accepted legacy errand can still be completed");

    const cancelRow = await legacy("bigie-delivery-only-legacy-cancel", "OPEN_FOR_OFFERS");
    const cancelled = await call(`/v1/bigie/tasks/${cancelRow.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "The historical errand is no longer needed." })
    });
    assert.equal(cancelled.status, 200);
    const cancelledStored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: cancelRow.id } });
    assert.equal(cancelledStored.status, "CANCELLED");
    assert.equal(cancelledStored.category, "ERRAND");
    check("a legacy errand can still be cancelled");

    const disputeRow = await legacy("bigie-delivery-only-legacy-dispute", "AWAITING_CUSTOMER_CONFIRMATION");
    const disagreed = await call(`/v1/bigie/tasks/${disputeRow.id}/completion-disagreement`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: "The historical errand was not finished." })
    });
    assert.equal(disagreed.status, 200, `${disagreed.body?.code ?? ""} ${disagreed.body?.error ?? ""}`);
    const disagreedStored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: disputeRow.id } });
    assert.equal(disagreedStored.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal(disagreedStored.category, "ERRAND");
    assert.ok(disagreedStored.completionDisagreementAt);
    check("a legacy errand can still record a completion disagreement");

    const afterUntouched = await prisma.bigieTask.findUniqueOrThrow({ where: { id: untouched.id } });
    assert.equal(afterUntouched.category, beforeUntouched.category);
    assert.equal(afterUntouched.otherKind, beforeUntouched.otherKind);
    assert.equal(afterUntouched.description, beforeUntouched.description);
    assert.equal(afterUntouched.status, beforeUntouched.status);
    assert.equal(afterUntouched.updatedAt.getTime(), beforeUntouched.updatedAt);
    assert.equal(await prisma.bigieTask.count({ where: { id: untouched.id } }), 1);
    check("an untouched historical queue is not modified or deleted");

    assert.equal(await prisma.commerceOrder.count(), ordersBefore);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.gig.count(), gigsBefore);
    check("delivery-only checks do not create marketplace orders, payments, or gigs");

    await prisma.merchant.delete({ where: { id: merchant.id } });
    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    if (previous.BIGIE_ENABLED === undefined) delete process.env.BIGIE_ENABLED;
    else process.env.BIGIE_ENABLED = previous.BIGIE_ENABLED;
    if (previous.BIGIE_PILOT_USER_IDS === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previous.BIGIE_PILOT_USER_IDS;
    const { prisma } = await import("../src/config/prisma.js");
    await prisma.merchant.deleteMany({ where: { owner: { email: { in: emails } } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
