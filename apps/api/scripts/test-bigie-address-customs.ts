/**
 * Zimbabwean addresses without coordinates, and manual customs assistance.
 * Run: npx tsx scripts/test-bigie-address-customs.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";
import { samplePdf } from "./sample-pdf.js";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
config({ path: resolve(dirname(fileURLToPath(import.meta.url)), "../.env"), override: false });
process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
process.env.BIGIE_STAFF_STRIPE_TEST = "";
process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION = "test";
process.env.BIGIE_RATE_TASK_CONFIRM = "100";
process.env.BIGIE_RATE_CUSTOMS_UPLOAD = "200";
process.env.CLAMD_HOST = "";
assertLocalRegressionDatabase();

const passed: string[] = [];
const check = (name: string) => {
  passed.push(name);
  console.log(`PASS ${name}`);
};
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;
type Headers = Record<string, string>;

async function main() {
  const express = (await import("express")).default;
  const jwt = (await import("jsonwebtoken")).default;
  const shared = await import("@gigflow/shared");
  const { prisma } = await import("../src/config/prisma.js");
  const { env } = await import("../src/config/env.js");
  const { mapErrorToResponse } = await import("../src/lib/errors.js");
  const { bigieRouter } = await import("../src/modules/bigie/bigie.routes.js");
  const { customsAdminRouter } = await import("../src/modules/bigie/customs.routes.js");
  const { locationRouter } = await import("../src/modules/location/location.routes.js");
  const { resolveFlexibleAddress } = await import("../src/modules/location/flexible-address.js");
  const { classifyServiceability } = await import("../src/modules/bigie/serviceability.js");
  const { issueBigiePins } = await import("../src/modules/bigie/bigie-pins.js");
  const retention = await import("../src/modules/bigie/customs-retention.js");
  const { deleteAuthenticatedAccount } = await import("../src/modules/auth/auth.service.js");
  const { createInternationalCheckout } = await import("../src/modules/bigie/international-checkout.service.js");
  const { releaseAwaitingInternationalTask } = await import("../src/modules/bigie/bigie.service.js");
  const { assignVerifiedProvider } = await import("../src/modules/bigie/delivery-ops.service.js");
  const { openBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
  const { processOutboxEvent } = await import("../src/modules/notifications/outbox.service.js");
  const kept: string[] = [];

  const stamp = Date.now();
  const userIds: string[] = [];
  let server: Server | undefined;
  let seq = 0;
  const key = () => `t-${stamp}-${++seq}`;
  const png = () => ({
    file: Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), randomBytes(24)]).toString("base64"),
    claimedType: "image/png"
  });
  const pdf = (pages = 1) => ({ file: `data:application/pdf;base64,${samplePdf(`Customs ${key()}`, pages).toString("base64")}`, claimedType: "application/pdf" });

  try {
    const app = express();
    app.use(express.json({ limit: "10mb" }));
    app.use("/v1/bigie", bigieRouter);
    app.use("/v1/admin/bigie/customs", customsAdminRouter);
    app.use("/v1/location", locationRouter);
    app.use((error: unknown, _req: unknown, res: Json, _next: unknown) => {
      const mapped = mapErrorToResponse(error);
      if (mapped.status >= 500) console.error(error);
      res.status(mapped.status).json(mapped.body);
    });
    server = createServer(app);
    await new Promise<void>((done) => server!.listen(0, "127.0.0.1", () => done()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;

    async function call(headers: Headers, path: string, body?: unknown, method = body === undefined ? "GET" : "POST") {
      const response = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await response.text();
      let parsed: Json = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* binary */
      }
      return { status: response.status, body: parsed, headers: response.headers };
    }
    async function ok(headers: Headers, path: string, body?: unknown, method?: string): Promise<Json> {
      const result = await call(headers, path, body, method);
      assert.ok(result.status < 300, `${path} -> ${result.status} ${JSON.stringify(result.body)}`);
      return result.body;
    }
    async function fails(status: number, headers: Headers, path: string, body?: unknown, code?: string) {
      const result = await call(headers, path, body);
      assert.equal(result.status, status, `${path} -> ${result.status} ${JSON.stringify(result.body)}`);
      if (code) assert.equal(result.body.code, code);
    }
    async function person(name: string, role: "CLIENT" | "ADMIN" = "CLIENT", helper = false) {
      const user = await prisma.user.create({
        data: { email: `customs-${name}-${stamp}@example.com`, fullName: `Test ${name}`, roles: [role], defaultRole: role, accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW", city: "Mvuma" }
      });
      userIds.push(user.id);
      process.env.BIGIE_PILOT_USER_IDS = userIds.join(",");
      if (helper) {
        const profile = await prisma.helperProfile.create({ data: { userId: user.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") } });
        await prisma.workerProfile.create({ data: { userId: user.id, bio: "test", availabilityStatus: "AVAILABLE", currentLatitude: -19.28, currentLongitude: 30.53, locationUpdatedAt: new Date() } });
        for (const method of ["WALKER", "BUS"] as const) {
          await prisma.bigieTransportProfile.create({ data: { helperProfileId: profile.id, userId: user.id, method, status: "APPROVED" } });
        }
      }
      const token = jwt.sign({ sub: user.id, roles: [role], accountStatus: "ACTIVE", defaultRole: role }, env.JWT_SECRET, { expiresIn: "1h" });
      return { id: user.id, h: { authorization: `Bearer ${token}`, "content-type": "application/json" } as Headers };
    }
    const customer = await person("customer");
    const stranger = await person("stranger");
    const bigie = await person("bigie", "CLIENT", true);
    const otherBigie = await person("other", "CLIENT", true);
    const admin = await person("admin", "ADMIN");

    const zw = (city: string, extra: object = {}) => ({ city, country: "ZW", ...extra });
    async function draft(location: object, destination: object, extra: object = {}, who = customer) {
      const id: string = (await ok(who.h, "/bigie/drafts", { idempotencyKey: key() })).task.id;
      await ok(who.h, `/bigie/tasks/${id}`, {
        category: "PICKUP",
        handoff: true,
        requestKind: "PRODUCT_COLLECTION",
        description: "2 x cotton shirts",
        publicDescription: "2 x cotton shirts",
        preferredTime: "As soon as possible",
        recommendTransport: true,
        sizeDeclared: true,
        parcelSize: "SMALL",
        weightBand: "LIGHT",
        itemCategory: "PACKAGE",
        customerOfferCents: 2500,
        location,
        destination,
        ...extra
      }, "PATCH");
      return id;
    }
    const submit = async (from: object, to: object, extra: object = {}) => ok(customer.h, `/bigie/tasks/${await draft(from, to, extra)}/confirm`, {});
    const stored = (id: string) => prisma.bigieTask.findUniqueOrThrow({ where: { id } });

    // ---------- addresses ----------
    const local = await submit(zw("Mvuma"), zw("mvuma, Zimbabwe"));
    let row = await stored(local.task.id);
    assert.equal(row.status, "OPEN_FOR_OFFERS");
    assert.equal(row.serviceability, "MANUAL");
    assert.equal(row.deliveryReach, "LOCAL");
    assert.equal(row.locationLabel, "Mvuma");
    assert.deepEqual([row.locationLat, row.locationLng, row.destinationLat, row.destinationLng], [null, null, null, null]);
    check("a Zimbabwean address with only country and city is accepted and no coordinates are invented");

    const mixed = await submit(zw("Mvuma", { label: "Opposite the pharmacy", lat: -19.28, lng: 30.53 }), zw("Mvuma", { line: "Near the bottle store and kombi rank" }));
    row = await stored(mixed.task.id);
    assert.equal(row.serviceability, "MANUAL");
    assert.equal(row.destinationLat, null);
    assert.equal(classifyServiceability({ label: "A place", city: "Paris", country: "FR", lat: 1, lng: 1 }, { label: "B place", city: "Lyon", country: "FR" }), "INCOMPLETE");
    check("one missing coordinate pair uses manual confirmation, and landmark names are not treated as goods");

    const legacy = await submit({ label: "Near the clinic, Chivhu", country: "ZW" }, { label: "Chivhu", country: "ZW", lat: 0, lng: 0 });
    row = await stored(legacy.task.id);
    assert.equal(row.locationCity, "Chivhu");
    assert.equal(row.destinationLat, null);
    check("older apps that omit the city still work, and placeholder coordinates are dropped");

    const intercity = await submit(zw("Mvuma"), zw("Nkayi Growth Point"), { timingMode: "SCHEDULED", scheduledStart: new Date(Date.now() + 27 * 3600_000).toISOString(), scheduledEnd: new Date(Date.now() + 28 * 3600_000).toISOString() });
    assert.equal((await stored(intercity.task.id)).deliveryReach, "CITY_TO_CITY");
    check("city-to-city requests accept manually entered towns");

    const harare = zw("Harare", { lat: -17.8292, lng: 31.0522 });
    const gweru = zw("Gweru", { lat: -19.45, lng: 29.8167 });
    for (const [from, to] of [[harare, gweru], [zw("Harare"), zw("Gweru")]]) {
      row = await stored((await submit(from!, to!)).task.id);
      assert.deepEqual([row.status, row.deliveryScope, row.deliveryReach], ["OPEN_FOR_OFFERS", "LOCAL", "CITY_TO_CITY"]);
    }
    check("Harare to Gweru deliveries are accepted with and without coordinates");
    row = await stored((await submit(zw("Mupandawana", { line: "Homestead behind the dip tank" }), harare)).task.id);
    assert.deepEqual([row.status, row.serviceability, row.locationCity, row.locationLat, row.deliveryReach], ["OPEN_FOR_OFFERS", "MANUAL", "Mupandawana", null, "CITY_TO_CITY"]);
    check("village-to-city deliveries are accepted without coordinates");

    await openBuyAndDeliverIntakeForIsolatedTest(admin.id);
    const buy = await submit(zw("Mvuma", { label: "Mvuma shops" }), zw("Mvuma"), { requestKind: "BUY_AND_DELIVER" });
    await ok(customer.h, "/bigie/purchases", { taskId: buy.task.id, productDescription: "2 x cotton shirts", quantity: 2, shopName: null, referenceNote: null, estimatedProductAmountMinor: 3000, currency: "USD" });
    row = await stored(buy.task.id);
    assert.deepEqual([row.requestKind, row.serviceability, row.locationLat, row.destinationLat], ["BUY_AND_DELIVER", "MANUAL", null, null]);
    assert.equal(await prisma.bigiePurchase.count({ where: { taskId: buy.task.id } }), 1);
    delete process.env.BIGIE_BUY_AND_DELIVER_INTAKE;
    check("Buy & Deliver works without coordinates");

    const failed = await resolveFlexibleAddress("Behind the school, Dotito", async () => {
      throw new Error("provider down");
    });
    assert.deepEqual([failed.accepted, failed.matched, failed.city, failed.latitude], [true, false, "Dotito", null]);
    const centre = await resolveFlexibleAddress("Gokwe", async () => ({ formattedAddress: "Gokwe, Zimbabwe", place: "", city: "Gokwe", latitude: -18.2, longitude: 28.9, precision: "city" }));
    assert.deepEqual([centre.matched, centre.latitude], [true, null]);
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: Json, init?: RequestInit) => {
      if (String(input).startsWith(base)) return realFetch(input, init);
      throw new Error("provider down");
    }) as typeof fetch;
    try {
      const looked = await ok(customer.h, "/location/flexible", { query: "Muzarabani" });
      assert.deepEqual([looked.address.accepted, looked.address.city, looked.address.latitude], [true, "Muzarabani", null]);
    } finally {
      globalThis.fetch = realFetch;
    }
    check("failed geocoding never rejects a typed address, and city centres are not used as exact points");

    const savedAddress = shared.acceptFlexibleAddress({ text: "", city: "Dotito", country: "ZW" });
    assert.ok(savedAddress.ok && savedAddress.address.city === "Dotito" && savedAddress.address.latitude == null);
    assert.equal(shared.searchCountriesZimbabweFirst("")[0]?.code, "ZW");
    check("saved addresses need only a city, and Zimbabwe leads the country list");

    const plain = await submit(zw("Mvuma"), zw("Mvuma"), { requestKind: null });
    const board = await ok(bigie.h, "/bigie/helpers/jobs?limit=50");
    assert.ok(board.jobs.some((job: Json) => job.id === plain.task.id), "city-matched job is listed");
    check("requests without coordinates match Bigies by city");

    const departure = new Date(Date.now() + 26 * 3600_000).toISOString();
    const arrival = new Date(Date.now() + 36 * 3600_000).toISOString();
    const trip = await ok(bigie.h, "/bigie/trips", {
      originCountryCode: "ZW", originCity: "Mvuma", destinationCountryCode: "ZW", destinationCity: "Nkayi Growth Point",
      originTimezone: "Africa/Harare", destinationTimezone: "Africa/Harare", departureAt: departure, arrivalAt: arrival,
      transportMethod: "BUS", weightCapacityGrams: 5000, parcelCapacity: 2, maxParcelSize: "LARGE", acceptedCategories: ["PACKAGE"],
      pricingModel: "PER_PARCEL", askingPriceCents: 900, currency: "USD",
      stops: [{ countryCode: "ZW", city: "Mvuma", departAt: departure }, { countryCode: "ZW", city: "Nkayi Growth Point", arriveAt: arrival }]
    });
    await ok(bigie.h, `/bigie/trips/${trip.trip.id}/publish`, {});
    const along = await ok(bigie.h, `/bigie/helpers/jobs?tripId=${trip.trip.id}`);
    assert.ok(along.jobs.some((job: Json) => job.id === intercity.task.id), JSON.stringify(along));
    check("trips publish without coordinates and match requests along the route");

    const lonely = await submit(zw("Binga", { lat: -17.62, lng: 27.34 }), zw("Binga", { lat: -17.63, lng: 27.35 }));
    assert.equal(lonely.task.status, "OPEN_FOR_OFFERS");
    assert.equal(lonely.secrets, null);
    assert.ok(await prisma.bigieDeliveryOpsCase.findFirst({ where: { taskId: lonely.task.id } }));
    check("a request with no available Bigie is kept for DUTS operations");

    // ---------- local lifecycle ----------
    const localId = local.task.id;
    const offer = (await ok(bigie.h, `/bigie/tasks/${localId}/offers`, { amountCents: 2500, currency: "usd", transportMethod: "WALKER", kind: "MATCH", coverageConfirmed: true, arrangementsAccepted: true })).offer;
    await ok(customer.h, `/bigie/tasks/${localId}/offers/${offer.id}/accept`, { offerId: offer.id, amountCents: 2500, currency: "usd", expectedRevision: 1, transportMethod: "WALKER", arrangementsAccepted: true });
    const meet = `/bigie/customs/tasks/${localId}/location`;
    await fails(404, stranger.h, meet, {});
    await ok(customer.h, meet, { pickup: "Blue gate opposite the clinic" });
    let agreed = await ok(bigie.h, meet, {});
    assert.ok(agreed.locationConfirmation.customerConfirmedAt && agreed.locationConfirmation.helperConfirmedAt);
    agreed = await ok(bigie.h, meet, { delivery: "Main bus terminus" });
    assert.equal(agreed.locationConfirmation.customerConfirmedAt, null);
    assert.equal((await stored(localId)).confirmedPriceCents, 2500);
    check("customer and Bigie confirm meeting places before collection");

    await fails(409, bigie.h, `/bigie/customs/tasks/${localId}`, { idempotencyKey: key(), kind: "FUNDS_NEEDED", amountMinor: 1000, currency: "USD" }, "CUSTOMS_NOT_INTERNATIONAL");
    await ok(bigie.h, `/bigie/tasks/${localId}/pickup-pin`, { pin: local.secrets.pickupPin });
    await fails(409, customer.h, meet, {});
    await ok(bigie.h, `/bigie/tasks/${localId}/delivery-pin`, { pin: local.secrets.deliveryPin });
    await ok(customer.h, `/bigie/tasks/${localId}/confirm-completion`, {});
    await ok(customer.h, `/bigie/tasks/${localId}/cash`);
    check("the local delivery, PIN and cash workflow still completes");

    // ---------- international intake ----------
    const london = { label: "London", city: "London", country: "GB" };
    const declaration = { declaredValueCents: 8000, declaredCurrency: "GBP", declaredItemQuantity: 2, approxWeightGrams: 2500, crossBorderAcknowledged: true };
    const incomplete = await draft(london, zw("Mvuma"), { ...declaration, approxWeightGrams: null });
    await fails(400, customer.h, `/bigie/tasks/${incomplete}/confirm`, {}, "DECLARATION_INCOMPLETE");
    await ok(customer.h, `/bigie/tasks/${incomplete}`, { approxWeightGrams: 2500 }, "PATCH");
    const pkg = `/bigie/customs/tasks/${incomplete}/package`;
    const photo = (await ok(customer.h, pkg, { kind: "PACKAGE_PHOTO", ...png() })).document;
    await fails(422, customer.h, pkg, { kind: "PACKAGE_PHOTO", ...pdf() });
    await fails(404, stranger.h, pkg, { kind: "PACKAGE_PHOTO", ...png() });
    await fails(404, stranger.h, `/bigie/customs/documents/${photo.id}`);
    const inbound = await ok(customer.h, `/bigie/tasks/${incomplete}/confirm`, {});
    assert.equal(inbound.task.customsDeclaration.currency, "GBP");
    assert.equal(inbound.task.customsDeclaration.quantity, 2);
    const outbound = await submit(zw("Chiredzi"), { label: "Gaborone", city: "Gaborone", country: "BW" }, declaration);
    assert.equal(outbound.task.deliveryScope, "INTERNATIONAL");
    const joburg = { label: "Johannesburg", city: "Johannesburg", country: "ZA" };
    for (const [from, to] of [[joburg, zw("Harare")], [london, zw("Harare")], [zw("Harare"), london]]) {
      const sent = await submit(from!, to!, declaration);
      assert.equal(sent.task.deliveryScope, "INTERNATIONAL");
      assert.equal(sent.task.customsDeclaration.confirmed, true);
    }
    check("Johannesburg to Harare, London to Harare and Harare to London requests are accepted");
    const foreign = await draft(london, { label: "Thimphu", city: "Thimphu", country: "BT" }, declaration);
    assert.ok((await call(customer.h, `/bigie/tasks/${foreign}/confirm`, {})).status >= 400);
    check("international requests to and from Zimbabwe carry a declaration, and other corridors stay closed");

    // ---------- older apps ----------
    const olderApp = { declaredValueCents: 8000, crossBorderAcknowledged: true };
    const savedEarlier = (await submit(london, zw("Harare"), olderApp)).task.id as string;
    await prisma.bigieTask.update({ where: { id: savedEarlier }, data: { awaitingAvailability: true } });
    process.env.STRIPE_SECRET_KEY = "sk_test_123456789012345678901234";
    process.env.STRIPE_PUBLISHABLE_KEY = "pk_test_123456789012345678901234";
    process.env.STRIPE_PAYMENT_SHEET = "";
    process.env.BIGIE_INTERNATIONAL_CHECKOUT = "enabled";
    try {
      const required = (error: Json) => error?.code === "CUSTOMS_DECLARATION_REQUIRED";
      await fails(409, customer.h, `/bigie/tasks/${await draft(london, zw("Harare"), olderApp)}/confirm`, {}, "CUSTOMS_DECLARATION_REQUIRED");
      await fails(409, customer.h, `/bigie/tasks/${await draft(london, zw("Harare"), { ...declaration, declaredCurrency: null })}/confirm`, {}, "CUSTOMS_DECLARATION_REQUIRED");
      assert.equal(await releaseAwaitingInternationalTask(savedEarlier), false);
      await assert.rejects(assignVerifiedProvider(admin.id, savedEarlier, bigie.id), required);
      await assert.rejects(createInternationalCheckout(customer.id, savedEarlier, "DELIVERY_FEE", {} as Json), required);
      assert.equal((await submit(london, zw("Harare"), declaration)).task.deliveryScope, "INTERNATIONAL");
      const olderLocal = await submit({ label: "Avondale shops", city: "Harare", country: "ZW", lat: -17.8, lng: 31.04 }, { label: "Borrowdale", city: "Harare", country: "ZW", lat: -17.75, lng: 31.09 });
      assert.equal(olderLocal.task.status, "OPEN_FOR_OFFERS");
    } finally {
      process.env.BIGIE_INTERNATIONAL_CHECKOUT = "";
    }
    check("once paid international checkout is on, older apps cannot skip the declaration and local deliveries still work");

    // ---------- customs ----------
    async function activeDelivery(who = customer) {
      const id = (await ok(who.h, `/bigie/tasks/${await draft(london, zw("Mvuma"), declaration, who)}/confirm`, {})).task.id as string;
      const pins = issueBigiePins(id);
      await prisma.bigieTask.update({
        where: { id },
        data: { status: "IN_PROGRESS", awaitingAvailability: false, acceptedHelperId: bigie.id, confirmedPriceCents: 2500, startedAt: new Date(), pickupConfirmedAt: new Date(), pickupPin: pins.pickupHash, deliveryPin: pins.deliveryHash }
      });
      return { id, pin: pins.deliveryPin, path: `/bigie/customs/tasks/${id}` };
    }
    const A = "/admin/bigie/customs";
    const act = (id: string, action: string, extra: object = {}) => ok(admin.h, `${A}/${id}/actions`, { action, ...extra });
    const verify = (id: string, docId: string) => ok(admin.h, `${A}/${id}/documents/${docId}/review`, { decision: "VERIFIED" });
    const today = new Date().toISOString().slice(0, 10);
    const payment = (extra: object = {}) => ({ idempotencyKey: key(), amountMinor: 3000, currency: "USD", reference: `REF-${key()}`, paidOn: today, ...extra });
    const notices = (taskId: string, recipientUserId: string) => prisma.outboxEvent.findMany({ where: { taskId, recipientUserId, type: "BIGIE_CUSTOMS" }, orderBy: { createdAt: "asc" } });

    const d1 = await activeDelivery();
    const funds = { idempotencyKey: key(), kind: "FUNDS_NEEDED", amountMinor: 3000, currency: "USD", details: "Charged at the airport" };
    await fails(404, customer.h, d1.path, funds);
    await fails(404, otherBigie.h, d1.path, funds);
    await fails(422, bigie.h, d1.path, { ...funds, amountMinor: -5 });
    await fails(422, bigie.h, d1.path, { ...funds, currency: "XXX" });
    const r1 = (await ok(bigie.h, d1.path, funds)).request;
    assert.equal(r1.status, "PENDING_REVIEW");
    assert.equal(r1.blocksDelivery, true);
    assert.equal(r1.route.destinationCity, "Mvuma");
    assert.equal(r1.packageInfo.contents, "2 x cotton shirts");
    assert.equal((await ok(bigie.h, d1.path, funds)).request.id, r1.id);
    await fails(409, bigie.h, d1.path, { ...funds, idempotencyKey: key() }, "CUSTOMS_REQUEST_OPEN");
    assert.equal((await stored(d1.id)).status, "IN_PROGRESS");
    await fails(409, bigie.h, `/bigie/tasks/${d1.id}/delivery-pin`, { pin: d1.pin }, "CUSTOMS_HOLD");
    const mine = (await ok(customer.h, "/bigie/tasks")).tasks.find((task: Json) => task.id === d1.id);
    assert.equal(mine.customsAssistance.blocksDelivery, true);
    check("only the assigned Bigie can request customs funds, and the delivery is held without being cancelled");

    assert.equal((await notices(d1.id, admin.id)).length, 1);
    assert.equal((await notices(d1.id, customer.id))[0]?.screen, "BigieChat");

    await fails(403, bigie.h, A);
    await fails(403, customer.h, `${A}/${r1.id}/actions`, { action: "APPROVE" });
    const queue = await ok(admin.h, A);
    assert.ok(queue.unresolved >= 1 && queue.requests.some((item: Json) => item.id === r1.id && item.helper.id === bigie.id));
    await fails(409, admin.h, `${A}/${r1.id}/actions`, { action: "APPROVE" }, "EVIDENCE_REQUIRED");
    await fails(409, admin.h, `${A}/${r1.id}/payment`, payment());
    await act(r1.id, "NOTE", { message: "internal-only-note" });
    await act(r1.id, "REQUEST_INFO", { message: "Please upload the assessment." });

    const docs = `/bigie/customs/requests/${r1.id}/documents`;
    await fails(404, otherBigie.h, docs, { kind: "ASSESSMENT", ...pdf() });
    await fails(422, bigie.h, docs, { kind: "ASSESSMENT", file: Buffer.from("<html><script>alert(1)</script>").toString("base64") });
    await fails(422, bigie.h, docs, { kind: "ASSESSMENT", ...png(), claimedType: "application/pdf" });
    await fails(422, bigie.h, docs, { kind: "PAYMENT_PROOF", ...png() });
    const assessment = png();
    const withDoc = (await ok(bigie.h, docs, { kind: "ASSESSMENT", ...assessment })).request;
    assert.equal(withDoc.status, "PENDING_REVIEW");
    const docId = withDoc.documents[0].id;
    const raw = await prisma.bigieCustomsDocument.findUniqueOrThrow({ where: { id: docId } });
    assert.equal(Buffer.from(raw.content).includes(Buffer.from(assessment.file, "base64")), false);
    const file = await call(bigie.h, `/bigie/customs/documents/${docId}`);
    assert.equal(file.status, 200);
    assert.match(file.headers.get("cache-control") ?? "", /no-store/);
    await ok(customer.h, `/bigie/customs/documents/${docId}?format=data`);
    await ok(admin.h, `${A}/documents/${docId}?format=data`);
    await fails(404, stranger.h, `/bigie/customs/documents/${docId}`);
    await fails(404, otherBigie.h, `/bigie/customs/documents/${docId}`);
    await fails(404, stranger.h, d1.path);
    await fails(401, {}, `/bigie/customs/documents/${docId}`);
    check("documents are validated, encrypted and visible only to the parties and administrators");

    await fails(409, admin.h, `${A}/${r1.id}/actions`, { action: "APPROVE" }, "EVIDENCE_REQUIRED");
    await verify(r1.id, docId);
    await act(r1.id, "ASK_CUSTOMER");
    await fails(404, stranger.h, `/bigie/customs/requests/${r1.id}/response`, { decision: "CONFIRM" });
    await ok(customer.h, `/bigie/customs/requests/${r1.id}/response`, { decision: "CONFIRM" });
    await ok(admin.h, `${A}/${r1.id}/contact`, { message: "We will call you shortly." });
    const approved = (await act(r1.id, "APPROVE")).request;
    assert.equal(approved.status, "APPROVED");
    assert.equal(approved.payment, null);
    const approval = (await notices(d1.id, bigie.id)).find((n) => n.title === "Customs request approved");
    assert.match(approval?.body ?? "", /No payment has been recorded/);
    assert.equal(approval?.screen, "HelperAccepted");

    const earningsBefore = await prisma.bigieEarning.count({ where: { helperId: bigie.id } });
    const paid = payment({ evidence: png() });
    const sent = (await ok(admin.h, `${A}/${r1.id}/payment`, paid)).request;
    assert.equal(sent.status, "FUNDS_SENT");
    assert.equal(sent.blocksDelivery, true);
    const clearance = { basis: "CUSTOMS_AUTHORITY", message: "Officer confirmed release by phone." };
    await fails(409, admin.h, `${A}/${r1.id}/actions`, { action: "RESOLVE", resolution: "CLEARED" }, "CLEARANCE_REQUIRED");
    const seen = await ok(customer.h, d1.path);
    assert.equal(seen.supportMessages.length, 1);
    assert.equal(seen.requests[0].payment.reference, undefined);
    assert.equal(JSON.stringify(seen).includes("internal-only-note"), false);
    assert.equal(JSON.stringify(await ok(bigie.h, d1.path)).includes("internal-only-note"), false);
    const proof = sent.documents.find((doc: Json) => doc.kind === "PAYMENT_PROOF");
    await fails(404, bigie.h, `/bigie/customs/documents/${proof.id}`);
    const receipted = (await ok(bigie.h, docs, { kind: "RECEIPT", ...pdf(2) })).request;
    assert.deepEqual([receipted.blocksDelivery, receipted.clearance], [true, null]);
    const receiptId = receipted.documents.find((doc: Json) => doc.kind === "RECEIPT").id;
    const pagePath = `/bigie/customs/documents/${receiptId}?format=page`;
    const page = await call(customer.h, `${pagePath}&page=2`);
    assert.equal(page.status, 200, JSON.stringify(page.body).slice(0, 200));
    assert.match(page.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual([page.body.page, page.body.pages], [2, 2]);
    assert.ok(page.body.dataUrl.startsWith("data:image/jpeg;base64,/9j/"));
    await fails(404, stranger.h, pagePath);
    await fails(401, {}, pagePath);
    await fails(400, bigie.h, `/bigie/customs/documents/${docId}?format=page`);
    check("PDF documents upload and are shown page by page only to authorized people");

    assert.equal((await verify(r1.id, receiptId)).request.blocksDelivery, true);
    await fails(409, bigie.h, `/bigie/tasks/${d1.id}/delivery-pin`, { pin: d1.pin }, "CUSTOMS_HOLD");
    await fails(409, admin.h, `${A}/${r1.id}/actions`, { action: "HOLD", blocksDelivery: false }, "CLEARANCE_REQUIRED");
    await fails(409, admin.h, `${A}/${r1.id}/actions`, { action: "CONFIRM_CLEARANCE", ...clearance, basis: "CLEARANCE_DOCUMENT", documentId: receiptId }, "CLEARANCE_EVIDENCE_REQUIRED");
    await fails(403, bigie.h, `${A}/${r1.id}/actions`, { action: "CONFIRM_CLEARANCE", ...clearance });
    // The database enforces the hold even if an older API build skips the check.
    await assert.rejects(prisma.bigieCustomsRequest.update({ where: { id: r1.id }, data: { blocksDelivery: false } }));
    await assert.rejects(prisma.bigieTask.update({ where: { id: d1.id }, data: { status: "COMPLETED" } }));
    await assert.rejects(prisma.bigieTask.update({ where: { id: d1.id }, data: { deliveryConfirmedAt: new Date() } }));
    const release = (await ok(bigie.h, docs, { kind: "SUPPORTING", ...pdf() })).request.documents.find((doc: Json) => doc.kind === "SUPPORTING");
    await verify(r1.id, release.id);
    const cleared = (await act(r1.id, "CONFIRM_CLEARANCE", { ...clearance, basis: "CLEARANCE_DOCUMENT", documentId: release.id })).request;
    assert.deepEqual([cleared.blocksDelivery, cleared.status, cleared.clearance.basis], [false, "FUNDS_SENT", "CLEARANCE_DOCUMENT"]);
    assert.equal(JSON.stringify(await ok(customer.h, d1.path)).includes(clearance.message), false);
    assert.equal(await prisma.auditLog.count({ where: { entityId: r1.id, action: "bigie.customs.clearance_confirmed" } }), 1);
    check("payment and receipts leave the hold in place until an administrator confirms clearance");
    await act(r1.id, "RESOLVE", { resolution: "CLEARED" });
    assert.equal((await stored(d1.id)).status, "IN_PROGRESS");
    assert.ok((await call(bigie.h, `/bigie/tasks/${d1.id}/delivery-pin`, { pin: d1.pin === "0000" ? "1111" : "0000" })).status >= 400);
    await ok(bigie.h, `/bigie/tasks/${d1.id}/delivery-pin`, { pin: d1.pin });
    check("administrators approve with verified evidence and record a manual payment; the PIN is still required afterwards");

    const d2 = await activeDelivery();
    await fails(409, bigie.h, d2.path, { idempotencyKey: key(), kind: "ALREADY_PAID", amountMinor: 50000, currency: "ZiG", evidence: assessment }, "DUPLICATE_EVIDENCE");
    const r2 = (await ok(bigie.h, d2.path, { idempotencyKey: key(), kind: "ALREADY_PAID", amountMinor: 50000, currency: "ZiG", evidence: pdf() })).request;
    assert.deepEqual([r2.currency, r2.blocksDelivery, r2.documents[0].kind], ["ZWG", false, "RECEIPT"]);
    await verify(r2.id, r2.documents[0].id);
    await act(r2.id, "APPROVE");
    await fails(409, admin.h, `${A}/${r2.id}/payment`, payment({ reference: paid.reference.toLowerCase().replace(/-/g, " ") }), "DUPLICATE_PAYMENT");
    await fails(409, admin.h, `${A}/${r2.id}/payment`, paid, "IDEMPOTENCY_CONFLICT");
    await fails(422, admin.h, `${A}/${r2.id}/payment`, payment({ paidOn: "2099-01-01" }));
    const first = payment({ amountMinor: 50000, currency: "ZWG" });
    const second = payment({ amountMinor: 50000, currency: "ZWG" });
    const race = await Promise.all([first, second].map((body) => call(admin.h, `${A}/${r2.id}/payment`, body)));
    assert.deepEqual(race.map((r) => r.status).sort(), [200, 409]);
    const winner = race[0]!.status === 200 ? first : second;
    const replay = await ok(admin.h, `${A}/${r2.id}/payment`, winner);
    assert.equal(replay.created, false);
    assert.equal(replay.request.status, "REIMBURSED");
    assert.equal(await prisma.bigieCustomsSettlement.count({ where: { requestId: r2.id } }), 1);
    assert.equal(await prisma.auditLog.count({ where: { entityId: r2.id, action: "bigie.customs.payment_recorded" } }), 1);
    assert.equal(await prisma.bigieEarning.count({ where: { helperId: bigie.id } }), earningsBefore);
    assert.equal((await stored(d2.id)).confirmedPriceCents, 2500);
    assert.equal(replay.request.clearance, null);
    await act(r2.id, "CONFIRM_CLEARANCE", { basis: "BIGIE_CONFIRMED_RELEASE", message: "Bigie has the goods." });
    await act(r2.id, "RESOLVE", { resolution: "CLEARED" });
    await fails(409, bigie.h, d2.path, { idempotencyKey: key(), kind: "ALREADY_PAID", amountMinor: 50000, currency: "ZWG" }, "DUPLICATE_CUSTOMS_REQUEST");
    check("reimbursements are recorded once, audited, and kept out of earnings");

    const r3 = (await ok(admin.h, `${A}/tasks/${d2.id}`, { idempotencyKey: key(), kind: "FUNDS_NEEDED", amountMinor: 1200, currency: "ZAR" })).request;
    await fails(409, admin.h, `${A}/${r3.id}/actions`, { action: "CONFIRM_CLEARANCE", ...clearance });
    assert.equal((await act(r3.id, "REJECT", { message: "Not a customs charge." })).request.blocksDelivery, true);
    assert.ok((await ok(admin.h, A)).requests.some((item: Json) => item.id === r3.id));
    await ok(bigie.h, `/bigie/customs/requests/${r3.id}/documents`, { kind: "SUPPORTING", ...png() });
    await act(r3.id, "CONFIRM_CLEARANCE", clearance);
    const r4 = (await ok(bigie.h, d2.path, { idempotencyKey: key(), kind: "FUNDS_NEEDED", amountMinor: 1500, currency: "ZAR" })).request;
    await fails(422, admin.h, `${A}/${r4.id}/actions`, { action: "RESOLVE", resolution: "CUSTOMER_REFUSED" });
    const refused = (await act(r4.id, "RESOLVE", { resolution: "CUSTOMER_REFUSED", message: "DUTS will arrange a lawful return." })).request;
    assert.equal(refused.blocksDelivery, true);
    await fails(409, admin.h, `${A}/${r4.id}/actions`, { action: "HOLD", blocksDelivery: false }, "CLEARANCE_REQUIRED");
    assert.equal((await act(r4.id, "CONFIRM_CLEARANCE", clearance)).request.blocksDelivery, false);
    assert.equal((await stored(d2.id)).status, "IN_PROGRESS");
    check("administrators can reject requests and record other lawful outcomes");

    for (const who of [bigie.id, customer.id]) {
      assert.ok((await notices(d1.id, who)).some((n) => n.title === "Customs issue resolved"));
    }
    assert.ok((await notices(d2.id, bigie.id)).some((n) => n.title === "Customs reimbursement recorded"));
    for (const event of [...(await notices(d1.id, admin.id)), ...(await notices(d1.id, customer.id)), ...(await notices(d1.id, bigie.id))]) {
      assert.equal(await processOutboxEvent(event), "delivered");
    }
    assert.ok(await prisma.notification.findFirst({ where: { userId: customer.id, title: "Customs clearance confirmed" } }));
    check("administrators, Bigies and customers receive customs notifications");

    // ---------- retention ----------
    const record = (id: string) => prisma.bigieCustomsRequest.findUniqueOrThrow({ where: { id }, include: { documents: true, events: true, settlement: true } });
    const years = (date: Date | null) => Math.round(((date?.getTime() ?? 0) - Date.now()) / (365.25 * 86_400_000));
    await retention.sweepCustomsRetention();
    assert.equal(years((await record(r1.id)).retainUntil), 6);
    assert.equal(years((await record(r3.id)).retainUntil), 1);
    await assert.rejects(prisma.bigieCustomsRequest.delete({ where: { id: r1.id } }));

    const leaver = await person("leaver");
    const d3 = await activeDelivery(leaver);
    const r5 = (await ok(bigie.h, d3.path, { idempotencyKey: key(), kind: "ALREADY_PAID", amountMinor: 4000, currency: "USD", details: "Personal note", evidence: pdf() })).request;
    kept.push(r5.id);
    await verify(r5.id, r5.documents[0].id);
    await ok(bigie.h, `/bigie/customs/requests/${r5.id}/documents`, { kind: "SUPPORTING", ...png() });
    await act(r5.id, "ASK_CUSTOMER");
    await ok(leaver.h, `/bigie/customs/requests/${r5.id}/response`, { decision: "CONFIRM", message: "Call me on my private line" });
    await act(r5.id, "APPROVE");
    await ok(admin.h, `${A}/${r5.id}/payment`, payment({ amountMinor: 4000 }));
    await deleteAuthenticatedAccount(leaver.id);
    await retention.sweepCustomsRetention();
    let held = await record(r5.id);
    assert.ok(held.detachedAt && !held.minimizedAt && held.settlement, "an open case stays usable");
    await act(r5.id, "CONFIRM_CLEARANCE", clearance);
    await act(r5.id, "RESOLVE", { resolution: "CLEARED" });
    const auditBefore = await prisma.auditLog.count({ where: { entityId: r5.id } });
    await retention.sweepCustomsRetention();
    held = await record(r5.id);
    assert.ok(held.minimizedAt && held.settlement);
    assert.deepEqual(held.documents.map((doc) => doc.kind), ["RECEIPT"]);
    assert.deepEqual([held.details, held.clearanceNote, (held.packageInfo as Json).contents, held.helperId], [null, null, null, bigie.id]);
    assert.ok(held.events.every((event) => event.message === null));
    assert.equal(JSON.stringify(held).includes(leaver.id), false);
    assert.equal(await prisma.auditLog.count({ where: { entityId: r5.id } }), auditBefore);
    assert.equal(years(held.retainUntil), 6);
    await ok(admin.h, `${A}/documents/${held.documents[0]!.id}`);
    await fails(409, admin.h, `${A}/${r5.id}/actions`, { action: "NOTE", message: "late" });
    check("deleting an account keeps customs payments, receipts and audit history and removes personal details");

    kept.push(r1.id);
    await prisma.bigieTask.delete({ where: { id: d1.id } });
    await retention.sweepCustomsRetention();
    held = await record(r1.id);
    assert.ok(held.taskId === null && held.deliveryRef === d1.id && held.settlement && held.minimizedAt);
    assert.deepEqual(held.documents.map((doc) => doc.kind).sort(), ["ASSESSMENT", "PAYMENT_PROOF", "RECEIPT"]);
    assert.equal((await ok(admin.h, `${A}/${r1.id}`)).request.deliveryStatus, "DELETED");
    await fails(404, bigie.h, `/bigie/customs/documents/${receiptId}`);
    await prisma.bigieCustomsRequest.update({ where: { id: r5.id }, data: { retainUntil: new Date(Date.now() - 1000) } });
    await retention.sweepCustomsRetention();
    assert.equal(await prisma.bigieCustomsRequest.count({ where: { id: r5.id } }), 0);
    assert.equal(await prisma.auditLog.count({ where: { entityId: r5.id } }), 0);
    check("deleting a delivery keeps its customs record until the retention period ends");

    console.log(JSON.stringify({ ok: true, passed: passed.length }));
  } finally {
    if (server) await new Promise<void>((done) => server!.close(() => done()));
    const leftovers = await prisma.bigieCustomsRequest.findMany({ where: { OR: [{ id: { in: kept } }, { helperId: { in: userIds } }] }, select: { id: true } });
    for (const { id } of leftovers) await prisma.$transaction((tx) => retention.purgeCustomsRecord(tx, id));
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } }).catch(() => undefined);
    // Customs events also notify every other local admin; remove those copies too.
    const own = await prisma.outboxEvent.findMany({ where: { recipientUserId: { in: userIds }, type: "BIGIE_CUSTOMS" }, select: { id: true } });
    const prefixes = [...new Set(own.map(({ id }) => id.slice(0, id.lastIndexOf(".") + 1)))];
    if (prefixes.length) {
      const copies = await prisma.outboxEvent.findMany({ where: { type: "BIGIE_CUSTOMS", OR: prefixes.map((prefix) => ({ id: { startsWith: prefix } })) }, select: { id: true } });
      await prisma.outboxEvent.deleteMany({ where: { id: { in: copies.map(({ id }) => id) } } });
    }
    await prisma.outboxEvent.deleteMany({ where: { recipientUserId: { in: userIds } } }).catch(() => undefined);
    await prisma.bigieTask.deleteMany({ where: { customerId: { in: userIds } } }).catch(() => undefined);
    await prisma.auditLog.deleteMany({ where: { actorId: { in: userIds } } }).catch(() => undefined);
    await prisma.user.deleteMany({ where: { id: { in: userIds } } }).catch(() => undefined);
    await closeLocalTestResources();
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
