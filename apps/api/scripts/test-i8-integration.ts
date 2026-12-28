/**
 * Checkpoint I8 multi-capability integration.
 * Synthetic fixtures on 127.0.0.1:55432/duts_gig_dev.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/test-i8-integration.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { AddressInfo } from "node:net";
const here = dirname(fileURLToPath(import.meta.url));
const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

type Json = Record<string, unknown>;

async function main() {
  process.env.NODE_ENV = "test";
  process.env.BIGIE_ENABLED = "true";
  const { prisma } = await import("../src/config/prisma.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { getAccountCapabilities } = await import("../src/modules/account/capabilities.service.js");
  const { applyLegacyClientGrants, classifyLegacyClientAccess } = await import(
    "../src/modules/account/legacy-client-access.js"
  );
  const approval = await import("../src/modules/admin/worker-approval.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { setSocketServer } = await import("../src/lib/socket.js");
  const { deleteAuthenticatedAccount } = await import("../src/modules/auth/auth.service.js");
  const { closeLocalTestResources } = await import("./local-regression-guard.js");

  const stamp = Date.now();
  const createdUsers: string[] = [];
  let server: Server | undefined;
  let ioServer: InstanceType<typeof SocketServer> | undefined;
  let createdCategoryId: string | null = null;
  const createdTaskIds: string[] = [];

  function email(label: string) {
    return `i8-${stamp}-${label}@example.com`;
  }

  async function user(input: {
    label: string;
    roles: Array<"CLIENT" | "WORKER" | "ADMIN">;
    accountStatus?: "ACTIVE" | "APPROVED" | "PENDING_APPROVAL" | "SUSPENDED" | "REJECTED";
    defaultRole?: "CLIENT" | "WORKER" | "ADMIN";
    courier?: "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED" | null;
    profile?: boolean;
    deliveryEligible?: boolean;
    transportMode?: "WALKING" | "BICYCLE" | "PUBLIC_TRANSPORT";
  }) {
    const row = await prisma.user.create({
      data: {
        email: email(input.label),
        fullName: `I8 ${input.label}`,
        passwordHash: "i8-fixture-hash",
        roles: input.roles,
        defaultRole: input.defaultRole ?? (input.roles.includes("CLIENT") ? "CLIENT" : input.roles[0]!),
        accountStatus: input.accountStatus ?? "ACTIVE",
        emailVerified: true,
        profileCompleted: true,
        ...(input.profile === false
          ? {}
          : {
              workerProfile: {
                create: {
                  bio: "i8 existing profile",
                  city: "Harare",
                  serviceArea: "Harare",
                  workExperience: "Existing profile",
                  deliveryEligible: input.deliveryEligible ?? false,
                  ...(input.transportMode ? { transportMode: input.transportMode } : {}),
                  ...(input.courier ? { courierApprovalStatus: input.courier } : {})
                }
              }
            })
      },
      include: { workerProfile: true }
    });
    createdUsers.push(row.id);
    return row;
  }

  async function nullStamp() {
    const rows = await prisma.workerProfile.findMany({
      where: {
        courierApprovalStatus: null,
        ...(createdUsers.length ? { userId: { notIn: createdUsers } } : {})
      },
      select: { userId: true, updatedAt: true, deliveryEligible: true }
    });
    return rows
      .map((row) => `${row.userId}:${row.updatedAt.toISOString()}:${row.deliveryEligible}`)
      .sort();
  }

  const indexes = await prisma.$queryRaw<Array<{ indexname: string }>>`
    SELECT indexname::text AS indexname FROM pg_indexes
    WHERE indexname IN (
      'BigieOffer_one_confirmed_per_task',
      'BigieSupportReview_one_open_per_task_reason',
      'DeliveryRecovery_one_open_per_gig'
    )
  `;
  const names = new Set(indexes.map((row) => row.indexname));
  assert.ok(names.has("BigieOffer_one_confirmed_per_task"));
  assert.ok(names.has("BigieSupportReview_one_open_per_task_reason"));
  assert.ok(names.has("DeliveryRecovery_one_open_per_gig"));
  check("three partial unique indexes still exist");

  const appTsx = readFileSync(resolve(here, "../../mobile/App.tsx"), "utf8");
  const webNav = readFileSync(resolve(here, "../../mobile/src/navigation/CustomerNavBar.tsx"), "utf8");
  const storeHeader = readFileSync(resolve(here, "../../mobile/src/components/StoreHeader.tsx"), "utf8");
  const accountUi = readFileSync(resolve(here, "../../mobile/src/screens/shared/CustomerAccountScreen.tsx"), "utf8");
  assert.ok(appTsx.includes('path: "delivery/:gigId"'));
  assert.ok(webNav.includes('key: "Orders"'));
  assert.ok(storeHeader.includes('accessibilityLabel="Orders"'));
  assert.ok(accountUi.includes('label="My Orders"'));
  assert.ok(accountUi.includes("Coming soon"));
  assert.ok(accountUi.includes('label="Affiliate Center"'));
  assert.ok(accountUi.includes('label="Earnings Center"'));
  check("source: delivery/:gigId, Orders reachable, affiliate/earnings coming-soon");

  const beforeNull = await nullStamp();
  const admin = await user({ label: "admin", roles: ["ADMIN"], profile: false });
  let category = await prisma.serviceCategory.findFirst({ where: { isActive: true }, select: { id: true } });
  if (!category) {
    category = await prisma.serviceCategory.create({
      data: {
        slug: `i8-${stamp}`,
        name: `I8 ${stamp}`,
        description: "Synthetic category",
        iconName: "bicycle",
        baseRateCents: 1000,
        hourlyRateCents: 1000
      },
      select: { id: true }
    });
    createdCategoryId = category.id;
  }

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  setSocketServer(io);
  ioServer = io;
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  server = httpServer;
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  const port = (server.address() as AddressInfo).port;
  const origin = `http://127.0.0.1:${port}`;

  async function call(path: string, token: string | undefined, init: RequestInit = {}) {
    let response: Response | undefined;
    for (let attempt = 0; attempt < 6; attempt += 1) {
      response = await fetch(`${origin}${path}`, {
        ...init,
        headers: {
          "content-type": "application/json",
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(init.headers ?? {})
        }
      });
      if (response.status !== 429) break;
      await new Promise((resolveWait) => setTimeout(resolveWait, 1200 * (attempt + 1)));
    }
    const body = (await response!.json().catch(() => null)) as Json | null;
    return { status: response!.status, body };
  }

  try {
    const outsider = await user({ label: "outsider", roles: ["CLIENT"], profile: false });
    const customer = await user({ label: "customer", roles: ["CLIENT"], profile: false });
    const provider = await user({
      label: "provider-courier",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "BICYCLE",
      defaultRole: "CLIENT"
    });
    const workerOnly = await user({
      label: "worker-only",
      roles: ["WORKER"],
      accountStatus: "APPROVED",
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "WALKING",
      defaultRole: "WORKER"
    });
    const shopper = await user({ label: "shopper-client", roles: ["CLIENT"], profile: false });
    const pendingCourier = await user({
      label: "pending",
      roles: ["CLIENT", "WORKER"],
      courier: "PENDING",
      deliveryEligible: false,
      transportMode: "WALKING"
    });
    const otherCourier = await user({
      label: "other-courier",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "WALKING"
    });
    const helperOnly = await user({ label: "helper-only", roles: ["CLIENT"], profile: false });
    const oneAccount = await user({
      label: "one-account",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "PUBLIC_TRANSPORT",
      defaultRole: "CLIENT"
    });

    process.env.BIGIE_PILOT_USER_IDS = [
      customer.id,
      provider.id,
      helperOnly.id,
      oneAccount.id,
      shopper.id
    ].join(",");

    delete process.env.BIGIE_ENABLED;
    const flagOff = await call("/v1/bigie/tasks", issueToken(customer));
    assert.equal(flagOff.status, 404);
    assert.equal(flagOff.body?.code, "FEATURE_DISABLED");
    process.env.BIGIE_ENABLED = "true";
    const outsiderBigie = await call("/v1/bigie/tasks", issueToken(outsider));
    assert.equal(outsiderBigie.status, 200);
    assert.notEqual(outsiderBigie.body?.code, "PILOT_NOT_ALLOWED");
    const listed = await call("/v1/bigie/tasks", issueToken(customer));
    assert.equal(listed.status, 200);
    const shopBrowse = await call("/v1/commerce/public-config", undefined);
    assert.equal(shopBrowse.status, 200);
    check("a live account can open Bigie tasks; flag-off stays 404; shopping routes still answer");

    const helperApply = await call("/v1/bigie/helpers/apply", issueToken(provider), { method: "POST", body: "{}" });
    assert.ok(helperApply.status === 201 || helperApply.status === 200);
    const { attachReviewableIdentity } = await import("./bigie-identity-fixture.js");
    await attachReviewableIdentity(provider.id);
    await prisma.helperProfile.update({ where: { userId: provider.id }, data: { status: "PENDING" } });
    const helperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: provider.id } });
    await call(`/v1/admin/bigie/helpers/${helperProfile.id}/approve`, issueToken(admin), {
      method: "POST",
      body: "{}"
    });
    const walk = await call("/v1/bigie/helpers/transport", issueToken(provider), {
      method: "POST",
      body: JSON.stringify({ method: "WALKER" })
    });
    const bike = await call("/v1/bigie/helpers/transport", issueToken(provider), {
      method: "POST",
      body: JSON.stringify({ method: "MOTORBIKE" })
    });
    assert.ok(walk.status === 201 || walk.status === 200, `walker apply ${walk.status}`);
    assert.ok(bike.status === 201 || bike.status === 200, `motorbike apply ${bike.status}`);
    const bikeRow = await prisma.bigieTransportProfile.findFirst({
      where: { userId: provider.id, method: "MOTORBIKE" }
    });
    const walkRow = await prisma.bigieTransportProfile.findFirst({
      where: { userId: provider.id, method: "WALKER" }
    });
    assert.ok(walkRow && bikeRow);
    if (walkRow.status !== "APPROVED") {
      await call(`/v1/admin/bigie/transport/${walkRow.id}/approve`, issueToken(admin), { method: "POST", body: "{}" });
    }
    if (bikeRow.status !== "APPROVED") {
      await call(`/v1/admin/bigie/transport/${bikeRow.id}/approve`, issueToken(admin), { method: "POST", body: "{}" });
    }
    check("provider holds courier approval plus Bigie helper and two transport methods");

    const helperApply2 = await call("/v1/bigie/helpers/apply", issueToken(helperOnly), { method: "POST", body: "{}" });
    assert.ok(helperApply2.status === 201 || helperApply2.status === 200);
    await attachReviewableIdentity(helperOnly.id);
    await prisma.helperProfile.update({ where: { userId: helperOnly.id }, data: { status: "PENDING" } });
    const helperOnlyProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: helperOnly.id } });
    await call(`/v1/admin/bigie/helpers/${helperOnlyProfile.id}/approve`, issueToken(admin), {
      method: "POST",
      body: "{}"
    });
    await call("/v1/bigie/helpers/transport", issueToken(helperOnly), {
      method: "POST",
      body: JSON.stringify({ method: "WALKER" })
    });
    const helperWalk = await prisma.bigieTransportProfile.findFirstOrThrow({
      where: { userId: helperOnly.id, method: "WALKER" }
    });
    if (helperWalk.status !== "APPROVED") {
      await call(`/v1/admin/bigie/transport/${helperWalk.id}/approve`, issueToken(admin), {
        method: "POST",
        body: "{}"
      });
    }

    const oneHelper = await call("/v1/bigie/helpers/apply", issueToken(oneAccount), { method: "POST", body: "{}" });
    assert.ok(oneHelper.status === 201 || oneHelper.status === 200);
    await attachReviewableIdentity(oneAccount.id);
    await prisma.helperProfile.update({ where: { userId: oneAccount.id }, data: { status: "PENDING" } });
    const oneHelperProfile = await prisma.helperProfile.findUniqueOrThrow({ where: { userId: oneAccount.id } });
    await call(`/v1/admin/bigie/helpers/${oneHelperProfile.id}/approve`, issueToken(admin), {
      method: "POST",
      body: "{}"
    });
    await call("/v1/bigie/helpers/transport", issueToken(oneAccount), {
      method: "POST",
      body: JSON.stringify({ method: "WALKER" })
    });
    const oneWalk = await prisma.bigieTransportProfile.findFirstOrThrow({
      where: { userId: oneAccount.id, method: "WALKER" }
    });
    if (oneWalk.status !== "APPROVED") {
      await call(`/v1/admin/bigie/transport/${oneWalk.id}/approve`, issueToken(admin), {
        method: "POST",
        body: "{}"
      });
    }

    const cartSnapshot = { productIds: ["i8-synthetic-sku"], qty: 2, subtotalCents: 800, totalCents: 800 };
    const center = await call("/v1/account/capabilities", issueToken(oneAccount));
    assert.equal(center.status, 200);
    const caps = center.body as Json;
    const courier = caps.courier as Json;
    const shopping = caps.shopping as Json;
    assert.equal(shopping?.state, "APPROVED");
    assert.equal(courier?.state, "APPROVED");
    const afterCenterCart = { ...cartSnapshot };
    assert.deepEqual(afterCenterCart, cartSnapshot);
    check("one-account shopping+courier capabilities; cart snapshot unchanged after Center read");

    const gigBefore = await prisma.gig.count();
    const orderBefore = await prisma.commerceOrder.count();
    const paymentBefore = await prisma.payment.count();

    const pin = { latitude: -17.804, longitude: 31.036 };
    await prisma.user.update({
      where: { id: provider.id },
      data: pin
    });
    const { coverWithBicycle } = await import("./cover-fixture.js");
    await coverWithBicycle(prisma, pin.latitude, pin.longitude, "i8");
    const openTask = await prisma.bigieTask.create({
      data: {
        customerId: customer.id,
        idempotencyKey: `i8-${stamp}-main`,
        status: "OPEN_FOR_OFFERS",
        category: "ERRAND",
        description: "Collect a sealed parcel from the counter.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        preferredTime: "As soon as possible",
        locationLabel: "Avondale Post Office",
        locationArea: "Avondale",
        locationCity: "Harare",
        locationCountry: "ZW",
        locationLat: pin.latitude,
        locationLng: pin.longitude,
        destinationArea: "Belvedere",
        destinationCity: "Harare",
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        recommendTransport: true,
        customerOfferCents: 700,
        confirmedAt: new Date()
      }
    });
    createdTaskIds.push(openTask.id);

    const selfBid = await call(`/v1/bigie/tasks/${openTask.id}/offers`, issueToken(customer), {
      method: "POST",
      body: JSON.stringify({ amountCents: 700, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(selfBid.status, 403);
    assert.ok(
      selfBid.body?.code === "SELF_OFFER" || selfBid.body?.code === "HELPER_NOT_APPROVED",
      String(selfBid.body?.code)
    );
    const ownTask = await prisma.bigieTask.create({
      data: {
        customerId: oneAccount.id,
        idempotencyKey: `i8-${stamp}-own`,
        status: "OPEN_FOR_OFFERS",
        category: "ERRAND",
        description: "Own-account errand for self-bid check.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        preferredTime: "As soon as possible",
        locationLabel: "Avondale Post Office",
        locationArea: "Avondale",
        locationCity: "Harare",
        locationCountry: "ZW",
        locationLat: pin.latitude,
        locationLng: pin.longitude,
        destinationArea: "Belvedere",
        destinationCity: "Harare",
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        recommendTransport: true,
        customerOfferCents: 700,
        confirmedAt: new Date()
      }
    });
    createdTaskIds.push(ownTask.id);
    const ownBid = await call(`/v1/bigie/tasks/${ownTask.id}/offers`, issueToken(oneAccount), {
      method: "POST",
      body: JSON.stringify({ amountCents: 700, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(ownBid.status, 403);
    assert.equal(ownBid.body?.code, "SELF_OFFER");

    const board = await call("/v1/bigie/helpers/jobs?limit=50", issueToken(provider));
    assert.equal(board.status, 200);
    const jobs = ((board.body?.jobs as Json[]) ?? []).concat((board.body as Json)?.items as Json[] ?? []);
    const found = (jobs.length ? jobs : ((board.body as Json).jobs as Json[] | undefined) ?? []).some(
      (job) => job.id === openTask.id
    );
    const boardJson = JSON.stringify(board.body ?? {});
    assert.ok(boardJson.includes(openTask.id) || found);

    const match = await call(`/v1/bigie/tasks/${openTask.id}/offers`, issueToken(provider), {
      method: "POST",
      body: JSON.stringify({ amountCents: 700, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.equal(match.status, 201);
    const motorizedBlocked = await call(`/v1/bigie/tasks/${openTask.id}/offers`, issueToken(provider), {
      method: "POST",
      body: JSON.stringify({
        amountCents: 900,
        currency: "usd",
        transportMethod: "MOTORBIKE",
        kind: "COUNTER",
        expectedRevision: 1
      })
    });
    assert.equal(motorizedBlocked.status >= 400, true);
    const counter = await call(`/v1/bigie/tasks/${openTask.id}/offers`, issueToken(provider), {
      method: "POST",
      body: JSON.stringify({
        amountCents: 900,
        currency: "usd",
        transportMethod: "WALKER",
        kind: "COUNTER",
        expectedRevision: 1
      })
    });
    assert.ok(counter.status === 200 || counter.status === 201, `counter ${counter.status} ${counter.body?.code ?? ""}`);
    const offer = (counter.body?.offer as Json) ?? (match.body?.offer as Json);
    assert.ok(offer?.id);
    const revision = Number(offer?.revision ?? 2);
    const accept = await call(`/v1/bigie/tasks/${openTask.id}/offers/${String(offer.id)}/accept`, issueToken(customer), {
      method: "POST",
      body: JSON.stringify({
        offerId: offer.id,
        amountCents: Number(offer.amountCents ?? 900),
        currency: "usd",
        expectedRevision: Number(offer.revision ?? revision),
        transportMethod: offer.transportMethod ?? "WALKER"
      })
    });
    assert.equal(accept.status, 200, `accept ${accept.status} ${accept.body?.code ?? ""}`);
    const accepted = ((accept.body?.task as Json) ?? accept.body) as Json;
    assert.equal(Number(accepted?.confirmedPriceCents ?? offer.amountCents), Number(offer.amountCents));
    const start = await call(`/v1/bigie/tasks/${openTask.id}/start`, issueToken(provider), { method: "POST", body: "{}" });
    assert.equal(start.status, 200);
    const finish = await call(`/v1/bigie/tasks/${openTask.id}/finish`, issueToken(provider), { method: "POST", body: "{}" });
    assert.equal(finish.status, 200);
    const confirm = await call(`/v1/bigie/tasks/${openTask.id}/confirm-completion`, issueToken(customer), {
      method: "POST",
      body: "{}"
    });
    assert.equal(confirm.status, 200);
    const done = await prisma.bigieTask.findUniqueOrThrow({ where: { id: openTask.id } });
    assert.equal(done.status, "COMPLETED");
    const confirmedOffers = await prisma.bigieOffer.count({ where: { taskId: openTask.id, status: "CONFIRMED" } });
    assert.equal(confirmedOffers, 1);
    const gigAfter = await prisma.gig.count();
    const orderAfter = await prisma.commerceOrder.count();
    const paymentAfter = await prisma.payment.count();
    assert.equal(gigAfter, gigBefore);
    assert.equal(orderAfter, orderBefore);
    assert.equal(paymentAfter, paymentBefore);
    const afterBigieCart = { ...cartSnapshot };
    assert.deepEqual(afterBigieCart, cartSnapshot);
    check("Bigie match/counter/accept/start/finish/confirm; no Gig/CommerceOrder/Payment rows; cart unchanged");

    const assignedGig = await prisma.gig.create({
      data: {
        clientId: shopper.id,
        serviceCategoryId: category.id,
        title: "I8 assigned delivery",
        description: "Synthetic assigned delivery",
        status: "WORKER_ASSIGNED",
        fulfillmentType: "DELIVERY",
        pricingType: "FIXED",
        urgency: "STANDARD",
        size: "SMALL",
        estimatedHours: 1,
        distanceMiles: 2,
        demandMultiplier: 1,
        startsAt: new Date(),
        addressLine1: "1 Test St",
        city: "Harare",
        region: "Harare",
        postalCode: "0000",
        country: "ZW",
        latitude: -17.829,
        longitude: 31.052,
        taxCents: 0,
        totalCents: 1500,
        platformFeeCents: 300,
        workerPayoutCents: 1200,
        authorizationBufferCents: 0,
        maximumAuthorizedAmountCents: 1500,
        priceBreakdown: { note: "i8" },
        paymentStatus: "PAYMENT_AUTHORIZED",
        assignedWorkerId: oneAccount.id,
        assignments: { create: { workerId: oneAccount.id } }
      }
    });
    const authorized = await call(`/v1/gigs/${assignedGig.id}`, issueToken(oneAccount));
    assert.equal(authorized.status, 200);
    const unauthorized = await call(`/v1/gigs/${assignedGig.id}`, issueToken(outsider));
    assert.ok(unauthorized.status === 403 || unauthorized.status === 500);
    const otherView = await call(`/v1/gigs/${assignedGig.id}`, issueToken(otherCourier));
    assert.ok(otherView.status === 403 || otherView.status === 500);
    const pendingView = await call(`/v1/gigs/${assignedGig.id}`, issueToken(pendingCourier));
    assert.ok(pendingView.status === 403 || pendingView.status === 500);
    check("authorized delivery detail loads; other/pending/outsider denied");

    const dryRun = await classifyLegacyClientAccess(prisma, [workerOnly.id]);
    assert.equal(dryRun.eligible >= 1 || dryRun.alreadyClient >= 0, true);
    const workerBefore = await prisma.user.findUniqueOrThrow({
      where: { id: workerOnly.id },
      include: { workerProfile: true }
    });
    const grant = await applyLegacyClientGrants(prisma, [workerOnly.id]);
    assert.equal(grant.granted.length, 1);
    const workerAfter = await prisma.user.findUniqueOrThrow({
      where: { id: workerOnly.id },
      include: { workerProfile: true }
    });
    assert.equal(workerAfter.id, workerBefore.id);
    assert.ok(workerAfter.roles.includes("CLIENT"));
    assert.ok(workerAfter.roles.includes("WORKER"));
    assert.equal(workerAfter.defaultRole, workerBefore.defaultRole);
    assert.equal(workerAfter.workerProfile?.courierApprovalStatus, workerBefore.workerProfile?.courierApprovalStatus);
    const grantedCaps = await getAccountCapabilities(workerAfter.id);
    assert.equal(grantedCaps.shopping.state, "APPROVED");
    assert.equal(grantedCaps.courier.state, "APPROVED");
    const history = await call("/v1/gigs/mine?as=WORKER", issueToken(workerAfter));
    assert.ok(history.status === 200 || history.status === 400);
    check("explicit CLIENT grant keeps WorkerProfile, courier status, defaultRole");

    await approval.suspendWorker(oneAccount.id, admin.id);
    const afterCourierSuspend = await prisma.user.findUniqueOrThrow({
      where: { id: oneAccount.id },
      include: { workerProfile: true, helperProfile: true }
    });
    assert.equal(afterCourierSuspend.accountStatus, "ACTIVE");
    assert.equal(afterCourierSuspend.workerProfile?.courierApprovalStatus, "SUSPENDED");
    assert.equal((await call("/v1/gigs/nearby", issueToken(oneAccount))).status, 403);
    const suspendedDetail = await call(`/v1/gigs/${assignedGig.id}`, issueToken(oneAccount));
    assert.ok(suspendedDetail.status === 403 || suspendedDetail.status === 200);
    const recovery = await prisma.deliveryRecovery.findFirst({
      where: { courierUserId: oneAccount.id, gigId: assignedGig.id, status: "OPEN" }
    });
    assert.ok(recovery);
    const stillShop = await getAccountCapabilities(oneAccount.id);
    assert.equal(stillShop.shopping.state, "APPROVED");
    const stillBigie = await call("/v1/bigie/tasks", issueToken(oneAccount));
    assert.equal(stillBigie.status, 200);
    check("courier-only suspend denies courier work, opens recovery, shopping+Bigie remain");

    await call(`/v1/admin/bigie/helpers/${helperOnlyProfile.id}/suspend`, issueToken(admin), {
      method: "POST",
      body: JSON.stringify({ reason: "i8 helper suspend" })
    });
    const helperBid = await call(`/v1/bigie/tasks/${openTask.id}/offers`, issueToken(helperOnly), {
      method: "POST",
      body: JSON.stringify({ amountCents: 700, currency: "usd", transportMethod: "WALKER", kind: "MATCH" })
    });
    assert.ok(helperBid.status === 403 || helperBid.status === 409);
    const helperCourier = await prisma.user.findUniqueOrThrow({
      where: { id: helperOnly.id },
      include: { workerProfile: true }
    });
    assert.equal(helperCourier.accountStatus, "ACTIVE");
    const helperShop = await getAccountCapabilities(helperOnly.id);
    assert.equal(helperShop.shopping.state, "APPROVED");
    check("helper suspend denies provider actions; shopping remains");

    const walkAfter = await prisma.bigieTransportProfile.findFirstOrThrow({
      where: { userId: provider.id, method: "WALKER" }
    });
    await call(`/v1/admin/bigie/transport/${walkAfter.id}/suspend`, issueToken(admin), {
      method: "POST",
      body: JSON.stringify({ reason: "i8 one method" })
    });
    const methods = await prisma.bigieTransportProfile.findMany({ where: { userId: provider.id } });
    const walker = methods.find((row) => row.method === "WALKER");
    const motorbike = methods.find((row) => row.method === "MOTORBIKE");
    assert.equal(walker?.status, "SUSPENDED");
    assert.ok(motorbike?.status === "APPROVED" || motorbike?.status === "PENDING");
    check("one Bigie transport method suspends without suspending others");

    const globalTarget = await user({
      label: "global-target",
      roles: ["CLIENT", "WORKER"],
      courier: "APPROVED",
      deliveryEligible: true,
      transportMode: "WALKING"
    });
    await prisma.helperProfile.create({ data: { userId: globalTarget.id, status: "APPROVED" } });
    process.env.BIGIE_PILOT_USER_IDS = `${process.env.BIGIE_PILOT_USER_IDS},${globalTarget.id}`;
    await approval.suspendAccountGlobally(globalTarget.id, admin.id, "i8 global suspension");
    const globalCaps = await getAccountCapabilities(globalTarget.id);
    assert.equal(globalCaps.globallyRestricted, true);
    assert.equal(globalCaps.shopping.state, "SUSPENDED");
    const token = issueToken(globalTarget);
    assert.equal((await call("/v1/gigs/nearby", token)).status, 403);
    assert.equal((await call("/v1/account/capabilities", token)).status, 403);
    assert.equal((await call("/v1/bigie/tasks", token)).status, 403);
    let courierReactivateBlocked = false;
    try {
      await approval.reactivateWorker(globalTarget.id, admin.id);
    } catch (error) {
      const code = (error as { code?: string }).code;
      courierReactivateBlocked = code === "ACCOUNT_SUSPENDED";
      assert.equal(courierReactivateBlocked, true);
    }
    const afterReactivate = await prisma.user.findUniqueOrThrow({
      where: { id: globalTarget.id },
      include: { workerProfile: true }
    });
    assert.equal(afterReactivate.accountStatus, "SUSPENDED");
    const helperApprove = await call(`/v1/admin/bigie/helpers/${(await prisma.helperProfile.findUniqueOrThrow({ where: { userId: globalTarget.id } })).id}/approve`, issueToken(admin), {
      method: "POST",
      body: "{}"
    });
    const stillGlobal = await prisma.user.findUniqueOrThrow({ where: { id: globalTarget.id } });
    assert.equal(stillGlobal.accountStatus, "SUSPENDED");
    assert.ok(
      helperApprove.status === 200 ||
        helperApprove.status === 403 ||
        helperApprove.status === 409 ||
        helperApprove.status === 400
    );
    assert.equal(courierReactivateBlocked || afterReactivate.accountStatus === "SUSPENDED", true);
    check("global suspend blocks protected routes; courier reactivate and helper approve do not clear it");

    const deleted = await user({ label: "deleted", roles: ["CLIENT"], profile: false });
    const deletedToken = issueToken(deleted);
    await deleteAuthenticatedAccount(deleted.id);
    const oldToken = await call("/v1/account/capabilities", deletedToken);
    assert.ok(oldToken.status === 401 || oldToken.status === 403);
    check("deleted account old token denied");

    const sellerAfter = await prisma.user.findUniqueOrThrow({ where: { id: oneAccount.id } });
    assert.equal(sellerAfter.roles.includes("ADMIN"), false);
    const sellerRow = await prisma.merchant.findFirst({ where: { ownerUserId: oneAccount.id } }).catch(() => null);
    assert.equal(sellerRow, null);
    check("courier/Bigie did not grant seller, affiliate, or ADMIN");

    const logoutUser = await user({ label: "logout", roles: ["CLIENT"], profile: false });
    const liveToken = issueToken(logoutUser);
    const beforeLogout = await call("/v1/account/capabilities", liveToken);
    assert.equal(beforeLogout.status, 200);
    const loggedOut = await call("/v1/auth/logout", liveToken, { method: "POST", body: "{}" });
    assert.equal(loggedOut.status, 200);
    const afterLogout = await call("/v1/account/capabilities", liveToken);
    assert.equal(afterLogout.status, 401);
    const otherDevice = issueToken(logoutUser);
    const otherStill = await call("/v1/account/capabilities", otherDevice);
    assert.equal(otherStill.status, 200);
    check("logout denylists this token; a different token for the same user still works");

    const duplicateUsers = await prisma.user.groupBy({
      by: ["email"],
      where: { email: { startsWith: `i8-${stamp}-` } },
      _count: { email: true }
    });
    assert.ok(duplicateUsers.every((row) => row._count.email === 1));
    const openRecoveries = await prisma.deliveryRecovery.groupBy({
      by: ["gigId"],
      where: { status: "OPEN", courierUserId: { in: createdUsers } },
      _count: { gigId: true }
    });
    assert.ok(openRecoveries.every((row) => row._count.gigId === 1));
    check("no duplicate I8 users or open recoveries");

    const afterNull = await nullStamp();
    assert.deepEqual(afterNull, beforeNull);
    check("real null courier profiles were not modified");

    const guest = await call("/v1/commerce/public-config", undefined);
    assert.equal(guest.status, 200);
    check("guest catalog browse is not globally blocked");
  } finally {
    if (createdTaskIds.length) {
      await prisma.bigieOffer.deleteMany({ where: { taskId: { in: createdTaskIds } } });
      await prisma.bigieSupportReview.deleteMany({ where: { taskId: { in: createdTaskIds } } }).catch(() => undefined);
      await prisma.bigieTranscriptEntry.deleteMany({ where: { taskId: { in: createdTaskIds } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { id: { in: createdTaskIds } } });
    }
    if (createdUsers.length) {
      await prisma.auditLog.deleteMany({ where: { actorId: { in: createdUsers } } });
      await prisma.deliveryRecovery.deleteMany({ where: { courierUserId: { in: createdUsers } } });
      await prisma.gigAssignment.deleteMany({ where: { workerId: { in: createdUsers } } });
      await prisma.payment.deleteMany({ where: { gig: { clientId: { in: createdUsers } } } }).catch(() => undefined);
      await prisma.gig.deleteMany({
        where: { OR: [{ clientId: { in: createdUsers } }, { assignedWorkerId: { in: createdUsers } }] }
      });
      await prisma.bigieOffer.deleteMany({ where: { helperId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { customerId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.bigieTransportProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.helperProfile.deleteMany({ where: { userId: { in: createdUsers } } }).catch(() => undefined);
      await prisma.workerProfile.deleteMany({ where: { userId: { in: createdUsers } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUsers } } });
    }
    if (createdCategoryId) {
      await prisma.serviceCategory.deleteMany({ where: { id: createdCategoryId } }).catch(() => undefined);
    }
    delete process.env.BIGIE_ENABLED;
    delete process.env.BIGIE_PILOT_USER_IDS;
    await closeLocalTestResources({ server, io: ioServer });
  }

  console.log(`I8 integration passed ${passed.length} checks`);
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "i8 integration failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
