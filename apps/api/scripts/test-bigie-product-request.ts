/**
 * A product request is one Bigie task. Purchasing on the customer's behalf stays blocked.
 * Run: npx tsx scripts/test-bigie-product-request.ts
 */
import "./local-regression-isolate.js";
import { assertLocalRegressionDatabase, closeLocalTestResources } from "./local-regression-guard.js";
import "./local-regression-guard-autorun.js";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { config } from "dotenv";

process.env.NODE_ENV = "test";
process.env.BIGIE_ENABLED = "true";
process.env.BIGIE_MOTORIZED_ENABLED = "true";

const here = dirname(fileURLToPath(import.meta.url));
config({ path: resolve(here, "../.env") });
assertLocalRegressionDatabase();

const passed: string[] = [];
function check(name: string) {
  passed.push(name);
  console.log(`PASS ${name}`);
}

async function main() {
  const importsDir = resolve(here, "../src/modules/cross-border");
  for (const name of readdirSync(importsDir)) {
    if (!name.endsWith(".ts")) continue;
    const source = readFileSync(resolve(importsDir, name), "utf8");
    assert.equal(source.includes("BigieProductRequest"), false, name);
    assert.equal(source.includes("marketplace-delivery"), false, name);
  }
  check("imports stay outside Bigie product requests");

  const { prisma } = await import("../src/config/prisma.js");
  const { createBigieDraft, updateBigieDraft, confirmBigieTask } = await import("../src/modules/bigie/bigie.service.js");
  const { submitBigieOffer, acceptBigieOffer, listHelperJobs } = await import("../src/modules/bigie/offer.service.js");
  const { createPurchase } = await import("../src/modules/bigie/purchase.service.js");
  const { createDraftPolicy, activatePolicy } = await import("../src/modules/bigie/finance.service.js");
  const stamp = Date.now();
  const emails = [`req-customer-${stamp}@example.com`, `req-van-${stamp}@example.com`, `req-walk-${stamp}@example.com`];
  let policyId: string | null = null;

  try {
    const customer = await prisma.user.create({
      data: { email: emails[0]!, fullName: "Request Customer", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW" }
    });
    const walker = await prisma.user.create({
      data: { email: emails[2]!, fullName: "Request Walker", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW", latitude: -17.82, longitude: 31.05 }
    });
    const walkerHelper = await prisma.helperProfile.create({ data: { userId: walker.id, status: "APPROVED" } });
    await prisma.bigieTransportProfile.create({ data: { helperProfileId: walkerHelper.id, userId: walker.id, method: "WALKER", status: "APPROVED" } });
    const vanUser = await prisma.user.create({
      data: { email: emails[1]!, fullName: "Request Van", roles: ["CLIENT"], defaultRole: "CLIENT", accountStatus: "ACTIVE", country: "ZW", browsingCountry: "ZW", latitude: -17.82, longitude: 31.05 }
    });
    const vanHelper = await prisma.helperProfile.create({ data: { userId: vanUser.id, status: "APPROVED" } });
    const vanProfile = await prisma.bigieTransportProfile.create({ data: { helperProfileId: vanHelper.id, userId: vanUser.id, method: "VAN", status: "APPROVED" } });
    const vehicle = await prisma.bigieTransportVehicle.create({
      data: {
        transportProfileId: vanProfile.id,
        userId: vanUser.id,
        method: "VAN",
        plateLast4: "R401",
        plateFingerprint: createHash("sha256").update(`${vanUser.email}:R401`).digest("hex"),
        status: "APPROVED"
      }
    });
    const later = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
    await prisma.bigieTransportDocument.createMany({
      data: [
        { transportProfileId: vanProfile.id, userId: vanUser.id, kind: "LICENCE", objectKey: `test/${vanUser.id}/licence`, contentType: "image/png", byteSize: 8, uploadedById: vanUser.id, reviewStatus: "VERIFIED", expiresAt: later },
        { transportProfileId: vanProfile.id, vehicleId: vehicle.id, userId: vanUser.id, kind: "REGISTRATION", objectKey: `test/${vanUser.id}/registration`, contentType: "image/png", byteSize: 8, uploadedById: vanUser.id, reviewStatus: "VERIFIED", expiresAt: later },
        { transportProfileId: vanProfile.id, vehicleId: vehicle.id, userId: vanUser.id, kind: "INSURANCE", objectKey: `test/${vanUser.id}/insurance`, contentType: "image/png", byteSize: 8, uploadedById: vanUser.id, reviewStatus: "VERIFIED", expiresAt: later },
        { transportProfileId: vanProfile.id, vehicleId: vehicle.id, userId: vanUser.id, kind: "SUITABILITY_PHOTO", objectKey: `test/${vanUser.id}/photo`, contentType: "image/png", byteSize: 8, uploadedById: vanUser.id, reviewStatus: "VERIFIED" }
      ]
    });

    const draft = await createBigieDraft(customer.id, `product-${stamp}`);
    await assert.rejects(
      updateBigieDraft(customer.id, draft.id, {
        description: "Bring a gun tonight please",
        requestKind: "CUSTOM_PRODUCT_REQUEST"
      })
    );
    await updateBigieDraft(customer.id, draft.id, {
      category: "PICKUP",
      handoff: true,
      requestKind: "CUSTOM_PRODUCT_REQUEST",
      description: "Buy 2kg rice from the shop. Preferred brand Probrands.",
      publicDescription: "2kg rice. Preferred brand Probrands.",
      privateInstructions: "Ask for the sealed bag at the counter.",
      preferredTime: "As soon as possible",
      recommendTransport: true,
      sizeDeclared: false,
      itemCategory: "OTHER",
      customerOfferCents: 800,
      pickupArrangement: "MEETING_POINT",
      deliveryArrangement: "HOME",
      location: { label: "Sam Levy's Village", area: "Borrowdale", line: "12 Private Close", city: "Harare", country: "ZW" },
      destination: { label: "Belvedere", area: "Belvedere", line: "4 Quiet Road", city: "Bulawayo", country: "ZW" }
    });
    const confirmed = await confirmBigieTask(customer.id, draft.id);
    assert.equal(confirmed.task.requestKind, "CUSTOM_PRODUCT_REQUEST");
    assert.equal(confirmed.task.deliveryReach, "CITY_TO_CITY");
    assert.equal(confirmed.task.pickupArrangement, "MEETING_POINT");
    assert.equal(confirmed.task.deliveryArrangement, "HOME");
    assert.equal(confirmed.task.customerOfferCents, 800);
    assert.equal(await prisma.gig.count({ where: { clientId: customer.id } }), 0);
    assert.equal(await prisma.bigiePurchase.count({ where: { taskId: draft.id } }), 0);
    await assert.rejects(updateBigieDraft(customer.id, draft.id, { deliveryArrangement: "MEETING_POINT" }));
    check("a custom product request is one city-to-city task and the arrangement is locked");

    const jobs = await listHelperJobs(vanUser.id, {});
    const shown = jobs.jobs.find((job) => job.id === draft.id);
    assert.equal(shown?.requestLabel, "Custom product request");
    assert.equal(shown?.pickupArrangement, "MEETING_POINT");
    assert.equal(shown?.hasCollectionNote, true);
    assert.equal(JSON.stringify(shown).includes("12 Private Close"), false);
    assert.equal(JSON.stringify(shown).includes("4 Quiet Road"), false);
    const walkerJobs = await listHelperJobs(walker.id, {});
    assert.equal(walkerJobs.jobs.some((job) => job.id === draft.id), false);
    check("a van can see the request without the street, and an unknown size stays off a walker");

    const agreed = await submitBigieOffer(vanUser.id, draft.id, {
      amountCents: 800,
      currency: "usd",
      transportMethod: "VAN",
      kind: "MATCH",
      coverageConfirmed: true,
      arrangementsAccepted: true,
      selectedVehicleId: vehicle.id
    });
    assert.equal(agreed.offer.acceptedPickupArrangement, "MEETING_POINT");
    assert.equal(agreed.offer.acceptedDeliveryArrangement, "HOME");
    await prisma.bigieTask.update({ where: { id: draft.id }, data: { deliveryArrangement: "MEETING_POINT" } });
    await assert.rejects(
      acceptBigieOffer(customer.id, draft.id, agreed.offer.id, {
        offerId: agreed.offer.id,
        amountCents: 800,
        currency: "usd",
        expectedRevision: agreed.offer.revision,
        transportMethod: "VAN",
        arrangementsAccepted: true
      }),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, "ARRANGEMENTS_CHANGED");
        return true;
      }
    );
    await prisma.bigieTask.update({ where: { id: draft.id }, data: { deliveryArrangement: "HOME" } });
    check("a Bigie agreement is kept, and a changed arrangement cannot be accepted");

    const intakeAdmin = await prisma.user.create({
      data: { email: `req-admin-${stamp}@example.com`, fullName: "Request Admin", roles: ["ADMIN"], defaultRole: "ADMIN", accountStatus: "ACTIVE", country: "ZW" }
    });
    emails.push(intakeAdmin.email);
    const { openBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
    await openBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id);
    const purchase = await createPurchase(customer.id, {
      taskId: draft.id,
      productDescription: "2kg rice",
      quantity: 1,
      estimatedProductAmountMinor: 500,
      currency: "usd"
    });
    assert.equal(purchase.purchase.execution, "NOT_PERMITTED");
    assert.equal(purchase.purchase.purchasePermitted, false);
    assert.equal(purchase.purchase.executionBlockReason, "NO_APPROVED_MERCHANT_PAYOUT");
    check("buying for the customer stays blocked without funded reimbursement");

    const feeDraft = await createBigieDraft(customer.id, `fee-${stamp}`);
    await updateBigieDraft(customer.id, feeDraft.id, {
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
      location: { label: "Avondale", area: "Avondale", city: "Harare", country: "ZW" },
      destination: { label: "Belvedere", area: "Belvedere", city: "Harare", country: "ZW" }
    });
    await confirmBigieTask(customer.id, feeDraft.id);
    await prisma.bigieTask.update({ where: { id: feeDraft.id }, data: { customerOfferCents: 40 } });
    const historical = await prisma.bigieOffer.create({
      data: {
        taskId: feeDraft.id,
        helperId: walker.id,
        amountCents: 40,
        currency: "usd",
        status: "PROPOSED",
        transportMethod: "WALKER",
        kind: "MATCH",
        acceptedPickupArrangement: "HOME",
        acceptedDeliveryArrangement: "HOME"
      }
    });
    const offer = { offer: historical };
    assert.equal(offer.offer.acceptedPickupArrangement, "HOME");
    assert.equal(offer.offer.acceptedDeliveryArrangement, "HOME");
    const drafted = await createDraftPolicy(customer.id, {
      service: "SEND_AND_DELIVER",
      basis: "PERCENTAGE_WITH_MINIMUM",
      currency: "usd",
      percentageBps: 2000,
      fixedMinor: 0,
      minimumMinor: 50,
      version: 9000 + (stamp % 1000),
      effectiveFrom: new Date(Date.now() - 60_000).toISOString()
    });
    policyId = drafted.policy.id;
    await activatePolicy(customer.id, policyId);
    await assert.rejects(
      acceptBigieOffer(customer.id, feeDraft.id, offer.offer.id, {
        offerId: offer.offer.id,
        amountCents: 40,
        currency: "usd",
        expectedRevision: offer.offer.revision ?? 1,
        transportMethod: "WALKER",
        arrangementsAccepted: true
      }),
      (error: unknown) => {
        assert.equal((error as { code?: string }).code, "COMMISSION_EXCEEDS_SERVICE");
        return true;
      }
    );
    check("a customer cannot accept a fee that the commission rule rejects");
  } finally {
    const intakeAdmin = await prisma.user.findUnique({ where: { email: `req-admin-${stamp}@example.com` }, select: { id: true } });
    if (intakeAdmin) {
      const { closeBuyAndDeliverIntakeForIsolatedTest } = await import("../src/modules/bigie/commercial-activation.service.js");
      await closeBuyAndDeliverIntakeForIsolatedTest(intakeAdmin.id).catch(() => undefined);
    }
    if (policyId) await prisma.bigieCommissionPolicy.delete({ where: { id: policyId } }).catch(() => undefined);
    const people = await prisma.user.findMany({ where: { email: { in: emails } }, select: { id: true } });
    const ids = people.map((person) => person.id);
    if (ids.length) {
      const tasks = await prisma.bigieTask.findMany({ where: { customerId: { in: ids } }, select: { id: true } });
      const taskIds = tasks.map((task) => task.id);
      if (taskIds.length) {
        await prisma.bigiePurchase.deleteMany({ where: { taskId: { in: taskIds } } }).catch(() => undefined);
        await prisma.bigieFinancialSnapshot.deleteMany({ where: { taskId: { in: taskIds } } }).catch(() => undefined);
      }
      await prisma.user.deleteMany({ where: { id: { in: ids } } }).catch(() => undefined);
    }
    await closeLocalTestResources();
  }
  console.log(`\n${passed.length} checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
