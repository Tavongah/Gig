/**
 * Local API and sample data for testing the customs release candidate on a phone.
 * Listens on 127.0.0.1:4016 with outbound providers disabled. Refuses any non-local database.
 * The generated password is written to the OS temp folder.
 * Run from apps/api: npx tsx scripts/local-customs-device-test.ts
 */
import "./local-regression-isolate.js";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { samplePdf } from "./sample-pdf.js";

const dir = join(tmpdir(), "duts-customs-rc");
const stateFile = join(dir, "local-test.json");
mkdirSync(dir, { recursive: true });
const state: { key: string; password: string } = existsSync(stateFile)
  ? JSON.parse(readFileSync(stateFile, "utf8"))
  : { key: randomBytes(32).toString("base64"), password: `Rc${randomBytes(5).toString("hex")}9A` };
writeFileSync(stateFile, JSON.stringify(state, null, 2));

Object.assign(process.env, {
  PORT: "4016",
  BIGIE_ENABLED: "true",
  BIGIE_ACCESS: "public",
  BIGIE_DOCUMENT_ENCRYPTION_KEY: state.key,
  BIGIE_DOCUMENT_ENCRYPTION_KEY_VERSION: "local-rc",
  BIGIE_INTERNATIONAL_CHECKOUT: "",
  BIGIE_INTERNATIONAL_CHECKOUT_LIVE: "",
  BIGIE_STAFF_STRIPE_TEST: "",
  NOTIFICATION_TRANSPORT: "mock",
  OUTBOX_WORKER_ENABLED: "true"
});

const { prisma } = await import("../src/config/prisma.js");
const { hashPassword } = await import("../src/lib/password.js");
const { issueBigiePins } = await import("../src/modules/bigie/bigie-pins.js");
const customs = await import("../src/modules/bigie/customs.service.js");
const { purgeCustomsRecord } = await import("../src/modules/bigie/customs-retention.js");

const passwordHash = await hashPassword(state.password);
const user = (slug: string, fullName: string, role: "CLIENT" | "ADMIN" = "CLIENT") => {
  const email = `rc-${slug}@example.com`;
  const data = { fullName, passwordHash, roles: [role], defaultRole: role, accountStatus: "ACTIVE" as const, profileCompleted: true, emailVerified: true, country: "ZW", browsingCountry: "ZW", city: "Harare" };
  return prisma.user.upsert({ where: { email }, update: data, create: { email, ...data } });
};
const admin = await user("admin", "Sample Admin", "ADMIN");
const customer = await user("customer", "Sample Customer");
const bigie = await user("bigie", "Sample Bigie");
const ids = [admin.id, customer.id, bigie.id];
await prisma.helperProfile.upsert({
  where: { userId: bigie.id },
  update: { status: "APPROVED" },
  create: { userId: bigie.id, status: "APPROVED", identityVerifiedAt: new Date(), dateOfBirth: new Date("1990-01-01") }
});

// Each start resets this sample data only.
for (const { id } of await prisma.bigieCustomsRequest.findMany({ where: { customerId: customer.id }, select: { id: true } })) {
  await prisma.$transaction((tx) => purgeCustomsRecord(tx, id));
}
await prisma.outboxEvent.deleteMany({ where: { recipientUserId: { in: ids } } });
await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
await prisma.bigieTask.deleteMany({ where: { customerId: customer.id } });

const pins: string[] = [];
async function delivery(text: string, from: string, country: string, status: "IN_PROGRESS" | "OFFER_ACCEPTED" = "IN_PROGRESS") {
  const id = randomUUID();
  const issued = issueBigiePins(id);
  pins.push(`${text}: pickup ${issued.pickupPin}, delivery ${issued.deliveryPin}`);
  await prisma.bigieTask.create({
    data: {
      id, customerId: customer.id, idempotencyKey: id, status, category: "PICKUP", handoff: true, requestKind: "PRODUCT_COLLECTION",
      description: text, publicDescription: text, preferredTime: "As soon as possible", itemCategory: "OTHER", parcelSize: "SMALL", sizeDeclared: true, weightBand: "LIGHT",
      locationLabel: from, locationCity: from, locationCountry: country, destinationLabel: "Harare", destinationCity: "Harare", destinationCountry: "ZW",
      deliveryScope: "INTERNATIONAL", deliveryReach: "INTERNATIONAL", serviceability: "MANUAL", customerOfferCents: 4000, confirmedPriceCents: 4000, paymentCurrency: "USD",
      declaredValueCents: 15000, declaredCurrency: "USD", declaredItemQuantity: 4, approxWeightGrams: 3500, crossBorderAcknowledged: true,
      acceptedHelperId: bigie.id, confirmedAt: new Date(), pickupPin: issued.pickupHash, deliveryPin: issued.deliveryHash,
      ...(status === "IN_PROGRESS" ? { startedAt: new Date(), pickupConfirmedAt: new Date() } : {})
    }
  });
  return id;
}

await delivery("4 cotton shirts", "Johannesburg", "ZA");
await delivery("3 textbooks", "Johannesburg", "ZA", "OFFER_ACCEPTED");
const held = await delivery("2 pairs of shoes", "London", "GB");
const evidence = { file: samplePdf(`Sample assessment ${randomUUID()}`, 2).toString("base64"), claimedType: "application/pdf" };
const { request } = await customs.createCustomsRequest(bigie.id, held, { idempotencyKey: randomUUID(), kind: "FUNDS_NEEDED", amountMinor: 2500, currency: "USD", evidence });
const doc = await prisma.bigieCustomsDocument.findFirstOrThrow({ where: { requestId: request.id } });
await customs.reviewCustomsDocument(admin.id, request.id, doc.id, "VERIFIED");
await customs.actOnCustomsRequest(admin.id, request.id, { action: "APPROVE" });

writeFileSync(join(dir, "sample-receipt.pdf"), samplePdf(`Sample receipt ${randomUUID()}`, 2));
writeFileSync(join(dir, "accounts.txt"), [`Accounts: ${[customer, bigie, admin].map((u) => u.email).join(", ")}`, `Password: ${state.password}`, ...pins].join("\n"));
console.log(`Sample accounts and a sample PDF are in ${dir}`);

await import("./local-loopback-api.js");
