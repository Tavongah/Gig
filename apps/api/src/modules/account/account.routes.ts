import { Router } from "express";
import { requireAuth } from "../../middleware/auth.js";
import { getAccountCapabilities } from "./capabilities.service.js";
import { applyForCourier } from "./courier-apply.service.js";

export const accountRouter = Router();

accountRouter.get("/capabilities", requireAuth, async (req, res, next) => {
  try {
    const capabilities = await getAccountCapabilities(req.auth!.userId);
    res.json(capabilities);
  } catch (error) {
    next(error);
  }
});

/** Existing customer applies for courier on this session. The body cannot choose another user. */
accountRouter.post("/courier/apply", requireAuth, async (req, res, next) => {
  try {
    const result = await applyForCourier(req.auth!.userId, req.body);
    res.status(result.httpStatus).json(result.body);
  } catch (error) {
    next(error);
  }
});

/** Posting a capability name does not approve, grant, or suspend anything. */
accountRouter.post("/capabilities", requireAuth, (_req, res) => {
  res.status(405).json({
    error: "Capabilities cannot be updated.",
    code: "CAPABILITY_NOT_WRITABLE"
  });
});
