import { Router } from "express";
import { z } from "zod";
import { GigStatus, UserRole } from "@prisma/client";
import { prisma } from "../../config/prisma.js";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import {
  approveWorker,
  getWorkerApplication,
  listAllGigs,
  listPendingWorkers,
  reactivateWorker,
  rejectWorker,
  setIdentityVerificationStatus,
  suspendAccountGlobally,
  unsuspendAccountGlobally,
  suspendWorker
} from "./worker-approval.service.js";
import {
  actOnDeliveryRecovery,
  claimDeliveryRecovery,
  deliveryRecoveryOverview,
  getDeliveryRecovery,
  listDeliveryRecoveriesPage,
  listDeliveryRecoveryAudit,
  listOperationsModules,
  noteDeliveryRecovery,
  resolveDeliveryRecovery
} from "../gigs/delivery-recovery.service.js";
import { getCancellationPolicy } from "../gigs/cancellation-policy.service.js";
import { MODERATION_ACTIONS, listContentReportsForAdmin, resolveContentReport } from "../safety/safety.service.js";
import { setAppStoreReviewer, setDemonstrationMerchant } from "../safety/reviewer.service.js";

export const adminRouter = Router();

adminRouter.use(requireAuth, requireRole(UserRole.ADMIN));

adminRouter.get("/overview", async (_req, res, next) => {
  try {
    const [users, workers, pendingWorkers, openGigs, completedGigs, revenue, commissionSetting, cancelPolicy] =
      await Promise.all([
        prisma.user.count(),
        prisma.workerProfile.count(),
        prisma.workerProfile.count({
          where: {
            courierApprovalStatus: "PENDING",
            user: { accountStatus: { notIn: ["SUSPENDED", "DELETED"] }, roles: { has: UserRole.WORKER } }
          }
        }),
        prisma.gig.count({
          where: {
            status: {
              in: [
                GigStatus.POSTED,
                GigStatus.SEARCHING_FOR_WORKER,
                GigStatus.WORKER_SELECTED,
                GigStatus.WORKER_ASSIGNED,
                GigStatus.WORKER_EN_ROUTE,
                GigStatus.WORKER_ARRIVED,
                GigStatus.IN_PROGRESS,
                GigStatus.WAITING_EXTRA_TIME_APPROVAL,
                GigStatus.WAITING_CUSTOMER_CONFIRMATION
              ]
            }
          }
        }),
        prisma.gig.count({ where: { status: "COMPLETED" } }),
        prisma.payment.aggregate({ _sum: { platformFeeCents: true, amountCents: true } }),
        prisma.commissionSetting.findFirst({ orderBy: { effectiveFrom: "desc" } }),
        getCancellationPolicy()
      ]);

    res.json({
      users,
      workers,
      pendingWorkers,
      openGigs,
      completedGigs,
      grossVolumeCents: revenue._sum.amountCents ?? 0,
      platformRevenueCents: revenue._sum.platformFeeCents ?? 0,
      commissionRate: commissionSetting ? Number(commissionSetting.rate) : 0.2,
      cancellationFeePercent: cancelPolicy.cancellationFeePercent,
      cancellationGraceMinutes: cancelPolicy.cancellationGraceMinutes
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/users", async (req, res, next) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status.trim().toUpperCase() : "";
    const allowed = new Set(["ACTIVE", "SUSPENDED", "DELETED", "PENDING_APPROVAL", "APPROVED", "REJECTED"]);
    const tombstoneWhere = {
      email: { startsWith: "deleted+" },
      fullName: "Deleted User"
    };
    const users = await prisma.user.findMany({
      where:
        status === "DELETED"
          ? { OR: [{ accountStatus: "DELETED" }, tombstoneWhere] }
          : status === "SUSPENDED"
            ? { accountStatus: "SUSPENDED", NOT: tombstoneWhere }
            : allowed.has(status)
              ? { accountStatus: status as never }
              : undefined,
      select: {
        id: true,
        email: true,
        fullName: true,
        roles: true,
        defaultRole: true,
        isVerified: true,
        accountStatus: true,
        createdAt: true,
        workerProfile: { select: { completedGigCount: true, availabilityStatus: true } }
      },
      orderBy: { createdAt: "desc" },
      take: 100
    });
    res.json({
      users: users.map((user) => ({
        ...user,
        displayStatus:
          user.accountStatus === "DELETED" ||
          (user.email.startsWith("deleted+") && user.email.endsWith("@deleted.local") && user.fullName === "Deleted User")
            ? "DELETED"
            : user.accountStatus
      }))
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/categories", async (_req, res, next) => {
  try {
    const categories = await prisma.serviceCategory.findMany({ orderBy: { name: "asc" } });
    res.json({ categories });
  } catch (error) {
    next(error);
  }
});

const commissionSchema = z.object({
  rate: z.number().min(0.05).max(0.35)
});

const platformSettingsSchema = z.object({
  cancellationFeePercent: z.number().min(0).max(1).optional(),
  cancellationGraceMinutes: z.number().int().min(1).max(60).optional()
});

adminRouter.get("/settings/cancellation", async (_req, res, next) => {
  try {
    const policy = await getCancellationPolicy();
    res.json({ policy });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/settings/cancellation", validateBody(platformSettingsSchema), async (req, res, next) => {
  try {
    const current = await getCancellationPolicy();
    const updated = await prisma.platformSetting.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        cancellationFeePercent: req.body.cancellationFeePercent ?? current.cancellationFeePercent,
        cancellationGraceMinutes: req.body.cancellationGraceMinutes ?? current.cancellationGraceMinutes
      },
      update: {
        ...(req.body.cancellationFeePercent !== undefined
          ? { cancellationFeePercent: req.body.cancellationFeePercent }
          : {}),
        ...(req.body.cancellationGraceMinutes !== undefined
          ? { cancellationGraceMinutes: req.body.cancellationGraceMinutes }
          : {})
      }
    });
    res.json({
      policy: {
        cancellationFeePercent: Number(updated.cancellationFeePercent),
        cancellationGraceMinutes: updated.cancellationGraceMinutes
      }
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/workers/pending", async (_req, res, next) => {
  try {
    const workers = await listPendingWorkers();
    res.json({ workers });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/workers/:workerId", async (req, res, next) => {
  try {
    const workerId = String(req.params.workerId);
    const worker = await getWorkerApplication(workerId);
    res.json({ worker });
  } catch (error) {
    next(error);
  }
});

const identityStatusSchema = z.object({
  status: z.enum(["PENDING", "APPROVED", "REJECTED"])
});

adminRouter.post(
  "/workers/:workerId/identity-status",
  validateBody(identityStatusSchema),
  async (req, res, next) => {
    try {
      const workerId = String(req.params.workerId);
      const worker = await setIdentityVerificationStatus(workerId, req.body.status);
      res.json({ worker });
    } catch (error) {
      next(error);
    }
  }
);

const rejectSchema = z.object({ reason: z.string().max(500).optional() });
const suspensionSchema = z.object({ reason: z.string().trim().min(8).max(500) }).strict();

adminRouter.post("/workers/:workerId/approve", async (req, res, next) => {
  try {
    const workerId = String(req.params.workerId);
    const worker = await approveWorker(workerId, req.auth!.userId);
    res.json({ worker });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/workers/:workerId/reject", validateBody(rejectSchema), async (req, res, next) => {
  try {
    const workerId = String(req.params.workerId);
    const worker = await rejectWorker(workerId, req.auth!.userId, req.body.reason);
    res.json({ worker });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/workers/:workerId/suspend", validateBody(rejectSchema), async (req, res, next) => {
  try {
    const workerId = String(req.params.workerId);
    const worker = await suspendWorker(workerId, req.auth!.userId, req.body.reason);
    res.json({ worker });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/accounts/:userId/suspend", validateBody(suspensionSchema), async (req, res, next) => {
  try {
    const user = await suspendAccountGlobally(String(req.params.userId), req.auth!.userId, req.body.reason);
    res.json({ user, scope: "GLOBAL" });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/accounts/:userId/unsuspend", validateBody(suspensionSchema), async (req, res, next) => {
  try {
    const user = await unsuspendAccountGlobally(String(req.params.userId), req.auth!.userId, req.body.reason);
    res.json({ user, scope: "GLOBAL" });
  } catch (error) {
    next(error);
  }
});

const moderationSchema = z
  .object({
    action: z.enum(MODERATION_ACTIONS),
    note: z.string().trim().max(1000).optional()
  })
  .strict();

const reviewerFlagSchema = z.object({ userId: z.string().uuid(), enabled: z.boolean() }).strict();
const demonstrationMerchantSchema = z.object({ merchantId: z.string().uuid(), enabled: z.boolean() }).strict();

adminRouter.post("/safety/reviewers", validateBody(reviewerFlagSchema), async (req, res, next) => {
  try {
    res.json(await setAppStoreReviewer(req.body.userId, req.body.enabled, req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/safety/demonstration-merchants", validateBody(demonstrationMerchantSchema), async (req, res, next) => {
  try {
    res.json(await setDemonstrationMerchant(req.body.merchantId, req.body.enabled, req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/safety/reports", async (req, res, next) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    res.json(await listContentReportsForAdmin(status));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/safety/reports/:reportId/resolve", validateBody(moderationSchema), async (req, res, next) => {
  try {
    res.json(
      await resolveContentReport({
        reportId: String(req.params.reportId),
        adminId: req.auth!.userId,
        action: req.body.action,
        note: req.body.note
      })
    );
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/operations", async (_req, res, next) => {
  try {
    res.json(await listOperationsModules());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/operations/alerts", async (_req, res, next) => {
  try {
    const { listOperationalAlerts } = await import("../notifications/ops-alerts.service.js");
    res.json(await listOperationalAlerts());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/operations/alerts/:id/ack", async (req, res, next) => {
  try {
    const { acknowledgeOperationalAlert } = await import("../notifications/ops-alerts.service.js");
    const packedId = decodeURIComponent(String(req.params.id));
    res.json(await acknowledgeOperationalAlert(req.auth!.userId, packedId));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/operations/notification-health", async (_req, res, next) => {
  try {
    const { notificationDeliveryHealth, listFailedOutboxEvents } = await import("../notifications/outbox.service.js");
    const health = await notificationDeliveryHealth();
    const failed = await listFailedOutboxEvents(50);
    res.json({ health, failed: failed.events });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/operations/outbox/:id/replay", async (req, res, next) => {
  try {
    const { replayOutboxEvent } = await import("../notifications/outbox.service.js");
    res.json(await replayOutboxEvent(req.auth!.userId, String(req.params.id)));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/delivery-recoveries/overview", async (_req, res, next) => {
  try {
    res.json(await deliveryRecoveryOverview());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/delivery-recoveries", async (req, res, next) => {
  try {
    const status = req.query.status === "RESOLVED" || req.query.status === "OPEN" ? req.query.status : undefined;
    const assigned =
      req.query.assigned === "unassigned" || req.query.assigned === "assigned" || req.query.assigned === "mine"
        ? req.query.assigned
        : undefined;
    const custodyKnown =
      req.query.custodyKnown === "true" ? true : req.query.custodyKnown === "false" ? false : undefined;
    const limitRaw = typeof req.query.limit === "string" ? Number.parseInt(req.query.limit, 10) : undefined;
    const page = await listDeliveryRecoveriesPage({
      status,
      assigned,
      custodyKnown,
      search: typeof req.query.q === "string" ? req.query.q : undefined,
      cursor: typeof req.query.cursor === "string" ? req.query.cursor : undefined,
      limit: Number.isFinite(limitRaw) ? limitRaw : undefined,
      adminId: req.auth!.userId
    });
    res.json(page);
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/delivery-recoveries/:recoveryId/audit", async (req, res, next) => {
  try {
    res.json(await listDeliveryRecoveryAudit(String(req.params.recoveryId)));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/delivery-recoveries/:recoveryId", async (req, res, next) => {
  try {
    const detail = await getDeliveryRecovery(String(req.params.recoveryId));
    res.json(detail);
  } catch (error) {
    next(error);
  }
});

const recoveryWriteSchema = z
  .object({
    reason: z.string().max(500).optional(),
    expectedUpdatedAt: z.string().min(1).max(40).optional()
  })
  .default({});

adminRouter.post("/delivery-recoveries/:recoveryId/note", validateBody(recoveryWriteSchema), async (req, res, next) => {
  try {
    const recovery = await noteDeliveryRecovery(
      String(req.params.recoveryId),
      req.auth!.userId,
      req.body.reason ?? "",
      req.body.expectedUpdatedAt
    );
    res.json({ recovery, resolved: false });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/delivery-recoveries/:recoveryId/claim", validateBody(recoveryWriteSchema), async (req, res, next) => {
  try {
    const recovery = await claimDeliveryRecovery(
      String(req.params.recoveryId),
      req.auth!.userId,
      req.body.expectedUpdatedAt
    );
    res.json({ recovery });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/delivery-recoveries/:recoveryId/actions/:action", validateBody(recoveryWriteSchema), async (req, res, next) => {
  try {
    const result = await actOnDeliveryRecovery(
      String(req.params.recoveryId),
      req.auth!.userId,
      String(req.params.action),
      req.body.expectedUpdatedAt
    );
    res.json(result);
  } catch (error) {
    next(error);
  }
});

adminRouter.post(
  "/delivery-recoveries/:recoveryId/resolve",
  validateBody(z.object({ resolution: z.string().min(1).max(80), expectedUpdatedAt: z.string().min(1).max(40).optional() })),
  async (req, res, next) => {
    try {
      const recovery = await resolveDeliveryRecovery(
        String(req.params.recoveryId),
        req.auth!.userId,
        req.body.resolution,
        req.body.expectedUpdatedAt
      );
      res.json({ recovery });
    } catch (error) {
      next(error);
    }
  }
);

adminRouter.post("/workers/:workerId/reactivate", async (req, res, next) => {
  try {
    const workerId = String(req.params.workerId);
    const worker = await reactivateWorker(workerId, req.auth!.userId);
    res.json({ worker });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/gigs", async (req, res, next) => {
  try {
    const status = typeof req.query.status === "string" ? req.query.status : undefined;
    const gigs = await listAllGigs(status);
    res.json({ gigs });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/commission", validateBody(commissionSchema), async (req, res, next) => {
  try {
    const setting = await prisma.commissionSetting.create({
      data: {
        rate: req.body.rate,
        createdById: req.auth!.userId
      }
    });
    res.status(201).json({ commission: { rate: Number(setting.rate), effectiveFrom: setting.effectiveFrom } });
  } catch (error) {
    next(error);
  }
});

const refundSchema = z.object({
  amountCents: z.number().int().positive().optional(),
  reason: z.string().max(200).optional(),
  notes: z.string().max(1000).optional()
});

adminRouter.post("/bigie-charges/:id/refund", async (req, res, next) => {
  try {
    const { refundInternationalCharge } = await import("../bigie/international-checkout.service.js");
    const { getStripe } = await import("../../lib/stripe.js");
    const id = Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
    res.json(await refundInternationalCharge(req.auth!.userId, id, getStripe()));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/staff-stripe-test", async (req, res, next) => {
  try {
    const { describeStaffStripeVerification } = await import("../bigie/international-checkout.service.js");
    res.json(await describeStaffStripeVerification(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/staff-stripe-test/checkout", async (req, res, next) => {
  try {
    const { createStaffStripeVerificationCheckout } = await import("../bigie/international-checkout.service.js");
    const { getStripe } = await import("../../lib/stripe.js");
    res.json(await createStaffStripeVerificationCheckout(req.auth!.userId, getStripe()));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/payments/:paymentId/refund", validateBody(refundSchema), async (req, res, next) => {
  try {
    const { createAdminRefund } = await import("../payments/payment.service.js");
    const payment = await prisma.payment.findUnique({ where: { id: String(req.params.paymentId) } });
    if (!payment) {
      res.status(404).json({ error: "NOT_FOUND" });
      return;
    }

    const amountCents = req.body.amountCents ?? Math.max(0, payment.amountCents - payment.refundAmountCents);
    const result = await createAdminRefund(payment.id, {
      amountCents,
      reason: req.body.reason,
      notes: req.body.notes,
      adminId: req.auth!.userId
    });
    res.json({ refund: result });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/trips", async (_req, res, next) => {
  try {
    const { listTripsForAdmin } = await import("../bigie/trip.service.js");
    res.json(await listTripsForAdmin());
  } catch (error) {
    next(error);
  }
});

const commercialActivationSchema = z
  .object({
    enabled: z.boolean(),
    ownerApproval: z.literal("authorized").optional()
  })
  .strict();

adminRouter.get("/commercial-activation", async (_req, res, next) => {
  try {
    const { commercialActivationStatus } = await import("../bigie/commercial-activation.service.js");
    res.json(await commercialActivationStatus());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/commercial-activation/buy-and-deliver", validateBody(commercialActivationSchema), async (req, res, next) => {
  try {
    const { setBuyAndDeliverIntake } = await import("../bigie/commercial-activation.service.js");
    res.json(await setBuyAndDeliverIntake(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/commercial-activation/commission", validateBody(commercialActivationSchema), async (req, res, next) => {
  try {
    const { setCommissionActivation } = await import("../bigie/commercial-activation.service.js");
    res.json(await setCommissionActivation(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/purchases", async (_req, res, next) => {
  try {
    const { listPurchasesForAdmin } = await import("../bigie/purchase.service.js");
    res.json(await listPurchasesForAdmin());
  } catch (error) {
    next(error);
  }
});

const manualPaymentSchema = z.object({ paymentReference: z.string().trim().min(6).max(80) }).strict();

adminRouter.post("/purchases/:id/verify-funding", validateBody(manualPaymentSchema), async (req, res, next) => {
  try {
    const { verifyPurchaseFunding } = await import("../bigie/purchase-settlement.service.js");
    res.json(await verifyPurchaseFunding(req.auth!.userId, String(req.params.id), req.body.paymentReference));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/purchases/:id/authorize", async (req, res, next) => {
  try {
    const { authorizePurchase } = await import("../bigie/purchase-settlement.service.js");
    res.json(await authorizePurchase(req.auth!.userId, String(req.params.id)));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/purchases/:id/reimbursement", validateBody(manualPaymentSchema), async (req, res, next) => {
  try {
    const { recordManualReimbursement } = await import("../bigie/purchase-settlement.service.js");
    res.json(await recordManualReimbursement(req.auth!.userId, String(req.params.id), req.body.paymentReference));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/purchases/:id/refund", validateBody(manualPaymentSchema), async (req, res, next) => {
  try {
    const { recordManualRefund } = await import("../bigie/purchase-settlement.service.js");
    res.json(await recordManualRefund(req.auth!.userId, String(req.params.id), req.body.paymentReference));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/traveller-verifications", async (_req, res, next) => {
  try {
    const { listVerificationsForAdmin } = await import("../bigie/readiness.service.js");
    res.json(await listVerificationsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/traveller-verifications/:id/review", async (req, res, next) => {
  try {
    const { bigieVerificationReviewSchema } = await import("@gigflow/shared");
    const parsed = bigieVerificationReviewSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { reviewTravellerVerification } = await import("../bigie/readiness.service.js");
    res.json(await reviewTravellerVerification(req.auth!.userId, String(req.params.id), parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/verification-documents/:id", async (req, res, next) => {
  try {
    const { getDocumentForActor } = await import("../bigie/readiness.service.js");
    res.json(await getDocumentForActor(req.auth!.userId, String(req.params.id), true));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/verification-documents/:id/delete", async (req, res, next) => {
  try {
    const { deleteVerificationDocument } = await import("../bigie/readiness.service.js");
    res.json(await deleteVerificationDocument(req.auth!.userId, String(req.params.id)));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/declarations", async (_req, res, next) => {
  try {
    const { listDeclarationsForAdmin } = await import("../bigie/readiness.service.js");
    res.json(await listDeclarationsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/parcel-policies", async (req, res, next) => {
  try {
    const { bigieParcelPolicySchema } = await import("@gigflow/shared");
    const parsed = bigieParcelPolicySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { createParcelPolicy } = await import("../bigie/readiness.service.js");
    res.status(201).json(await createParcelPolicy(req.auth!.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/route-requirements", async (req, res, next) => {
  try {
    const { bigieRouteRequirementSchema } = await import("@gigflow/shared");
    const parsed = bigieRouteRequirementSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { createRouteRequirement } = await import("../bigie/readiness.service.js");
    res.status(201).json(await createRouteRequirement(req.auth!.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/route-readiness", async (_req, res, next) => {
  try {
    const { listRouteReadinessForAdmin } = await import("../bigie/readiness.service.js");
    res.json(await listRouteReadinessForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/route-readiness", async (req, res, next) => {
  try {
    const { bigieRouteReadinessSchema } = await import("@gigflow/shared");
    const parsed = bigieRouteReadinessSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { recordRouteReadiness } = await import("../bigie/readiness.service.js");
    res.json(await recordRouteReadiness(req.auth!.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/safety-incidents", async (_req, res, next) => {
  try {
    const { listIncidentsForAdmin } = await import("../bigie/readiness.service.js");
    res.json(await listIncidentsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/commission-policies", async (_req, res, next) => {
  try {
    const { listPoliciesForAdmin } = await import("../bigie/finance.service.js");
    res.json(await listPoliciesForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/commission-policies", async (req, res, next) => {
  try {
    const { bigieCommissionPolicySchema } = await import("@gigflow/shared");
    const parsed = bigieCommissionPolicySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { createDraftPolicy } = await import("../bigie/finance.service.js");
    res.status(201).json(await createDraftPolicy(req.auth!.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/commission-policies/:id/activate", async (req, res, next) => {
  try {
    const { activatePolicy } = await import("../bigie/finance.service.js");
    const id = Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
    res.json(await activatePolicy(req.auth!.userId, id));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/financial-snapshots", async (_req, res, next) => {
  try {
    const { listSnapshotsForAdmin } = await import("../bigie/finance.service.js");
    res.json(await listSnapshotsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/bigie-earnings", async (_req, res, next) => {
  try {
    const { listEarningsForAdmin } = await import("../bigie/finance.service.js");
    res.json(await listEarningsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/payout-readiness", async (_req, res, next) => {
  try {
    const { listPayoutProvidersForAdmin } = await import("../bigie/finance.service.js");
    res.json(await listPayoutProvidersForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/local-payments", async (_req, res, next) => {
  try {
    const { listLocalPaymentsForAdmin } = await import("../bigie/local-electronic-payment.service.js");
    res.json(await listLocalPaymentsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/local-payments/:id/settle", async (req, res, next) => {
  try {
    const parsed = z.object({ reference: z.string().trim().min(8).max(80) }).strict().safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { settleLocalPayment } = await import("../bigie/local-electronic-payment.service.js");
    const id = Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
    res.json(await settleLocalPayment(req.auth!.userId, id, parsed.data.reference));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/local-payments/:id/refund", async (req, res, next) => {
  try {
    const parsed = z
      .object({ reference: z.string().trim().min(8).max(80), amountMinor: z.number().int().positive() })
      .strict()
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { recordLocalRefund } = await import("../bigie/local-electronic-payment.service.js");
    const id = Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
    res.json(await recordLocalRefund(req.auth!.userId, id, parsed.data.reference, parsed.data.amountMinor));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/local-payments/:id/dispute", async (req, res, next) => {
  try {
    const parsed = z.object({ note: z.string().trim().min(3).max(500) }).strict().safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { recordLocalDispute } = await import("../bigie/local-electronic-payment.service.js");
    const id = Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
    res.json(await recordLocalDispute(req.auth!.userId, id, parsed.data.note));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/cash-receipts", async (_req, res, next) => {
  try {
    const { listCashReceiptsForAdmin } = await import("../bigie/cash-delivery.service.js");
    res.json(await listCashReceiptsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/commission-obligations", async (_req, res, next) => {
  try {
    const { listObligationsForAdmin } = await import("../bigie/cash-delivery.service.js");
    res.json(await listObligationsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/outstanding-limits", async (_req, res, next) => {
  try {
    const { listOutstandingLimitsForAdmin } = await import("../bigie/cash-delivery.service.js");
    res.json(await listOutstandingLimitsForAdmin());
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/outstanding-limits", async (req, res, next) => {
  try {
    const parsed = z
      .object({
        service: z.literal("SEND_AND_DELIVER"),
        currency: z.string().trim().min(3).max(3),
        countryCode: z.string().trim().length(2).optional(),
        maxOutstandingMinor: z.number().int().nonnegative(),
        enforcementEnabled: z.boolean().optional()
      })
      .strict()
      .safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { recordOutstandingLimit } = await import("../bigie/cash-delivery.service.js");
    res.status(201).json(await recordOutstandingLimit(req.auth!.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/commission-obligations/:id/settle", async (req, res, next) => {
  try {
    const parsed = z
      .object({
        reference: z.string().trim().max(120).optional(),
        verified: z.boolean().optional()
      })
      .strict()
      .safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { settleCommissionObligation } = await import("../bigie/cash-delivery.service.js");
    const id = Array.isArray(req.params.id) ? req.params.id[0] ?? "" : req.params.id ?? "";
    res.json(await settleCommissionObligation(req.auth!.userId, id, parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/payout-readiness", async (req, res, next) => {
  try {
    const { bigiePayoutProviderSchema } = await import("@gigflow/shared");
    const parsed = bigiePayoutProviderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: "VALIDATION_ERROR" });
      return;
    }
    const { recordPayoutProvider } = await import("../bigie/finance.service.js");
    res.json(await recordPayoutProvider(req.auth!.userId, parsed.data));
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/provider-events", async (_req, res, next) => {
  try {
    const { listInconsistentEventsForAdmin } = await import("../bigie/provider-authorization.service.js");
    res.json(await listInconsistentEventsForAdmin());
  } catch (error) {
    next(error);
  }
});
