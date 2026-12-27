import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireCustomerAccess } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { requireActiveBigieAccount } from "./bigie-guard.js";
import { convertAmount, getExchangeRate } from "./fx.service.js";
import { internationalFinancePolicyView, quoteInternationalCounteroffer, quoteInternationalOffer } from "./international-finance.service.js";
import { approveOpsPrice, customerOpsView } from "./delivery-ops.service.js";
import { listDeliveryMessages, sendDeliveryMessage } from "./delivery-messaging.service.js";
import {
  listOwnWithdrawals,
  listPayoutMethods,
  listProviderEarnings,
  previewWithdrawal,
  requestWithdrawal,
  savePayoutMethod
} from "./payout.service.js";

export const launchRouter = Router();
const requireCustomer = [requireAuth, requireCustomerAccess, requireActiveBigieAccount];

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

launchRouter.get("/fx", ...requireCustomer, async (req, res, next) => {
  try {
    const quote = await getExchangeRate(String(req.query.from ?? "USD"), String(req.query.to ?? "ZAR"));
    res.json({
      baseCurrency: quote.baseCurrency,
      quoteCurrency: quote.quoteCurrency,
      rate: quote.rate,
      source: quote.source,
      retrievedAt: quote.retrievedAt.toISOString(),
      expiresAt: quote.expiresAt.toISOString()
    });
  } catch (error) {
    next(error);
  }
});

launchRouter.post(
  "/finance/international-quote",
  ...requireCustomer,
  validateBody(
    z
      .object({
        customerTotalMinor: z.number().int().positive(),
        customerCurrency: z.string().trim().length(3),
        providerCurrency: z.string().trim().length(3)
      })
      .strict()
  ),
  async (req, res, next) => {
    try {
      res.json(await quoteInternationalOffer(req.body));
    } catch (error) {
      next(error);
    }
  }
);

launchRouter.post(
  "/finance/international-counteroffer",
  ...requireCustomer,
  validateBody(
    z
      .object({
        providerEarningsMinor: z.number().int().positive(),
        providerCurrency: z.string().trim().length(3),
        customerCurrency: z.string().trim().length(3)
      })
      .strict()
  ),
  async (req, res, next) => {
    try {
      res.json(await quoteInternationalCounteroffer(req.body));
    } catch (error) {
      next(error);
    }
  }
);

launchRouter.get("/finance/international-policy", ...requireCustomer, async (_req, res, next) => {
  try {
    res.json({ policy: await internationalFinancePolicyView() });
  } catch (error) {
    next(error);
  }
});

launchRouter.get("/tasks/:taskId/ops", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await customerOpsView(req.auth!.userId, param(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

launchRouter.post("/tasks/:taskId/ops/approve-price", ...requireCustomer, validateBody(z.object({}).strict()), async (req, res, next) => {
  try {
    res.json(await approveOpsPrice(req.auth!.userId, param(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

launchRouter.get("/tasks/:taskId/messages", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listDeliveryMessages(req.auth!.userId, param(req.params.taskId)));
  } catch (error) {
    next(error);
  }
});

launchRouter.post(
  "/tasks/:taskId/messages",
  ...requireCustomer,
  validateBody(z.object({ body: z.string().trim().min(1).max(2000) }).strict()),
  async (req, res, next) => {
    try {
      res.status(201).json(await sendDeliveryMessage(req.auth!.userId, param(req.params.taskId), req.body.body));
    } catch (error) {
      next(error);
    }
  }
);

launchRouter.get("/payments", ...requireCustomer, async (req, res, next) => {
  try {
    const charges = await (await import("../../config/prisma.js")).prisma.bigieCardCharge.findMany({
      where: { customerId: req.auth!.userId },
      orderBy: { createdAt: "desc" },
      take: 50
    });
    res.json({
      payments: charges.map((charge) => ({
        id: charge.id,
        taskId: charge.taskId,
        purpose: charge.purpose,
        status: charge.status,
        amountMinor: charge.amountMinor,
        currency: charge.currency.toUpperCase(),
        refundedMinor: charge.refundedMinor
      }))
    });
  } catch (error) {
    next(error);
  }
});

launchRouter.get("/earnings/summary", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listProviderEarnings(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

launchRouter.get("/payout-methods", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listPayoutMethods(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

launchRouter.post(
  "/payout-methods",
  ...requireCustomer,
  validateBody(
    z
      .object({
        kind: z.enum(["BANK", "MOBILE_MONEY"]),
        countryCode: z.string().trim().length(2),
        currency: z.string().trim().length(3),
        accountName: z.string().trim().min(2).max(120),
        institution: z.string().trim().max(120).optional(),
        accountNumber: z.string().trim().max(34).optional(),
        mobileMoneyNumber: z.string().trim().max(20).optional()
      })
      .strict()
  ),
  async (req, res, next) => {
    try {
      res.status(201).json(await savePayoutMethod(req.auth!.userId, req.body));
    } catch (error) {
      next(error);
    }
  }
);

launchRouter.post(
  "/withdrawals/preview",
  ...requireCustomer,
  validateBody(z.object({ amountMinor: z.number().int().positive(), currency: z.string().trim().length(3) }).strict()),
  async (req, res, next) => {
    try {
      res.json(await previewWithdrawal(req.auth!.userId, req.body.amountMinor, req.body.currency));
    } catch (error) {
      next(error);
    }
  }
);

launchRouter.post(
  "/withdrawals",
  ...requireCustomer,
  validateBody(
    z
      .object({
        payoutMethodId: z.string().uuid(),
        amountMinor: z.number().int().positive(),
        currency: z.string().trim().length(3)
      })
      .strict()
  ),
  async (req, res, next) => {
    try {
      res.status(201).json(await requestWithdrawal(req.auth!.userId, req.body));
    } catch (error) {
      next(error);
    }
  }
);

launchRouter.get("/withdrawals", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listOwnWithdrawals(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

launchRouter.post(
  "/fx/convert",
  ...requireCustomer,
  validateBody(
    z.object({ amountMinor: z.number().int().nonnegative(), fromCurrency: z.string().length(3), toCurrency: z.string().length(3) }).strict()
  ),
  async (req, res, next) => {
    try {
      res.json(await convertAmount(req.body.amountMinor, req.body.fromCurrency, req.body.toCurrency));
    } catch (error) {
      next(error);
    }
  }
);
