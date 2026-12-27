import { Router } from "express";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { parseBigieEnabled } from "@gigflow/shared";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import {
  addOpsNote,
  assignLogisticsPartner,
  assignVerifiedProvider,
  cancelOpsRequest,
  createFulfillmentPartner,
  getDeliveryOpsCase,
  listDeliveryOps,
  listEligibleProviders,
  listFulfillmentPartners,
  openOpsDispute,
  proposeOpsPrice,
  recordOpsCosts,
  recordPartnerConfirmation,
  startPartnerDelivery,
  takeOpsResponsibility
} from "./delivery-ops.service.js";
import { listInternationalChargesForAdmin } from "./international-finance.service.js";
import { listDeliveryMessages, sendDeliveryMessage } from "./delivery-messaging.service.js";
import {
  adminPayoutMethod,
  confirmManualPayout,
  listWithdrawalsForAdmin,
  recordManualPayout,
  reviewWithdrawal
} from "./payout.service.js";

export const launchAdminRouter = Router();

launchAdminRouter.use((_req, res, next) => {
  if (!parseBigieEnabled(process.env.BIGIE_ENABLED)) {
    res.status(404).json({ error: "Not found", code: "FEATURE_DISABLED" });
    return;
  }
  next();
});
launchAdminRouter.use(requireAuth, requireRole(UserRole.ADMIN));

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

launchAdminRouter.get("/delivery-ops", async (req, res, next) => {
  try {
    res.json(await listDeliveryOps(typeof req.query.queue === "string" ? req.query.queue : undefined));
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.get("/delivery-ops/:taskId", async (req, res, next) => {
  try {
    res.json(await getDeliveryOpsCase(param(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.get("/delivery-ops/:taskId/providers", async (req, res, next) => {
  try {
    res.json(await listEligibleProviders(param(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.post("/delivery-ops/:taskId/take", validateBody(z.object({}).strict()), async (req, res, next) => {
  try {
    res.json(await takeOpsResponsibility(req.auth!.userId, param(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.post(
  "/delivery-ops/:taskId/assign-provider",
  validateBody(z.object({ helperId: z.string().uuid() }).strict()),
  async (req, res, next) => {
    try {
      res.json(await assignVerifiedProvider(req.auth!.userId, param(req.params.taskId), req.body.helperId));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.get("/partners", async (_req, res, next) => {
  try {
    res.json(await listFulfillmentPartners());
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.post(
  "/partners",
  validateBody(
    z
      .object({
        name: z.string().trim().min(2).max(120),
        countryCode: z.string().trim().length(2),
        confirmationMethod: z.string().trim().min(2).max(80),
        contactChannel: z.string().trim().max(120).optional()
      })
      .strict()
  ),
  async (req, res, next) => {
    try {
      res.status(201).json(await createFulfillmentPartner(req.auth!.userId, req.body));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/delivery-ops/:taskId/assign-partner",
  validateBody(z.object({ partnerId: z.string().uuid() }).strict()),
  async (req, res, next) => {
    try {
      res.json(await assignLogisticsPartner(req.auth!.userId, param(req.params.taskId), req.body.partnerId));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/delivery-ops/:taskId/price",
  validateBody(
    z
      .object({
        customerTotalMinor: z.number().int().positive(),
        currency: z.string().trim().length(3),
        expectedCostMinor: z.number().int().nonnegative().optional()
      })
      .strict()
  ),
  async (req, res, next) => {
    try {
      res.json(await proposeOpsPrice(req.auth!.userId, param(req.params.taskId), req.body));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/delivery-ops/:taskId/costs",
  validateBody(
    z
      .object({
        expectedCostMinor: z.number().int().nonnegative().optional(),
        actualCostMinor: z.number().int().nonnegative().optional(),
        currency: z.string().trim().length(3)
      })
      .strict()
  ),
  async (req, res, next) => {
    try {
      res.json(await recordOpsCosts(req.auth!.userId, param(req.params.taskId), req.body));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/delivery-ops/:taskId/notes",
  validateBody(z.object({ body: z.string().trim().min(1).max(2000), internal: z.boolean().optional() }).strict()),
  async (req, res, next) => {
    try {
      res.status(201).json(await addOpsNote(req.auth!.userId, param(req.params.taskId), req.body.body, req.body.internal !== false));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.get("/delivery-ops/:taskId/messages", async (req, res, next) => {
  try {
    res.json(await listDeliveryMessages(req.auth!.userId, param(req.params.taskId), true));
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.post(
  "/delivery-ops/:taskId/messages",
  validateBody(z.object({ body: z.string().trim().min(1).max(2000) }).strict()),
  async (req, res, next) => {
    try {
      res.status(201).json(await sendDeliveryMessage(req.auth!.userId, param(req.params.taskId), req.body.body, true));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/delivery-ops/:taskId/cancel",
  validateBody(z.object({ reason: z.string().trim().min(1).max(500) }).strict()),
  async (req, res, next) => {
    try {
      res.json(await cancelOpsRequest(req.auth!.userId, param(req.params.taskId), req.body.reason));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/delivery-ops/:taskId/start-partner",
  validateBody(z.object({}).strict()),
  async (req, res, next) => {
    try {
      res.json(await startPartnerDelivery(req.auth!.userId, param(req.params.taskId)));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/delivery-ops/:taskId/confirm-partner",
  validateBody(z.object({ reference: z.string().trim().min(2).max(120) }).strict()),
  async (req, res, next) => {
    try {
      res.json(await recordPartnerConfirmation(req.auth!.userId, param(req.params.taskId), req.body.reference));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.get("/international-charges", async (_req, res, next) => {
  try {
    res.json(await listInternationalChargesForAdmin());
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.post(
  "/delivery-ops/:taskId/dispute",
  validateBody(z.object({ note: z.string().trim().min(1).max(500) }).strict()),
  async (req, res, next) => {
    try {
      res.json(await openOpsDispute(req.auth!.userId, param(req.params.taskId), req.body.note));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.get("/withdrawals", async (_req, res, next) => {
  try {
    res.json(await listWithdrawalsForAdmin());
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.get("/withdrawals/:id/payout-method", async (req, res, next) => {
  try {
    res.json(await adminPayoutMethod(param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

launchAdminRouter.post(
  "/withdrawals/:id/review",
  validateBody(z.object({ action: z.enum(["APPROVE", "REJECT"]), reason: z.string().trim().max(500).optional() }).strict()),
  async (req, res, next) => {
    try {
      res.json(await reviewWithdrawal(req.auth!.userId, param(req.params.id), req.body.action, req.body.reason));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/withdrawals/:id/record-payment",
  validateBody(z.object({ paymentReference: z.string().trim().min(2).max(120) }).strict()),
  async (req, res, next) => {
    try {
      res.json(await recordManualPayout(req.auth!.userId, param(req.params.id), req.body.paymentReference));
    } catch (error) {
      next(error);
    }
  }
);

launchAdminRouter.post(
  "/withdrawals/:id/confirm",
  validateBody(z.object({ success: z.boolean(), failureReason: z.string().trim().max(500).optional() }).strict()),
  async (req, res, next) => {
    try {
      res.json(await confirmManualPayout(req.auth!.userId, param(req.params.id), req.body.success, req.body.failureReason));
    } catch (error) {
      next(error);
    }
  }
);
