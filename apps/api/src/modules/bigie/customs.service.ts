/**
 * Manual customs assistance.
 * This module records requests, evidence, decisions and transfers made outside DUTS.
 * It never calls a payment provider and never writes to earnings, fees, commissions or delivery status.
 */
import { createHash, randomUUID } from "node:crypto";
import { Prisma, type BigieCustomsRequest, type BigieTask } from "@prisma/client";
import {
  CUSTOMS_CLOSED_STATUSES,
  CUSTOMS_RESOLUTION_LABELS,
  CUSTOMS_STATUSES,
  customsEvidenceKinds,
  type CustomsAdminActionInput,
  type CustomsFileInput,
  type CustomsPaymentInput,
  type CustomsRequestCreateInput
} from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";
import { malwareScanBlocksUpload, scanUploadedBytes } from "../../lib/malware-scan.js";
import { afterOutboxCommit, enqueueOutboxEvent } from "../notifications/outbox.service.js";
import { sendDeliveryMessage } from "./delivery-messaging.service.js";
import { isErasedParty } from "./customs-retention.js";
import { isInternationalTask, presentCustomsDeclaration } from "./delivery-assist.js";
import { requireApprovedHelper } from "./helper.service.js";
import { decryptPrivateDocument, documentEncryptionReady, encryptPrivateDocument } from "./private-document-crypto.js";
import { parseBigieDocumentBuffer, sniffBigieDocument } from "./private-storage.js";

type Tx = Prisma.TransactionClient;
type Role = "HELPER" | "CUSTOMER" | "ADMIN";

const ACTIVE = ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"];
const REVIEWABLE = ["PENDING_REVIEW", "INFO_REQUIRED", "AWAITING_CUSTOMER"];
const MAX_DOCUMENTS = 8;
const MAX_PACKAGE_DOCUMENTS = 4;

const documentSelect = {
  id: true,
  taskId: true,
  requestId: true,
  kind: true,
  contentType: true,
  byteSize: true,
  reviewStatus: true,
  uploadedById: true,
  createdAt: true
} satisfies Prisma.BigieCustomsDocumentSelect;

const include = {
  documents: { select: documentSelect, orderBy: { createdAt: "asc" } },
  events: { orderBy: [{ createdAt: "asc" }, { id: "asc" }] },
  settlement: true
} satisfies Prisma.BigieCustomsRequestInclude;

type FullRequest = Prisma.BigieCustomsRequestGetPayload<{ include: typeof include }>;
type DocumentRow = Prisma.BigieCustomsDocumentGetPayload<{ select: typeof documentSelect }>;

function notFound(): never {
  throw new AppError("Customs request not found.", 404, "NOT_FOUND");
}

function wrongStatus(message = "That action is not available for this customs request now."): never {
  throw new AppError(message, 409, "INVALID_STATUS_TRANSITION");
}

function isClosed(status: string): boolean {
  return (CUSTOMS_CLOSED_STATUSES as string[]).includes(status);
}

