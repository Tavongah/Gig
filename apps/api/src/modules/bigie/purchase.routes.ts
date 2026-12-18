import { Router } from "express";
import {
  bigieAuthorizationCreateSchema,
  bigiePurchaseApproveSchema,
  bigiePurchaseAvailabilitySchema,
  bigiePurchaseCreateSchema,
  bigiePurchaseReceiptSchema
} from "@gigflow/shared";
import { z } from "zod";
import { requireAuth, requireCustomerAccess } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { requireActiveBigieAccount, requireBigiePilot } from "./bigie-guard.js";
import { createAuthorization, getAuthorization } from "./provider-authorization.service.js";
import {
  approveQuote,
  cancelPurchase,
  confirmAvailability,
  createPurchase,
  executePurchase,
  getOwnPurchase,
  listOwnPurchases,
  recordReceipt,
  rejectPriceChange
} from "./purchase.service.js";

export const purchaseRouter = Router();

const requireCustomer = [requireAuth, requireCustomerAccess, requireActiveBigieAccount];
const requireProvider = [requireAuth, requireCustomerAccess, requireBigiePilot, requireActiveBigieAccount];
const emptySchema = z.object({}).strict();

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

purchaseRouter.get("/", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listOwnPurchases(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.post("/", ...requireCustomer, validateBody(bigiePurchaseCreateSchema), async (req, res, next) => {
  try {
    res.status(201).json(await createPurchase(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.get("/:id", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await getOwnPurchase(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.post("/:id/availability", ...requireProvider, validateBody(bigiePurchaseAvailabilitySchema), async (req, res, next) => {
  try {
    res.json(await confirmAvailability(req.auth!.userId, param(req.params.id), req.body));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.post("/:id/approve", ...requireCustomer, validateBody(bigiePurchaseApproveSchema), async (req, res, next) => {
  try {
    res.json(await approveQuote(req.auth!.userId, param(req.params.id), req.body.quoteId));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.post("/:id/approved-amount", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    await rejectPriceChange(req.auth!.userId, param(req.params.id));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.post("/:id/execute", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    res.json(await executePurchase(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

const goodsSchema = z
  .object({
    actualProductAmountMinor: z.number().int().min(0).max(100_000_000),
    evidenceObjectKey: z.string().trim().min(8).max(200)
  })
  .strict();

purchaseRouter.post("/:id/confirm-goods", ...requireProvider, validateBody(goodsSchema), async (req, res, next) => {
  try {
    const { confirmPurchasedGoods } = await import("./purchase-settlement.service.js");
    res.json(await confirmPurchasedGoods(req.auth!.userId, param(req.params.id), req.body));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.post("/:id/receipt", ...requireCustomer, validateBody(bigiePurchaseReceiptSchema), async (req, res, next) => {
  try {
    res.json(await recordReceipt(req.auth!.userId, param(req.params.id), req.body.note));
  } catch (error) {
    next(error);
  }
});

purchaseRouter.post("/:id/cancel", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    res.json(await cancelPurchase(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

export const authorizationRouter = Router();

authorizationRouter.post("/", ...requireCustomer, validateBody(bigieAuthorizationCreateSchema), async (req, res, next) => {
  try {
    const result = await createAuthorization(req.auth!.userId, req.body);
    res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    next(error);
  }
});

authorizationRouter.get("/:id", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await getAuthorization(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});
