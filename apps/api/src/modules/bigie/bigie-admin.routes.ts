import { Router } from "express";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { BIGIE_TRANSPORT_METHODS, parseBigieEnabled } from "@gigflow/shared";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import {
  approveHelper,
  approveInternationalHelper,
  getHelper,
  helperOverview,
  listHelperAudit,
  listHelpersPage,
  rejectHelper,
  requestHelperCorrections,
  restoreHelper,
  revokeHelper,
  suspendHelper
} from "./helper.service.js";
import { streamIdentityDocument } from "./identity.service.js";
import {
  approveTransport,
  getTransportProfile,
  listTransportAudit,
  listTransportProfilesPage,
  rejectTransport,
  suspendTransport,
  transportOverview
} from "./transport.service.js";
import { approveVehicle, listAdminVehicles, rejectVehicle, suspendVehicle } from "./vehicle.service.js";
import { listAdminDocuments, reviewDocument, streamDocument } from "./document.service.js";
import { reportCustodyEvent } from "./custody.service.js";
import { BigieTransportMethod, BigieTransportStatus, HelperStatus } from "@prisma/client";
import {
  forceCancelBigieTask,
  getSupportReview,
  listSupportReviewAudit,
  listSupportReviewsPage,
  resolveSupportReview,
  scanBigieSupportReviews,
  supportReviewOverview,
  updateSupportReview
} from "./support-review.service.js";
import {
  getAdminTask,
  getHelperAccountSnapshot,
  listAdminTasks,
  listTaskAudit,
  taskMonitorOverview
} from "./admin-ops.service.js";

export const bigieAdminRouter = Router();

const expectedStamp = z.string().trim().max(200).optional();
const reasonSchema = z
  .object({
    reason: z.string().trim().max(500).optional(),
    expectedUpdatedAt: expectedStamp
  })
  .default({});

bigieAdminRouter.use((_req, res, next) => {
  if (!parseBigieEnabled(process.env.BIGIE_ENABLED)) {
    res.status(404).json({ error: "Not found", code: "FEATURE_DISABLED" });
    return;
  }
  next();
});

// Admin review requires ADMIN and the master flag. It does not use the customer/helper allowlist.
bigieAdminRouter.use(requireAuth, requireRole(UserRole.ADMIN));

const helperStatuses = ["DRAFT", "PENDING", "APPROVED", "CORRECTIONS_REQUIRED", "REJECTED", "SUSPENDED"] as const;
const transportStatuses = ["PENDING", "APPROVED", "REJECTED", "SUSPENDED"] as const;
const transportMethods = BIGIE_TRANSPORT_METHODS;
const taskStatuses = [
  "DRAFT",
  "OPEN_FOR_OFFERS",
  "OFFER_ACCEPTED",
  "IN_PROGRESS",
  "AWAITING_CUSTOMER_CONFIRMATION",
  "COMPLETED",
  "CANCELLED"
] as const;
const reviewStatuses = ["OPEN", "RESOLVED"] as const;
const reviewReasons = [
  "COMPLETION_DISAGREEMENT",
  "CANCEL_AFTER_START",
  "ACCEPTED_NOT_STARTED",
  "IN_PROGRESS_OVERDUE",
  "PROVIDER_SUSPENDED",
  "TRANSPORT_SUSPENDED",
  "PROVIDER_CUSTOMER_UNAVAILABLE",
  "PROVIDER_INCORRECT_PICKUP",
  "PROVIDER_GOODS_DIFFER",
  "PROVIDER_UNSAFE",
  "PROVIDER_ACCESS",
  "PROVIDER_MISSING_DAMAGED",
  "PROVIDER_UNABLE_TO_COMPLETE",
  "PROVIDER_CUSTODY_UNCERTAINTY",
  "PROVIDER_OTHER"
] as const;
const assignedFilters = ["unassigned", "assigned", "mine"] as const;

const reviewPatchSchema = z
  .object({
    assignToSelf: z.boolean().optional(),
    internalNote: z.string().trim().max(2000).optional(),
    expectedUpdatedAt: expectedStamp
  })
  .refine((value) => value.assignToSelf === true || value.internalNote !== undefined, {
    message: "Assign yourself or add a note."
  });

const resolveSchema = z.object({
  resolutionNote: z.string().trim().min(1, "Add a resolution note.").max(2000),
  expectedUpdatedAt: expectedStamp
});

const forceCancelSchema = z.object({
  reason: z.string().trim().min(1, "Add a reason before cancelling.").max(500),
  expectedUpdatedAt: expectedStamp
});

