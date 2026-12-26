/**
 * Bigie Stage A.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Creates only bigie-stage-a-* users and deletes them. No orders, payments, or resets.
 *
 * Run: npx tsx scripts/test-bigie-stage-a.ts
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
  BIGIE_CATEGORY_OPTIONS,
  BIGIE_DELIVERY_ONLY_COPY,
  BIGIE_OPENING,
  BIGIE_SUMMARY_INTRO,
  applyBigieInput,
  createBigieConversation,
  detectBigieRefusal,
  isBigieCustomerAccessAllowed,
  parseBigieAccess,
  parseBigieEnabled,
  parseBigiePublicCustomers,
  validateBigieConfirm
} from "@gigflow/shared";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];

function check(name: string, fn: () => void) {
  fn();
  passed.push(name);
  console.log(`PASS ${name}`);
}

check("flag defaults off", () => {
  assert.equal(parseBigieEnabled(undefined), false);
  assert.equal(parseBigieEnabled(""), false);
  assert.equal(parseBigieEnabled("false"), false);
  assert.equal(parseBigieEnabled("off"), false);
  assert.equal(parseBigieEnabled("true"), true);
});

check("public customers skip empty allowlist; pilot empty still denies", () => {
  assert.equal(parseBigieAccess(undefined), "pilot");
  assert.equal(parseBigieAccess("public"), "public");
  assert.equal(parseBigiePublicCustomers(undefined), false);
  assert.equal(parseBigiePublicCustomers("true"), true);
  const previous = {
    BIGIE_ACCESS: process.env.BIGIE_ACCESS,
    BIGIE_PUBLIC_CUSTOMERS: process.env.BIGIE_PUBLIC_CUSTOMERS,
    BIGIE_PILOT_USER_IDS: process.env.BIGIE_PILOT_USER_IDS
  };
  try {
    delete process.env.BIGIE_ACCESS;
    delete process.env.BIGIE_PUBLIC_CUSTOMERS;
    process.env.BIGIE_PILOT_USER_IDS = "";
    assert.equal(isBigieCustomerAccessAllowed("user-1", process.env), false);
    process.env.BIGIE_PUBLIC_CUSTOMERS = "true";
    assert.equal(isBigieCustomerAccessAllowed("user-1", process.env), true);
    process.env.BIGIE_PUBLIC_CUSTOMERS = "false";
    process.env.BIGIE_ACCESS = "public";
    assert.equal(isBigieCustomerAccessAllowed("user-1", process.env), true);
    process.env.BIGIE_ACCESS = "pilot";
    process.env.BIGIE_PILOT_USER_IDS = "user-1";
    assert.equal(isBigieCustomerAccessAllowed("user-1", process.env), true);
    assert.equal(isBigieCustomerAccessAllowed("user-2", process.env), false);
  } finally {
    if (previous.BIGIE_ACCESS) process.env.BIGIE_ACCESS = previous.BIGIE_ACCESS;
    else delete process.env.BIGIE_ACCESS;
    if (previous.BIGIE_PUBLIC_CUSTOMERS) process.env.BIGIE_PUBLIC_CUSTOMERS = previous.BIGIE_PUBLIC_CUSTOMERS;
    else delete process.env.BIGIE_PUBLIC_CUSTOMERS;
    if (previous.BIGIE_PILOT_USER_IDS) process.env.BIGIE_PILOT_USER_IDS = previous.BIGIE_PILOT_USER_IDS;
    else delete process.env.BIGIE_PILOT_USER_IDS;
  }
});

check("opening offers send and deliver only", () => {
  const conversation = createBigieConversation();
  assert.equal(conversation.entries[0]?.body, BIGIE_OPENING);
  assert.deepEqual(
    BIGIE_CATEGORY_OPTIONS.map((option) => option.label),
    ["Request a delivery"]
  );
});

check("script collects a delivery and can edit without restarting", () => {
  let state = createBigieConversation();
  const unknown = applyBigieInput(state, { text: "hello there" });
  assert.equal(unknown.accepted, false);
  assert.equal(unknown.conversation.step, "category");

  state = applyBigieInput(state, { optionKey: "PICKUP" }).conversation;
  assert.equal(state.step, "description");
  assert.equal(state.fields.category, "PICKUP");

  const banned = applyBigieInput(state, { text: "Buy bread from the supermarket please" });
  assert.equal(banned.accepted, false);
  assert.equal(banned.refusal?.code, "SHOP_PURCHASE");
  assert.equal(banned.persist, null);

  const vague = applyBigieInput(state, { text: "I'm not sure what I need done" });
  assert.equal(vague.accepted, false);
  assert.equal(vague.refusal?.code, "UNCERTAIN");

  state = applyBigieInput(state, { text: "Collect a sealed parcel from the counter for Tendai." }).conversation;
  assert.equal(state.step, "location");
  const back = applyBigieInput(state, { optionKey: "back" });
  assert.equal(back.conversation.step, "description");
  assert.equal(back.conversation.fields.description, "Collect a sealed parcel from the counter for Tendai.");

  state = applyBigieInput(state, { text: "Avondale Post Office" }).conversation;
  assert.equal(state.step, "handoff");
  state = applyBigieInput(state, { optionKey: "handoff_no" }).conversation;
  assert.equal(state.step, "time");
  state = applyBigieInput(state, { optionKey: "asap" }).conversation;
  assert.equal(state.step, "instructions");
  state = applyBigieInput(state, { optionKey: "instructions_none" }).conversation;
  assert.equal(state.step, "contact");
  const unrecognizedContact = applyBigieInput(state, { text: "just call me later please" });
  assert.equal(unrecognizedContact.accepted, false);
  assert.equal(unrecognizedContact.unrecognized, true);
  assert.equal(unrecognizedContact.persist, null);
  state = applyBigieInput(state, { optionKey: "contact_no" }).conversation;
  assert.equal(state.step, "item_category");
  assert.equal(state.fields.contactShareConsent, false);
  assert.equal(state.fields.contactNumber, null);
  state = applyBigieInput(state, { optionKey: "PACKAGE" }).conversation;
  state = applyBigieInput(state, { optionKey: "SMALL" }).conversation;
  state = applyBigieInput(state, { optionKey: "LIGHT" }).conversation;
  state = applyBigieInput(state, { optionKey: "handling_none" }).conversation;
  state = applyBigieInput(state, { optionKey: "WALKER" }).conversation;
  assert.equal(state.step, "price");
  state = applyBigieInput(state, { text: "5.00" }).conversation;
  assert.equal(state.step, "summary");
  assert.equal(state.entries.at(-1)?.body, BIGIE_SUMMARY_INTRO);

  const editing = applyBigieInput(state, { optionKey: "edit:description" });
  assert.equal(editing.conversation.step, "description");
  const revised = applyBigieInput(editing.conversation, {
    text: "Collect a sealed parcel from the counter for Chipo."
  });
  assert.equal(revised.conversation.step, "summary");
  assert.equal(revised.conversation.fields.description, "Collect a sealed parcel from the counter for Chipo.");

  const restarted = applyBigieInput(revised.conversation, { optionKey: "cancel" });
  assert.equal(restarted.conversation.step, "category");
  assert.equal(restarted.conversation.entries[0]?.body, BIGIE_OPENING);
  assert.equal(restarted.conversation.fields.category, null);
});

check("unsupported categories are refused and pickup destination still works", () => {
  for (const optionKey of ["ERRAND", "TASK", "OTHER", "QUEUE", "WALKING_ERRAND", "SMALL_TASK"]) {
    const refused = applyBigieInput(createBigieConversation(), { optionKey });
    assert.equal(refused.accepted, false, optionKey);
    assert.equal(refused.unrecognized, false, optionKey);
    assert.equal(refused.conversation.step, "category", optionKey);
    assert.equal(refused.conversation.fields.category, null, optionKey);
    assert.equal(refused.conversation.entries.at(-1)?.body, BIGIE_DELIVERY_ONLY_COPY, optionKey);
  }

  let pickup = applyBigieInput(createBigieConversation(), { optionKey: "PICKUP" }).conversation;
  pickup = applyBigieInput(pickup, { text: "Collect a sealed parcel from the counter." }).conversation;
  pickup = applyBigieInput(pickup, { text: "Avondale Post Office" }).conversation;
  assert.equal(pickup.step, "handoff");
  assert.equal(applyBigieInput(pickup, { optionKey: "handoff_no" }).conversation.step, "time");
  assert.equal(applyBigieInput(pickup, { optionKey: "handoff_yes" }).conversation.step, "destination");
});

check("prohibited and uncertain text is not approved", () => {
  const samples = [
    ["Collect EcoCash from Sam and bring it here", "CASH"],
    ["Please bring cash to the gate", "CASH"],
    ["Pick up my prescription from the pharmacy", "MEDICINE"],
    ["Collect the packet from the chemist", "MEDICINE"],
    ["Carry my passport to the office", "DOCUMENTS"],
    ["Babysit my toddler this afternoon", "CHILDCARE"],
    ["Go inside the house and water the plants", "ENTER_HOME"],
    ["Move the fridge to the garage", "HEAVY_MOVING"],
    ["Drive me to town this afternoon", "VEHICLE"],
    ["Buy bread from the supermarket please", "SHOP_PURCHASE"],
    ["Bring me a gun tonight please", "ILLEGAL"],
    ["I'm not sure what I need done", "UNCERTAIN"]
  ] as const;
  for (const [text, code] of samples) {
    assert.equal(detectBigieRefusal(text)?.code, code, text);
    const verdict = validateBigieConfirm({
      category: "ERRAND",
      description: text,
      preferredTime: "As soon as possible",
      instructions: "",
      location: { label: "Avondale Post Office", country: "ZW" }
    });
    assert.equal(verdict.ok, false, text);
    if (!verdict.ok) assert.equal(verdict.code, "BIGIE_NOT_ALLOWED");
  }
  assert.equal(detectBigieRefusal("Collect a sealed parcel from the counter for Tendai."), null);
});

check("stage A source stays isolated", () => {
  const service = readFileSync(resolve(here, "../src/modules/bigie/bigie.service.ts"), "utf8");
  const routes = readFileSync(resolve(here, "../src/modules/bigie/bigie.routes.ts"), "utf8");
  const schema = readFileSync(resolve(here, "../prisma/schema.prisma"), "utf8");
  const confirmStart = service.indexOf("export async function confirmBigieTask");
  const confirmEnd = service.indexOf("export async function listOwnBigieTasks");
  const confirmFn = service.slice(confirmStart, confirmEnd);
  assert.ok(confirmFn.includes("$transaction"));
  assert.ok(confirmFn.includes('"OPEN_FOR_OFFERS"'));
  for (const later of ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION", "COMPLETED", "CANCELLED"]) {
    assert.equal(confirmFn.includes(later), false, later);
  }
  for (const banned of ["prisma.gig", "commerceOrder", "commercePayment", "whatsApp", "WhatsApp", "WorkerProfile", "HelperProfile"]) {
    assert.equal(service.includes(banned), false, banned);
  }
  assert.ok(routes.includes('"/drafts"'));
  assert.ok(routes.includes('"/tasks/:id/confirm"'));
  assert.equal(routes.includes("WORKER"), false);
  const model = schema.slice(schema.indexOf("model BigieTask {"), schema.indexOf("model BigieTranscriptEntry"));
  assert.equal(/\bGig\b|WhatsApp/i.test(model), false);
  assert.equal(/(^|\s)Payment\??(\s|$)/m.test(model), false);
  assert.equal(model.includes("confirmedPriceCents"), true);
  assert.equal(model.includes("commerceOrderId"), true);
  const bigieTaskModel = schema.slice(schema.indexOf("model BigieTask {"), schema.indexOf("model BigieTranscriptEntry"));
  assert.equal(bigieTaskModel.includes("HelperProfile"), false);
  const offerModel = schema.slice(schema.indexOf("model BigieOffer {"), schema.indexOf("enum HelperStatus"));
  assert.ok(offerModel.includes("amountCents"));
  assert.equal(/Gig\b|Payment|CommerceOrder|WhatsApp|platformFee|GigInterest/i.test(offerModel), false);
});

type Json = Record<string, unknown>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");

  let server: Server | undefined;
  const emails = [
    "bigie-stage-a-client-a@example.com",
    "bigie-stage-a-client-b@example.com",
    "bigie-stage-a-worker@example.com",
    "bigie-stage-a-helper@example.com"
  ];
  try {
  const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
    SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
  `;
  assert.ok(
    migrations.some((row) => row.migration_name === "20261122120000_bigie_stage_a"),
    "migration 20261122120000_bigie_stage_a is not applied"
  );

  const app = express();
  app.use(express.json());
  app.use("/v1/bigie", bigieRouter);
  app.use((error: unknown, _req: unknown, res: { status: (code: number) => { json: (body: unknown) => void } }, _next: unknown) => {
    const mapped = mapErrorToResponse(error);
    res.status(mapped.status).json(mapped.body);
  });
  server = createServer(app);
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (server.address() as AddressInfo).port;
  const base = `http://127.0.0.1:${port}`;

  async function call(path: string, init?: RequestInit) {
    const response = await fetch(`${base}${path}`, init);
    const text = await response.text();
    let body: Json | null = null;
    if (text) body = JSON.parse(text) as Json;
    return { status: response.status, body };
  }

  function authHeader(userId: string, role: "CLIENT" | "WORKER") {
    const token = jwt.sign(
      { sub: userId, roles: [role], accountStatus: "ACTIVE", defaultRole: role },
      env.JWT_SECRET,
      { expiresIn: "1h" }
    );
    return { authorization: `Bearer ${token}`, "content-type": "application/json" };
  }

  const place = { label: "Avondale Post Office", city: "Harare", country: "ZW", lat: -17.804, lng: 31.036 };
  const allowed = {
    category: "PICKUP",
    handoff: false,
    description: "Collect a sealed parcel from the counter for Tendai.",
    instructions: "Ask for Tendai at the gate.",
    preferredTime: "As soon as possible",
    location: place,
    destination: null,
    itemCategory: "PACKAGE",
    parcelSize: "SMALL",
    sizeDeclared: true,
    weightBand: "LIGHT",
    handlingNotes: "",
    preferredMethod: "WALKER",
    recommendTransport: false,
    customerOfferCents: 500
  };

  try {
    delete process.env.BIGIE_ENABLED;
    const disabled = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "bigie-stage-a-disabled1" })
    });
    assert.equal(disabled.status, 404);
    assert.equal(disabled.body?.code, "FEATURE_DISABLED");
    passed.push("flag off returns 404");
    console.log("PASS flag off returns 404");

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });
    const clientA = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Bigie Stage A", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const clientB = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Bigie Stage B", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const worker = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Bigie Stage Worker", roles: ["WORKER"], defaultRole: "WORKER", accountStatus: "APPROVED" }
    });
    const helper = await prisma.user.create({
      data: {
        email: emails[3]!,
        fullName: "Bigie Stage Helper",
        roles: ["WORKER"],
        defaultRole: "WORKER",
        accountStatus: "ACTIVE",
        passwordHash: "test",
        helperProfile: { create: { status: "APPROVED" } },
        workerProfile: {
          create: {
            bio: "stage a cover",
            availabilityStatus: "AVAILABLE",
            currentLatitude: place.lat,
            currentLongitude: place.lng,
            locationUpdatedAt: new Date()
          }
        }
      }
    });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helper.id } });
    await prisma.bigieTransportProfile.create({
      data: { helperProfileId: helperProfile.id, userId: helper.id, method: "WALKER", status: "APPROVED" }
    });
    process.env.BIGIE_PILOT_USER_IDS = [clientA.id, clientB.id].join(",");
    const headerA = authHeader(clientA.id, "CLIENT");
    const headerB = authHeader(clientB.id, "CLIENT");

    const guest = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ idempotencyKey: "bigie-stage-a-guest-001" })
    });
    assert.equal(guest.status, 401);
    assert.equal(guest.body?.error, "AUTH_REQUIRED");
    const workerCall = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: authHeader(worker.id, "WORKER"),
      body: JSON.stringify({ idempotencyKey: "bigie-stage-a-worker01" })
    });
    assert.equal(workerCall.status, 201);
    passed.push("guest rejected and a worker can open a customer draft");
    console.log("PASS guest rejected and a worker can open a customer draft");

    const created = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ idempotencyKey: "bigie-stage-a-same-key" })
    });
    assert.equal(created.status, 201);
    const task = created.body?.task as Json;
    const taskId = String(task.id);
    assert.equal(task.status, "DRAFT");
    const replay = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: headerA,
      body: JSON.stringify({ idempotencyKey: "bigie-stage-a-same-key" })
    });
    assert.equal((replay.body?.task as Json).id, taskId);
    const otherCustomer = await call("/v1/bigie/drafts", {
      method: "POST",
      headers: headerB,
      body: JSON.stringify({ idempotencyKey: "bigie-stage-a-same-key" })
    });
    assert.notEqual((otherCustomer.body?.task as Json).id, taskId);
    passed.push("idempotency key is unique per customer");
    console.log("PASS idempotency key is unique per customer");

    for (const text of [
      "Collect EcoCash from Sam and bring it here",
      "Pick up my prescription from the pharmacy",
      "Carry my passport to the office",
      "Babysit my toddler this afternoon",
      "Go inside the house and water the plants",
      "Move the fridge to the garage",
      "Drive me to town this afternoon",
      "Buy bread from the supermarket please",
      "Bring me a gun tonight please",
      "I'm not sure what I need done"
    ]) {
      const refused = await call(`/v1/bigie/tasks/${taskId}`, {
        method: "PATCH",
        headers: headerA,
        body: JSON.stringify({ description: text })
      });
      assert.equal(refused.status, 400, text);
      assert.equal(refused.body?.code, "BIGIE_NOT_ALLOWED", text);
    }
    const stillDraft = await prisma.bigieTask.findUniqueOrThrow({ where: { id: taskId } });
    assert.equal(stillDraft.status, "DRAFT");
    assert.equal(stillDraft.description, null);
    passed.push("prohibited text never opens");
    console.log("PASS prohibited text never opens");

    const early = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: headerA, body: "{}" });
    assert.equal(early.status, 400);
    assert.equal(early.body?.code, "BIGIE_INCOMPLETE");
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: taskId } })).status, "DRAFT");
    passed.push("no OPEN_FOR_OFFERS before a complete confirm");
    console.log("PASS no OPEN_FOR_OFFERS before a complete confirm");

    const patched = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: headerA,
      body: JSON.stringify(allowed)
    });
    assert.equal(patched.status, 200);
    const draft = patched.body?.task as Json;
    assert.equal(draft.status, "DRAFT");
    assert.equal(draft.listing, "draft");

    const hidden = await call(`/v1/bigie/tasks/${taskId}`, { headers: headerB });
    assert.equal(hidden.status, 404);
    const hiddenPatch = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: headerB,
      body: JSON.stringify({ instructions: "Not yours" })
    });
    assert.equal(hiddenPatch.status, 404);
    const listB = await call("/v1/bigie/tasks", { headers: headerB });
    const ids = ((listB.body?.tasks as Json[]) ?? []).map((row) => row.id);
    assert.equal(ids.includes(taskId), false);
    passed.push("customers read only their own tasks");
    console.log("PASS customers read only their own tasks");

    const incompleteId = String((otherCustomer.body?.task as Json).id);
    const incomplete = await call(`/v1/bigie/tasks/${incompleteId}/confirm`, { method: "POST", headers: headerB, body: "{}" });
    assert.equal(incomplete.status, 400);
    assert.equal(incomplete.body?.code, "BIGIE_INCOMPLETE");
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: incompleteId } })).status, "DRAFT");

    const planted = await prisma.bigieTask.create({
      data: {
        customerId: clientA.id,
        idempotencyKey: "bigie-stage-a-planted-ban",
        status: "DRAFT",
        category: "ERRAND",
        description: "Collect EcoCash from Sam and bring it here",
        preferredTime: "As soon as possible",
        instructions: "",
        locationLabel: "Avondale Post Office",
        locationCountry: "ZW"
      }
    });
    const plantedConfirm = await call(`/v1/bigie/tasks/${planted.id}/confirm`, { method: "POST", headers: headerA, body: "{}" });
    assert.equal(plantedConfirm.status, 400);
    assert.equal(plantedConfirm.body?.code, "BIGIE_NOT_ALLOWED");
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: planted.id } })).status, "DRAFT");
    passed.push("stored prohibited text cannot be confirmed");
    console.log("PASS stored prohibited text cannot be confirmed");

    const marker = new Date();
    const gigBefore = await prisma.gig.count();
    const orderBefore = await prisma.commerceOrder.count();
    const paymentBefore = await prisma.payment.count();
    const attemptBefore = await prisma.commercePaymentAttempt.count();

    const opened = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: headerA, body: "{}" });
    assert.equal(opened.status, 200);
    const openTask = opened.body?.task as Json;
    assert.equal(openTask.status, "OPEN_FOR_OFFERS");
    assert.equal(openTask.listing, "open");
    const again = await call(`/v1/bigie/tasks/${taskId}/confirm`, { method: "POST", headers: headerA, body: "{}" });
    assert.equal((again.body?.task as Json).id, taskId);
    assert.equal((again.body?.task as Json).status, "OPEN_FOR_OFFERS");
    assert.equal((again.body?.task as Json).confirmedAt, openTask.confirmedAt);
    assert.equal(await prisma.bigieTask.count({ where: { id: taskId, status: "OPEN_FOR_OFFERS" } }), 1);
    const locked = await call(`/v1/bigie/tasks/${taskId}`, {
      method: "PATCH",
      headers: headerA,
      body: JSON.stringify({ instructions: "Too late" })
    });
    assert.equal(locked.status, 409);

    assert.equal(await prisma.gig.count(), gigBefore);
    assert.equal(await prisma.commerceOrder.count(), orderBefore);
    assert.equal(await prisma.payment.count(), paymentBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptBefore);
    assert.equal(await prisma.gig.count({ where: { createdAt: { gte: marker } } }), 0);
    assert.equal(await prisma.commerceOrder.count({ where: { createdAt: { gte: marker } } }), 0);
    assert.equal(await prisma.payment.count({ where: { createdAt: { gte: marker } } }), 0);
    assert.equal(await prisma.commercePaymentAttempt.count({ where: { createdAt: { gte: marker } } }), 0);
    passed.push("confirm is idempotent and creates no gig, order, or payment");
    console.log("PASS confirm is idempotent and creates no gig, order, or payment");

    const mine = await call("/v1/bigie/tasks", { headers: headerA });
    const mineIds = ((mine.body?.tasks as Json[]) ?? []).map((row) => row.id);
    assert.ok(mineIds.includes(taskId));
    assert.equal(mineIds.includes(String((otherCustomer.body?.task as Json).id)), false);

    delete process.env.BIGIE_ENABLED;
    const disabledAgain = await call("/v1/bigie/tasks", { headers: headerA });
    assert.equal(disabledAgain.status, 404);
    assert.equal(disabledAgain.body?.code, "FEATURE_DISABLED");
    passed.push("flag off hides an authenticated read");
    console.log("PASS flag off hides an authenticated read");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
    await prisma.user.deleteMany({ where: { email: { in: emails } } }).catch(() => undefined);
    if (server) await new Promise<void>((resolveClose) => server?.close(() => resolveClose()));
  }
  } finally {
    const { closeLocalTestResources } = await import("./local-regression-guard.js");
    await closeLocalTestResources();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.stack ?? error.message : error);
  process.exit(1);
});