function isUnique(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

export function customsUploadsAvailable(): boolean {
  return documentEncryptionReady() && (process.env.BIGIE_CUSTOMS_UPLOADS ?? "").trim().toLowerCase() !== "off";
}

// ---------- documents ----------

type PreparedDocument = { id: string; kind: string; contentType: string; byteSize: number; sha256: string; content: Uint8Array<ArrayBuffer> };

async function prepareDocument(kind: string, input: CustomsFileInput): Promise<PreparedDocument> {
  if (!customsUploadsAvailable()) {
    throw new AppError("Document upload is unavailable right now. Contact DUTS support.", 503, "DOCUMENT_UPLOAD_UNAVAILABLE");
  }
  const buffer = parseBigieDocumentBuffer(input.file);
  const { contentType } = sniffBigieDocument(buffer);
  if (input.claimedType && input.claimedType !== contentType) {
    throw new AppError("That file type is not allowed.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  if (kind === "PACKAGE_PHOTO" && !contentType.startsWith("image/")) {
    throw new AppError("Choose a photo of the package.", 422, "DOCUMENT_TYPE_REJECTED");
  }
  const scan = await scanUploadedBytes(buffer);
  if (malwareScanBlocksUpload(scan)) {
    const rejected = scan.status === "rejected";
    throw new AppError(
      rejected ? "That file was rejected by the malware scanner." : "Document scanning is unavailable.",
      rejected ? 422 : 503,
      rejected ? "DOCUMENT_MALWARE_REJECTED" : "DOCUMENT_SCAN_UNAVAILABLE"
    );
  }
  const id = randomUUID();
  return {
    id,
    kind,
    contentType,
    byteSize: buffer.length,
    sha256: createHash("sha256").update(buffer).digest("hex"),
    content: new Uint8Array(encryptPrivateDocument(buffer, `customs/${id}`))
  };
}

async function storeRequestDocument(tx: Tx, request: BigieCustomsRequest, actorId: string, doc: PreparedDocument) {
  const count = await tx.bigieCustomsDocument.count({ where: { requestId: request.id } });
  if (count >= MAX_DOCUMENTS) throw new AppError("This request has the maximum number of documents.", 409, "DOCUMENT_LIMIT");
  if (doc.kind === "ASSESSMENT" || doc.kind === "RECEIPT") {
    const reused = await tx.bigieCustomsDocument.findFirst({
      where: {
        sha256: doc.sha256,
        kind: { in: ["ASSESSMENT", "RECEIPT"] },
        requestId: { not: request.id },
        request: { status: { not: "REJECTED" } }
      },
      select: { id: true }
    });
    if (reused) throw new AppError("This document was already used for another customs request.", 409, "DUPLICATE_EVIDENCE");
  }
  return tx.bigieCustomsDocument.create({
    data: { ...doc, taskId: request.taskId, requestId: request.id, uploadedById: actorId },
    select: documentSelect
  });
}

function presentDocument(doc: DocumentRow) {
  return {
    id: doc.id,
    kind: doc.kind,
    contentType: doc.contentType,
    byteSize: doc.byteSize,
    reviewStatus: doc.reviewStatus,
    createdAt: doc.createdAt.toISOString()
  };
}

function visibleTo(role: Role, kind: string): boolean {
  if (role === "ADMIN") return true;
  if (role === "HELPER") return kind !== "PAYMENT_PROOF";
  return kind === "ASSESSMENT" || kind === "RECEIPT";
}

// ---------- presentation ----------

const CUSTOMER_EVENTS = new Set(["SUBMITTED", "ASK_CUSTOMER", "CUSTOMER_CONFIRM", "CUSTOMER_DECLINE", "APPROVE", "REJECT", "PAYMENT_RECORDED", "CLEARANCE_CONFIRMED", "RESOLVE"]);

function present(row: FullRequest, role: Role) {
  const events = row.events.filter((event) => role === "ADMIN" || (!event.internal && (role === "HELPER" || CUSTOMER_EVENTS.has(event.action))));
  return {
    id: row.id,
    taskId: row.deliveryRef,
    kind: row.kind,
    status: row.status,
    amountMinor: row.amountMinor,
    currency: row.currency,
    details: role === "CUSTOMER" ? null : row.details,
    route: row.route,
    packageInfo: row.packageInfo,
    blocksDelivery: row.blocksDelivery,
    clearance: row.clearedAt ? { clearedAt: row.clearedAt.toISOString(), basis: row.clearanceBasis } : null,
    customerDecision: row.customerDecision,
    resolution: row.resolution,
    resolvedAt: row.resolvedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    documents: row.documents.filter((doc) => visibleTo(role, doc.kind)).map(presentDocument),
    payment: row.settlement
      ? {
          kind: row.settlement.kind,
          amountMinor: row.settlement.amountMinor,
          currency: row.settlement.currency,
          paidOn: row.settlement.paidOn.toISOString().slice(0, 10),
          ...(role === "CUSTOMER" ? {} : { reference: row.settlement.reference })
        }
      : null,
    history: events.map((event) => ({
      id: event.id,
      action: event.action,
      actorRole: event.actorRole,
      fromStatus: event.fromStatus,
      toStatus: event.toStatus,
      message: role === "CUSTOMER" && (event.action === "REJECT" || event.action === "APPROVE") ? null : event.message,
      createdAt: event.createdAt.toISOString(),
      ...(role === "ADMIN" ? { actorId: event.actorId, internal: event.internal, detail: event.detail } : {})
    }))
  };
}

async function load(db: Tx | typeof prisma, id: string): Promise<FullRequest> {
  return (await db.bigieCustomsRequest.findUnique({ where: { id }, include })) ?? notFound();
}

// ---------- history and notices ----------

async function record(
  tx: Tx,
  request: { id: string; deliveryRef: string },
  actor: { id: string; role: Role },
  event: { action: string; from?: string; to?: string; message?: string | null; internal?: boolean; detail?: Prisma.InputJsonObject }
) {
  const row = await tx.bigieCustomsEvent.create({
    data: {
      requestId: request.id,
      actorId: actor.id,
      actorRole: actor.role,
      action: event.action,
      fromStatus: event.from ?? null,
      toStatus: event.to ?? null,
      message: event.message?.trim() || null,
      internal: event.internal ?? false,
      detail: event.detail
    }
  });
  if (actor.role === "ADMIN") {
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `bigie.customs.${event.action.toLowerCase()}`,
        entity: "BigieCustomsRequest",
        entityId: request.id,
        metadata: { taskId: request.deliveryRef, from: event.from ?? null, to: event.to ?? null, ...(event.detail ?? {}) }
      }
    });
  }
  return row.id;
}

