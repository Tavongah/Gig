import { Router } from "express";
import { bigieCommissionQuoteSchema } from "@gigflow/shared";
import { requireAuth, requireCustomerAccess } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { requireActiveBigieAccount } from "./bigie-guard.js";
import { completeEarning, getSnapshotForActor, listOwnEarnings, payoutReadiness, quoteCommission, refuseSettlement } from "./finance.service.js";

export const financeRouter = Router();

const requireCustomer = [requireAuth, requireCustomerAccess, requireActiveBigieAccount];

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

financeRouter.post("/quotes", ...requireCustomer, validateBody(bigieCommissionQuoteSchema), async (req, res, next) => {
  try {
    res.json(await quoteCommission(req.body));
  } catch (error) {
    next(error);
  }
});

financeRouter.get("/snapshots/:id", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await getSnapshotForActor(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

financeRouter.get("/earnings", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listOwnEarnings(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

financeRouter.post("/earnings/:id/complete", ...requireCustomer, async (req, res, next) => {
  try {
    const earning = await completeEarning(req.auth!.userId, param(req.params.id));
    res.json({
      earning: {
        id: earning.id,
        stage: earning.stage,
        netMinor: earning.netMinor,
        payoutAvailable: false,
        withdrawable: false,
        financiallySettled: false
      }
    });
  } catch (error) {
    next(error);
  }
});

financeRouter.post("/earnings/:id/settle", ...requireCustomer, async (req, res, next) => {
  try {
    await refuseSettlement(req.auth!.userId, param(req.params.id));
  } catch (error) {
    next(error);
  }
});

financeRouter.get("/payout-readiness", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await payoutReadiness(String(req.query.country ?? ""), String(req.query.currency ?? "")));
  } catch (error) {
    next(error);
  }
});
