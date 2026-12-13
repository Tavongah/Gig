import { Router } from "express";
import { requireAuth } from "../../middleware/auth.js";
import { listInboxForUser, markInboxRead } from "./inbox.service.js";

export const inboxRouter = Router();

inboxRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const limit = Number.parseInt(String(req.query.limit ?? "50"), 10);
    res.json(await listInboxForUser(req.auth!.userId, Number.isFinite(limit) ? limit : 50));
  } catch (error) {
    next(error);
  }
});

inboxRouter.post("/:id/read", requireAuth, async (req, res, next) => {
  try {
    const notification = await markInboxRead(req.auth!.userId, String(req.params.id));
    res.json({ notification });
  } catch (error) {
    next(error);
  }
});
