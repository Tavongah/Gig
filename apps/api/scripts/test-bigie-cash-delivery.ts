/**
 * Phase 8B.1: Send & Deliver cash is paid to the Bigie, and commission stays unsettled.
 * Run: npx tsx scripts/test-bigie-cash-delivery.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import type { AddressInfo } from "node:net";
import { createHash } from "node:crypto";
import { INTERNATIONAL_BOOKING_AVAILABLE } from "@gigflow/shared";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;
const pickup = { label: "Avondale Post Office", city: "Harare", country: "ZW", lat: -17.804, lng: 31.036 };
const dropoff = { label: "Belvedere shops", city: "Harare", country: "ZW", lat: -17.808, lng: 31.04 };

function deliveryBody(extra: Json = {}) {
  return {
    category: "PICKUP",
    handoff: true,
    description: "Collect a sealed parcel from the counter for Tendai.",
    publicDescription: "Collect a sealed parcel in Avondale.",
    preferredTime: "As soon as possible",
    location: pickup,
    destination: dropoff,
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    preferredMethod: "WALKER",
    recommendTransport: false,
    customerOfferCents: 1000,
    ...extra
  };
}

async function main() {
  const deploy = readFileSync(resolve(here, "../../../deploy/digitalocean/scripts/deploy.sh"), "utf8");
  const workflow = readFileSync(resolve(here, "../../../.github/workflows/deploy-digitalocean.yml"), "utf8");
  const verification = readFileSync(resolve(here, "../src/modules/auth/verification.service.ts"), "utf8");
  const email = readFileSync(resolve(here, "../src/lib/email.ts"), "utf8");
  assert.ok(deploy.includes('env.NODE_ENV !== "production"'));
  assert.ok(deploy.includes("production phone verification redaction is missing"));
  assert.ok(deploy.includes("trap on_error ERR"));
  assert.ok(deploy.includes("KNOWN_ROLLBACK_TAG"));
  assert.ok(workflow.includes("production phone verification redaction is missing"));
  assert.ok(verification.includes('env.NODE_ENV !== "production"'));
  assert.ok(email.includes('env.NODE_ENV !== "production"'));
  assert.equal(INTERNATIONAL_BOOKING_AVAILABLE, false);
  const { paymentStatusForMethod } = await import("../src/modules/commerce/payment-mode.js");
  const { CommercePaymentMethod, CommercePaymentStatus } = await import("@prisma/client");
  assert.equal(paymentStatusForMethod(CommercePaymentMethod.CASH), CommercePaymentStatus.DUE_ON_DELIVERY);
  const { outstandingLimitWouldBlock } = await import("../src/modules/bigie/cash-delivery.service.js");
  assert.equal(
    outstandingLimitWouldBlock({ enforcementEnabled: false, settlementApproved: true, outstandingMinor: 999, maxOutstandingMinor: 1 }),
    false
  );
  check("deployment safeguards, marketplace cash, and inactive limits");

  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { adminRouter } = await import("../src/modules/admin/admin.routes.js");

  let server: Server | undefined;
  const emails = [
    "phase8b1-customer@example.com",
    "phase8b1-bigie@example.com",
    "phase8b1-other@example.com",
    "phase8b1-admin@example.com",
    "phase8b1-cover@example.com",
    "phase8b1-car@example.com"
  ];
  const previousPilot = process.env.BIGIE_PILOT_USER_IDS;
  const policyIds: string[] = [];

  try {
    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin", adminRouter);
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
    function authHeader(userId: string, roles: string[] = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: roles[0] }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    const paymentsBefore = await prisma.payment.count();
    const attemptsBefore = await prisma.commercePaymentAttempt.count();
    const workerEarningsBefore = await prisma.workerEarningsTransaction.count();
    async function person(address: string, name: string, roles: Array<"CLIENT" | "WORKER" | "ADMIN"> = ["CLIENT"]) {
      return prisma.user.create({
        data: { email: address, fullName: name, roles, defaultRole: roles[0], accountStatus: "ACTIVE", country: "ZW" }
      });
    }
    const customer = await person(emails[0]!, "Cash Customer");
    const helper = await person(emails[1]!, "Cash Bigie", ["WORKER"]);
    await prisma.helperProfile.create({ data: { userId: helper.id, status: "APPROVED" } });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: helperProfile.id, userId: helper.id, method: "WALKER", status: "APPROVED" } });
    await prisma.workerProfile.create({
      data: {
        userId: helper.id,
        bio: "cash cover",
        availabilityStatus: "AVAILABLE",
        currentLatitude: pickup.lat,
        currentLongitude: pickup.lng,
        locationUpdatedAt: new Date()
      }
    });
    const other = await person(emails[2]!, "Other Bigie", ["WORKER"]);
    await prisma.helperProfile.create({ data: { userId: other.id, status: "APPROVED" } });
    const otherProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: other.id } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: otherProfile.id, userId: other.id, method: "WALKER", status: "APPROVED" } });
    await prisma.workerProfile.create({
      data: {
        userId: other.id,
        bio: "second cover",
        availabilityStatus: "AVAILABLE",
        currentLatitude: pickup.lat,
        currentLongitude: pickup.lng,
        locationUpdatedAt: new Date()
      }
    });
    const cover = await person(emails[4]!, "Cover Bigie", ["WORKER"]);
    await prisma.helperProfile.create({ data: { userId: cover.id, status: "APPROVED" } });
    const coverProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: cover.id } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: coverProfile.id, userId: cover.id, method: "WALKER", status: "APPROVED" } });
    await prisma.workerProfile.create({
      data: {
        userId: cover.id,
        bio: "spare cover",
        availabilityStatus: "AVAILABLE",
        currentLatitude: pickup.lat,
        currentLongitude: pickup.lng,
        locationUpdatedAt: new Date()
      }
    });
    const car = await person(emails[5]!, "Car Bigie", ["WORKER"]);
    await prisma.helperProfile.create({ data: { userId: car.id, status: "APPROVED" } });
    const carProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: car.id } });
    const carTransport = await prisma.bigieTransportProfile.create({
      data: { helperProfileId: carProfile.id, userId: car.id, method: "CAR", status: "APPROVED" }
    });
    const carVehicle = await prisma.bigieTransportVehicle.create({
      data: {
        transportProfileId: carTransport.id,
        userId: car.id,
        method: "CAR",
        plateLast4: "C081",
        plateFingerprint: createHash("sha256").update(`phase8b1-plate:${car.id}`).digest("hex"),
        status: "APPROVED"
      }
    });
    await prisma.workerProfile.create({
      data: {
        userId: car.id,
        bio: "car cover",
        availabilityStatus: "AVAILABLE",
        currentLatitude: -17.8292,
        currentLongitude: 31.0522,
        locationUpdatedAt: new Date()
      }
    });
    for (const kind of ["LICENCE", "REGISTRATION", "INSURANCE", "SUITABILITY_PHOTO"] as const) {
      await prisma.bigieTransportDocument.create({
        data: {
          transportProfileId: carTransport.id,
          vehicleId: kind === "LICENCE" ? null : carVehicle.id,
          userId: car.id,
          kind,
          objectKey: `phase8b1/${car.id}/${kind}`,
          contentType: "image/png",
          byteSize: 68,
          sha256: createHash("sha256").update(`phase8b1-doc:${car.id}:${kind}`).digest("hex"),
          uploadedById: car.id,
          reviewStatus: "VERIFIED"
        }
      });
    }
    const admin = await person(emails[3]!, "Cash Admin", ["ADMIN"]);
    process.env.BIGIE_PILOT_USER_IDS = `${helper.id},${other.id},${cover.id},${car.id}`;
    const carHeader = authHeader(car.id, ["WORKER"]);
    const customerHeader = authHeader(customer.id);
    const helperHeader = authHeader(helper.id, ["WORKER"]);
    const otherHeader = authHeader(other.id, ["WORKER"]);
    const coverHeader = authHeader(cover.id, ["WORKER"]);
    const adminHeader = authHeader(admin.id, ["ADMIN"]);
    const strangerHeader = authHeader(customer.id);

    async function acceptedTask(
      key: string,
      extra: Json = {},
      actorHeader: Record<string, string> = helperHeader,
      transport: { method?: string; vehicleId?: string } = {}
    ) {
      const method = transport.method ?? "WALKER";
      const amountCents = typeof extra.customerOfferCents === "number" ? extra.customerOfferCents : 1000;
      const draft = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: key }) });
      assert.equal(draft.status, 201, JSON.stringify(draft.body));
      const taskId = String((draft.body?.task as Json).id);
      const patched = await call(`/v1/bigie/tasks/${taskId}`, { method: "PATCH", headers: customerHeader, body: JSON.stringify(deliveryBody(extra)) });
      assert.equal(patched.status, 200, JSON.stringify(patched.body));
      const confirmed = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
      assert.equal(confirmed.status, 200, JSON.stringify(confirmed.body));
      const offer = await call(`/v1/bigie/tasks/${taskId}/offers`, {
        method: "POST",
        headers: actorHeader,
        body: JSON.stringify({
          amountCents,
          currency: "usd",
          transportMethod: method,
          kind: "MATCH",
          ...(transport.vehicleId ? { selectedVehicleId: transport.vehicleId } : {})
        })
      });
      assert.equal(offer.status, 201, JSON.stringify(offer.body));
      const offerRow = offer.body?.offer as Json;
      const accepted = await call(`/v1/bigie/tasks/${taskId}/offers/${String(offerRow.id)}/accept`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ offerId: offerRow.id, amountCents, currency: "usd", expectedRevision: offerRow.revision ?? 1, transportMethod: method })
      });
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      return { taskId, secrets: confirmed.body?.secrets as Json };
    }

    async function release(taskId: string) {
      const cancelled = await call(`/v1/bigie/tasks/${taskId}/cancel`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ reason: "Release the Bigie for the next check" })
      });
      assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    }

    const plain = await acceptedTask(`phase8b1-plain-${Date.now()}`);
    const changedPrice = await call(`/v1/bigie/tasks/${plain.taskId}/cash-declaration`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ agreedServiceMinor: 50 })
    });
    assert.equal(changedPrice.status, 409);
    assert.equal(changedPrice.body?.code, "PRICE_IMMUTABLE");
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: plain.taskId } })).confirmedPriceCents, 1000);
    const customerOnly = await call(`/v1/bigie/tasks/${plain.taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(customerOnly.status, 200, JSON.stringify(customerOnly.body));
    assert.equal((customerOnly.body?.cash as Json).confirmed, false);
    assert.equal((customerOnly.body?.cash as Json).receivedByDuts, false);
    assert.equal((customerOnly.body?.cash as Json).cashRecipient, "ASSIGNED_BIGIE");
    const bigieOnlyTask = await acceptedTask(`phase8b1-bigie-only-${Date.now()}`, {}, otherHeader);
    const bigieOnly = await call(`/v1/bigie/tasks/${bigieOnlyTask.taskId}/cash-receipt`, { method: "POST", headers: otherHeader, body: "{}" });
    assert.equal(bigieOnly.status, 200, JSON.stringify(bigieOnly.body));
    assert.equal((bigieOnly.body?.cash as Json).confirmed, false);
    const onBehalf = await call(`/v1/bigie/tasks/${plain.taskId}/cash-receipt`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.notEqual(onBehalf.status, 200);
    const customerOnBehalf = await call(`/v1/bigie/tasks/${plain.taskId}/cash-declaration`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(customerOnBehalf.status, 404);
    const stranger = await call(`/v1/bigie/tasks/${plain.taskId}/cash-declaration`, { method: "POST", headers: otherHeader, body: "{}" });
    assert.equal(stranger.status, 404);
    const unassigned = await call(`/v1/bigie/tasks/${plain.taskId}/cash-receipt`, { method: "POST", headers: otherHeader, body: "{}" });
    assert.equal(unassigned.status, 404);
    check("price stays fixed and one side cannot confirm for the other");

    const matched = await acceptedTask(`phase8b1-match-${Date.now()}`, {
      timingMode: "SCHEDULED",
      scheduledStart: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
      scheduledEnd: new Date(Date.now() + 4 * 60 * 60 * 1000).toISOString()
    });
    const firstDeclare = await call(`/v1/bigie/tasks/${matched.taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    const secondDeclare = await call(`/v1/bigie/tasks/${matched.taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal((firstDeclare.body?.cash as Json).id, (secondDeclare.body?.cash as Json).id);
    assert.equal((firstDeclare.body?.cash as Json).customerDeclaredAt, (secondDeclare.body?.cash as Json).customerDeclaredAt);
    const [left, right] = await Promise.all([
      call(`/v1/bigie/tasks/${matched.taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" }),
      call(`/v1/bigie/tasks/${matched.taskId}/cash-receipt`, { method: "POST", headers: helperHeader, body: "{}" })
    ]);
    assert.equal(left.status, 200, JSON.stringify(left.body));
    assert.equal(right.status, 200, JSON.stringify(right.body));
    assert.equal(await prisma.bigieCashReceipt.count({ where: { taskId: matched.taskId } }), 1);
    const confirmedCash = await prisma.bigieCashReceipt.findUniqueOrThrow({ where: { taskId: matched.taskId } });
    assert.equal(confirmedCash.status, "CONFIRMED");
    assert.equal(confirmedCash.dutsReceivedMinor, 0);
    assert.equal(confirmedCash.cashRecipient, "ASSIGNED_BIGIE");
    assert.equal(await prisma.bigieEarning.count({ where: { snapshotId: confirmedCash.snapshotId } }), 0);
    const intercity = await acceptedTask(
      `phase8b1-intercity-${Date.now()}`,
      {
        location: { label: "Harare pickup", city: "Harare", country: "ZW", lat: -17.8292, lng: 31.0522 },
        destination: { label: "Norton drop", city: "Norton", country: "ZW", lat: -17.8292, lng: 31.07 },
        preferredMethod: "CAR",
        timingMode: "SCHEDULED",
        scheduledStart: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
        scheduledEnd: new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString()
      },
      carHeader,
      { method: "CAR", vehicleId: carVehicle.id }
    );
    const intercityCash = await call(`/v1/bigie/tasks/${intercity.taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(intercityCash.status, 200, JSON.stringify(intercityCash.body));
    assert.equal((intercityCash.body?.cash as Json).receivedByDuts, false);
    check("matching confirmations make one Bigie cash receipt and no invented debt");

    await release(plain.taskId);
    await release(bigieOnlyTask.taskId);
    await release(matched.taskId);
    await release(intercity.taskId);
    const pinned = await acceptedTask(`phase8b1-pin-${Date.now()}`);
    const started = await call(`/v1/bigie/tasks/${pinned.taskId}/start`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ pin: pinned.secrets.pickupPin })
    });
    if (started.status === 409 && started.body?.code === "PICKUP_PIN_REQUIRED") {
      const retry = await call(`/v1/bigie/tasks/${pinned.taskId}/pickup-pin`, {
        method: "POST",
        headers: helperHeader,
        body: JSON.stringify({ pin: pinned.secrets.pickupPin })
      });
      assert.equal(retry.status, 200, JSON.stringify(retry.body));
      const startedAgain = await call(`/v1/bigie/tasks/${pinned.taskId}/start`, { method: "POST", headers: helperHeader, body: "{}" });
      assert.equal(startedAgain.status, 200, JSON.stringify(startedAgain.body));
    } else {
      assert.equal(started.status, 200, JSON.stringify(started.body));
    }
    const pinDelivery = await call(`/v1/bigie/tasks/${pinned.taskId}/delivery-pin`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ pin: pinned.secrets.deliveryPin })
    });
    assert.equal(pinDelivery.status, 200, JSON.stringify(pinDelivery.body));
    const afterPin = await call(`/v1/bigie/tasks/${pinned.taskId}/cash`, { headers: customerHeader });
    assert.equal((afterPin.body?.cash as Json).confirmed, false);
    assert.equal(await prisma.bigieCashReceipt.count({ where: { taskId: pinned.taskId, status: "CONFIRMED" } }), 0);
    const delivered = await prisma.bigieTask.findUniqueOrThrow({ where: { id: pinned.taskId } });
    assert.ok(delivered.deliveryConfirmedAt);
    const finished = await call(`/v1/bigie/tasks/${pinned.taskId}/finish`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(finished.status, 200, JSON.stringify(finished.body));
    const completed = await call(`/v1/bigie/tasks/${pinned.taskId}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(completed.status, 200, JSON.stringify(completed.body));
    const again = await call(`/v1/bigie/tasks/${pinned.taskId}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(again.status, 200);
    await call(`/v1/bigie/tasks/${pinned.taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${pinned.taskId}/cash-receipt`, { method: "POST", headers: helperHeader, body: "{}" });
    const disputed = await call(`/v1/bigie/tasks/${pinned.taskId}/cash-dispute`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ note: "The cash handed over was short." })
    });
    assert.equal(disputed.status, 200, JSON.stringify(disputed.body));
    const afterDispute = await prisma.bigieTask.findUniqueOrThrow({ where: { id: pinned.taskId } });
    assert.equal(afterDispute.status, "COMPLETED");
    assert.equal(afterDispute.deliveryConfirmedAt?.toISOString(), delivered.deliveryConfirmedAt?.toISOString());
    assert.equal(afterDispute.confirmedPriceCents, 1000);
    check("a delivery code and a cash dispute leave the delivery record in place");

    const effectiveFrom = new Date(Date.now() - 60_000).toISOString();
    const draftPolicy = await call("/v1/admin/commission-policies", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ service: "SEND_AND_DELIVER", basis: "PERCENTAGE", currency: "usd", percentageBps: 1500, version: 1, effectiveFrom })
    });
    assert.equal(draftPolicy.status, 201, JSON.stringify(draftPolicy.body));
    const policyId = String((draftPolicy.body?.policy as Json).id);
    policyIds.push(policyId);
    const activated = await call(`/v1/admin/commission-policies/${policyId}/activate`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(activated.status, 200, JSON.stringify(activated.body));
    const priced = await acceptedTask(`phase8b1-priced-${Date.now()}`);
    const snapshot = await prisma.bigieFinancialSnapshot.findUniqueOrThrow({ where: { taskId: priced.taskId } });
    assert.equal(snapshot.agreedServiceMinor, 1000);
    assert.equal(snapshot.customerTotalMinor, 1000);
    assert.equal(snapshot.commissionMinor, 150);
    const laterPolicy = await call("/v1/admin/commission-policies", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ service: "SEND_AND_DELIVER", basis: "PERCENTAGE", currency: "usd", percentageBps: 1000, version: 2, effectiveFrom })
    });
    policyIds.push(String((laterPolicy.body?.policy as Json).id));
    await call(`/v1/admin/commission-policies/${String((laterPolicy.body?.policy as Json).id)}/activate`, { method: "POST", headers: adminHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${priced.taskId}/start`, { method: "POST", headers: helperHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${priced.taskId}/pickup-pin`, { method: "POST", headers: helperHeader, body: JSON.stringify({ pin: priced.secrets.pickupPin }) });
    await call(`/v1/bigie/tasks/${priced.taskId}/start`, { method: "POST", headers: helperHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${priced.taskId}/delivery-pin`, { method: "POST", headers: helperHeader, body: JSON.stringify({ pin: priced.secrets.deliveryPin }) });
    await call(`/v1/bigie/tasks/${priced.taskId}/finish`, { method: "POST", headers: helperHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${priced.taskId}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${priced.taskId}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${priced.taskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    await call(`/v1/bigie/tasks/${priced.taskId}/cash-receipt`, { method: "POST", headers: helperHeader, body: "{}" });
    const earning = await prisma.bigieEarning.findUniqueOrThrow({ where: { snapshotId: snapshot.id } });
    assert.equal(earning.commissionMinor, 150);
    assert.equal(earning.obligationStatus, "OUTSTANDING");
    assert.equal(earning.outstandingMinor, 150);
    assert.equal(earning.financiallySettled, false);
    assert.equal(await prisma.bigieEarning.count({ where: { snapshotId: snapshot.id } }), 1);
    const kept = await prisma.bigieFinancialSnapshot.findUniqueOrThrow({ where: { id: snapshot.id } });
    assert.equal(kept.commissionMinor, 150);
    assert.equal(kept.customerTotalMinor, 1000);
    const noEvidence = await call(`/v1/admin/commission-obligations/${earning.id}/settle`, { method: "POST", headers: adminHeader, body: "{}" });
    assert.equal(noEvidence.status, 409);
    assert.equal(noEvidence.body?.code, "COMMISSION_EVIDENCE_REQUIRED");
    const placeholder = await call(`/v1/admin/commission-obligations/${earning.id}/settle`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reference: "cash", verified: true })
    });
    assert.equal(placeholder.status, 409);
    assert.equal(placeholder.body?.code, "COMMISSION_EVIDENCE_REQUIRED");
    await prisma.bigiePayoutProvider.upsert({
      where: { countryCode_currency_providerCode: { countryCode: "ZW", currency: "usd", providerCode: "CASH_COLLECTION_TEST" } },
      create: { countryCode: "ZW", currency: "usd", providerCode: "CASH_COLLECTION_TEST", providerApproved: true, operational: true, createdById: admin.id },
      update: { providerApproved: true, operational: true }
    });
    await call(`/v1/bigie/tasks/${priced.taskId}/cash-receipt`, { method: "POST", headers: helperHeader, body: "{}" });
    const outstanding = await prisma.bigieEarning.findUniqueOrThrow({ where: { id: earning.id } });
    assert.equal(outstanding.obligationStatus, "OUTSTANDING");
    assert.equal(outstanding.outstandingMinor, 150);
    assert.equal(outstanding.financiallySettled, false);
    assert.equal((await prisma.bigieEarning.findUniqueOrThrow({ where: { id: earning.id } })).obligationStatus, "OUTSTANDING");
    const obligations = await call("/v1/admin/commission-obligations", { headers: adminHeader });
    const listed = ((obligations.body?.obligations as Json[]) ?? []).find((row) => row.id === earning.id);
    assert.equal(listed?.collectedRevenue, false);
    assert.equal(listed?.financiallySettled, false);
    assert.equal(listed?.manuallyRecorded, false);
    check("commission follows the accepted snapshot and is not collected revenue");

    const limitOn = await call("/v1/admin/outstanding-limits", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ service: "SEND_AND_DELIVER", currency: "usd", countryCode: "ZW", maxOutstandingMinor: 1, enforcementEnabled: true })
    });
    assert.equal(limitOn.status, 409);
    assert.equal(limitOn.body?.code, "LIMIT_ENFORCEMENT_LOCKED");
    const limitOff = await call("/v1/admin/outstanding-limits", {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ service: "SEND_AND_DELIVER", currency: "usd", countryCode: "ZW", maxOutstandingMinor: 1, enforcementEnabled: false })
    });
    assert.equal(limitOff.status, 201, JSON.stringify(limitOff.body));
    assert.equal((limitOff.body?.limit as Json).enforcementEnabled, false);
    const stillOpen = await acceptedTask(`phase8b1-open-${Date.now()}`);
    assert.ok(stillOpen.taskId);
    await prisma.bigieOutstandingLimit.updateMany({ where: { createdById: admin.id }, data: { enforcementEnabled: true } });
    const resumePickup = await call(`/v1/bigie/tasks/${stillOpen.taskId}/pickup-pin`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ pin: stillOpen.secrets.pickupPin })
    });
    assert.notEqual(resumePickup.body?.code, "OUTSTANDING_COMMISSION_LIMIT");
    const resumeFinish = await call(`/v1/bigie/tasks/${stillOpen.taskId}/delivery-pin`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ pin: stillOpen.secrets.deliveryPin })
    });
    assert.equal(resumeFinish.status, 200, JSON.stringify(resumeFinish.body));
    const resume = await call(`/v1/bigie/tasks/${stillOpen.taskId}/finish`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.notEqual(resume.body?.code, "OUTSTANDING_COMMISSION_LIMIT");
    assert.equal(resume.status, 200, JSON.stringify(resume.body));
    const resumeDone = await call(`/v1/bigie/tasks/${stillOpen.taskId}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.notEqual(resumeDone.body?.code, "OUTSTANDING_COMMISSION_LIMIT");
    const blockedDraft = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ idempotencyKey: `phase8b1-blocked-${Date.now()}` })
    });
    const blockedId = String((blockedDraft.body?.task as Json).id);
    await call(`/v1/bigie/tasks/${blockedId}`, { method: "PATCH", headers: customerHeader, body: JSON.stringify(deliveryBody()) });
    await call(`/v1/bigie/tasks/${blockedId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    const blockedOffer = await call(`/v1/bigie/tasks/${blockedId}/offers`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({ amountCents: 1000, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    const blockedOfferRow = blockedOffer.body?.offer as Json;
    const blockedAccept = await call(`/v1/bigie/tasks/${blockedId}/offers/${String(blockedOfferRow.id)}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: blockedOfferRow.id, amountCents: 1000, currency: "usd", expectedRevision: blockedOfferRow.revision ?? 1, transportMethod: "WALKER" })
    });
    assert.equal(blockedAccept.status, 409, JSON.stringify(blockedAccept.body));
    assert.equal(blockedAccept.body?.code, "OUTSTANDING_COMMISSION_LIMIT");
    check("an outstanding limit does not stop an accepted delivery");

    const recorded = await call(`/v1/admin/commission-obligations/${earning.id}/settle`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reference: "cash-evidence-1", verified: true })
    });
    assert.equal(recorded.status, 200, JSON.stringify(recorded.body));
    assert.equal(recorded.body?.collectedRevenue, true);
    assert.equal(recorded.body?.verifiedCommissionReceived, true);
    assert.equal(recorded.body?.financiallySettled, false);
    assert.equal((await prisma.bigieEarning.findUniqueOrThrow({ where: { id: earning.id } })).obligationStatus, "SETTLED");
    assert.equal((await prisma.bigieEarning.findUniqueOrThrow({ where: { id: earning.id } })).outstandingMinor, 0);
    const replay = await call(`/v1/admin/commission-obligations/${earning.id}/settle`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reference: "cash-evidence-1", verified: true })
    });
    assert.equal(replay.status, 200, JSON.stringify(replay.body));
    assert.equal(replay.body?.recorded, false);
    const duplicate = await call(`/v1/admin/commission-obligations/${earning.id}/settle`, {
      method: "POST",
      headers: adminHeader,
      body: JSON.stringify({ reference: "cash-evidence-2", verified: true })
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body?.code, "DUPLICATE_COLLECTION");
    const after = await call("/v1/admin/commission-obligations", { headers: adminHeader });
    const settled = ((after.body?.obligations as Json[]) ?? []).find((row) => row.id === earning.id);
    assert.equal(settled?.collectedRevenue, true);
    assert.equal(settled?.verifiedCommissionReceived, true);
    assert.equal(settled?.financiallySettled, false);
    assert.equal(settled?.manuallyRecorded, true);
    assert.equal(await prisma.bigieCommissionEvidence.count({ where: { earningId: earning.id } }), 1);
    check("a verified manual commission reference is received once and an outstanding balance is not");

    const historical = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `phase8b1-history-${Date.now()}`,
        status: "COMPLETED",
        category: "ERRAND",
        description: "Historical errand that must stay an errand.",
        preferredTime: "As soon as possible",
        locationLabel: "Historical lane",
        locationCity: "Harare",
        locationCountry: "ZW",
        confirmedPriceCents: 1800,
        acceptedHelperId: helper.id,
        customerConfirmedAt: new Date()
      }
    });
    const historyCash = await call(`/v1/bigie/tasks/${historical.id}/cash`, { headers: customerHeader });
    assert.equal((historyCash.body?.cash as Json).recorded, false);
    assert.equal(await prisma.bigieCashReceipt.count({ where: { taskId: historical.id } }), 0);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: historical.id } })).category, "ERRAND");
    check("historical deliveries stay readable without a cash debt");

    const { openBuyAndDeliverIntakeForIsolatedTest, closeBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
    await openBuyAndDeliverIntakeForIsolatedTest(admin.id);
    const buyDraft = await call("/v1/bigie/drafts", { method: "POST", headers: customerHeader, body: JSON.stringify({ idempotencyKey: `phase8b1-buy-${Date.now()}` }) });
    const buyTaskId = String((buyDraft.body?.task as Json).id);
    const buyPatched = await call(`/v1/bigie/tasks/${buyTaskId}`, { method: "PATCH", headers: customerHeader, body: JSON.stringify(deliveryBody({ customerOfferCents: 400 })) });
    assert.equal(buyPatched.status, 200, JSON.stringify(buyPatched.body));
    const buyConfirmed = await call(`/v1/bigie/tasks/${buyTaskId}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(buyConfirmed.status, 200, JSON.stringify(buyConfirmed.body));
    const purchase = await call("/v1/bigie/purchases", {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ taskId: buyTaskId, productDescription: "Two litres of milk", quantity: 2, estimatedProductAmountMinor: 500, currency: "usd" })
    });
    assert.equal(purchase.status, 201, JSON.stringify(purchase.body));
    const purchaseId = String((purchase.body?.purchase as Json).id);
    const available = await call(`/v1/bigie/purchases/${purchaseId}/availability`, {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({
        availableQuantity: 2,
        actualProductAmountMinor: 500,
        expectedDeliveryAmountMinor: 400,
        shopName: "Corner shop"
      })
    });
    assert.equal(available.status, 200, JSON.stringify(available.body));
    const quoteId = String(((available.body?.purchase as Json).quotes as Json[])[0]?.id);
    const approved = await call(`/v1/bigie/purchases/${purchaseId}/approve`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ quoteId })
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.body));
    const executed = await call(`/v1/bigie/purchases/${purchaseId}/execute`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(executed.status, 409);
    assert.equal(executed.body?.code, "PURCHASE_FUNDING_UNAVAILABLE");
    const buyCash = await call(`/v1/bigie/tasks/${buyTaskId}/cash-declaration`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(buyCash.status, 409);
    assert.equal(buyCash.body?.code, "CASH_NOT_AVAILABLE");
    await prisma.internationalRoute.deleteMany({ where: { originCountry: "ZW", destinationCountry: "ZA" } });
    await prisma.internationalRoute.create({
      data: { originCountry: "ZW", destinationCountry: "ZA", activated: false, operational: false, currencies: ["USD"] }
    });
    const trip = await call("/v1/bigie/trips", {
      method: "POST",
      headers: helperHeader,
      body: JSON.stringify({
        originCountryCode: "ZW",
        originCity: "Harare",
        destinationCountryCode: "ZA",
        destinationCity: "Johannesburg",
        originTimezone: "Africa/Harare",
        destinationTimezone: "Africa/Johannesburg",
        departureAt: new Date(Date.now() + 26 * 60 * 60 * 1000).toISOString(),
        arrivalAt: new Date(Date.now() + 36 * 60 * 60 * 1000).toISOString(),
        transportMethod: "CAR",
        weightCapacityGrams: 5000,
        maxParcelSize: "MEDIUM",
        acceptedCategories: ["PACKAGE"],
        pricingModel: "PER_PARCEL",
        askingPriceCents: 700,
        currency: "USD",
        stops: [
          { countryCode: "ZW", city: "Harare" },
          { countryCode: "ZA", city: "Johannesburg" }
        ]
      })
    });
    assert.equal(trip.status, 201, JSON.stringify(trip.body));
    const tripPublish = await call(`/v1/bigie/trips/${String((trip.body?.trip as Json).id)}/publish`, { method: "POST", headers: helperHeader, body: "{}" });
    assert.equal(tripPublish.status, 409);
    assert.equal(tripPublish.body?.code, "CORRIDOR_NOT_APPROVED");
    await closeBuyAndDeliverIntakeForIsolatedTest(admin.id);
    const markets = await call("/v1/bigie/markets", { headers: customerHeader });
    assert.equal((markets.body?.serviceAvailability as Json).electronicBigiePayment, true);
    assert.equal((markets.body?.serviceAvailability as Json).buyAndDeliverRequests, false);
    assert.equal((markets.body?.serviceAvailability as Json).publishedTripPayment, false);
    assert.equal(await prisma.payment.count(), paymentsBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptsBefore);
    assert.equal(await prisma.workerEarningsTransaction.count(), workerEarningsBefore);
    void strangerHeader;
    check("buy, international booking, and live payments stay closed");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    if (previousPilot === undefined) delete process.env.BIGIE_PILOT_USER_IDS;
    else process.env.BIGIE_PILOT_USER_IDS = previousPilot;
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    const { prisma } = await import("../src/config/prisma.js");
    const intakeAdmin = await prisma.user.findUnique({ where: { email: emails.find((email) => email.includes("admin")) ?? "" }, select: { id: true } });
    if (intakeAdmin) {
      const { closeBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
      await closeBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id).catch(() => undefined);
    }
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = users.map((user) => user.id);
    if (ids.length) {
      await prisma.bigieCommissionEvidence.deleteMany({ where: { recordedById: { in: ids } } }).catch(() => undefined);
      await prisma.bigieEarning.deleteMany({ where: { OR: [{ helperId: { in: ids } }, { customerId: { in: ids } }] } }).catch(() => undefined);
      await prisma.bigieCashReceipt.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { helperId: { in: ids } }] } }).catch(() => undefined);
      await prisma.bigieFinancialSnapshot.deleteMany({ where: { OR: [{ customerId: { in: ids } }, { helperId: { in: ids } }] } }).catch(() => undefined);
      await prisma.bigiePurchase.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: ids } } }).catch(() => undefined);
      await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.workerProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    if (policyIds.length) await prisma.bigieCommissionPolicy.deleteMany({ where: { id: { in: policyIds } } }).catch(() => undefined);
    await prisma.bigieOutstandingLimit.deleteMany({ where: { currency: "usd", service: "SEND_AND_DELIVER", countryCode: "ZW", maxOutstandingMinor: 1 } }).catch(() => undefined);
    await prisma.bigiePayoutProvider.deleteMany({ where: { providerCode: "CASH_COLLECTION_TEST" } }).catch(() => undefined);
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : "cash delivery test failed");
  process.exitCode = 1;
});
