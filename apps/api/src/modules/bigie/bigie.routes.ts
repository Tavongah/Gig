import { Router } from "express";
import {
  BIGIE_TRANSPORT_METHODS,
  bigieCancelSchema,
  bigieCompletionDisagreementSchema,
  bigieCreateDraftSchema,
  bigieCustodyReportSchema,
  bigieDocumentUploadSchema,
  bigieIdentityDocumentSchema,
  bigieIdentityDraftSchema,
  bigieOfferAcceptSchema,
  bigieOfferCreateSchema,
  bigiePatchSchema,
  bigieProviderSupportSchema,
  bigieVehicleRegisterSchema,
  parseBigieEnabled
} from "@gigflow/shared";
import { z } from "zod";
import { requireAuth, requireCustomerAccess } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { requireActiveBigieAccount, requireBigiePilot, requireBigieRateLimit } from "./bigie-guard.js";
import { confirmBigieTask, createBigieDraft, getOwnBigieTask, listOwnBigieTasks, updateBigieDraft } from "./bigie.service.js";
import { priceGuidanceForTask } from "./price-guidance.service.js";
import { applyForHelper, getMyHelperProfile } from "./helper.service.js";
import { saveIdentityDraft, streamIdentityDocument, streamPublicProfilePhoto, submitIdentityApplication, uploadIdentityDocument } from "./identity.service.js";
import { applyForTransport } from "./transport.service.js";
import { acceptBigieOffer, getHelperJob, listAcceptedHelperTasks, listHelperJobs, listMyOffers, submitBigieOffer } from "./offer.service.js";
import {
  cancelBigieTask,
  confirmBigieCompletion,
  confirmBigieDeliveryPin,
  confirmBigiePickupPin,
  disagreeBigieCompletion,
  finishBigieTask,
  regenerateBigiePins,
  startBigieTask
} from "./task-lifecycle.service.js";
import { listMyVehicles, registerVehicle } from "./vehicle.service.js";
import { listMyDocuments, streamDocument, uploadTransportDocument } from "./document.service.js";
import { confirmCustomerReceipt, reportCustodyEvent } from "./custody.service.js";
import { openProviderSupportReview } from "./support-review.service.js";
import { bigieMarketView, describeInternationalRoute, setBrowsingCountry } from "../country/country.service.js";
import { createInternationalCheckout, internationalCheckoutAllowedFor } from "./international-checkout.service.js";
import { getStripe } from "../../lib/stripe.js";
import { authorizationRouter, purchaseRouter } from "./purchase.routes.js";
import { readinessRouter } from "./readiness.routes.js";
import { financeRouter } from "./finance.routes.js";
import { quoteOffers } from "./finance.service.js";
import { quoteInternationalOffers } from "./international-finance.service.js";
import { confirmBigieCash, declareCustomerCash, disputeCash, readCashForActor } from "./cash-delivery.service.js";
import { tripRouter } from "./trip.routes.js";
import { launchRouter } from "./launch.routes.js";
import { customsRouter } from "./customs.routes.js";

export const bigieRouter = Router();

/** Customer Bigie calls. Any live account. The pilot allowlist does not apply. */
const requireCustomer = [requireAuth, requireCustomerAccess, requireActiveBigieAccount];
/** Helper work stays approval-gated in the services, and still uses the pilot allowlist. */
const requireProvider = [requireAuth, requireCustomerAccess, requireBigiePilot, requireActiveBigieAccount];

bigieRouter.use((_req, res, next) => {
  if (!parseBigieEnabled(process.env.BIGIE_ENABLED)) {
    res.status(404).json({ error: "Not found", code: "FEATURE_DISABLED" });
    return;
  }
  next();
});

bigieRouter.use("/trips", tripRouter);
bigieRouter.use("/launch", launchRouter);
bigieRouter.use("/customs", customsRouter);
bigieRouter.use("/readiness", readinessRouter);
bigieRouter.use("/finance", financeRouter);
bigieRouter.use("/purchases", purchaseRouter);
bigieRouter.use("/authorizations", authorizationRouter);

const browsingCountrySchema = z
  .object({
    country: z.string().trim().length(2)
  })
  .strict();

