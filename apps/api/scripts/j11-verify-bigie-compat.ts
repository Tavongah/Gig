/**
 * J1.1: prove Walker + small + light fixtures match the board BEFORE the browser walk.
 * Customer chip must be Walker (not Car, not Choose for me). Provider C CAR-only must not qualify.
 * Does not print emails, phones, tokens, or connection strings.
 *
 * Run: npx tsx scripts/j11-verify-bigie-compat.ts
 */
import "./local-regression-isolate.js";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyBigieInput,
  bigiePrompt,
  createBigieConversation
} from "@gigflow/shared";

process.env.BIGIE_ENABLED = "true";

type FixtureUser = { id: string; email: string; label: string };
type Fixtures = {
  password: string;
  users: Record<string, FixtureUser>;
};

const fixtureFile = join(tmpdir(), "duts-j11", "browser-fixtures.json");
if (!existsSync(fixtureFile)) {
  throw new Error("J1.1 fixtures missing. Run j11-browser-fixtures.ts first.");
}
const fixtures = JSON.parse(readFileSync(fixtureFile, "utf8")) as Fixtures;
const customer = fixtures.users.customer;
const providerA = fixtures.users.providerA;
const providerB = fixtures.users.providerB;
const providerC = fixtures.users.providerC;
if (!customer || !providerA || !providerB || !providerC) {
  throw new Error("J1.1 fixtures are missing Bigie users.");
}

process.env.BIGIE_PILOT_USER_IDS = [customer.id, providerA.id, providerB.id, providerC.id].join(",");

let chat = createBigieConversation();
chat = applyBigieInput(chat, { optionKey: "PICKUP" }).conversation;
chat = applyBigieInput(chat, { text: "Collect a sealed parcel in Avondale" }).conversation;
chat = applyBigieInput(chat, {
  place: { label: "Avondale Post Office", area: "Avondale", city: "Harare", country: "ZW" }
}).conversation;
chat = applyBigieInput(chat, { optionKey: "handoff_no" }).conversation;
chat = applyBigieInput(chat, { optionKey: "asap" }).conversation;
chat = applyBigieInput(chat, { optionKey: "instructions_none" }).conversation;
chat = applyBigieInput(chat, { optionKey: "contact_no" }).conversation;
chat = applyBigieInput(chat, { optionKey: "PACKAGE" }).conversation;
chat = applyBigieInput(chat, { optionKey: "SMALL" }).conversation;
chat = applyBigieInput(chat, { optionKey: "LIGHT" }).conversation;
chat = applyBigieInput(chat, { optionKey: "handling_none" }).conversation;
assert.equal(chat.step, "transport");
const transportPrompt = bigiePrompt(chat);
const transportKeys = (transportPrompt.options ?? []).map((option) => option.key);
assert.equal(transportKeys.includes("WALKER"), true, "Walker must be offered after small+light");
assert.equal(transportKeys.includes("CAR"), true, "Car remains on the chip list; the browser must not pick it");
assert.equal(transportKeys.includes("CHOOSE"), true);
chat = applyBigieInput(chat, { optionKey: "WALKER" }).conversation;
assert.equal(chat.fields.preferredMethod, "WALKER");
assert.equal(chat.fields.recommendTransport, false);
assert.equal(chat.fields.parcelSize, "SMALL");
assert.equal(chat.fields.weightBand, "LIGHT");
const priced = applyBigieInput(chat, { text: "5.00" });
assert.equal(priced.accepted, true);
assert.equal(priced.conversation.fields.customerOfferCents, 500);
console.log("PASS conversation offers Walker after small+light; selecting Walker sets preferredMethod");

type Json = Record<string, unknown>;
let server: Server | undefined;
let probeTaskId: string | undefined;

