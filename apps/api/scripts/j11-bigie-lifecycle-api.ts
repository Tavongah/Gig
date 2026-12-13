/**
 * J1.1 supplementary Bigie checks on the live loopback API.
 * Does not print emails, phones, or tokens.
 */
import "./local-regression-isolate.js";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const fixtures = JSON.parse(readFileSync(join(tmpdir(), "duts-j11", "browser-fixtures.json"), "utf8")) as {
  password: string;
  users: Record<string, { id: string; email: string }>;
};
const api = process.env.J11_API_URL ?? "http://127.0.0.1:4011/v1";
const taskId = process.env.J11_TASK_ID;
if (!taskId) throw new Error("J11_TASK_ID required");

async function login(email: string) {
  const response = await fetch(`${api}/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email, password: fixtures.password })
  });
  const body = (await response.json()) as { token?: string; error?: string; code?: string };
  if (!response.ok || !body.token) throw new Error(`login failed ${response.status}`);
  return body.token;
}

async function call(token: string, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  headers.set("authorization", `Bearer ${token}`);
  const response = await fetch(`${api}${path}`, { ...init, headers });
  const text = await response.text();
  return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : null };
}

const tokenC = await login(fixtures.users.providerC.email);
const jobsC = await call(tokenC, "/bigie/helpers/jobs?limit=50");
const cJobs = ((jobsC.body?.jobs as Array<{ id: string }>) ?? []).map((job) => job.id);
const cSees = cJobs.includes(taskId);
console.log(JSON.stringify({ providerCSeesWalkerTask: cSees, jobCount: cJobs.length }));
if (cSees) process.exitCode = 1;

const tokenCustomer = await login(fixtures.users.customer.email);
const mine = await call(tokenCustomer, `/bigie/tasks/${taskId}`);
const offers = (mine.body?.task as { offers?: Array<{ id: string; amountCents: number; revision: number; transportMethod: string; helperName?: string }> })?.offers ?? [];
const offerB = offers.find((offer) => offer.amountCents === 550);
const offerA = offers.find((offer) => offer.amountCents === 500);
console.log(
  JSON.stringify({
    offerCount: offers.length,
    hasMatch500: Boolean(offerA),
    hasCounter550: Boolean(offerB),
    methods: offers.map((offer) => offer.transportMethod)
  })
);

if (offerB) {
  const stale = await call(tokenCustomer, `/bigie/tasks/${taskId}/offers/${offerB.id}/accept`, {
    method: "POST",
    body: JSON.stringify({
      offerId: offerB.id,
      amountCents: 600,
      currency: "usd",
      expectedRevision: 1,
      transportMethod: "WALKER"
    })
  });
  console.log(JSON.stringify({ staleAcceptStatus: stale.status, staleCode: stale.body?.code ?? stale.body?.error ?? null }));
}

const tokenA = await login(fixtures.users.providerA.email);
const selfBid = await call(tokenCustomer, `/bigie/tasks/${taskId}/offers`, {
  method: "POST",
  body: JSON.stringify({ amountCents: 500, currency: "usd", transportMethod: "WALKER" })
});
console.log(JSON.stringify({ customerSelfBidStatus: selfBid.status, customerSelfBidCode: selfBid.body?.code ?? null }));

const { prisma } = await import("../src/config/prisma.js");
const task = await prisma.bigieTask.findUnique({
  where: { id: taskId },
  select: { id: true, status: true, preferredMethod: true, customerOfferCents: true }
});
const gigFromTask = await prisma.gig.count({ where: { id: taskId } });
const orders = await prisma.commerceOrder.count({
  where: { customerId: fixtures.users.customer.id, createdAt: { gte: new Date(Date.now() - 30 * 60 * 1000) } }
});
const payments = await prisma.payment.count({
  where: { createdAt: { gte: new Date(Date.now() - 30 * 60 * 1000) }, gig: { clientId: fixtures.users.customer.id } }
});
console.log(
  JSON.stringify({
    taskStatus: task?.status,
    preferredMethod: task?.preferredMethod,
    customerOfferCents: task?.customerOfferCents,
    gigRowWithTaskId: gigFromTask,
    recentCustomerOrders: orders,
    recentCustomerGigPayments: payments
  })
);
await prisma.$disconnect();