async function notify(tx: Tx, request: BigieCustomsRequest, eventId: string, to: Role[], title: string, body: string) {
  const recipients: Array<{ id: string; screen: string | null }> = [];
  if (to.includes("HELPER") && !isErasedParty(request, "HELPER")) recipients.push({ id: request.helperId, screen: "HelperAccepted" });
  if (to.includes("CUSTOMER") && !isErasedParty(request, "CUSTOMER")) recipients.push({ id: request.customerId, screen: "BigieChat" });
  if (to.includes("ADMIN")) {
    const admins = await tx.user.findMany({ where: { roles: { has: "ADMIN" }, accountStatus: "ACTIVE" }, select: { id: true } });
    recipients.push(...admins.map((admin) => ({ id: admin.id, screen: "AdminCustoms" })));
  }
  for (const recipient of recipients) {
    await enqueueOutboxEvent(
      {
        eventKey: `bigie.customs.${eventId}.${recipient.id}`,
        type: "BIGIE_CUSTOMS",
        recipientUserId: recipient.id,
        taskId: request.taskId,
        title,
        body,
        screen: recipient.screen
      },
      tx
    );
  }
}

async function commit<T>(work: (tx: Tx) => Promise<T>): Promise<T> {
  const result = await prisma.$transaction(work, { timeout: 15000 });
  await afterOutboxCommit().catch(() => undefined);
  return result;
}

async function lockTask(tx: Tx, taskId: string): Promise<BigieTask | null> {
  await tx.$queryRaw`SELECT "id" FROM "BigieTask" WHERE "id" = ${taskId} FOR UPDATE`;
  return tx.bigieTask.findUnique({ where: { id: taskId } });
}

/** Same lock order as the delivery lifecycle: task first, then the customs request. */
async function lockRequest(tx: Tx, id: string): Promise<FullRequest> {
  const found = (await tx.bigieCustomsRequest.findUnique({ where: { id }, select: { taskId: true } })) ?? notFound();
  if (found.taskId) await tx.$queryRaw`SELECT "id" FROM "BigieTask" WHERE "id" = ${found.taskId} FOR UPDATE`;
  await tx.$queryRaw`SELECT "id" FROM "BigieCustomsRequest" WHERE "id" = ${id} FOR UPDATE`;
  return load(tx, id);
}

async function move(tx: Tx, row: FullRequest, data: Prisma.BigieCustomsRequestUpdateManyMutationInput) {
  const moved = await tx.bigieCustomsRequest.updateMany({ where: { id: row.id, status: row.status }, data });
  if (moved.count !== 1) wrongStatus();
}

// ---------- submission ----------

export async function createCustomsRequest(actorId: string, taskId: string, input: CustomsRequestCreateInput, admin = false) {
  const preview = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!preview || (!admin && (preview.acceptedHelperId !== actorId || preview.customerId === actorId))) {
    throw new AppError("Request not found.", 404, "NOT_FOUND");
  }
  if (!admin) await requireApprovedHelper(actorId);
  const role: Role = admin ? "ADMIN" : "HELPER";
  const replay = await prisma.bigieCustomsRequest.findUnique({
    where: { taskId_idempotencyKey: { taskId, idempotencyKey: input.idempotencyKey } },
    include
  });
  if (replay) return { request: present(replay, role), created: false };
  if (!isInternationalTask(preview)) {
    throw new AppError("Customs charges apply only to international deliveries.", 409, "CUSTOMS_NOT_INTERNATIONAL");
  }
  const doc = input.evidence ? await prepareDocument(input.kind === "ALREADY_PAID" ? "RECEIPT" : "ASSESSMENT", input.evidence) : null;

  return commit(async (tx) => {
    const task = (await lockTask(tx, taskId)) ?? notFound();
    if (!task.acceptedHelperId || (!admin && task.acceptedHelperId !== actorId)) {
      throw new AppError("Assign a Bigie before reporting a customs charge.", 409, "HELPER_REQUIRED");
    }
    const again = await tx.bigieCustomsRequest.findUnique({
      where: { taskId_idempotencyKey: { taskId, idempotencyKey: input.idempotencyKey } },
      include
    });
    if (again) return { request: present(again, role), created: false };
    if (!ACTIVE.includes(task.status)) wrongStatus("Customs charges can be reported only on an active delivery.");
    const earlier = await tx.bigieCustomsRequest.findMany({ where: { taskId, status: { not: "REJECTED" } } });
    if (earlier.some((row) => !isClosed(row.status))) {
      throw new AppError("This delivery already has an open customs request.", 409, "CUSTOMS_REQUEST_OPEN");
    }
    if (earlier.some((row) => row.amountMinor === input.amountMinor && row.currency === input.currency)) {
      throw new AppError("This customs charge was already reported for this delivery.", 409, "DUPLICATE_CUSTOMS_REQUEST");
    }
    const request = await tx.bigieCustomsRequest.create({
      data: {
        taskId,
        deliveryRef: taskId,
        helperId: task.acceptedHelperId,
        customerId: task.customerId,
        submittedById: actorId,
        idempotencyKey: input.idempotencyKey,
        kind: input.kind,
        amountMinor: input.amountMinor,
        currency: input.currency,
        details: input.details?.trim() || null,
        // An unpaid charge holds clearance. A charge already paid does not, unless an admin decides otherwise.
        blocksDelivery: input.kind === "FUNDS_NEEDED",
        route: {
          originCountry: task.locationCountry,
          originCity: task.locationCity,
          destinationCountry: task.destinationCountry,
          destinationCity: task.destinationCity
        },
        packageInfo: { ...presentCustomsDeclaration(task, task.description), parcelSize: task.parcelSize }
      }
    });
    if (doc) await storeRequestDocument(tx, request, actorId, doc);
    const eventId = await record(tx, request, { id: actorId, role }, { action: "SUBMITTED", to: "PENDING_REVIEW" });
    await notify(tx, request, eventId, ["ADMIN"], "New customs request", "A customs request needs review.");
    await notify(tx, request, eventId, ["CUSTOMER"], "Customs assistance needed", "Your delivery needs customs assistance. DUTS will review it and contact you.");
    return { request: present(await load(tx, request.id), role), created: true };
  });
}

