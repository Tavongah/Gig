import { Router } from "express";
import { UserRole } from "@prisma/client";
import { manualDeliveryActionSchema } from "@gigflow/shared";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { actOnManualDelivery, listManualDeliveries } from "./manual-delivery.service.js";

export const manualDeliveryAdminRouter = Router();
manualDeliveryAdminRouter.use(requireAuth, requireRole(UserRole.ADMIN));

manualDeliveryAdminRouter.get("/", async (req, res, next) => {
  try {
    res.json(await listManualDeliveries(typeof req.query.status === "string" ? req.query.status : undefined));
  } catch (error) {
    next(error);
  }
});

manualDeliveryAdminRouter.post("/:id/actions", validateBody(manualDeliveryActionSchema), async (req, res, next) => {
  try {
    res.json(await actOnManualDelivery(req.auth!.userId, String(req.params.id), req.body));
  } catch (error) {
    next(error);
  }
});