function queryValue(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function stampFrom(body: { expectedUpdatedAt?: string } | undefined): string | undefined {
  return body?.expectedUpdatedAt;
}

/**
 * Bigie support queue. One queue per Bigie task, not an account suspension and not courier approval.
 * Before any live pilot, an operator must:
 * - staff the support queue
 * - set the overdue thresholds (BIGIE_ACCEPTED_NOT_STARTED_HOURS and BIGIE_IN_PROGRESS_OVERDUE_HOURS, default 24)
 * - treat force-cancel as exceptional
 * - confirm no Bigie payment is collected
 * - confirm suspension of a provider does not suspend shopping, seller, or courier access
 */
bigieAdminRouter.get("/helpers/overview", async (_req, res, next) => {
  try {
    res.json(await helperOverview());
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/helpers", async (req, res, next) => {
  try {
    const status = queryValue(req.query.status);
    if (status && !helperStatuses.includes(status as (typeof helperStatuses)[number])) {
      res.status(422).json({ error: "Unknown helper status.", code: "VALIDATION_ERROR" });
      return;
    }
    const page = await listHelpersPage({
      status: status as HelperStatus | undefined,
      search: queryValue(req.query.q),
      cursor: queryValue(req.query.cursor),
      limit: queryValue(req.query.limit)
    });
    res.json(page);
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/helpers/:helperId/audit", async (req, res, next) => {
  try {
    res.json(await listHelperAudit(String(req.params.helperId)));
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/helpers/:helperId", async (req, res, next) => {
  try {
    const profile = await getHelper(String(req.params.helperId));
    const account = await getHelperAccountSnapshot(profile.userId);
    res.json({ profile, account });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/helpers/:helperId/approve", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await approveHelper(String(req.params.helperId), req.auth!.userId, stampFrom(req.body));
    const account = await getHelperAccountSnapshot(profile.userId);
    res.json({ profile, account });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/helpers/:helperId/corrections", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await requestHelperCorrections(
      String(req.params.helperId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/helpers/:helperId/identity-documents/:documentId/content", async (req, res, next) => {
  try {
    const file = await streamIdentityDocument({
      documentId: String(req.params.documentId),
      actorId: req.auth!.userId,
      admin: true,
      helperProfileId: String(req.params.helperId)
    });
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", "attachment");
    res.send(file.buffer);
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/helpers/:helperId/reject", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await rejectHelper(
      String(req.params.helperId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/helpers/:helperId/suspend", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await suspendHelper(
      String(req.params.helperId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    const account = await getHelperAccountSnapshot(profile.userId);
    res.json({ profile, account });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/helpers/:helperId/international", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await approveInternationalHelper(String(req.params.helperId), req.auth!.userId, stampFrom(req.body));
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/helpers/:helperId/revoke", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await revokeHelper(
      String(req.params.helperId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/helpers/:helperId/restore", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await restoreHelper(String(req.params.helperId), req.auth!.userId, stampFrom(req.body));
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/transport/overview", async (_req, res, next) => {
  try {
    res.json(await transportOverview());
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/transport", async (req, res, next) => {
  try {
    const status = queryValue(req.query.status);
    const method = queryValue(req.query.method);
    if (status && !transportStatuses.includes(status as (typeof transportStatuses)[number])) {
      res.status(422).json({ error: "Unknown transport status.", code: "VALIDATION_ERROR" });
      return;
    }
    if (method && !transportMethods.includes(method as (typeof transportMethods)[number])) {
      res.status(422).json({ error: "Unknown transport method.", code: "VALIDATION_ERROR" });
      return;
    }
    const page = await listTransportProfilesPage({
      status: status as BigieTransportStatus | undefined,
      method: method as BigieTransportMethod | undefined,
      search: queryValue(req.query.q),
      cursor: queryValue(req.query.cursor),
      limit: queryValue(req.query.limit)
    });
    res.json(page);
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/transport/:profileId/audit", async (req, res, next) => {
  try {
    res.json(await listTransportAudit(String(req.params.profileId)));
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/transport/:profileId", async (req, res, next) => {
  try {
    const profile = await getTransportProfile(String(req.params.profileId));
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/transport/:profileId/approve", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await approveTransport(String(req.params.profileId), req.auth!.userId, stampFrom(req.body));
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/transport/:profileId/reject", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await rejectTransport(
      String(req.params.profileId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/transport/:profileId/suspend", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const profile = await suspendTransport(
      String(req.params.profileId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ profile });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/transport/:profileId/vehicles", async (req, res, next) => {
  try {
    res.json(await listAdminVehicles(String(req.params.profileId)));
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/transport/:profileId/documents", async (req, res, next) => {
  try {
    res.json(await listAdminDocuments(String(req.params.profileId)));
  } catch (error) {
    next(error);
  }
});

const documentReviewSchema = z.object({
  reason: z.string().trim().max(500).optional(),
  expectedUpdatedAt: expectedStamp
});

bigieAdminRouter.post("/documents/:documentId/verify", validateBody(documentReviewSchema), async (req, res, next) => {
  try {
    const document = await reviewDocument(
      String(req.params.documentId),
      req.auth!.userId,
      "VERIFIED",
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ document });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/documents/:documentId/reject", validateBody(documentReviewSchema), async (req, res, next) => {
  try {
    const document = await reviewDocument(
      String(req.params.documentId),
      req.auth!.userId,
      "REJECTED",
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ document });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/documents/:documentId/content", async (req, res, next) => {
  try {
    const file = await streamDocument({
      documentId: String(req.params.documentId),
      actorId: req.auth!.userId,
      admin: true
    });
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", "attachment");
    res.send(file.buffer);
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/vehicles/:vehicleId/approve", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const vehicle = await approveVehicle(String(req.params.vehicleId), req.auth!.userId, stampFrom(req.body));
    res.json({ vehicle });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/vehicles/:vehicleId/reject", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const vehicle = await rejectVehicle(
      String(req.params.vehicleId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ vehicle });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/vehicles/:vehicleId/suspend", validateBody(reasonSchema), async (req, res, next) => {
  try {
    const vehicle = await suspendVehicle(
      String(req.params.vehicleId),
      req.auth!.userId,
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({ vehicle });
  } catch (error) {
    next(error);
  }
});

const custodyAdminSchema = z.object({
  kind: z.enum(["COLLECTION", "HANDOVER", "RETURN", "UNCERTAIN"]),
  publicNote: z.string().trim().max(200).optional()
});

bigieAdminRouter.post("/tasks/:taskId/custody", validateBody(custodyAdminSchema), async (req, res, next) => {
  try {
    const result = await reportCustodyEvent(req.auth!.userId, String(req.params.taskId), {
      kind: req.body.kind,
      publicNote: req.body.publicNote,
      admin: true
    });
    res.status(201).json({
      ...result,
      notice:
        "This records a reported recovery. It does not independently verify physical collection, handover, or return."
    });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/support-reviews/overview", async (_req, res, next) => {
  try {
    res.json(await supportReviewOverview());
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/support-reviews", async (req, res, next) => {
  try {
    const status = queryValue(req.query.status);
    const reason = queryValue(req.query.reason);
    const assigned = queryValue(req.query.assigned);
    if (status && !reviewStatuses.includes(status as (typeof reviewStatuses)[number])) {
      res.status(422).json({ error: "Unknown review status.", code: "VALIDATION_ERROR" });
      return;
    }
    if (reason && !reviewReasons.includes(reason as (typeof reviewReasons)[number])) {
      res.status(422).json({ error: "Unknown review reason.", code: "VALIDATION_ERROR" });
      return;
    }
    if (assigned && !assignedFilters.includes(assigned as (typeof assignedFilters)[number])) {
      res.status(422).json({ error: "Unknown assignment filter.", code: "VALIDATION_ERROR" });
      return;
    }
    const page = await listSupportReviewsPage({
      status: status as (typeof reviewStatuses)[number] | undefined,
      reason: reason as (typeof reviewReasons)[number] | undefined,
      assigned: assigned as (typeof assignedFilters)[number] | undefined,
      search: queryValue(req.query.q),
      cursor: queryValue(req.query.cursor),
      limit: queryValue(req.query.limit),
      adminId: req.auth!.userId
    });
    res.json(page);
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/support-reviews/scan", async (_req, res, next) => {
  try {
    const scan = await scanBigieSupportReviews();
    res.json(scan);
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/support-reviews/:reviewId/audit", async (req, res, next) => {
  try {
    res.json(await listSupportReviewAudit(String(req.params.reviewId)));
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/support-reviews/:reviewId", async (req, res, next) => {
  try {
    const review = await getSupportReview(String(req.params.reviewId));
    res.json({ review, incident: review.incident, currentTask: review.currentTask });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.patch("/support-reviews/:reviewId", validateBody(reviewPatchSchema), async (req, res, next) => {
  try {
    const review = await updateSupportReview(req.auth!.userId, String(req.params.reviewId), req.body);
    res.json({ review });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/support-reviews/:reviewId/resolve", validateBody(resolveSchema), async (req, res, next) => {
  try {
    const review = await resolveSupportReview(
      req.auth!.userId,
      String(req.params.reviewId),
      req.body.resolutionNote,
      stampFrom(req.body)
    );
    res.json({ review });
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/tasks/overview", async (_req, res, next) => {
  try {
    res.json(await taskMonitorOverview());
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/tasks", async (req, res, next) => {
  try {
    const status = queryValue(req.query.status);
    if (status && !taskStatuses.includes(status as (typeof taskStatuses)[number])) {
      res.status(422).json({ error: "Unknown task status.", code: "VALIDATION_ERROR" });
      return;
    }
    const page = await listAdminTasks({
      status: status as (typeof taskStatuses)[number] | undefined,
      search: queryValue(req.query.q),
      cursor: queryValue(req.query.cursor),
      limit: queryValue(req.query.limit)
    });
    res.json(page);
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/tasks/:taskId/audit", async (req, res, next) => {
  try {
    res.json(await listTaskAudit(String(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.get("/tasks/:taskId", async (req, res, next) => {
  try {
    res.json(await getAdminTask(String(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

bigieAdminRouter.post("/tasks/:taskId/force-cancel", validateBody(forceCancelSchema), async (req, res, next) => {
  try {
    const result = await forceCancelBigieTask(
      req.auth!.userId,
      String(req.params.taskId),
      req.body.reason,
      stampFrom(req.body)
    );
    res.json({
      ...result,
      notice: "Cancellation does not refund or settle a direct payment. DUTS does not collect the agreed amount."
    });
  } catch (error) {
    next(error);
  }
});