// ---------- participants ----------

/** Support messages from the existing delivery thread. Private messages between the two sides are left out. */
async function supportMessages(taskId: string) {
  const rows = await prisma.bigieDeliveryMessage.findMany({ where: { taskId, support: true }, orderBy: { createdAt: "desc" }, take: 20 });
  return rows.reverse().map((row) => ({ id: row.id, body: row.body, createdAt: row.createdAt.toISOString() }));
}

export async function listTaskCustoms(actorId: string, taskId: string) {
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId } });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const role: Role | null = task.customerId === actorId ? "CUSTOMER" : task.acceptedHelperId === actorId ? "HELPER" : null;
  if (!role) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const rows = await prisma.bigieCustomsRequest.findMany({
    where: { taskId, ...(role === "HELPER" ? { helperId: actorId } : { customerId: actorId }) },
    include,
    orderBy: { createdAt: "desc" }
  });
  return {
    role,
    canReport: role === "HELPER" && isInternationalTask(task) && ACTIVE.includes(task.status) && rows.every((row) => isClosed(row.status)),
    uploadsAvailable: customsUploadsAvailable(),
    requests: rows.map((row) => present(row, role)),
    supportMessages: rows.length ? await supportMessages(taskId) : []
  };
}

async function helperRequest(tx: Tx, helperId: string, id: string) {
  const row = await lockRequest(tx, id);
  if (row.helperId !== helperId) notFound();
  return row;
}

async function assertHelperOwns(helperId: string, id: string) {
  const row = await prisma.bigieCustomsRequest.findUnique({ where: { id }, select: { helperId: true } });
  if (row?.helperId !== helperId) notFound();
  await requireApprovedHelper(helperId);
}

/** A closed request still takes evidence while it holds a delivery. */
function acceptsEvidence(row: BigieCustomsRequest): boolean {
  return !row.minimizedAt && (!isClosed(row.status) || row.blocksDelivery);
}

async function addDocument(tx: Tx, row: FullRequest, actor: { id: string; role: Role }, doc: PreparedDocument) {
  if (!acceptsEvidence(row)) wrongStatus();
  // Evidence only. No upload, including an official receipt, changes the clearance hold.
  await storeRequestDocument(tx, row, actor.id, doc);
  const backToReview = row.status === "INFO_REQUIRED" && actor.role === "HELPER";
  if (backToReview) await move(tx, row, { status: "PENDING_REVIEW" });
  const eventId = await record(tx, row, actor, {
    action: "DOCUMENT_ADDED",
    from: row.status,
    to: backToReview ? "PENDING_REVIEW" : row.status,
    internal: doc.kind === "PAYMENT_PROOF",
    detail: { documentId: doc.id, kind: doc.kind }
  });
  if (actor.role === "HELPER") await notify(tx, row, eventId, ["ADMIN"], "Customs document added", "A Bigie added a document to a customs request.");
}

export async function addCustomsDocument(actorId: string, id: string, input: CustomsFileInput & { kind: string }, admin = false) {
  if (!admin) await assertHelperOwns(actorId, id);
  else if (!(await prisma.bigieCustomsRequest.findUnique({ where: { id }, select: { id: true } }))) notFound();
  const doc = await prepareDocument(input.kind, input);
  const role: Role = admin ? "ADMIN" : "HELPER";
  return commit(async (tx) => {
    const row = admin ? await lockRequest(tx, id) : await helperRequest(tx, actorId, id);
    await addDocument(tx, row, { id: actorId, role }, doc);
    return { request: present(await load(tx, id), role) };
  });
}

export async function replyToCustomsRequest(helperId: string, id: string, message: string) {
  await assertHelperOwns(helperId, id);
  return commit(async (tx) => {
    const row = await helperRequest(tx, helperId, id);
    if (isClosed(row.status)) wrongStatus();
    if (row.events.filter((event) => event.action === "HELPER_REPLY").length >= 30) wrongStatus("Contact DUTS support to continue.");
    const next = row.status === "INFO_REQUIRED" ? "PENDING_REVIEW" : row.status;
    if (next !== row.status) await move(tx, row, { status: next });
    const eventId = await record(tx, row, { id: helperId, role: "HELPER" }, { action: "HELPER_REPLY", from: row.status, to: next, message });
    await notify(tx, row, eventId, ["ADMIN"], "Customs reply received", "A Bigie replied on a customs request.");
    return { request: present(await load(tx, id), "HELPER") };
  });
}