bigieRouter.get("/markets", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await bigieMarketView(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

bigieRouter.put("/browsing-country", ...requireCustomer, validateBody(browsingCountrySchema), async (req, res, next) => {
  try {
    res.json(await setBrowsingCountry(req.auth!.userId, req.body.country));
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/routes", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await describeInternationalRoute(String(req.query.origin ?? ""), String(req.query.destination ?? ""), req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/drafts", ...requireCustomer, validateBody(bigieCreateDraftSchema), async (req, res, next) => {
  try {
    const task = await createBigieDraft(req.auth!.userId, req.body.idempotencyKey);
    res.status(201).json({ task });
  } catch (error) {
    next(error);
  }
});

bigieRouter.patch("/tasks/:id", ...requireCustomer, validateBody(bigiePatchSchema), async (req, res, next) => {
  try {
    const task = await updateBigieDraft(req.auth!.userId, String(req.params.id), req.body);
    res.json({ task });
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/confirm", ...requireCustomer, requireBigieRateLimit("task_confirm"), async (req, res, next) => {
  try {
    const confirmed = await confirmBigieTask(req.auth!.userId, String(req.params.id));
    res.json(confirmed);
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/tasks", ...requireCustomer, async (req, res, next) => {
  try {
    const tasks = await listOwnBigieTasks(req.auth!.userId);
    res.json({ tasks });
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/tasks/:id/price-guidance", ...requireCustomer, async (req, res, next) => {
  try {
    const guidance = await priceGuidanceForTask(req.auth!.userId, String(req.params.id));
    res.json({ guidance });
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/tasks/:id", ...requireCustomer, async (req, res, next) => {
  try {
    const task = await getOwnBigieTask(req.auth!.userId, String(req.params.id));
    const offers = task.offers ?? [];
    let quotes: Array<{ offerId: string } & Record<string, unknown>> = [];
    try {
      if (offers.length) {
        quotes =
          task.deliveryScope === "INTERNATIONAL"
            ? await quoteInternationalOffers(offers, task.paymentCurrency ?? "USD", task.earningsCurrency ?? task.paymentCurrency ?? "USD")
            : await quoteOffers(offers, task.location?.country ?? null);
      }
    } catch {
      quotes = [];
    }
    const quoted = new Map(quotes.map((quote) => [quote.offerId, quote]));
    res.json({
      task: {
        ...task,
        offers: offers.map((offer) => ({ ...offer, pricing: quoted.get(offer.id) ?? null }))
      }
    });
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/helpers/:userId/public-photo", ...requireProvider, async (req, res, next) => {
  try {
    const file = await streamPublicProfilePhoto(String(req.params.userId));
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.send(file.buffer);
  } catch (error) {
    next(error);
  }
});

bigieRouter.patch("/helpers/application", ...requireProvider, validateBody(bigieIdentityDraftSchema), async (req, res, next) => {
  try {
    res.json({ profile: await saveIdentityDraft(req.auth!.userId, req.body) });
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/helpers/application/submit", ...requireProvider, async (req, res, next) => {
  try {
    res.json({ profile: await submitIdentityApplication(req.auth!.userId) });
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/helpers/identity-documents", ...requireProvider, validateBody(bigieIdentityDocumentSchema), async (req, res, next) => {
  try {
    res.status(201).json({ document: await uploadIdentityDocument(req.auth!.userId, req.body) });
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/helpers/identity-documents/:documentId/content", ...requireProvider, async (req, res, next) => {
  try {
    const file = await streamIdentityDocument({ documentId: String(req.params.documentId), actorId: req.auth!.userId, admin: false });
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", "attachment");
    res.send(file.buffer);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/helpers/apply", ...requireProvider, requireBigieRateLimit("helper_apply"), async (req, res, next) => {
  try {
    const profile = await applyForHelper(req.auth!.userId);
    res.status(201).json({ profile });
  } catch (error) {
    next(error);
  }
});

const transportApplySchema = z.object({ method: z.enum(BIGIE_TRANSPORT_METHODS) }).strict();

bigieRouter.post("/helpers/transport", ...requireProvider, requireBigieRateLimit("transport_apply"), validateBody(transportApplySchema), async (req, res, next) => {
  try {
    const result = await applyForTransport(req.auth!.userId, req.body.method);
    res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/helpers/me", ...requireProvider, async (req, res, next) => {
  try {
    const profile = await getMyHelperProfile(req.auth!.userId);
    const { bigieDocumentUploadsEnabled } = await import("@gigflow/shared");
    res.json({ profile, documentUploadsEnabled: bigieDocumentUploadsEnabled(process.env) });
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/helpers/accepted", ...requireProvider, async (req, res, next) => {
  try {
    const tasks = await listAcceptedHelperTasks(req.auth!.userId);
    res.json(tasks);
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/helpers/jobs", ...requireProvider, async (req, res, next) => {
  try {
    const jobs = await listHelperJobs(req.auth!.userId, {
      limit: req.query.limit,
      cursor: req.query.cursor,
      coverage: req.query.coverage,
      tripId: req.query.tripId
    });
    res.json(jobs);
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/helpers/jobs/:taskId", ...requireProvider, async (req, res, next) => {
  try {
    const job = await getHelperJob(req.auth!.userId, String(req.params.taskId));
    res.json(job);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/offers", ...requireProvider, requireBigieRateLimit("offer_submit"), validateBody(bigieOfferCreateSchema), async (req, res, next) => {
  try {
    const result = await submitBigieOffer(req.auth!.userId, String(req.params.id), req.body);
    res.status(result.created ? 201 : 200).json(result);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/offers/:offerId/accept", ...requireCustomer, validateBody(bigieOfferAcceptSchema), async (req, res, next) => {
  try {
    const task = await acceptBigieOffer(req.auth!.userId, String(req.params.id), String(req.params.offerId), req.body);
    res.json(task);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/start", ...requireProvider, async (req, res, next) => {
  try {
    const task = await startBigieTask(req.auth!.userId, String(req.params.id));
    res.json(task);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/finish", ...requireProvider, async (req, res, next) => {
  try {
    const task = await finishBigieTask(req.auth!.userId, String(req.params.id));
    res.json(task);
  } catch (error) {
    next(error);
  }
});

const pinSchema = z.object({ pin: z.string().trim().regex(/^\d{4}$/) }).strict();

const cashAmountSchema = z
  .object({ agreedServiceMinor: z.number().int().nonnegative().optional() })
  .strict();

const cashDisputeSchema = z
  .object({ note: z.string().trim().max(500).optional() })
  .strict();

bigieRouter.get("/tasks/:id/cash", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await readCashForActor(req.auth!.userId, paramId(req.params.id)));
  } catch (error) {
    next(error);
  }
});

const checkoutPurposeSchema = z.object({ purpose: z.enum(["DELIVERY_FEE", "PRODUCT_BUDGET"]), currency: z.string().trim().length(3).optional() }).strict();

bigieRouter.post("/tasks/:id/checkout", ...requireCustomer, validateBody(checkoutPurposeSchema), async (req, res, next) => {
  try {
    if (!(await internationalCheckoutAllowedFor(req.auth!.userId))) {
      res.status(409).json({ error: "International card payment is not turned on.", code: "CHECKOUT_UNAVAILABLE" });
      return;
    }
    res.json(await createInternationalCheckout(req.auth!.userId, paramId(req.params.id), req.body.purpose, getStripe(), req.body.currency));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/cash-declaration", ...requireCustomer, validateBody(cashAmountSchema), async (req, res, next) => {
  try {
    res.json(await declareCustomerCash(req.auth!.userId, paramId(req.params.id), req.body.agreedServiceMinor));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/cash-receipt", ...requireProvider, validateBody(cashAmountSchema), async (req, res, next) => {
  try {
    res.json(await confirmBigieCash(req.auth!.userId, paramId(req.params.id), req.body.agreedServiceMinor));
  } catch (error) {
    next(error);
  }
});

const localPaymentSchema = z
  .object({
    purpose: z.enum(["DELIVERY_FEE", "PRODUCT_BUDGET"]),
    payerPhone: z.string().trim().min(9).max(20)
  })
  .strict();

bigieRouter.get("/tasks/:id/local-payment", ...requireCustomer, async (req, res, next) => {
  try {
    const { describeLocalPayment } = await import("./local-electronic-payment.service.js");
    res.json(await describeLocalPayment(req.auth!.userId, paramId(req.params.id)));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/local-payment", ...requireCustomer, validateBody(localPaymentSchema), async (req, res, next) => {
  try {
    const { startLocalEcoCashPayment } = await import("./local-electronic-payment.service.js");
    res.json(await startLocalEcoCashPayment(req.auth!.userId, paramId(req.params.id), req.body.purpose, req.body.payerPhone));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/local-payment/confirm", ...requireCustomer, validateBody(checkoutPurposeSchema), async (req, res, next) => {
  try {
    const { pollLocalPayment } = await import("./local-electronic-payment.service.js");
    res.json(await pollLocalPayment(req.auth!.userId, paramId(req.params.id), req.body.purpose));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/cash-dispute", ...requireCustomer, validateBody(cashDisputeSchema), async (req, res, next) => {
  try {
    res.json(await disputeCash(req.auth!.userId, paramId(req.params.id), req.body.note));
  } catch (error) {
    next(error);
  }
});

function paramId(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

bigieRouter.post("/tasks/:id/pickup-pin", ...requireProvider, validateBody(pinSchema), async (req, res, next) => {
  try {
    const task = await confirmBigiePickupPin(req.auth!.userId, String(req.params.id), req.body.pin);
    res.json(task);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/delivery-pin", ...requireProvider, validateBody(pinSchema), async (req, res, next) => {
  try {
    const task = await confirmBigieDeliveryPin(req.auth!.userId, String(req.params.id), req.body.pin);
    res.json(task);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/pins/regenerate", ...requireCustomer, async (req, res, next) => {
  try {
    const secrets = await regenerateBigiePins(req.auth!.userId, String(req.params.id));
    res.json(secrets);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post("/tasks/:id/confirm-completion", ...requireCustomer, async (req, res, next) => {
  try {
    const task = await confirmBigieCompletion(req.auth!.userId, String(req.params.id));
    res.json(task);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post(
  "/tasks/:id/completion-disagreement",
  ...requireCustomer,
  validateBody(bigieCompletionDisagreementSchema),
  async (req, res, next) => {
    try {
      const task = await disagreeBigieCompletion(req.auth!.userId, String(req.params.id), req.body.note);
      res.json(task);
    } catch (error) {
      next(error);
    }
  }
);

bigieRouter.post("/tasks/:id/cancel", ...requireCustomer, validateBody(bigieCancelSchema), async (req, res, next) => {
  try {
    const task = await cancelBigieTask(req.auth!.userId, String(req.params.id), req.body.reason);
    res.json(task);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post(
  "/helpers/vehicles",
  ...requireProvider,
  requireBigieRateLimit("vehicle_register"),
  validateBody(bigieVehicleRegisterSchema),
  async (req, res, next) => {
    try {
      const result = await registerVehicle(req.auth!.userId, req.body);
      res.status(result.created ? 201 : 200).json(result);
    } catch (error) {
      next(error);
    }
  }
);

bigieRouter.get("/helpers/vehicles", ...requireProvider, async (req, res, next) => {
  try {
    res.json(await listMyVehicles(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post(
  "/helpers/documents",
  ...requireProvider,
  requireBigieRateLimit("document_upload"),
  validateBody(bigieDocumentUploadSchema),
  async (req, res, next) => {
    try {
      res.status(201).json(await uploadTransportDocument(req.auth!.userId, req.body));
    } catch (error) {
      next(error);
    }
  }
);

bigieRouter.get("/helpers/documents", ...requireProvider, async (req, res, next) => {
  try {
    res.json(await listMyDocuments(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

bigieRouter.get("/helpers/documents/:documentId/content", ...requireProvider, async (req, res, next) => {
  try {
    const file = await streamDocument({
      documentId: String(req.params.documentId),
      actorId: req.auth!.userId,
      admin: false
    });
    res.setHeader("Content-Type", file.contentType);
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", "attachment");
    res.send(file.buffer);
  } catch (error) {
    next(error);
  }
});

bigieRouter.post(
  "/tasks/:id/custody",
  ...requireCustomer,
  requireBigieRateLimit("custody_report"),
  validateBody(bigieCustodyReportSchema),
  async (req, res, next) => {
    try {
      res.status(201).json(await reportCustodyEvent(req.auth!.userId, String(req.params.id), req.body));
    } catch (error) {
      next(error);
    }
  }
);

bigieRouter.post("/tasks/:id/confirm-receipt", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await confirmCustomerReceipt(req.auth!.userId, String(req.params.id)));
  } catch (error) {
    next(error);
  }
});

bigieRouter.post(
  "/tasks/:id/provider-support",
  ...requireProvider,
  requireBigieRateLimit("provider_support"),
  validateBody(bigieProviderSupportSchema),
  async (req, res, next) => {
    try {
      res.json(await openProviderSupportReview(req.auth!.userId, String(req.params.id), req.body.reason, req.body.note));
    } catch (error) {
      next(error);
    }
  }
);

bigieRouter.get("/offers/mine", ...requireProvider, async (req, res, next) => {
  try {
    const offers = await listMyOffers(req.auth!.userId, { limit: req.query.limit, cursor: req.query.cursor });
    res.json(offers);
  } catch (error) {
    next(error);
  }
});
