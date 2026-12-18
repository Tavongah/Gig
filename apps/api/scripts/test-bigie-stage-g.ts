/**
 * Bigie Stage G customer-proposed pricing and provider bidding.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Synthetic users only. No paid orders, resets, or reseeds.
 *
 * Offer revisions share BIGIE_RATE_OFFER_SUBMIT. Default is 60 posts per user per hour.
 *
 * Run: npx tsx scripts/test-bigie-stage-g.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { randomBytes } from "node:crypto";
import { writeBigiePrivateObject } from "../src/modules/bigie/private-storage.js";

if (!process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY) {
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
}
import type { AddressInfo } from "node:net";
import {
  BIGIE_MAX_OFFER_CENTS,
  BIGIE_MIN_OFFER_CENTS,
  BIGIE_OFFER_CHANGED_COPY,
  applyBigieInput,
  bigieOfferPricePosition,
  createBigieConversation,
  detectBigieRefusal,
  formatBigieUsd,
  parseBigieUsdToCents,
  parseNewDeliveryFeeCents,
  parseNewDeliveryUsdToCents
} from "@gigflow/shared";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

assert.equal(BIGIE_MIN_OFFER_CENTS, 1);
assert.equal(BIGIE_MAX_OFFER_CENTS, 10_000_000);
assert.equal(parseBigieUsdToCents("0.50"), 50);
assert.equal(parseNewDeliveryUsdToCents("0.50"), null);
assert.equal(parseNewDeliveryUsdToCents("1.00"), 100);
assert.equal(parseNewDeliveryFeeCents(50), null);
assert.equal(parseBigieUsdToCents("5.00"), 500);
assert.equal(parseBigieUsdToCents("$5.50"), 550);
assert.equal(parseBigieUsdToCents("0"), null);
assert.equal(parseBigieUsdToCents("0.00"), null);
assert.equal(parseBigieUsdToCents("-1"), null);
assert.equal(parseBigieUsdToCents("10.555"), null);
assert.equal(parseBigieUsdToCents("abc"), null);
assert.equal(parseBigieUsdToCents("NaN"), null);
assert.equal(parseBigieUsdToCents("Infinity"), null);
assert.equal(parseBigieUsdToCents("1e2"), null);
assert.equal(parseBigieUsdToCents("100000.00"), 10_000_000);
assert.equal(parseBigieUsdToCents("100000.01"), null);
assert.equal(formatBigieUsd(550), "$5.50");
assert.equal(bigieOfferPricePosition(500, 500), "MATCH");
assert.equal(bigieOfferPricePosition(600, 500), "ABOVE");
assert.equal(bigieOfferPricePosition(450, 500), "BELOW");
assert.equal(bigieOfferPricePosition(500, null), null);
assert.equal(detectBigieRefusal("Please drive me to town")?.code, "VEHICLE");

let chat = createBigieConversation();
chat = applyBigieInput(chat, { optionKey: "PICKUP" }).conversation;
chat = applyBigieInput(chat, { text: "Collect a sealed parcel in Avondale" }).conversation;
chat = applyBigieInput(chat, { place: { label: "Avondale Post Office", area: "Avondale", city: "Harare", country: "ZW" } }).conversation;
chat = applyBigieInput(chat, { optionKey: "handoff_no" }).conversation;
chat = applyBigieInput(chat, { optionKey: "asap" }).conversation;
chat = applyBigieInput(chat, { optionKey: "instructions_none" }).conversation;
chat = applyBigieInput(chat, { optionKey: "contact_no" }).conversation;
chat = applyBigieInput(chat, { optionKey: "PACKAGE" }).conversation;
chat = applyBigieInput(chat, { optionKey: "SMALL" }).conversation;
chat = applyBigieInput(chat, { optionKey: "LIGHT" }).conversation;
chat = applyBigieInput(chat, { optionKey: "handling_none" }).conversation;
chat = applyBigieInput(chat, { optionKey: "CHOOSE" }).conversation;
assert.equal(chat.step, "price");
const badPrice = applyBigieInput(chat, { text: "0" });
assert.equal(badPrice.accepted, false);
const priced = applyBigieInput(chat, { text: "5.00" });
assert.equal(priced.conversation.step, "summary");
assert.equal(priced.conversation.fields.customerOfferCents, 500);
assert.ok(priced.conversation.entries.some((entry) => entry.body.includes("$5.00")));
check("customer price is whole cents, and the script asks for it after transport");

const transportSource = readFileSync(resolve(here, "../../../packages/shared/src/bigie-transport.ts"), "utf8");
assert.ok(transportSource.includes("does not mean documents were verified"));
assert.ok(transportSource.includes("Capacity rules are approximate"));
assert.ok(transportSource.includes("Unknown-size and bulky"));
const offerSource = readFileSync(resolve(here, "../src/modules/bigie/offer.service.ts"), "utf8");
const submitFn = offerSource.slice(offerSource.indexOf("export async function submitBigieOffer"), offerSource.indexOf("function offerKind"));
const acceptFn = offerSource.slice(offerSource.indexOf("export async function acceptBigieOffer"));
assert.ok(submitFn.indexOf('FROM "BigieTask"') < submitFn.indexOf('FROM "BigieOffer"'));
assert.ok(acceptFn.indexOf('FROM "BigieTask"') < acceptFn.indexOf('FROM "BigieOffer"'));
assert.equal(offerSource.includes("cheapest"), false);
const migration = readFileSync(resolve(here, "../prisma/migrations/20261208200000_bigie_customer_pricing/migration.sql"), "utf8");
assert.equal(/drop\s+index/i.test(migration), false);
const guard = readFileSync(resolve(here, "../src/modules/bigie/bigie-guard.ts"), "utf8");
assert.ok(guard.includes("offer_submit: 60"));
assert.ok(guard.includes("including a revision"));
check("revision locks the task before the offer, and the rate default stays 60");

type Json = Record<string, unknown>;
const SECRET = "12 Hidden StageG Street";

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { customerCommerceRouter } = await import("../src/modules/commerce/customer-commerce.routes.js");

  let server: Server | undefined;
  const emails = [
    "bigie-stage-g-customer@example.com",
    "bigie-stage-g-a@example.com",
    "bigie-stage-g-b@example.com",
    "bigie-stage-g-c@example.com",
    "bigie-stage-g-outsider@example.com",
    "bigie-stage-g-suspended@example.com",
    "bigie-stage-g-helper-suspended@example.com",
    "bigie-stage-g-rate@example.com"
  ];
  const previous = {
    BIGIE_ENABLED: process.env.BIGIE_ENABLED,
    BIGIE_PILOT_USER_IDS: process.env.BIGIE_PILOT_USER_IDS,
    BIGIE_RATE_OFFER_SUBMIT: process.env.BIGIE_RATE_OFFER_SUBMIT
  };

  try {
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    assert.ok(migrations.some((row) => row.migration_name === "20261208200000_bigie_customer_pricing"));
    const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
      SELECT indexname::text AS indexname FROM pg_indexes
      WHERE indexname IN ('BigieOffer_one_confirmed_per_task', 'BigieSupportReview_one_open_per_task_reason')
    `;
    assert.equal(indexes.length, 2);
    check("pricing migration is on duts_gig_dev and the existing partial indexes remain");

    const app = express();
    app.use(express.json());
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/commerce", customerCommerceRouter);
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
      const token = jwt.sign({ sub: userId, roles: ["CLIENT"], accountStatus: "ACTIVE", defaultRole: "CLIENT" }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    const named = [
      ["bigie-stage-g-customer@example.com", "Tendai Moyo", "ACTIVE"],
      ["bigie-stage-g-a@example.com", "Rudo Ncube", "ACTIVE"],
      ["bigie-stage-g-b@example.com", "Tatenda Dube", "ACTIVE"],
      ["bigie-stage-g-c@example.com", "Farai Sithole", "ACTIVE"],
      ["bigie-stage-g-outsider@example.com", "Outsider Person", "ACTIVE"],
      ["bigie-stage-g-suspended@example.com", "Suspended Account", "SUSPENDED"],
      ["bigie-stage-g-helper-suspended@example.com", "Suspended Helper", "ACTIVE"],
      ["bigie-stage-g-rate@example.com", "Rate Helper", "ACTIVE"]
    ] as const;
    const users = [];
    for (const [email, fullName, accountStatus] of named) {
      users.push(
        await prisma.user.create({
          data: { email, fullName, roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus }
        })
      );
    }
    const [customer, helperA, helperB, helperC, outsider, suspendedAccount, suspendedHelper, rateHelper] = users;
    const helperPin = { latitude: -17.804, longitude: 31.036 };
    await prisma.user.updateMany({
      where: {
        id: {
          in: [helperA?.id, helperB?.id, helperC?.id, rateHelper?.id]
            .filter((id): id is string => Boolean(id))
        }
      },
      data: helperPin
    });
    if (!customer || !helperA || !helperB || !helperC || !outsider || !suspendedAccount || !suspendedHelper || !rateHelper) {
      throw new Error("missing user");
    }
    const helpers = [helperA, helperB, helperC, customer, suspendedAccount, suspendedHelper, rateHelper];
    await prisma.helperProfile.createMany({
      data: helpers.map((user) => ({
        userId: user.id,
        status: user.id === suspendedHelper.id ? ("SUSPENDED" as const) : ("APPROVED" as const),
        identityVerifiedAt: new Date(),
        dateOfBirth: new Date("1990-01-01T00:00:00.000Z")
      }))
    });
    const profiles = await prisma.helperProfile.findMany({ where: { userId: { in: helpers.map((user) => user.id) } } });
    await prisma.bigieTransportProfile.createMany({
      data: profiles.flatMap((profile) => {
        const methods = profile.userId === helperA.id ? (["WALKER", "MOTORBIKE"] as const) : (["WALKER"] as const);
        return methods.map((method) => ({
          helperProfileId: profile.id,
          userId: profile.userId,
          method,
          status: "APPROVED" as const
        }));
      })
    });
    const bikeProfile = await prisma.bigieTransportProfile.findFirstOrThrow({
      where: { userId: helperA.id, method: "MOTORBIKE" }
    });
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64"
    );
    const bikeVehicle = await prisma.bigieTransportVehicle.create({
      data: {
        transportProfileId: bikeProfile.id,
        userId: helperA.id,
        method: "MOTORBIKE",
        plateLast4: "G111",
        plateFingerprint: createHash("sha256").update(`bigie-plate:${helperA.id}:STGG1111`).digest("hex"),
        status: "APPROVED"
      }
    });
    async function storeDoc(kind: "LICENCE" | "REGISTRATION" | "INSURANCE" | "SUITABILITY_PHOTO", vehicleId: string | null) {
      const stored = await writeBigiePrivateObject({ userId: helperA.id, buffer: png });
      return prisma.bigieTransportDocument.create({
        data: {
          id: stored.id,
          transportProfileId: bikeProfile.id,
          vehicleId,
          userId: helperA.id,
          kind,
          objectKey: stored.objectKey,
          contentType: stored.contentType,
          byteSize: stored.byteSize,
          sha256: stored.sha256,
          uploadedById: helperA.id,
          reviewStatus: "VERIFIED"
        }
      });
    }
    await storeDoc("LICENCE", null);
    await storeDoc("REGISTRATION", bikeVehicle.id);
    await storeDoc("INSURANCE", bikeVehicle.id);
    await storeDoc("SUITABILITY_PHOTO", bikeVehicle.id);
    process.env.BIGIE_PILOT_USER_IDS = [customer.id, helperA.id, helperB.id, helperC.id, suspendedAccount.id, suspendedHelper.id, rateHelper.id].join(",");
    const customerHeader = authHeader(customer.id);
    const headerA = authHeader(helperA.id);
    const headerB = authHeader(helperB.id);
    const headerC = authHeader(helperC.id);

    const gigBefore = await prisma.gig.count();
    const orderBefore = await prisma.commerceOrder.count();
    const paymentBefore = await prisma.payment.count();
    const rolesBefore = await prisma.user.findUniqueOrThrow({ where: { id: helperA.id }, select: { roles: true, accountStatus: true } });

    async function makeOpen(key: string, data: Record<string, unknown> = {}) {
      return prisma.bigieTask.create({
        data: {
          customerId: customer.id,
          idempotencyKey: key,
          status: "OPEN_FOR_OFFERS",
          category: "ERRAND",
          description: "Collect a sealed parcel from the counter.",
          publicDescription: "Collect a sealed parcel in Avondale.",
          privateInstructions: "Gate code 441",
          preferredTime: "As soon as possible",
          locationLabel: SECRET,
          locationLine: SECRET,
          locationArea: "Avondale",
          locationCity: "Harare",
          locationCountry: "ZW",
          locationLat: -17.8,
          locationLng: 31.05,
          destinationArea: "Belvedere",
          destinationCity: "Harare",
          destinationLabel: "Belvedere handover",
          destinationLine: "99 Secret Drop Lane",
          itemCategory: "PACKAGE",
          parcelSize: "SMALL",
          sizeDeclared: true,
          weightBand: "LIGHT",
          handlingNotes: "Keep upright",
          recommendTransport: true,
          customerOfferCents: 500,
          confirmedAt: new Date(),
          contactNumber: "0772000111",
          ...data
        }
      });
    }

    const legacy = await makeOpen("bigie-stage-g-legacy", { customerOfferCents: null });
    const legacyJob = await call(`/v1/bigie/helpers/jobs/${legacy.id}`, { headers: headerA });
    assert.equal(legacyJob.status, 404);
    const legacyBoard = await call("/v1/bigie/helpers/jobs?limit=50", { headers: headerA });
    assert.equal(((legacyBoard.body?.jobs as Json[]) ?? []).some((job) => job.id === legacy.id), false);
    const legacyBid = await call(`/v1/bigie/tasks/${legacy.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(legacyBid.status, 409);
    assert.equal(legacyBid.body?.code, "CUSTOMER_PRICE_REQUIRED");
    const legacyOwner = await call(`/v1/bigie/tasks/${legacy.id}`, { headers: customerHeader });
    assert.equal((legacyOwner.body?.task as Json).legacyPricingMessage != null, true);
    assert.equal(JSON.stringify(legacyOwner.body).includes(SECRET), true);
    const legacyCancel = await call(`/v1/bigie/tasks/${legacy.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "This request is from before customer pricing." })
    });
    assert.equal(legacyCancel.status, 200);
    assert.equal((legacyCancel.body?.task as Json).status, "CANCELLED");
    check("legacy open requests are not biddable and the owner can cancel them");

    const draft = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: "bigie-stage-g-draft",
        status: "DRAFT",
        category: "PICKUP",
        handoff: false,
        description: "Collect a sealed parcel from the counter.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        preferredTime: "As soon as possible",
        locationLabel: "Avondale Post Office",
        locationArea: "Avondale",
        locationCity: "Harare",
        locationCountry: "ZW",
        locationLat: -17.804,
        locationLng: 31.036,
        instructions: "",
        privateInstructions: "",
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        handlingNotes: "",
        recommendTransport: true
      }
    });
    const draftConfirm = await call(`/v1/bigie/tasks/${draft.id}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(draftConfirm.status, 400);
    assert.equal(draftConfirm.body?.code, "BIGIE_INCOMPLETE");
    assert.equal(String(draftConfirm.body?.error).includes("pay"), true);
    const pricedDraft = await call(`/v1/bigie/tasks/${draft.id}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 500 })
    });
    assert.equal(pricedDraft.status, 200);
    const opened = await call(`/v1/bigie/tasks/${draft.id}/confirm`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(opened.status, 200);
    assert.equal((opened.body?.task as Json).customerOfferCents, 500);
    const changePrice = await call(`/v1/bigie/tasks/${draft.id}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ customerOfferCents: 700 })
    });
    assert.equal(changePrice.status, 409);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: draft.id } })).customerOfferCents, 500);
    check("a new confirm requires a customer price, and that price stays fixed once open");

    const main = await makeOpen("bigie-stage-g-main");
    const board = await call("/v1/bigie/helpers/jobs?limit=50", { headers: headerB });
    const card = ((board.body?.jobs as Json[]) ?? []).find((job) => job.id === main.id);
    assert.ok(card);
    const cardJson = JSON.stringify(card);
    assert.equal(card?.customerOfferCents, 500);
    assert.equal(card?.area, "Avondale");
    assert.equal(card?.destinationArea, "Belvedere");
    assert.equal(card?.parcelSize, "SMALL");
    assert.equal(card?.weightBand, "LIGHT");
    assert.equal(card?.recommendTransport, true);
    assert.equal(card?.preferredTime, "As soon as possible");
    assert.equal(card?.description, "Collect a sealed parcel in Avondale.");
    assert.equal(cardJson.includes(SECRET), false);
    assert.equal(cardJson.includes("0772000111"), false);
    assert.equal(cardJson.includes("Gate code"), false);
    assert.equal(cardJson.includes("-17.8"), false);
    const selfBid = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(selfBid.status, 403);
    assert.equal(selfBid.body?.code, "SELF_OFFER");
    const outsiderBid = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: authHeader(outsider.id),
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(outsiderBid.status, 403);
    assert.equal(outsiderBid.body?.code, "PILOT_NOT_ALLOWED");
    const suspendedBid = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: authHeader(suspendedAccount.id),
      body: JSON.stringify({ amountCents: 500, currency: "usd" })
    });
    assert.equal(suspendedBid.status, 403);
    assert.equal(suspendedBid.body?.code, "ACCOUNT_SUSPENDED");
    const helperSuspendedBid = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: authHeader(suspendedHelper.id),
      body: JSON.stringify({ amountCents: 500, currency: "usd" })
    });
    assert.equal(helperSuspendedBid.status, 403);
    assert.equal(helperSuspendedBid.body?.code, "HELPER_SUSPENDED");
    const badKind = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 400, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(badKind.status, 409);
    assert.equal(badKind.body?.code, "MATCH_AMOUNT");
    const badCounter = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER", kind: "COUNTER" })
    });
    assert.equal(badCounter.status, 409);
    assert.equal(badCounter.body?.code, "COUNTER_AMOUNT");
    for (const body of [{ amountCents: 0, currency: "usd" }, { amountCents: -5, currency: "usd" }, { amountCents: 10.5, currency: "usd" }, { amountCents: 10_000_001, currency: "usd" }]) {
      const invalid = await call(`/v1/bigie/tasks/${main.id}/offers`, { method: "POST", headers: headerA, body: JSON.stringify(body) });
      assert.equal(invalid.status, 422);
    }
    check("bidding stays server-side and rejects a bad price, a self bid, and a blocked provider");

    const match = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(match.status, 201);
    assert.equal((match.body?.offer as Json).kind, "MATCH");
    assert.equal((match.body?.offer as Json).revision, 1);
    const same = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER", kind: "MATCH", expectedRevision: 1 })
    });
    assert.equal(same.status, 200);
    assert.equal((same.body?.offer as Json).revision, 1);
    assert.equal(await prisma.auditLog.count({ where: { entityId: String((match.body?.offer as Json).id), action: "bigie.offer.submit" } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { entityId: String((match.body?.offer as Json).id), action: "bigie.offer.revise" } }), 0);
    const moved = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "MOTORBIKE", kind: "MATCH", expectedRevision: 1, selectedVehicleId: bikeVehicle.id })
    });
    assert.equal(moved.status, 200);
    assert.equal((moved.body?.offer as Json).revision, 2);
    assert.equal((moved.body?.offer as Json).transportMethod, "MOTORBIKE");
    const staleRevise = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 700, currency: "usd", transportMethod: "MOTORBIKE", kind: "COUNTER", expectedRevision: 1, selectedVehicleId: bikeVehicle.id })
    });
    assert.equal(staleRevise.status, 409);
    assert.equal(staleRevise.body?.code, "OFFER_CHANGED");
    assert.equal((await prisma.bigieOffer.findUniqueOrThrow({ where: { id: String((match.body?.offer as Json).id) } })).amountCents, 500);
    const firstB = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerB,
      body: JSON.stringify({ amountCents: 600, currency: "usd", transportMethod: "WALKER", kind: "COUNTER" })
    });
    assert.equal(firstB.status, 201);
    const revisedB = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerB,
      body: JSON.stringify({ amountCents: 550, currency: "usd", transportMethod: "WALKER", kind: "COUNTER", expectedRevision: 1 })
    });
    assert.equal(revisedB.status, 200);
    assert.equal((revisedB.body?.offer as Json).id, (firstB.body?.offer as Json).id);
    assert.equal((revisedB.body?.offer as Json).amountCents, 550);
    assert.equal((revisedB.body?.offer as Json).revision, 2);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: main.id, helperId: helperB.id } }), 1);
    const offerC = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerC,
      body: JSON.stringify({ amountCents: 450, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(offerC.status, 201);
    assert.equal((offerC.body?.offer as Json).kind, "COUNTER");
    const owner = await call(`/v1/bigie/tasks/${main.id}`, { headers: customerHeader });
    const offers = ((owner.body?.task as Json).offers as Json[]) ?? [];
    const positions = Object.fromEntries(offers.map((offer) => [offer.amountCents, offer.pricePosition]));
    assert.equal(positions[500], "MATCH");
    assert.equal(positions[550], "ABOVE");
    assert.equal(positions[450], "BELOW");
    assert.equal(JSON.stringify(offers).includes("Ncube"), false);
    assert.equal(JSON.stringify(offers).includes("Rudo"), true);
    check("a provider can match or revise one row, and the customer can compare it with their price");

    const offerBId = String((revisedB.body?.offer as Json).id);
    const staleAccept = await call(`/v1/bigie/tasks/${main.id}/offers/${offerBId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerBId, amountCents: 600, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(staleAccept.status, 409);
    assert.equal(staleAccept.body?.code, "OFFER_CHANGED");
    assert.equal(staleAccept.body?.error, BIGIE_OFFER_CHANGED_COPY);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } })).status, "OPEN_FOR_OFFERS");
    const mismatch = await call(`/v1/bigie/tasks/${main.id}/offers/${offerBId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerBId, amountCents: 551, currency: "usd", expectedRevision: 2, transportMethod: "WALKER" })
    });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.body?.code, "AMOUNT_MISMATCH");
    const accepted = await call(`/v1/bigie/tasks/${main.id}/offers/${offerBId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerBId, amountCents: 550, currency: "usd", expectedRevision: 2, transportMethod: "WALKER" })
    });
    assert.equal(accepted.status, 200);
    assert.equal((accepted.body?.task as Json).confirmedPriceCents, 550);
    assert.equal((accepted.body?.task as Json).acceptedTransportMethod, "WALKER");
    const acceptedRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } });
    assert.equal(acceptedRow.acceptedHelperId, helperB.id);
    assert.equal((await prisma.bigieOffer.findUniqueOrThrow({ where: { id: String((offerC.body?.offer as Json).id) } })).status, "SUPERSEDED");
    const acceptAudits = await prisma.auditLog.count({ where: { entityId: offerBId, action: "bigie.offer.accept" } });
    const again = await call(`/v1/bigie/tasks/${main.id}/offers/${offerBId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerBId, amountCents: 550, currency: "usd", expectedRevision: 2, transportMethod: "WALKER" })
    });
    assert.equal(again.status, 200);
    assert.equal(await prisma.auditLog.count({ where: { entityId: offerBId, action: "bigie.offer.accept" } }), acceptAudits);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: main.id, status: "SUPERSEDED" } }), 2);
    const changed = await call(`/v1/bigie/tasks/${main.id}/offers/${offerBId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerBId, amountCents: 400, currency: "usd", expectedRevision: 2, transportMethod: "WALKER" })
    });
    assert.equal(changed.status, 409);
    assert.equal(changed.body?.code, "PRICE_IMMUTABLE");
    const lateRevise = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: headerB,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(lateRevise.status, 409);
    assert.equal(lateRevise.body?.code, "TASK_NOT_OPEN");
    const stored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } });
    assert.equal(stored.confirmedPriceCents, 550);
    assert.equal(stored.acceptedTransportMethod, "WALKER");
    assert.equal(stored.customerOfferCents, 500);
    const started = await call(`/v1/bigie/tasks/${main.id}/start`, { method: "POST", headers: headerB, body: "{}" });
    const finished = await call(`/v1/bigie/tasks/${main.id}/finish`, { method: "POST", headers: headerB, body: "{}" });
    const completed = await call(`/v1/bigie/tasks/${main.id}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal(started.status, 200);
    assert.equal(finished.status, 200);
    assert.equal(completed.status, 200);
    assert.equal((completed.body?.task as Json).status, "COMPLETED");
    assert.equal((completed.body?.task as Json).confirmedPriceCents, 550);
    const rolesAfter = await prisma.user.findUniqueOrThrow({ where: { id: helperA.id }, select: { roles: true, accountStatus: true } });
    assert.deepEqual(rolesAfter.roles, rolesBefore.roles);
    assert.equal(rolesAfter.accountStatus, rolesBefore.accountStatus);
    const shopping = await call("/v1/commerce/orders", { headers: headerB });
    assert.equal(shopping.status, 200);
    check("the customer can pick a higher offer, and the agreed price stays fixed through completion");

    const raceTask = await makeOpen("bigie-stage-g-race", { locationLabel: "Race Place", locationLine: "Race Place" });
    const left = await call(`/v1/bigie/tasks/${raceTask.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 700, currency: "usd", transportMethod: "WALKER", kind: "COUNTER" })
    });
    const right = await call(`/v1/bigie/tasks/${raceTask.id}/offers`, {
      method: "POST",
      headers: headerC,
      body: JSON.stringify({ amountCents: 420, currency: "usd", transportMethod: "WALKER", kind: "COUNTER" })
    });
    const leftId = String((left.body?.offer as Json).id);
    const rightId = String((right.body?.offer as Json).id);
    const [leftAccept, rightAccept] = await Promise.all([
      call(`/v1/bigie/tasks/${raceTask.id}/offers/${leftId}/accept`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ offerId: leftId, amountCents: 700, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
      }),
      call(`/v1/bigie/tasks/${raceTask.id}/offers/${rightId}/accept`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ offerId: rightId, amountCents: 420, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
      })
    ]);
    assert.deepEqual([leftAccept.status, rightAccept.status].sort(), [200, 409]);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: raceTask.id, status: "CONFIRMED" } }), 1);

    const cancelTask = await makeOpen("bigie-stage-g-cancel-race", { locationLabel: "Cancel Place", locationLine: "Cancel Place" });
    const cancelOffer = await call(`/v1/bigie/tasks/${cancelTask.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    const cancelOfferId = String((cancelOffer.body?.offer as Json).id);
    const [cancelResult, acceptResult] = await Promise.all([
      call(`/v1/bigie/tasks/${cancelTask.id}/cancel`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ reason: "Changed my mind before anyone starts." })
      }),
      call(`/v1/bigie/tasks/${cancelTask.id}/offers/${cancelOfferId}/accept`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ offerId: cancelOfferId, amountCents: 500, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
      })
    ]);
    assert.equal(cancelResult.status, 200);
    assert.ok(acceptResult.status === 200 || acceptResult.status === 409);
    const cancelStored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: cancelTask.id } });
    assert.equal(cancelStored.status, "CANCELLED");
    const confirmedDuringCancel = await prisma.bigieOffer.count({ where: { taskId: cancelTask.id, status: "CONFIRMED" } });
    assert.equal(confirmedDuringCancel, acceptResult.status === 200 ? 1 : 0);

    const reviseTask = await makeOpen("bigie-stage-g-revise-race", { locationLabel: "Revise Place", locationLine: "Revise Place" });
    const [revOne, revTwo] = await Promise.all([
      call(`/v1/bigie/tasks/${reviseTask.id}/offers`, {
        method: "POST",
        headers: headerA,
        body: JSON.stringify({ amountCents: 610, currency: "usd", transportMethod: "WALKER", kind: "COUNTER" })
      }),
      call(`/v1/bigie/tasks/${reviseTask.id}/offers`, {
        method: "POST",
        headers: headerA,
        body: JSON.stringify({ amountCents: 640, currency: "usd", transportMethod: "WALKER", kind: "COUNTER" })
      })
    ]);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: reviseTask.id, helperId: helperA.id } }), 1);
    const revisedRow = await prisma.bigieOffer.findUniqueOrThrow({ where: { taskId_helperId: { taskId: reviseTask.id, helperId: helperA.id } } });
    assert.ok(revisedRow.amountCents === 610 || revisedRow.amountCents === 640);
    assert.ok(revisedRow.revision === 1 || revisedRow.revision === 2);
    assert.ok([revOne.status, revTwo.status].every((status) => status === 200 || status === 201));
    await prisma.bigieOffer.update({ where: { id: revisedRow.id }, data: { status: "WITHDRAWN" } });
    const withdrawn = await call(`/v1/bigie/tasks/${reviseTask.id}/offers`, {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER" })
    });
    assert.equal(withdrawn.status, 409);
    assert.equal(withdrawn.body?.code, "OFFER_EXISTS");
    check("concurrent accept and cancel have one winner, and a closed offer cannot be revised");

    process.env.BIGIE_RATE_OFFER_SUBMIT = "2";
    const rateTask = await makeOpen("bigie-stage-g-rate", { locationLabel: "Rate Place", locationLine: "Rate Place" });
    const rateHeader = authHeader(rateHelper.id);
    const rateFirst = await call(`/v1/bigie/tasks/${rateTask.id}/offers`, {
      method: "POST",
      headers: rateHeader,
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    const rateSecond = await call(`/v1/bigie/tasks/${rateTask.id}/offers`, {
      method: "POST",
      headers: rateHeader,
      body: JSON.stringify({ amountCents: 650, currency: "usd", transportMethod: "WALKER", kind: "COUNTER", expectedRevision: 1 })
    });
    const rateThird = await call(`/v1/bigie/tasks/${rateTask.id}/offers`, {
      method: "POST",
      headers: rateHeader,
      body: JSON.stringify({ amountCents: 660, currency: "usd", transportMethod: "WALKER", kind: "COUNTER", expectedRevision: 2 })
    });
    delete process.env.BIGIE_RATE_OFFER_SUBMIT;
    assert.equal(rateFirst.status, 201);
    assert.equal(rateSecond.status, 200);
    assert.equal(rateThird.status, 429);
    assert.equal(rateThird.body?.code, "BIGIE_RATE_LIMITED");
    assert.equal((await prisma.bigieOffer.findFirstOrThrow({ where: { taskId: rateTask.id, helperId: rateHelper.id } })).amountCents, 650);
    check("revisions count toward the offer submit limit and return 429");

    assert.equal(await prisma.gig.count(), gigBefore);
    assert.equal(await prisma.commerceOrder.count(), orderBefore);
    assert.equal(await prisma.payment.count(), paymentBefore);
    assert.equal(await prisma.gig.count({ where: { clientId: customer.id } }), 0);
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: customer.id } }), 0);
    check("pricing does not write a gig, a commerce order, or a payment");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    process.env.BIGIE_ENABLED = previous.BIGIE_ENABLED;
    process.env.BIGIE_PILOT_USER_IDS = previous.BIGIE_PILOT_USER_IDS;
    if (previous.BIGIE_RATE_OFFER_SUBMIT == null) delete process.env.BIGIE_RATE_OFFER_SUBMIT;
    else process.env.BIGIE_RATE_OFFER_SUBMIT = previous.BIGIE_RATE_OFFER_SUBMIT;
    const { prisma } = await import("../src/config/prisma.js");
    const leftover = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const leftoverIds = leftover.map((row) => row.id);
    if (leftoverIds.length) {
      await prisma.bigieOffer.deleteMany({
        where: { OR: [{ helperId: { in: leftoverIds } }, { task: { customerId: { in: leftoverIds } } }] }
      }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({
        where: { OR: [{ customerId: { in: leftoverIds } }, { acceptedHelperId: { in: leftoverIds } }] }
      }).catch(() => undefined);
      await prisma.bigieTransportDocument.deleteMany({ where: { userId: { in: leftoverIds } } }).catch(() => undefined);
      await prisma.bigieTransportVehicle.deleteMany({ where: { userId: { in: leftoverIds } } }).catch(() => undefined);
    }
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server!.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
