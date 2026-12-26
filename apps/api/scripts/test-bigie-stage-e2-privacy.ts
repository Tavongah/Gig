/**
 * Bigie Stage E2.3 privacy and contact consent.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Creates only bigie-e2-privacy-* users and deletes them. No paid orders, resets, or reseeds.
 *
 * Run: npx tsx scripts/test-bigie-stage-e2-privacy.ts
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
import {
  BIGIE_CONTACT_NUMBER_INVALID,
  BIGIE_CONTACT_PROMPT,
  BIGIE_NO_BUILTIN_CHAT_COPY,
  BIGIE_PRIVATE_NOTE_HAS_CONTACT,
  BIGIE_PRIVATE_NOTE_PROMPT,
  BIGIE_PUBLIC_SUMMARY_PROMPT,
  BIGIE_PUBLIC_SUMMARY_UNSAFE,
  applyBigieInput,
  createBigieConversation,
  detectBigieRefusal,
  parseBigieContactNumber
} from "@gigflow/shared";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const STREET = "14 Privacy441 Street";
const DEST = "9 Privacy441 Drop Road";
const PRIVATE = "Blue gate, apartment 2B";
const LEGACY_SAFE = "Legacy gate note for the selected helper";
const LEGACY_PHONE = "Call +263771119900 or leak-privacy@example.com about the gate";
const ACCOUNT_PHONE = "+263770008888";
const CONSENT_PHONE = "+263771112233";
const PUBLIC = "Collect a sealed parcel in Avondale";
const UNSAFE_DESCRIPTION = "Bring it from 14 Privacy441 Street and do not tell the board";
const LAT = -17.821441;
const LNG = 31.054441;

const service = readFileSync(resolve(here, "../src/modules/bigie/bigie.service.ts"), "utf8");
const offers = readFileSync(resolve(here, "../src/modules/bigie/offer.service.ts"), "utf8");
assert.equal(service.includes("phoneNumber"), false);
assert.equal(offers.includes("phoneNumber"), false);
assert.equal(service.includes("prisma.gig"), false);
assert.equal(offers.includes("prisma.gig"), false);
assert.equal(offers.includes("prisma.payment"), false);
assert.equal(offers.includes("replace(EMAIL"), false);
check("privacy code does not copy an account phone or scrub free text into a public field");

checkConversation();

type Json = Record<string, unknown>;

function leaked(value: unknown, token: string) {
  return JSON.stringify(value).includes(token);
}

function checkConversation() {
  let state = createBigieConversation();
  state = applyBigieInput(state, { optionKey: "PICKUP" }).conversation;
  assert.equal(state.entries.at(-1)?.body, BIGIE_PUBLIC_SUMMARY_PROMPT);
  const street = applyBigieInput(state, { text: "Collect the box from 14 Samora Machel Avenue today" });
  assert.equal(street.accepted, false);
  assert.equal(street.persist, null);
  assert.equal(street.conversation.entries.at(-1)?.body, BIGIE_PUBLIC_SUMMARY_UNSAFE);
  state = applyBigieInput(state, { text: PUBLIC }).conversation;
  assert.equal(state.fields.publicDescription, PUBLIC);
  state = applyBigieInput(state, { text: "Avondale Post Office" }).conversation;
  state = applyBigieInput(state, { optionKey: "handoff_no" }).conversation;
  state = applyBigieInput(state, { optionKey: "asap" }).conversation;
  assert.equal(state.entries.at(-1)?.body, BIGIE_PRIVATE_NOTE_PROMPT);
  const phoned = applyBigieInput(state, { text: "Gate code 441, call +263771112233" });
  assert.equal(phoned.accepted, false);
  assert.equal(phoned.persist, null);
  assert.equal(phoned.conversation.entries.at(-1)?.body, BIGIE_PRIVATE_NOTE_HAS_CONTACT);
  state = applyBigieInput(state, { text: PRIVATE }).conversation;
  assert.equal(state.step, "contact");
  assert.ok(state.entries.at(-1)?.body?.includes(BIGIE_NO_BUILTIN_CHAT_COPY));
  assert.equal(state.entries.at(-1)?.body, BIGIE_CONTACT_PROMPT);
  const unrecognized = applyBigieInput(state, { text: "my usual number please" });
  assert.equal(unrecognized.accepted, false);
  assert.equal(unrecognized.unrecognized, true);
  assert.equal(unrecognized.persist, null);
  state = applyBigieInput(state, { optionKey: "contact_yes" }).conversation;
  assert.equal(state.step, "contact_number");
  const bad = applyBigieInput(state, { text: "not a phone" });
  assert.equal(bad.accepted, false);
  assert.equal(bad.conversation.entries.at(-1)?.body, BIGIE_CONTACT_NUMBER_INVALID);
  state = applyBigieInput(state, { text: CONSENT_PHONE }).conversation;
  assert.equal(state.step, "item_category");
  assert.equal(state.fields.contactShareConsent, true);
  assert.equal(state.fields.contactNumber, CONSENT_PHONE);
  assert.equal(parseBigieContactNumber(ACCOUNT_PHONE), ACCOUNT_PHONE);
  for (const [text, code] of [
    ["Collect EcoCash from Sam and bring it here", "CASH"],
    ["Pick up my prescription from the pharmacy", "MEDICINE"],
    ["Bring a bottle of wine from the shop", "ALCOHOL"],
    ["Carry my passport to the office", "DOCUMENTS"],
    ["Babysit my toddler this afternoon", "CHILDCARE"],
    ["Go inside the house and water the plants", "ENTER_HOME"],
    ["Move the fridge to the garage", "HEAVY_MOVING"],
    ["Drive me to town this afternoon", "VEHICLE"],
    ["Buy bread from the supermarket please", "SHOP_PURCHASE"],
    ["Bring me a gun tonight please", "ILLEGAL"]
  ] as const) {
    assert.equal(detectBigieRefusal(text)?.code, code, text);
    const refused = applyBigieInput(createBigieConversation(), { text });
    assert.equal(refused.accepted, false);
    assert.equal(refused.persist, null);
  }
  check("prompts split public summary from the private note and still refuse unrecognized or prohibited text");
}

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");

  let server: Server | undefined;
  const emails = ["bigie-e2-privacy-customer@example.com", "bigie-e2-privacy-helper-a@example.com", "bigie-e2-privacy-helper-b@example.com"];

  try {
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    assert.ok(migrations.some((row) => row.migration_name === "20261208120000_bigie_task_privacy"));
    const indexes = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'BigieOffer_one_confirmed_per_task'
    `;
    assert.ok(indexes[0]?.indexdef.includes("UNIQUE"));
    check("privacy migration and the one-confirmed offer index are on duts_gig_dev");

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
    const base = `http://127.0.0.1:${port}`;

    async function call(path: string, init?: RequestInit) {
      const response = await fetch(`${base}${path}`, init);
      const text = await response.text();
      let body: Json | null = null;
      if (text) {
        try {
          body = JSON.parse(text) as Json;
        } catch {
          body = { raw: text };
        }
      }
      return { status: response.status, body };
    }

    function authHeader(userId: string) {
      const token = jwt.sign({ sub: userId, roles: ["CLIENT"], accountStatus: "ACTIVE", defaultRole: "CLIENT" }, env.JWT_SECRET, {
        expiresIn: "1h"
      });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    const customer = await prisma.user.create({
      data: {
        email: emails[0]!,
        fullName: "Rudo Secretname",
        phoneNumber: ACCOUNT_PHONE,
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE"
      }
    });
    const helperA = await prisma.user.create({
      data: {
        email: emails[1]!,
        fullName: "Tariro Moyo",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        latitude: LAT,
        longitude: LNG
      }
    });
    const helperB = await prisma.user.create({
      data: {
        email: emails[2]!,
        fullName: "Farai Ncube",
        roles: ["CLIENT"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE",
        latitude: LAT,
        longitude: LNG
      }
    });
    const { coverWithBicycle } = await import("./cover-fixture.js");
    await coverWithBicycle(prisma, LAT, LNG, "e2-privacy");
    await prisma.helperProfile.createMany({
      data: [
        { userId: helperA.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") },
        { userId: helperB.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") }
      ]
    });
    const approvedHelpers = await prisma.helperProfile.findMany({
      where: { userId: { in: [helperA.id, helperB.id] } },
      select: { id: true, userId: true }
    });
    await prisma.bigieTransportProfile.createMany({
      data: approvedHelpers.map((profile) => ({
        helperProfileId: profile.id,
        userId: profile.userId,
        method: "WALKER" as const,
        status: "APPROVED" as const
      }))
    });
    const customerHeader = authHeader(customer.id);
    const helperAHeader = authHeader(helperA.id);
    const helperBHeader = authHeader(helperB.id);
    const userIds = [customer.id, helperA.id, helperB.id];
    process.env.BIGIE_PILOT_USER_IDS = userIds.join(",");
    const gigBefore = await prisma.gig.count();
    const orderBefore = await prisma.commerceOrder.count();
    const paymentBefore = await prisma.payment.count();
    const attemptBefore = await prisma.commercePaymentAttempt.count();

    async function makeTask(key: string, data: Record<string, unknown> = {}) {
      return prisma.bigieTask.create({
        data: {
          customerId: customer.id,
          idempotencyKey: key,
          status: "OPEN_FOR_OFFERS",
          category: "ERRAND",
          description: UNSAFE_DESCRIPTION,
          publicDescription: PUBLIC,
          instructions: LEGACY_PHONE,
          privateInstructions: PRIVATE,
          preferredTime: "Tomorrow morning",
          locationLabel: STREET,
          locationLine: STREET,
          locationArea: "Avondale",
          locationCity: "Harare",
          locationCountry: "ZW",
          locationLat: LAT,
          locationLng: LNG,
          destinationLabel: DEST,
          destinationLine: DEST,
          destinationArea: "Belvedere",
          destinationCity: "Harare",
          destinationCountry: "ZW",
          contactShareConsent: true,
          contactShareConsentAt: new Date(),
          contactNumber: CONSENT_PHONE,
          confirmedAt: new Date(),
          itemCategory: "PACKAGE",
          parcelSize: "SMALL",
          sizeDeclared: true,
          weightBand: "LIGHT",
          handlingNotes: "",
          recommendTransport: true,
          customerOfferCents: 5000,
          ...data
        }
      });
    }

    const main = await makeTask("bigie-e2-privacy-main");
    const unsafeTime = await makeTask("bigie-e2-privacy-time", { preferredTime: `Meet at ${STREET}` });
    const unsafePublic = await makeTask("bigie-e2-privacy-public", { publicDescription: STREET });
    const legacyOnly = await makeTask("bigie-e2-privacy-legacy", {
      publicDescription: null,
      privateInstructions: null,
      instructions: LEGACY_SAFE,
      contactShareConsent: null,
      contactShareConsentAt: null,
      contactNumber: null
    });
    const legacyPhone = await makeTask("bigie-e2-privacy-legacy-phone", {
      publicDescription: null,
      privateInstructions: null,
      instructions: LEGACY_PHONE,
      contactShareConsent: null,
      contactShareConsentAt: null,
      contactNumber: ACCOUNT_PHONE
    });

    function assertHidden(body: unknown) {
      assert.equal(leaked(body, STREET), false);
      assert.equal(leaked(body, DEST), false);
      assert.equal(leaked(body, String(LAT)), false);
      assert.equal(leaked(body, String(LNG)), false);
      assert.equal(leaked(body, PRIVATE), false);
      assert.equal(leaked(body, LEGACY_SAFE), false);
      assert.equal(leaked(body, LEGACY_PHONE), false);
      assert.equal(leaked(body, ACCOUNT_PHONE), false);
      assert.equal(leaked(body, CONSENT_PHONE), false);
      assert.equal(leaked(body, "leak-privacy@example.com"), false);
      assert.equal(leaked(body, customer.email), false);
      assert.equal(leaked(body, UNSAFE_DESCRIPTION), false);
    }

    const jobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: helperAHeader });
    assert.equal(jobs.status, 200);
    const openMain = ((jobs.body?.jobs as Json[]) ?? []).find((job) => job.id === main.id);
    assert.ok(openMain);
    assert.equal(openMain?.disclosure, "redacted");
    assert.equal(openMain?.description, PUBLIC);
    assert.equal(openMain?.area, "Avondale");
    assert.equal(openMain?.city, "Harare");
    assert.equal(openMain?.preferredTime, "Tomorrow morning");
    assert.equal(openMain?.instructions ?? null, null);
    assert.equal(openMain?.privateInstructions ?? null, null);
    assert.equal(openMain?.contactNumber ?? null, null);
    assert.equal(Object.prototype.hasOwnProperty.call(openMain, "location"), false);
    assertHidden(openMain);
    const openTime = ((jobs.body?.jobs as Json[]) ?? []).find((job) => job.id === unsafeTime.id);
    assert.equal(openTime?.preferredTime ?? null, null);
    const openUnsafe = ((jobs.body?.jobs as Json[]) ?? []).find((job) => job.id === unsafePublic.id);
    assert.equal(openUnsafe?.description ?? null, null);
    assert.equal(openUnsafe?.publicDescription ?? null, null);
    const openLegacy = ((jobs.body?.jobs as Json[]) ?? []).find((job) => job.id === legacyOnly.id);
    assert.equal(openLegacy?.description ?? null, null);
    assert.equal(leaked(openLegacy, LEGACY_SAFE), false);
    assertHidden(jobs.body);
    check("open jobs show only a safe public summary, area, city, and a clean time");

    const detail = await call(`/v1/bigie/helpers/jobs/${main.id}`, { headers: helperBHeader });
    assert.equal((detail.body?.job as Json).disclosure, "redacted");
    assert.equal(Object.prototype.hasOwnProperty.call(detail.body?.job, "location"), false);
    assertHidden(detail.body);
    check("job detail for an unselected provider stays redacted");

    async function offer(taskId: string, header: Record<string, string>, amountCents: number) {
      const response = await call(`/v1/bigie/tasks/${taskId}/offers`, {
        method: "POST",
        headers: header,
        body: JSON.stringify({ amountCents, currency: "usd" })
      });
      assert.equal(response.status, 201);
      return String((response.body?.offer as Json).id);
    }

    const offerA = await offer(main.id, helperAHeader, 1800);
    const offerB = await offer(main.id, helperBHeader, 1900);
    const accepted = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerA, amountCents: 1800, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(accepted.status, 200);
    const acceptAudit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: offerA, action: "bigie.offer.accept" } });
    assert.equal(leaked(acceptAudit.metadata, STREET), false);
    assert.equal(leaked(acceptAudit.metadata, PRIVATE), false);
    assert.equal(leaked(acceptAudit.metadata, CONSENT_PHONE), false);
    assert.equal(leaked(acceptAudit.metadata, ACCOUNT_PHONE), false);
    assert.equal(leaked(acceptAudit.metadata, "leak-privacy@example.com"), false);

    const winner = await call(`/v1/bigie/helpers/jobs/${main.id}`, { headers: helperAHeader });
    const winnerJob = winner.body?.job as Json;
    assert.equal(winnerJob.disclosure, "fulfillment");
    assert.equal(winnerJob.status, "OFFER_ACCEPTED");
    assert.equal((winnerJob.location as Json).line, STREET);
    assert.equal((winnerJob.location as Json).lat, LAT);
    assert.equal(winnerJob.privateInstructions, PRIVATE);
    assert.equal(winnerJob.contactNumber, CONSENT_PHONE);
    assert.equal(leaked(winnerJob, LEGACY_PHONE), false);
    assert.equal(leaked(winnerJob, ACCOUNT_PHONE), false);
    assert.equal(leaked(winnerJob, UNSAFE_DESCRIPTION), false);
    const loser = await call(`/v1/bigie/helpers/jobs/${main.id}`, { headers: helperBHeader });
    assert.equal((loser.body?.job as Json).availability, "unavailable");
    assert.equal(Object.prototype.hasOwnProperty.call(loser.body?.job, "location"), false);
    assertHidden(loser.body);
    const loserOffers = await call("/v1/bigie/offers/mine", { headers: helperBHeader });
    const loserTask = ((loserOffers.body?.offers as Json[]) ?? []).find((row) => row.taskId === main.id);
    assertHidden((loserTask?.task as Json) ?? loserTask);
    check("only the selected provider sees the address, private note, and consented number");

    const started = await call(`/v1/bigie/tasks/${main.id}/start`, { method: "POST", headers: helperAHeader, body: "{}" });
    assert.equal((started.body?.task as Json).status, "IN_PROGRESS");
    assert.equal((started.body?.task as Json).contactNumber, CONSENT_PHONE);
    assert.equal(((started.body?.task as Json).location as Json).line, STREET);
    const startAudit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: main.id, action: "bigie.task.start" } });
    assert.equal(leaked(startAudit.metadata, STREET), false);
    assert.equal(leaked(startAudit.metadata, PRIVATE), false);
    assert.equal(leaked(startAudit.metadata, CONSENT_PHONE), false);
    const finished = await call(`/v1/bigie/tasks/${main.id}/finish`, { method: "POST", headers: helperAHeader, body: "{}" });
    const awaiting = finished.body?.task as Json;
    assert.equal(awaiting.status, "AWAITING_CUSTOMER_CONFIRMATION");
    assert.equal((awaiting.location as Json).line, STREET);
    assert.equal(awaiting.privateInstructions, PRIVATE);
    assert.equal(awaiting.contactNumber ?? null, null);
    assert.equal(leaked(awaiting, CONSENT_PHONE), false);
    const completed = await call(`/v1/bigie/tasks/${main.id}/confirm-completion`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.equal((completed.body?.task as Json).status, "COMPLETED");
    assert.equal(leaked(completed.body, STREET), true);
    assert.equal((completed.body?.task as Json).contactNumber, CONSENT_PHONE);
    assert.equal((completed.body?.task as Json).privateInstructions, PRIVATE);
    const after = await call(`/v1/bigie/helpers/jobs/${main.id}`, { headers: helperAHeader });
    const closed = after.body?.job as Json;
    assert.equal(closed.status, "COMPLETED");
    assert.equal(closed.disclosure, "closed");
    assert.equal(closed.description, PUBLIC);
    assert.equal(closed.area, "Avondale");
    assert.equal(closed.city, "Harare");
    assert.equal(closed.confirmedPriceCents, 1800);
    assert.equal(closed.privateInstructions ?? null, null);
    assert.equal(closed.contactNumber ?? null, null);
    assert.equal(Object.prototype.hasOwnProperty.call(closed, "location"), false);
    assert.equal(leaked(closed, STREET), false);
    assert.equal(leaked(closed, DEST), false);
    assert.equal(leaked(closed, String(LAT)), false);
    assert.equal(leaked(closed, CONSENT_PHONE), false);
    assert.equal(leaked(closed, PRIVATE), false);
    check("contact stops at finish, and completion hides the street, note, and coordinates");

    const legacyOffer = await offer(legacyOnly.id, helperAHeader, 1600);
    const legacyAccept = await call(`/v1/bigie/tasks/${legacyOnly.id}/offers/${legacyOffer}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: legacyOffer, amountCents: 1600, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(legacyAccept.status, 200);
    const legacyView = await call(`/v1/bigie/helpers/jobs/${legacyOnly.id}`, { headers: helperAHeader });
    assert.equal((legacyView.body?.job as Json).privateInstructions, LEGACY_SAFE);
    assert.equal((legacyView.body?.job as Json).contactNumber ?? null, null);
    assert.equal(leaked(legacyView.body, ACCOUNT_PHONE), false);
    const phoneOffer = await offer(legacyPhone.id, helperBHeader, 1700);
    const phoneAccept = await call(`/v1/bigie/tasks/${legacyPhone.id}/offers/${phoneOffer}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: phoneOffer, amountCents: 1700, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(phoneAccept.status, 200);
    const phoneView = await call(`/v1/bigie/helpers/jobs/${legacyPhone.id}`, { headers: helperBHeader });
    assert.equal((phoneView.body?.job as Json).privateInstructions ?? null, null);
    assert.equal((phoneView.body?.job as Json).contactNumber ?? null, null);
    assert.equal(leaked(phoneView.body, ACCOUNT_PHONE), false);
    assert.equal(leaked(phoneView.body, "+263771119900"), false);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: legacyPhone.id } })).instructions, LEGACY_PHONE);
    const otherLegacy = await call(`/v1/bigie/helpers/jobs/${legacyOnly.id}`, { headers: helperBHeader });
    assert.equal(leaked(otherLegacy.body, LEGACY_SAFE), false);
    assert.equal(Object.prototype.hasOwnProperty.call(otherLegacy.body?.job, "location"), false);
    check("old instructions stay private, and a number without consent is not returned");

    const cancelTask = await makeTask("bigie-e2-privacy-cancel", { status: "OFFER_ACCEPTED", acceptedHelperId: helperA.id, confirmedPriceCents: 2100 });
    const cancelOffer = await prisma.bigieOffer.create({
      data: { taskId: cancelTask.id, helperId: helperA.id, amountCents: 2100, currency: "usd", status: "CONFIRMED" }
    });
    await prisma.bigieTask.update({ where: { id: cancelTask.id }, data: { acceptedOfferId: cancelOffer.id } });
    const cancelled = await call(`/v1/bigie/tasks/${cancelTask.id}/cancel`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ reason: "Plans changed." })
    });
    assert.equal((cancelled.body?.task as Json).status, "CANCELLED");
    assert.equal((cancelled.body?.task as Json).location && ((cancelled.body?.task as Json).location as Json).line, STREET);
    const helperCancelled = await call("/v1/bigie/helpers/accepted", { headers: helperAHeader });
    const seen = ((helperCancelled.body?.tasks as Json[]) ?? []).find((task) => task.id === cancelTask.id);
    assert.equal(seen?.status, "CANCELLED");
    assert.equal(seen?.area, "Avondale");
    assert.equal(seen?.city, "Harare");
    assert.equal(Object.prototype.hasOwnProperty.call(seen, "location"), false);
    assert.equal(leaked(seen, STREET), false);
    assert.equal(leaked(seen, PRIVATE), false);
    assert.equal(leaked(seen, CONSENT_PHONE), false);
    assert.equal(leaked(seen, String(LAT)), false);
    const otherCancelled = await call(`/v1/bigie/helpers/jobs/${cancelTask.id}`, { headers: helperBHeader });
    assertHidden(otherCancelled.body);
    check("cancellation hides the address, note, and number from every provider");

    const draft = await prisma.bigieTask.create({
      data: { customerId: customer.id, idempotencyKey: "bigie-e2-privacy-draft", status: "DRAFT", locationCountry: "ZW" }
    });
    const sneaky = await call(`/v1/bigie/tasks/${draft.id}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ contactNumber: ACCOUNT_PHONE, description: PUBLIC, publicDescription: PUBLIC })
    });
    assert.equal(sneaky.status, 200);
    const sneakyRow = await prisma.bigieTask.findUniqueOrThrow({ where: { id: draft.id } });
    assert.equal(sneakyRow.contactNumber, null);
    assert.equal(sneakyRow.contactShareConsent, null);
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: customer.id } })).phoneNumber, ACCOUNT_PHONE);
    const consented = await call(`/v1/bigie/tasks/${draft.id}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ contactShareConsent: true, contactNumber: CONSENT_PHONE })
    });
    assert.equal(consented.status, 200);
    assert.equal((consented.body?.task as Json).contactNumber, CONSENT_PHONE);
    assert.equal((consented.body?.task as Json).contactShareConsent, true);
    assert.ok((consented.body?.task as Json).contactShareConsentAt);
    const declined = await call(`/v1/bigie/tasks/${draft.id}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ contactShareConsent: false })
    });
    assert.equal((declined.body?.task as Json).contactNumber ?? null, null);
    assert.equal((declined.body?.task as Json).contactShareConsent, false);
    const stored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: draft.id } });
    assert.equal(stored.contactNumber, null);
    assert.equal(stored.contactShareConsent, false);
    assert.ok(stored.contactShareConsentAt);
    check("a number is stored only after explicit consent and never from the account phone");

    const owner = await call(`/v1/bigie/tasks/${main.id}`, { headers: customerHeader });
    const owned = owner.body?.task as Json;
    assert.equal((owned.location as Json).line, STREET);
    assert.equal(owned.privateInstructions, PRIVATE);
    assert.equal(owned.instructions, LEGACY_PHONE);
    assert.equal(owned.contactNumber, CONSENT_PHONE);
    assert.equal(owned.description, UNSAFE_DESCRIPTION);
    check("the customer still sees their own private fields after completion");

    assert.equal(await prisma.gig.count(), gigBefore);
    assert.equal(await prisma.commerceOrder.count(), orderBefore);
    assert.equal(await prisma.payment.count(), paymentBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptBefore);
    assert.equal(await prisma.gig.count({ where: { clientId: { in: userIds } } }), 0);
    check("privacy checks do not write gigs, orders, or payments");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
    const { prisma } = await import("../src/config/prisma.js");
    const users = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } }).catch(() => []);
    const ids = users.map((user) => user.id);
    if (ids.length) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: ids } } }).catch(() => undefined);
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    if (server) await new Promise<void>((resolveClose) => server?.close(() => resolveClose()));
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
