import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCustomerAccess } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import {
  CONTENT_REPORT_CATEGORIES,
  CONTENT_REPORT_TARGETS,
  blockUser,
  listBlocks,
  submitContentReport,
  unblockUser
} from "./safety.service.js";

export const safetyRouter = Router();

const requireCustomer = [requireAuth, requireCustomerAccess];

const reportSchema = z
  .object({
    targetType: z.enum(CONTENT_REPORT_TARGETS),
    targetId: z.string().uuid(),
    category: z.enum(CONTENT_REPORT_CATEGORIES),
    details: z.string().trim().max(1000).optional()
  })
  .strict();

const blockSchema = z
  .object({
    userId: z.string().uuid()
  })
  .strict();

safetyRouter.post("/reports", ...requireCustomer, validateBody(reportSchema), async (req, res, next) => {
  try {
    res.status(201).json(
      await submitContentReport({
        reporterId: req.auth!.userId,
        targetType: req.body.targetType,
        targetId: req.body.targetId,
        category: req.body.category,
        details: req.body.details
      })
    );
  } catch (error) {
    next(error);
  }
});

safetyRouter.get("/blocks", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listBlocks(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

safetyRouter.post("/blocks", ...requireCustomer, validateBody(blockSchema), async (req, res, next) => {
  try {
    res.status(201).json(await blockUser(req.auth!.userId, req.body.userId));
  } catch (error) {
    next(error);
  }
});

safetyRouter.delete("/blocks/:userId", ...requireCustomer, async (req, res, next) => {
  try {
    const userId = String(req.params.userId);
    if (!z.string().uuid().safeParse(userId).success) {
      res.status(422).json({ error: "Enter a valid account.", code: "VALIDATION_ERROR" });
      return;
    }
    res.json(await unblockUser(req.auth!.userId, userId));
  } catch (error) {
    next(error);
  }
});