export async function respondToCustomsRequest(customerId: string, id: string, input: { decision: "CONFIRM" | "DECLINE"; message?: string }) {
  return commit(async (tx) => {
    const row = await lockRequest(tx, id);
    if (row.customerId !== customerId) notFound();
    if (row.status !== "AWAITING_CUSTOMER") wrongStatus();
    await move(tx, row, { status: "PENDING_REVIEW", customerDecision: input.decision });
    const confirmed = input.decision === "CONFIRM";
    const eventId = await record(tx, row, { id: customerId, role: "CUSTOMER" }, {
      action: confirmed ? "CUSTOMER_CONFIRM" : "CUSTOMER_DECLINE",
      from: row.status,
      to: "PENDING_REVIEW",
      message: input.message
    });
    await notify(tx, row, eventId, ["ADMIN"], "Customer replied on customs", confirmed ? "The customer confirmed a customs charge." : "The customer declined a customs charge.");
    return { request: present(await load(tx, id), "CUSTOMER") };
  });
}

// ---------- package attachments ----------

export async function addPackageDocument(customerId: string, taskId: string, input: CustomsFileInput & { kind: string }) {
  const task = await prisma.bigieTask.findFirst({ where: { id: taskId, customerId } });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  if (!isInternationalTask(task)) throw new AppError("Package attachments apply to international deliveries.", 409, "CUSTOMS_NOT_INTERNATIONAL");
  const doc = await prepareDocument(input.kind, input);
  return prisma.$transaction(async (tx) => {
    const locked = (await lockTask(tx, taskId)) ?? notFound();
    if (!["DRAFT", "OPEN_FOR_OFFERS"].includes(locked.status)) wrongStatus("Package attachments can be added only before a Bigie is assigned.");
    const existing = await tx.bigieCustomsDocument.findMany({ where: { taskId, requestId: null }, select: { ...documentSelect, sha256: true } });
    const same = existing.find((row) => row.sha256 === doc.sha256);
    if (same) return { document: presentDocument(same) };
    if (existing.length >= MAX_PACKAGE_DOCUMENTS) throw new AppError("You can add up to 4 attachments.", 409, "DOCUMENT_LIMIT");
    const saved = await tx.bigieCustomsDocument.create({ data: { ...doc, taskId, uploadedById: customerId }, select: documentSelect });
    return { document: presentDocument(saved) };
  });
}

async function packageAccess(actorId: string, taskId: string): Promise<string[]> {
  const task = await prisma.bigieTask.findUnique({ where: { id: taskId }, select: { customerId: true, acceptedHelperId: true, status: true } });
  if (!task) return [];
  if (task.customerId === actorId) return ["PACKAGE_PHOTO", "PACKAGE_DOCUMENT"];
  if (task.acceptedHelperId === actorId && ACTIVE.includes(task.status)) return ["PACKAGE_PHOTO", "PACKAGE_DOCUMENT"];
  if (task.status !== "OPEN_FOR_OFFERS") return [];
  const { getHelperJob } = await import("./offer.service.js");
  const visible = await getHelperJob(actorId, taskId).then((result) => result.job?.availability === "open").catch(() => false);
  return visible ? ["PACKAGE_PHOTO"] : [];
}

export async function listPackageDocuments(actorId: string, taskId: string, admin = false) {
  const kinds = admin ? ["PACKAGE_PHOTO", "PACKAGE_DOCUMENT"] : await packageAccess(actorId, taskId);
  if (!kinds.length) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const rows = await prisma.bigieCustomsDocument.findMany({
    where: { taskId, requestId: null, kind: { in: kinds } },
    select: documentSelect,
    orderBy: { createdAt: "asc" }
  });
  return { documents: rows.map(presentDocument) };
}

export async function readCustomsDocument(actorId: string, documentId: string, admin = false) {
  const doc = await prisma.bigieCustomsDocument.findUnique({
    where: { id: documentId },
    include: { request: { select: { helperId: true, customerId: true } } }
  });
  const missing = () => new AppError("Document not found.", 404, "NOT_FOUND");
  if (!doc) throw missing();
  if (!admin) {
    if (!doc.taskId) throw missing();
    const allowed = doc.request
      ? (doc.request.helperId === actorId && visibleTo("HELPER", doc.kind)) || (doc.request.customerId === actorId && visibleTo("CUSTOMER", doc.kind))
      : (await packageAccess(actorId, doc.taskId)).includes(doc.kind);
    if (!allowed) throw missing();
  }
  return { contentType: doc.contentType, buffer: decryptPrivateDocument(Buffer.from(doc.content), `customs/${doc.id}`) };
}

// ---------- administration ----------

const personSelect = { id: true, fullName: true, email: true, phoneNumber: true } satisfies Prisma.UserSelect;

async function people(ids: string[]) {
  const rows = await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: personSelect });
  return new Map(rows.map((row) => [row.id, row]));
}