async function main() {
  const { prisma } = await import("../src/config/prisma.js");
  const { issueToken } = await import("../src/modules/auth/auth.service.js");
  const { createApp } = await import("../src/app.js");
  const { Server: SocketServer } = await import("socket.io");
  const { closeLocalTestResources } = await import("./local-regression-guard.js");

  const httpServer = createServer();
  const io = new SocketServer(httpServer, { cors: { origin: true } });
  const app = createApp(io);
  httpServer.removeAllListeners("request");
  httpServer.on("request", app);
  await new Promise<void>((resolveListen) => httpServer.listen(0, "127.0.0.1", () => resolveListen()));
  server = httpServer;
  const port = (httpServer.address() as AddressInfo).port;

  function tokenFor(userId: string) {
    return issueToken({ id: userId, roles: ["CLIENT"], accountStatus: "ACTIVE", defaultRole: "CLIENT" });
  }

  async function call(path: string, init: RequestInit, userId: string) {
    const headers = new Headers(init.headers);
    if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
    headers.set("authorization", `Bearer ${tokenFor(userId)}`);
    headers.set("x-duts-test-ns", "j11-compat");
    const response = await fetch(`http://127.0.0.1:${port}${path}`, { ...init, headers });
    const text = await response.text();
    return { status: response.status, body: text ? (JSON.parse(text) as Json) : null };
  }

  try {
    const draft = await call("/v1/bigie/drafts", {
      method: "POST",
      body: JSON.stringify({ idempotencyKey: `j11-compat-${Date.now()}` })
    }, customer.id);
    assert.equal(draft.status, 201, "draft create");
    const task = draft.body?.task as Json;
    probeTaskId = String(task.id);

    const patch = await call(`/v1/bigie/tasks/${probeTaskId}`, {
      method: "PATCH",
      body: JSON.stringify({
        category: "PICKUP",
        handoff: false,
        description: "Collect a sealed parcel from the counter.",
        publicDescription: "Collect a sealed parcel in Avondale.",
        privateInstructions: "Gate code stays private",
        preferredTime: "As soon as possible",
        contactShareConsent: false,
        itemCategory: "PACKAGE",
        parcelSize: "SMALL",
        sizeDeclared: true,
        weightBand: "LIGHT",
        handlingNotes: "",
        preferredMethod: "WALKER",
        recommendTransport: false,
        customerOfferCents: 500,
        location: {
          label: "Avondale Post Office",
          area: "Avondale",
          city: "Harare",
          country: "ZW"
        }
      })
    }, customer.id);
    assert.equal(patch.status, 200, "draft patch");
    const patched = patch.body?.task as Json;
    assert.equal(patched.preferredMethod, "WALKER");
    assert.equal(patched.recommendTransport, false);
    assert.equal(patched.parcelSize, "SMALL");
    assert.equal(patched.weightBand, "LIGHT");

    const confirm = await call(`/v1/bigie/tasks/${probeTaskId}/confirm`, { method: "POST", body: "{}" }, customer.id);
    assert.equal(confirm.status, 200, "confirm");
    assert.equal((confirm.body?.task as Json).status, "OPEN_FOR_OFFERS");

    async function jobIds(userId: string) {
      const listed = await call("/v1/bigie/helpers/jobs?limit=50", {}, userId);
      assert.equal(listed.status, 200, "jobs list");
      const jobs = (listed.body?.jobs as Json[]) ?? [];
      return jobs.map((job) => String(job.id));
    }

    const idsA = await jobIds(providerA.id);
    const idsB = await jobIds(providerB.id);
    const idsC = await jobIds(providerC.id);
    assert.equal(idsA.includes(probeTaskId!), true, "Provider A WALKER must see the Walker task");
    assert.equal(idsB.includes(probeTaskId!), true, "Provider B WALKER must see the Walker task");
    assert.equal(idsC.includes(probeTaskId!), false, "Provider C CAR-only must not see the Walker task");

    const privateA = await call(`/v1/bigie/helpers/jobs/${probeTaskId}`, {}, providerA.id);
    const openJob = privateA.body?.job as Json;
    assert.equal(openJob?.privateInstructions, null);
    assert.equal(openJob?.contactNumber, null);
    assert.equal(openJob?.disclosure, "redacted");

    const carBid = await call(`/v1/bigie/tasks/${probeTaskId}/offers`, {
      method: "POST",
      body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "CAR" })
    }, providerC.id);
    assert.equal(carBid.status >= 400, true, "CAR bid on Walker task is refused");

    await call(`/v1/bigie/tasks/${probeTaskId}/cancel`, {
      method: "POST",
      body: JSON.stringify({ reason: "J1.1 compatibility probe" })
    }, customer.id);

    const dir = join(tmpdir(), "duts-j11");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "compat.json"),
      JSON.stringify(
        {
          ok: true,
          preferredMethod: "WALKER",
          parcelSize: "SMALL",
          weightBand: "LIGHT",
          providerA: "qualifies",
          providerB: "qualifies",
          providerC: "does-not-qualify",
          probeCancelled: true
        },
        null,
        2
      )
    );
    console.log("PASS API board: A and B qualify on Walker; C CAR-only does not");
  } finally {
    if (probeTaskId) {
      await prisma.bigieOffer.deleteMany({ where: { taskId: probeTaskId } }).catch(() => undefined);
      await prisma.bigieTask.deleteMany({ where: { id: probeTaskId } }).catch(() => undefined);
    }
    await closeLocalTestResources({ server, io });
  }
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "compat failed";
  console.error(message.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[email]"));
  process.exitCode = 1;
});
