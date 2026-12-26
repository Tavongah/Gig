/**
 * Bigie Stage C offers.
 * Refuses every database except postgresql://127.0.0.1:55432/duts_gig_dev.
 * Creates only bigie-stage-c-* users and deletes them. No paid orders, resets, or reseeds.
 *
 * Duplicate submit: while the row is PROPOSED, the same helper gets that row back (200) and the amount stays.
 * A second row is never created. The (taskId, helperId) unique constraint is the race backstop.
 *
 * Run: npx tsx scripts/test-bigie-stage-c.ts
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

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });

assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

const SECRET = "14 Lane441Secret Close";
const DEST_SECRET = "9 Drop441Secret Road";
const OWN_SECRET = "Own441Hidden Lane";
const BANNED_SECRET = "Medicine441Ban Lane";
const PHONE = "+263770001122";
const INSTRUCTION_PHONE = "+263771110099";
const INSTRUCTION_EMAIL = "leak@example.com";
const LAT = -17.821501;
const LNG = 31.054401;

const offerSource = readFileSync(resolve(here, "../src/modules/bigie/offer.service.ts"), "utf8");
const helperSource = readFileSync(resolve(here, "../src/modules/bigie/helper.service.ts"), "utf8");
const approvalSource = readFileSync(resolve(here, "../src/modules/admin/worker-approval.service.ts"), "utf8");
assert.equal(offerSource.includes("prisma.gig"), false);
assert.equal(offerSource.includes("prisma.payment"), false);
assert.equal(offerSource.includes("prisma.commerceOrder"), false);
assert.equal(offerSource.includes("prisma.commercePaymentAttempt"), false);
assert.equal(offerSource.includes("GigInterest"), false);
assert.equal(offerSource.includes("console."), false);
assert.equal(helperSource.includes("deliveryEligible"), false);
assert.equal(helperSource.includes("prisma.workerProfile"), false);
assert.equal(approvalSource.includes("HelperProfile"), false);
check("offer code stays off gigs, payments, courier approval, and logs");

type Json = Record<string, unknown>;

function leaked(value: unknown, token: string) {
  return JSON.stringify(value).includes(token);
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
    "bigie-stage-c-customer@example.com",
    "bigie-stage-c-helper-a@example.com",
    "bigie-stage-c-helper-b@example.com",
    "bigie-stage-c-pending@example.com",
    "bigie-stage-c-rejected@example.com",
    "bigie-stage-c-suspended@example.com",
    "bigie-stage-c-courier@example.com",
    "bigie-stage-c-stranger@example.com"
  ];

  try {
    const migrations = await prisma.$queryRaw<Array<{ migration_name: string }>>`
      SELECT migration_name::text AS migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL
    `;
    assert.ok(migrations.some((row) => row.migration_name === "20261122170000_bigie_offer"));
    const indexes = await prisma.$queryRaw<Array<{ indexdef: string }>>`
      SELECT indexdef FROM pg_indexes WHERE indexname = 'BigieOffer_one_confirmed_per_task'
    `;
    assert.ok(indexes[0]?.indexdef.includes("UNIQUE"));
    assert.ok(indexes[0]?.indexdef.includes("CONFIRMED"));
    check("offer migration and one-confirmed index are on duts_gig_dev");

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

    function authHeader(userId: string, roles: Array<"CLIENT" | "WORKER" | "ADMIN"> = ["CLIENT"]) {
      const token = jwt.sign({ sub: userId, roles, accountStatus: "ACTIVE", defaultRole: "CLIENT" }, env.JWT_SECRET, { expiresIn: "1h" });
      return { authorization: `Bearer ${token}`, "content-type": "application/json" };
    }

    delete process.env.BIGIE_ENABLED;
    const disabled = await call("/v1/bigie/helpers/jobs");
    assert.equal(disabled.status, 404);
    assert.equal(disabled.body?.code, "FEATURE_DISABLED");
    check("flag off hides offer discovery");

    process.env.BIGIE_ENABLED = "true";
    await prisma.user.deleteMany({ where: { email: { in: emails } } });

    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Netsai Secretname", phoneNumber: PHONE, roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const helperA = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Tatenda Moyo", phoneNumber: "+263770001133", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const helperB = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Rudo Ncube", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const pending = await prisma.user.create({
      data: { email: emails[3]!, fullName: "Pending Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const rejected = await prisma.user.create({
      data: { email: emails[4]!, fullName: "Rejected Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const suspended = await prisma.user.create({
      data: { email: emails[5]!, fullName: "Suspended Helper", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    const courier = await prisma.user.create({
      data: {
        email: emails[6]!,
        fullName: "Courier Without Helper",
        roles: ["CLIENT", "WORKER"],
        defaultRole: "CLIENT",
        accountStatus: "ACTIVE"
      }
    });
    const stranger = await prisma.user.create({
      data: { email: emails[7]!, fullName: "Other Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE" }
    });
    await prisma.workerProfile.create({
      data: { userId: courier.id, bio: "Courier fixture", deliveryEligible: true, transportMode: "MOTORBIKE" }
    });
    await prisma.helperProfile.createMany({
      data: [
        { userId: helperA.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") },
        { userId: helperB.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") },
        { userId: pending.id, status: "PENDING" },
        { userId: rejected.id, status: "REJECTED" },
        { userId: suspended.id, status: "SUSPENDED" }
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
    await prisma.workerProfile.createMany({
      data: [helperA.id, helperB.id].map((userId) => ({
        userId,
        bio: "covers the open job",
        availabilityStatus: "AVAILABLE" as const,
        currentLatitude: LAT,
        currentLongitude: LNG,
        locationUpdatedAt: new Date()
      }))
    });

    const customerHeader = authHeader(customer.id);
    const helperAHeader = authHeader(helperA.id);
    const helperBHeader = authHeader(helperB.id);
    const userIds = [customer.id, helperA.id, helperB.id, pending.id, rejected.id, suspended.id, courier.id, stranger.id];
    process.env.BIGIE_PILOT_USER_IDS = userIds.join(",");

    async function makeTask(ownerId: string, key: string, data: Record<string, unknown> = {}) {
      return prisma.bigieTask.create({
        data: {
          customerId: ownerId,
          idempotencyKey: key,
          status: "OPEN_FOR_OFFERS",
          category: "ERRAND",
          description: "Collect a sealed parcel from the counter.",
          instructions: `Ask for the parcel. Call ${INSTRUCTION_PHONE} or ${INSTRUCTION_EMAIL}.`,
          preferredTime: "As soon as possible",
          locationLabel: SECRET,
          locationLine: SECRET,
          locationArea: "Avondale",
          locationCity: "Harare",
          locationCountry: "ZW",
          locationLat: LAT,
          locationLng: LNG,
          destinationLabel: "Belvedere handover",
          destinationLine: DEST_SECRET,
          destinationArea: "Belvedere",
          destinationCity: "Harare",
          destinationCountry: "ZW",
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

    const main = await makeTask(customer.id, "bigie-stage-c-main");
    const own = await makeTask(helperA.id, "bigie-stage-c-own", {
      locationLabel: OWN_SECRET,
      locationLine: OWN_SECRET,
      description: "Take a sealed parcel to the gate."
    });
    const banned = await makeTask(customer.id, "bigie-stage-c-banned", {
      description: "Pick up my prescription from the pharmacy",
      instructions: "",
      locationLabel: BANNED_SECRET,
      locationLine: BANNED_SECRET
    });
    await makeTask(customer.id, "bigie-stage-c-draft", { status: "DRAFT", locationLabel: "Draft441Hidden Lane", locationLine: "Draft441Hidden Lane" });
    await makeTask(customer.id, "bigie-stage-c-cancelled", {
      status: "CANCELLED",
      locationLabel: "Cancel441Hidden Lane",
      locationLine: "Cancel441Hidden Lane"
    });
    const pageA = await makeTask(customer.id, "bigie-stage-c-page-a", { createdAt: new Date("2026-11-22T08:00:00.000Z") });
    const pageB = await makeTask(customer.id, "bigie-stage-c-page-b", { createdAt: new Date("2026-11-22T09:00:00.000Z") });
    const pageC = await makeTask(customer.id, "bigie-stage-c-page-c", { createdAt: new Date("2026-11-22T10:00:00.000Z") });

    const gigBefore = await prisma.gig.count();
    const orderBefore = await prisma.commerceOrder.count();
    const paymentBefore = await prisma.payment.count();
    const attemptBefore = await prisma.commercePaymentAttempt.count();
    const courierBefore = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: courier.id } });

    async function expectDenied(header: Record<string, string>, code: string) {
      const jobs = await call("/v1/bigie/helpers/jobs", { headers: header });
      assert.equal(jobs.status, 403);
      assert.equal(jobs.body?.code, code);
      const submit = await call(`/v1/bigie/tasks/${main.id}/offers`, {
        method: "POST",
        headers: header,
        body: JSON.stringify({ amountCents: 1200, currency: "usd" })
      });
      assert.equal(submit.status, 403);
      assert.equal(submit.body?.code, code);
      assert.equal(leaked(jobs.body, SECRET), false);
      assert.equal(leaked(submit.body, SECRET), false);
    }

    await expectDenied(authHeader(pending.id), "HELPER_NOT_APPROVED");
    await expectDenied(authHeader(rejected.id), "HELPER_NOT_APPROVED");
    await expectDenied(authHeader(suspended.id), "HELPER_SUSPENDED");
    await expectDenied(authHeader(courier.id), "HELPER_NOT_APPROVED");
    await expectDenied(customerHeader, "HELPER_NOT_APPROVED");
    const courierAfter = await prisma.workerProfile.findUniqueOrThrow({ where: { userId: courier.id } });
    assert.equal(courierAfter.deliveryEligible, true);
    assert.equal(courierAfter.deliveryEligible, courierBefore.deliveryEligible);
    assert.equal(await prisma.helperProfile.count({ where: { userId: courier.id } }), 0);
    check("pending, rejected, suspended, and courier without approval are denied");

    const jobs = await call("/v1/bigie/helpers/jobs?limit=50", { headers: helperAHeader });
    assert.equal(jobs.status, 200);
    const firstPage = (jobs.body?.jobs as Json[]) ?? [];
    assert.ok(firstPage.some((job) => job.id === main.id));
    const mainJob = firstPage.find((job) => job.id === main.id)!;
    assert.equal(mainJob.area, "Avondale");
    assert.equal(mainJob.city, "Harare");
    assert.equal(mainJob.destinationArea, "Belvedere");
    assert.equal(mainJob.availability, "open");
    assert.equal(mainJob.disclosure, "redacted");
    assert.equal(Object.prototype.hasOwnProperty.call(mainJob, "location"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(mainJob, "lat"), false);
    assert.equal(Object.prototype.hasOwnProperty.call(mainJob, "lng"), false);
    assert.equal(leaked(mainJob, SECRET), false);
    assert.equal(leaked(mainJob, DEST_SECRET), false);
    assert.equal(leaked(mainJob, String(LAT)), false);
    assert.equal(leaked(mainJob, String(LNG)), false);
    assert.equal(leaked(mainJob, PHONE), false);
    assert.equal(leaked(mainJob, INSTRUCTION_PHONE), false);
    assert.equal(leaked(mainJob, INSTRUCTION_EMAIL), false);
    assert.equal(leaked(mainJob, "Secretname"), false);
    assert.equal(leaked(mainJob, "Netsai"), false);
    assert.equal(leaked(mainJob, customer.email), false);
    assert.equal(mainJob.instructions ?? null, null);
    assert.equal(mainJob.privateInstructions ?? null, null);
    assert.equal(mainJob.contactNumber ?? null, null);
    assert.equal(leaked(mainJob, "Ask for the parcel"), false);
    assert.equal(firstPage.some((job) => job.id === own.id || job.id === banned.id), false);
    check("approved helper sees a redacted open request and not the exact address");

    const bannedDetail = await call(`/v1/bigie/helpers/jobs/${banned.id}`, { headers: helperAHeader });
    assert.equal(bannedDetail.status, 404);
    assert.equal(leaked(bannedDetail.body, BANNED_SECRET), false);
    const ownDetail = await call(`/v1/bigie/helpers/jobs/${own.id}`, { headers: helperAHeader });
    assert.equal(ownDetail.status, 404);
    assert.equal(leaked(ownDetail.body, OWN_SECRET), false);
    const selfOffer = await call(`/v1/bigie/tasks/${own.id}/offers`, {
      method: "POST",
      headers: helperAHeader,
      body: JSON.stringify({ amountCents: 900, currency: "usd" })
    });
    assert.equal(selfOffer.status, 403);
    assert.equal(selfOffer.body?.code, "SELF_OFFER");
    assert.equal(leaked(selfOffer.body, OWN_SECRET), false);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: own.id } }), 0);
    check("self-offer, own tasks, and prohibited tasks stay hidden");

    const seen = new Set<string>();
    let cursor: string | null = null;
    for (let page = 0; page < 20; page += 1) {
      const path: string = cursor ? `/v1/bigie/helpers/jobs?limit=1&cursor=${encodeURIComponent(cursor)}` : "/v1/bigie/helpers/jobs?limit=1";
      const listed: { status: number; body: Json | null } = await call(path, { headers: helperBHeader });
      assert.equal(listed.status, 200);
      const rows = (listed.body?.jobs as Json[]) ?? [];
      assert.ok(rows.length <= 1);
      for (const row of rows) {
        assert.equal(seen.has(String(row.id)), false);
        seen.add(String(row.id));
        assert.equal(leaked(row, SECRET) || leaked(row, OWN_SECRET) || leaked(row, BANNED_SECRET), false);
      }
      cursor = typeof listed.body?.nextCursor === "string" ? listed.body.nextCursor : null;
      if (!cursor) break;
    }
    assert.equal(seen.has(pageA.id) && seen.has(pageB.id) && seen.has(pageC.id), true);
    assert.equal(seen.has(banned.id), false);
    check("job pages are cursor paginated and still redacted");

    for (const body of [
      { amountCents: 10.5, currency: "usd" },
      { amountCents: "1500", currency: "usd" },
      { amountCents: 0, currency: "usd" },
      { amountCents: -1, currency: "usd" }
    ]) {
      const invalid = await call(`/v1/bigie/tasks/${main.id}/offers`, {
        method: "POST",
        headers: helperAHeader,
        body: JSON.stringify(body)
      });
      assert.equal(invalid.status, 422, JSON.stringify(body));
      assert.equal(leaked(invalid.body, SECRET), false);
    }
    const badCurrency = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: helperAHeader,
      body: JSON.stringify({ amountCents: 1500, currency: "zwl" })
    });
    assert.equal(badCurrency.status, 400);
    assert.equal(badCurrency.body?.code, "UNSUPPORTED_CURRENCY");
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: main.id } }), 0);
    check("floats, numeric strings, and unsupported currencies do not create offers");

    const created = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: helperAHeader,
      body: JSON.stringify({ amountCents: 1500, currency: "USD" })
    });
    assert.equal(created.status, 201);
    const offerA = created.body?.offer as Json;
    assert.equal(offerA.amountCents, 1500);
    assert.equal(offerA.currency, "usd");
    assert.equal(offerA.status, "PROPOSED");
    const duplicate = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: helperAHeader,
      body: JSON.stringify({ amountCents: 1500, currency: "usd" })
    });
    assert.equal(duplicate.status, 200);
    assert.equal((duplicate.body?.offer as Json).id, offerA.id);
    assert.equal((duplicate.body?.offer as Json).amountCents, 1500);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: main.id, helperId: helperA.id } }), 1);
    await assert.rejects(() =>
      prisma.bigieOffer.create({ data: { taskId: main.id, helperId: helperA.id, amountCents: 999, currency: "usd", status: "PROPOSED" } })
    );
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: main.id, helperId: helperA.id } }), 1);
    const submitAudit = await prisma.auditLog.findFirst({ where: { entityId: String(offerA.id), action: "bigie.offer.submit" } });
    assert.ok(submitAudit);
    assert.equal(leaked(submitAudit.metadata, SECRET), false);
    assert.equal(leaked(submitAudit.metadata, DEST_SECRET), false);
    check("duplicate submit returns the existing proposed offer and cannot insert a second row");

    const [raceOne, raceTwo] = await Promise.all([
      call(`/v1/bigie/tasks/${main.id}/offers`, {
        method: "POST",
        headers: helperBHeader,
        body: JSON.stringify({ amountCents: 2500, currency: "usd" })
      }),
      call(`/v1/bigie/tasks/${main.id}/offers`, {
        method: "POST",
        headers: helperBHeader,
        body: JSON.stringify({ amountCents: 2500, currency: "usd" })
      })
    ]);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: main.id, helperId: helperB.id } }), 1);
    const offerBId = String((raceOne.body?.offer as Json).id);
    assert.equal(String((raceTwo.body?.offer as Json).id), offerBId);
    assert.equal((raceOne.body?.offer as Json).amountCents, (raceTwo.body?.offer as Json).amountCents);
    assert.deepEqual([raceOne.status, raceTwo.status].sort(), [200, 201]);
    check("concurrent duplicate submits leave one offer row");

    const strangerRead = await call(`/v1/bigie/tasks/${main.id}`, { headers: authHeader(stranger.id) });
    assert.equal(strangerRead.status, 404);
    assert.equal(leaked(strangerRead.body, SECRET), false);
    const helperRead = await call(`/v1/bigie/tasks/${main.id}`, { headers: helperAHeader });
    assert.equal(helperRead.status, 404);
    const ownerRead = await call(`/v1/bigie/tasks/${main.id}`, { headers: customerHeader });
    assert.equal(ownerRead.status, 200);
    const ownerOffers = ((ownerRead.body?.task as Json).offers as Json[]) ?? [];
    assert.equal(ownerOffers.length, 2);
    const names = ownerOffers.map((offer) => offer.helperName).sort();
    assert.deepEqual(names, ["Rudo", "Tatenda"]);
    const ownerOfferJson = JSON.stringify(ownerOffers);
    assert.equal(ownerOfferJson.includes("Moyo"), false);
    assert.equal(ownerOfferJson.includes("Ncube"), false);
    assert.equal(ownerOfferJson.includes("@"), false);
    assert.equal(ownerOfferJson.toLowerCase().includes("phone"), false);
    assert.equal(leaked(ownerOffers, helperA.email), false);
    check("only the customer sees offers, and only a public helper name");

    const strangerAccept = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA.id}/accept`, {
      method: "POST",
      headers: authHeader(stranger.id),
      body: JSON.stringify({ offerId: offerA.id, amountCents: 1500, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(strangerAccept.status, 404);
    const helperAccept = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA.id}/accept`, {
      method: "POST",
      headers: helperAHeader,
      body: JSON.stringify({ offerId: offerA.id, amountCents: 1500, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(helperAccept.status, 404);
    assert.equal(leaked(strangerAccept.body, SECRET), false);
    assert.equal(leaked(helperAccept.body, SECRET), false);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } })).status, "OPEN_FOR_OFFERS");
    check("a non-owner cannot accept an offer");

    const mismatch = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA.id}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerA.id, amountCents: 1501, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(mismatch.status, 409);
    assert.equal(mismatch.body?.code, "AMOUNT_MISMATCH");
    const accepted = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA.id}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerA.id, amountCents: 1500, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(accepted.status, 200);
    const acceptedTask = accepted.body?.task as Json;
    assert.equal(acceptedTask.status, "OFFER_ACCEPTED");
    assert.equal(acceptedTask.confirmedPriceCents, 1500);
    assert.equal(acceptedTask.acceptedOfferId, offerA.id);
    const second = await call(`/v1/bigie/tasks/${main.id}/offers/${offerBId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerBId, amountCents: (raceOne.body?.offer as Json).amountCents, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(second.status, 409);
    assert.equal(second.body?.code, "ACCEPT_CONFLICT");
    const again = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA.id}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerA.id, amountCents: 1500, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(again.status, 200);
    assert.equal((again.body?.task as Json).confirmedPriceCents, 1500);
    const changed = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA.id}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({ offerId: offerA.id, amountCents: 1600, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
    });
    assert.equal(changed.status, 409);
    assert.equal(changed.body?.code, "PRICE_IMMUTABLE");
    const stored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } });
    assert.equal(stored.confirmedPriceCents, 1500);
    assert.equal(stored.acceptedHelperId, helperA.id);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: main.id, status: "CONFIRMED" } }), 1);
    assert.equal((await prisma.bigieOffer.findUniqueOrThrow({ where: { id: offerBId } })).status, "SUPERSEDED");
    const acceptAudits = await prisma.auditLog.count({ where: { entityId: String(offerA.id), action: "bigie.offer.accept" } });
    assert.equal(acceptAudits, 1);
    const acceptAudit = await prisma.auditLog.findFirstOrThrow({ where: { entityId: String(offerA.id), action: "bigie.offer.accept" } });
    assert.equal(leaked(acceptAudit.metadata, SECRET), false);
    await assert.rejects(() => prisma.bigieOffer.update({ where: { id: offerBId }, data: { status: "CONFIRMED" } }));
    assert.equal((await prisma.bigieOffer.findUniqueOrThrow({ where: { id: offerBId } })).status, "SUPERSEDED");
    const noEdit = await call(`/v1/bigie/tasks/${main.id}/offers/${offerA.id}`, {
      method: "PATCH",
      headers: customerHeader,
      body: JSON.stringify({ amountCents: 1 })
    });
    assert.equal(noEdit.status, 404);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } })).confirmedPriceCents, 1500);
    check("accept is single-winner, idempotent for the same offer, and the price stays fixed");

    const winner = await call(`/v1/bigie/helpers/jobs/${main.id}`, { headers: helperAHeader });
    assert.equal(winner.status, 200);
    assert.equal((winner.body?.job as Json).disclosure, "fulfillment");
    assert.equal(leaked(winner.body, SECRET), true);
    assert.equal(leaked(winner.body, DEST_SECRET), true);
    assert.equal(leaked(winner.body, PHONE), false);
    assert.equal(leaked(winner.body, INSTRUCTION_PHONE), false);
    assert.equal(leaked(winner.body, INSTRUCTION_EMAIL), false);
    assert.equal(leaked(winner.body, customer.email), false);
    assert.equal(leaked(winner.body, "Secretname"), false);
    const loser = await call(`/v1/bigie/helpers/jobs/${main.id}`, { headers: helperBHeader });
    assert.equal(loser.status, 200);
    assert.equal((loser.body?.job as Json).availability, "unavailable");
    assert.equal(leaked(loser.body, SECRET), false);
    assert.equal(leaked(loser.body, DEST_SECRET), false);
    assert.equal(leaked(loser.body, String(LAT)), false);
    assert.equal(Object.prototype.hasOwnProperty.call(loser.body?.job, "location"), false);
    const loserList = await call("/v1/bigie/helpers/jobs?limit=50", { headers: helperBHeader });
    assert.equal(((loserList.body?.jobs as Json[]) ?? []).some((job) => job.id === main.id), false);
    const late = await call(`/v1/bigie/tasks/${main.id}/offers`, {
      method: "POST",
      headers: helperBHeader,
      body: JSON.stringify({ amountCents: 3000, currency: "usd" })
    });
    assert.equal(late.status, 409);
    assert.equal(late.body?.code, "TASK_NOT_OPEN");
    check("the accepted helper sees the address and every other helper stays redacted");

    const raceTask = await makeTask(customer.id, "bigie-stage-c-race", {
      locationLabel: "Race441 Elsewhere",
      locationLine: "Race441 Elsewhere"
    });
    const left = await call(`/v1/bigie/tasks/${raceTask.id}/offers`, {
      method: "POST",
      headers: helperAHeader,
      body: JSON.stringify({ amountCents: 2100, currency: "usd" })
    });
    const right = await call(`/v1/bigie/tasks/${raceTask.id}/offers`, {
      method: "POST",
      headers: helperBHeader,
      body: JSON.stringify({ amountCents: 2200, currency: "usd" })
    });
    assert.equal(left.status, 201);
    assert.equal(right.status, 201);
    const leftId = String((left.body?.offer as Json).id);
    const rightId = String((right.body?.offer as Json).id);
    const [leftAccept, rightAccept] = await Promise.all([
      call(`/v1/bigie/tasks/${raceTask.id}/offers/${leftId}/accept`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ offerId: leftId, amountCents: 2100, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
      }),
      call(`/v1/bigie/tasks/${raceTask.id}/offers/${rightId}/accept`, {
        method: "POST",
        headers: customerHeader,
        body: JSON.stringify({ offerId: rightId, amountCents: 2200, currency: "usd", expectedRevision: 1, transportMethod: "WALKER" })
      })
    ]);
    const statuses = [leftAccept.status, rightAccept.status].sort();
    assert.deepEqual(statuses, [200, 409]);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: raceTask.id, status: "CONFIRMED" } }), 1);
    assert.equal(await prisma.bigieOffer.count({ where: { taskId: raceTask.id, status: "SUPERSEDED" } }), 1);
    const raceStored = await prisma.bigieTask.findUniqueOrThrow({ where: { id: raceTask.id } });
    assert.equal(raceStored.status, "OFFER_ACCEPTED");
    assert.ok(raceStored.confirmedPriceCents === 2100 || raceStored.confirmedPriceCents === 2200);
    const winnerId = raceStored.acceptedOfferId;
    const retry = await call(`/v1/bigie/tasks/${raceTask.id}/offers/${winnerId}/accept`, {
      method: "POST",
      headers: customerHeader,
      body: JSON.stringify({
        offerId: winnerId,
        amountCents: raceStored.confirmedPriceCents,
        currency: "usd",
        expectedRevision: 1,
        transportMethod: "WALKER"
      })
    });
    assert.equal(retry.status, 200);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: raceTask.id } })).confirmedPriceCents, raceStored.confirmedPriceCents);
    check("two concurrent accepts have exactly one winner");

    assert.equal(await prisma.gig.count(), gigBefore);
    assert.equal(await prisma.commerceOrder.count(), orderBefore);
    assert.equal(await prisma.payment.count(), paymentBefore);
    assert.equal(await prisma.commercePaymentAttempt.count(), attemptBefore);
    assert.equal(await prisma.gig.count({ where: { clientId: { in: userIds } } }), 0);
    assert.equal(await prisma.commerceOrder.count({ where: { customerId: { in: userIds } } }), 0);
    check("offers do not write gigs, orders, or payments");

    const cancel = await call(`/v1/bigie/tasks/${main.id}/cancel`, { method: "POST", headers: customerHeader, body: "{}" });
    assert.notEqual(cancel.status, 200);
    assert.equal((await prisma.bigieTask.findUniqueOrThrow({ where: { id: main.id } })).status, "OFFER_ACCEPTED");
    check("customer cancel after accept is not implemented");

    delete process.env.BIGIE_ENABLED;
    const hidden = await call("/v1/bigie/offers/mine", { headers: helperAHeader });
    assert.equal(hidden.status, 404);
    assert.equal(hidden.body?.code, "FEATURE_DISABLED");
    check("flag off hides offers again");

    console.log(JSON.stringify({ ok: true, passed }));
  } finally {
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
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