const heldClosedWhere: Prisma.BigieCustomsRequestWhereInput = {
  status: { in: CUSTOMS_CLOSED_STATUSES },
  blocksDelivery: true,
  task: { status: { in: ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"] } }
};

export async function listCustomsForAdmin(filter?: string) {
  const where: Prisma.BigieCustomsRequestWhereInput =
    filter === "ALL"
      ? {}
      : filter && (CUSTOMS_STATUSES as readonly string[]).includes(filter)
        ? { status: filter }
        : { OR: [{ status: { notIn: CUSTOMS_CLOSED_STATUSES } }, heldClosedWhere] };
  const [rows, groups, heldClosed] = await Promise.all([
    prisma.bigieCustomsRequest.findMany({ where, orderBy: { createdAt: "desc" }, take: 200, include: { task: { select: { status: true } } } }),
    prisma.bigieCustomsRequest.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.bigieCustomsRequest.count({ where: heldClosedWhere })
  ]);
  const users = await people(rows.flatMap((row) => [row.customerId, row.helperId]));
  const counts = Object.fromEntries(groups.map((group) => [group.status, group._count._all]));
  return {
    unresolved: groups.filter((group) => !isClosed(group.status)).reduce((sum, group) => sum + group._count._all, heldClosed),
    counts,
    requests: rows.map((row) => ({
      id: row.id,
      taskId: row.deliveryRef,
      deliveryStatus: row.task?.status ?? "DELETED",
      kind: row.kind,
      status: row.status,
      amountMinor: row.amountMinor,
      currency: row.currency,
      route: row.route,
      blocksDelivery: row.blocksDelivery,
      customerDecision: row.customerDecision,
      createdAt: row.createdAt.toISOString(),
      customer: users.get(row.customerId) ?? null,
      helper: users.get(row.helperId) ?? null
    }))
  };
}

export async function getCustomsForAdmin(id: string) {
  const row = await load(prisma, id);
  const users = await people([row.customerId, row.helperId, ...row.events.map((event) => event.actorId)]);
  const task = row.taskId ? await prisma.bigieTask.findUnique({ where: { id: row.taskId }, select: { status: true } }) : null;
  const view = present(row, "ADMIN");
  return {
    request: {
      ...view,
      deliveryStatus: task?.status ?? "DELETED",
      clearanceNote: row.clearanceNote,
      retention: {
        detachedAt: row.detachedAt?.toISOString() ?? null,
        minimizedAt: row.minimizedAt?.toISOString() ?? null,
        retainUntil: row.retainUntil?.toISOString() ?? null
      },
      customer: users.get(row.customerId) ?? null,
      helper: users.get(row.helperId) ?? null,
      packageDocuments: row.taskId ? (await listPackageDocuments("", row.taskId, true)).documents : [],
      supportMessages: row.taskId && !row.minimizedAt ? await supportMessages(row.taskId) : [],
      history: view.history.map((event) => ({ ...event, actorName: users.get(event.actorId ?? "")?.fullName ?? null }))
    }
  };
}

export async function contactCustomsParties(adminId: string, id: string, body: string) {
  const row = await load(prisma, id);
  if (!row.taskId || row.minimizedAt) wrongStatus("This record is kept for audit only.");
  await sendDeliveryMessage(adminId, row.taskId, body, true);
  await commit(async (tx) => {
    const eventId = await record(tx, row, { id: adminId, role: "ADMIN" }, { action: "CONTACT", message: body, internal: true });
    await notify(tx, row, eventId, ["HELPER", "CUSTOMER"], "Message from DUTS", "DUTS sent a message about customs on this delivery.");
  });
  return getCustomsForAdmin(id);
}

function hasVerifiedEvidence(row: FullRequest): boolean {
  const kinds: string[] = customsEvidenceKinds(row.kind);
  return row.documents.some((doc) => kinds.includes(doc.kind) && doc.reviewStatus === "VERIFIED");
}

export async function reviewCustomsDocument(adminId: string, id: string, documentId: string, decision: "VERIFIED" | "REJECTED") {
  await commit(async (tx) => {
    const row = await lockRequest(tx, id);
    if (!acceptsEvidence(row)) wrongStatus();
    const doc = row.documents.find((item) => item.id === documentId) ?? notFound();
    if (row.settlement && decision === "REJECTED" && doc.reviewStatus === "VERIFIED") {
      wrongStatus("Verified evidence cannot be rejected after a payment is recorded.");
    }
    await tx.bigieCustomsDocument.update({ where: { id: documentId }, data: { reviewStatus: decision, reviewedById: adminId, reviewedAt: new Date() } });
    await record(tx, row, { id: adminId, role: "ADMIN" }, {
      action: decision === "VERIFIED" ? "DOCUMENT_VERIFIED" : "DOCUMENT_REJECTED",
      internal: true,
      detail: { documentId, kind: doc.kind }
    });
  });
  return getCustomsForAdmin(id);
}

export async function actOnCustomsRequest(adminId: string, id: string, input: CustomsAdminActionInput) {
  const actor = { id: adminId, role: "ADMIN" as const };
  await commit(async (tx) => {
    const row = await lockRequest(tx, id);
    if (row.minimizedAt) wrongStatus("This record is kept for audit only.");
    const step = async (to: string, data: Prisma.BigieCustomsRequestUpdateManyMutationInput, message?: string, detail?: Prisma.InputJsonObject) => {
      await move(tx, row, { ...data, status: to });
      return record(tx, row, actor, { action: input.action, from: row.status, to, message, detail });
    };
    switch (input.action) {
      case "NOTE":
        await record(tx, row, actor, { action: "NOTE", message: input.message, internal: true });
        return;
      case "HOLD": {
        if (!input.blocksDelivery) {
          throw new AppError("Confirm customs clearance to remove this hold.", 409, "CLEARANCE_REQUIRED");
        }
        if (row.blocksDelivery) return;
        const task = row.taskId ? await tx.bigieTask.findUnique({ where: { id: row.taskId }, select: { status: true } }) : null;
        if (!task || !ACTIVE.includes(task.status)) wrongStatus("Only an active delivery can be put on hold.");
        await move(tx, row, { blocksDelivery: true, clearedAt: null, clearedById: null, clearanceBasis: null, clearanceNote: null, retainUntil: null });
        const eventId = await record(tx, row, actor, { action: "HOLD_ON", detail: { blocksDelivery: true } });
        await notify(tx, row, eventId, ["HELPER"], "Customs update", "DUTS put this delivery on hold for customs.");
        return;
      }
      case "CONFIRM_CLEARANCE": {
        if (row.clearedAt) wrongStatus("Customs clearance is already confirmed.");
        if (row.kind === "FUNDS_NEEDED" && [...REVIEWABLE, "APPROVED"].includes(row.status)) {
          wrongStatus("Record the payment, reject the request, or record another outcome before confirming clearance.");
        }
        const byDocument = input.basis === "CLEARANCE_DOCUMENT";
        if (byDocument) {
          const doc = row.documents.find((item) => item.id === input.documentId);
          if (!doc || doc.kind !== "SUPPORTING" || doc.reviewStatus !== "VERIFIED") {
            throw new AppError("Choose a verified supporting document that shows the goods were released. A payment receipt is not clearance.", 409, "CLEARANCE_EVIDENCE_REQUIRED");
          }
        }
        await move(tx, row, {
          blocksDelivery: false,
          clearedAt: new Date(),
          clearedById: adminId,
          clearanceBasis: input.basis,
          clearanceNote: input.message,
          retainUntil: null
        });
        const eventId = await record(tx, row, actor, {
          action: "CLEARANCE_CONFIRMED",
          detail: { basis: input.basis, ...(byDocument && input.documentId ? { documentId: input.documentId } : {}) }
        });
        await notify(tx, row, eventId, ["HELPER", "CUSTOMER"], "Customs clearance confirmed", "DUTS confirmed that customs released the goods.");
        return;
      }
      case "APPROVE": {
        if (!REVIEWABLE.includes(row.status)) wrongStatus();
        if (!hasVerifiedEvidence(row)) {
          throw new AppError(
            row.kind === "ALREADY_PAID" ? "Verify an official receipt before approving." : "Verify a customs assessment or receipt before approving.",
            409,
            "EVIDENCE_REQUIRED"
          );
        }
        const eventId = await step("APPROVED", {}, input.message);
        await notify(tx, row, eventId, ["HELPER"], "Customs request approved", "DUTS approved your customs request. No payment has been recorded yet.");
        return;
      }
      case "REJECT": {
        if (![...REVIEWABLE, "APPROVED"].includes(row.status)) wrongStatus();
        // Rejecting a claim does not establish clearance. Any hold stays until clearance is confirmed.
        const eventId = await step("REJECTED", { resolvedAt: new Date() }, input.message);
        await notify(tx, row, eventId, ["HELPER"], "Customs request rejected", "DUTS rejected your customs request. Open the delivery for details.");
        await notify(tx, row, `${eventId}.c`, ["CUSTOMER"], "Customs update", "The customs request on your delivery was closed.");
        return;
      }
      case "REQUEST_INFO": {
        if (!REVIEWABLE.includes(row.status)) wrongStatus();
        const eventId = await step("INFO_REQUIRED", {}, input.message);
        await notify(tx, row, eventId, ["HELPER"], "More information needed", "DUTS needs more information for your customs request.");
        return;
      }
      case "ASK_CUSTOMER": {
        if (!["PENDING_REVIEW", "INFO_REQUIRED"].includes(row.status)) wrongStatus();
        const eventId = await step("AWAITING_CUSTOMER", { customerDecision: null }, input.message);
        await notify(tx, row, eventId, ["CUSTOMER"], "Confirm customs charge", "Please review the customs charge on your delivery.");
        await notify(tx, row, eventId, ["HELPER"], "Customs update", "DUTS is waiting for the customer to confirm the customs charge.");
        return;
      }
      case "RESOLVE": {
        if (isClosed(row.status)) wrongStatus();
        const cleared = input.resolution === "CLEARED";
        if (cleared && !row.clearedAt) {
          throw new AppError("Confirm customs clearance before resolving as cleared.", 409, "CLEARANCE_REQUIRED");
        }
        if (cleared && row.kind === "FUNDS_NEEDED" && row.status === "FUNDS_SENT" && !row.documents.some((doc) => doc.kind === "RECEIPT" && doc.reviewStatus !== "REJECTED")) {
          throw new AppError("Add the final official receipt before resolving.", 409, "RECEIPT_REQUIRED");
        }
        if (!cleared && !input.message) throw new AppError("Describe the agreed resolution.", 422, "VALIDATION_ERROR");
        // Goods that were not cleared stay on hold until DUTS arranges the next step.
        const eventId = await step(
          "RESOLVED",
          {
            resolution: input.resolution,
            resolvedAt: new Date(),
            ...(cleared || input.resolution === "OTHER"
              ? {}
              : { blocksDelivery: true, clearedAt: null, clearedById: null, clearanceBasis: null, clearanceNote: null })
          },
          input.message ?? CUSTOMS_RESOLUTION_LABELS[input.resolution],
          { resolution: input.resolution }
        );
        await notify(tx, row, eventId, ["HELPER", "CUSTOMER"], "Customs issue resolved", "DUTS marked the customs issue on this delivery as resolved.");
        return;
      }
    }
  });
  return getCustomsForAdmin(id);
}

export async function recordCustomsPayment(adminId: string, id: string, input: CustomsPaymentInput) {
  const paidOn = new Date(`${input.paidOn}T00:00:00.000Z`);
  if (Number.isNaN(paidOn.getTime()) || paidOn.toISOString().slice(0, 10) !== input.paidOn || paidOn.getTime() > Date.now() + 86_400_000) {
    throw new AppError("Enter the date the payment was made.", 422, "VALIDATION_ERROR");
  }
  const reference = input.reference.trim();
  const referenceKey = reference.toUpperCase().replace(/[\s\-_/.]+/g, "");
  if (referenceKey.length < 3) throw new AppError("Enter the payment reference.", 422, "VALIDATION_ERROR");

  const check = (existing: { requestId: string; amountMinor: number; currency: string; referenceKey: string }) => {
    if (existing.requestId !== id || existing.amountMinor !== input.amountMinor || existing.currency !== input.currency || existing.referenceKey !== referenceKey) {
      throw new AppError("This payment key was already used for a different payment.", 409, "IDEMPOTENCY_CONFLICT");
    }
  };
  const replay = await prisma.bigieCustomsSettlement.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (replay) {
    check(replay);
    return { ...(await getCustomsForAdmin(id)), created: false };
  }
  const doc = input.evidence ? await prepareDocument("PAYMENT_PROOF", input.evidence) : null;
  let created: boolean;
  try {
    created = await commit(async (tx) => {
      const row = await lockRequest(tx, id);
      if (row.settlement) {
        if (row.settlement.idempotencyKey === input.idempotencyKey) {
          check(row.settlement);
          return false;
        }
        throw new AppError("A payment is already recorded for this customs request.", 409, "DUPLICATE_PAYMENT");
      }
      if (row.status !== "APPROVED") wrongStatus("Approve the customs request before recording a payment.");
      if (!hasVerifiedEvidence(row)) throw new AppError("Verify the supporting evidence first.", 409, "EVIDENCE_REQUIRED");
      if (await tx.bigieCustomsSettlement.findUnique({ where: { referenceKey }, select: { id: true } })) {
        throw new AppError("This payment reference was already recorded.", 409, "DUPLICATE_PAYMENT");
      }
      const next = row.kind === "ALREADY_PAID" ? "REIMBURSED" : "FUNDS_SENT";
      if (doc) await storeRequestDocument(tx, row, adminId, doc);
      await tx.bigieCustomsSettlement.create({
        data: {
          requestId: id,
          kind: next,
          amountMinor: input.amountMinor,
          currency: input.currency,
          reference,
          referenceKey,
          paidOn,
          documentId: doc?.id ?? null,
          idempotencyKey: input.idempotencyKey,
          recordedById: adminId
        }
      });
      await move(tx, row, { status: next });
      const eventId = await record(tx, row, { id: adminId, role: "ADMIN" }, {
        action: "PAYMENT_RECORDED",
        from: row.status,
        to: next,
        detail: { amountMinor: input.amountMinor, currency: input.currency, reference, paidOn: input.paidOn }
      });
      await notify(
        tx,
        row,
        eventId,
        ["HELPER"],
        next === "REIMBURSED" ? "Customs reimbursement recorded" : "Customs funds sent",
        next === "REIMBURSED" ? "DUTS recorded your customs reimbursement." : "DUTS recorded that customs funds were sent. Upload the official receipt after paying."
      );
      return true;
    });
  } catch (error) {
    if (isUnique(error)) throw new AppError("This payment reference was already recorded.", 409, "DUPLICATE_PAYMENT");
    throw error;
  }
  return { ...(await getCustomsForAdmin(id)), created };
}
