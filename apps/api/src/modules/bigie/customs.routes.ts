import { Router, type Request, type RequestHandler, type Response } from "express";
import { UserRole } from "@prisma/client";
import {
  bigieLocationConfirmSchema,
  customsAdminActionSchema,
  customsAdminDocumentSchema,
  customsCustomerResponseSchema,
  customsDocumentReviewSchema,
  customsDocumentUploadSchema,
  customsPaymentSchema,
  customsReplySchema,
  customsRequestCreateSchema,
  packageDocumentUploadSchema,
  parseBigieEnabled
} from "@gigflow/shared";
import { AppError } from "../../lib/errors.js";
import { renderPdfPage } from "./pdf-preview.js";
import { requireAuth, requireCustomerAccess, requireRole } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { requireActiveBigieAccount, requireBigiePilot, requireBigieRateLimit } from "./bigie-guard.js";
import * as customs from "./customs.service.js";
import { confirmMeetingPlaces } from "./location-confirm.service.js";

type Handler = (req: Request, actorId: string, id: string, res: Response) => Promise<unknown>;

function handle(work: Handler): RequestHandler {
  return async (req, res, next) => {
    try {
      const body = await work(req, req.auth!.userId, String(req.params.id ?? ""), res);
      if (body !== undefined) res.json(body);
    } catch (error) {
      next(error);
    }
  };
}

async function sendFile(req: Request, res: Response, actorId: string, id: string, admin: boolean) {
  const file = await customs.readCustomsDocument(actorId, id, admin);
  res.setHeader("Cache-Control", "private, no-store");
  if (req.query.format === "page") {
    if (file.contentType !== "application/pdf") throw new AppError("Only PDF documents have pages.", 400, "PREVIEW_UNSUPPORTED");
    const page = Number(req.query.page ?? 1);
    return renderPdfPage(file.buffer, Number.isInteger(page) && page > 0 ? page : 1);
  }
  // Previews stay in memory, so no token goes into an image URL.
  if (req.query.format === "data") return { contentType: file.contentType, dataUrl: `data:${file.contentType};base64,${file.buffer.toString("base64")}` };
  res.setHeader("Content-Type", file.contentType);
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Disposition", "attachment");
  res.send(file.buffer);
}

const participant = [requireAuth, requireCustomerAccess, requireActiveBigieAccount];
const helper = [...participant, requireBigiePilot];
const uploadLimit = requireBigieRateLimit("customs_upload");

export const customsRouter = Router();

customsRouter.get("/tasks/:id", ...participant, handle((_req, actor, id) => customs.listTaskCustoms(actor, id)));
customsRouter.post("/tasks/:id", ...helper, uploadLimit, validateBody(customsRequestCreateSchema), handle(async (req, actor, id, res) => {
  const result = await customs.createCustomsRequest(actor, id, req.body);
  res.status(result.created ? 201 : 200);
  return result;
}));
customsRouter.post("/tasks/:id/location", ...participant, validateBody(bigieLocationConfirmSchema), handle((req, actor, id) => confirmMeetingPlaces(actor, id, req.body)));
customsRouter.get("/tasks/:id/package", ...participant, handle((_req, actor, id) => customs.listPackageDocuments(actor, id)));
customsRouter.post("/tasks/:id/package", ...participant, uploadLimit, validateBody(packageDocumentUploadSchema), handle(async (req, actor, id, res) => {
  const result = await customs.addPackageDocument(actor, id, req.body);
  res.status(201);
  return result;
}));
customsRouter.get("/documents/:id", ...participant, handle((req, actor, id, res) => sendFile(req, res, actor, id, false)));
customsRouter.post("/requests/:id/documents", ...helper, uploadLimit, validateBody(customsDocumentUploadSchema), handle(async (req, actor, id, res) => {
  const result = await customs.addCustomsDocument(actor, id, req.body);
  res.status(201);
  return result;
}));
customsRouter.post("/requests/:id/reply", ...helper, validateBody(customsReplySchema), handle((req, actor, id) => customs.replyToCustomsRequest(actor, id, req.body.message)));
customsRouter.post("/requests/:id/response", ...participant, validateBody(customsCustomerResponseSchema), handle((req, actor, id) => customs.respondToCustomsRequest(actor, id, req.body)));

export const customsAdminRouter = Router();

customsAdminRouter.use((_req, res, next) => {
  if (!parseBigieEnabled(process.env.BIGIE_ENABLED)) {
    res.status(404).json({ error: "Not found", code: "FEATURE_DISABLED" });
    return;
  }
  next();
});
customsAdminRouter.use(requireAuth, requireRole(UserRole.ADMIN));
customsAdminRouter.get("/", handle((req) => customs.listCustomsForAdmin(typeof req.query.status === "string" ? req.query.status : undefined)));
customsAdminRouter.get("/documents/:id", handle((req, actor, id, res) => sendFile(req, res, actor, id, true)));
customsAdminRouter.post("/tasks/:id", validateBody(customsRequestCreateSchema), handle(async (req, actor, id, res) => {
  const result = await customs.createCustomsRequest(actor, id, req.body, true);
  res.status(result.created ? 201 : 200);
  return result;
}));
customsAdminRouter.get("/:id", handle((_req, _actor, id) => customs.getCustomsForAdmin(id)));
customsAdminRouter.post("/:id/actions", validateBody(customsAdminActionSchema), handle((req, actor, id) => customs.actOnCustomsRequest(actor, id, req.body)));
customsAdminRouter.post("/:id/documents", validateBody(customsAdminDocumentSchema), handle((req, actor, id) => customs.addCustomsDocument(actor, id, req.body, true)));
customsAdminRouter.post("/:id/documents/:documentId/review", validateBody(customsDocumentReviewSchema), handle((req, actor, id) =>
  customs.reviewCustomsDocument(actor, id, String(req.params.documentId), req.body.decision)
));
customsAdminRouter.post("/:id/contact", validateBody(customsReplySchema), handle((req, actor, id) => customs.contactCustomsParties(actor, id, req.body.message)));
customsAdminRouter.post("/:id/payment", validateBody(customsPaymentSchema), handle((req, actor, id) => customs.recordCustomsPayment(actor, id, req.body)));
