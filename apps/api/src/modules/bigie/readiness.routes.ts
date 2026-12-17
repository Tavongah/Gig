import { Router } from "express";
import {
  bigieCustomsAcknowledgementSchema,
  bigieParcelDeclarationSchema,
  bigieSafetyIncidentSchema,
  bigieSafetyRefusalSchema,
  bigieVerificationDocumentSchema,
  bigieVerificationSubmitSchema
} from "@gigflow/shared";
import { requireAuth, requireCustomerAccess } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { requireActiveBigieAccount } from "./bigie-guard.js";
import {
  acknowledgeCustoms,
  addVerificationDocument,
  declareParcel,
  getDocumentForActor,
  getOwnVerification,
  previewInternationalCommitment,
  listOwnDocuments,
  listOwnIncidents,
  refuseParcelForSafety,
  reportSafetyIncident,
  submitTravellerVerification
} from "./readiness.service.js";

export const readinessRouter = Router();

const requireCustomer = [requireAuth, requireCustomerAccess, requireActiveBigieAccount];

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

readinessRouter.get("/verification", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await getOwnVerification(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

readinessRouter.post("/verification", ...requireCustomer, validateBody(bigieVerificationSubmitSchema), async (req, res, next) => {
  try {
    res.status(201).json(await submitTravellerVerification(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

readinessRouter.post("/verification/commitment", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await previewInternationalCommitment(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

readinessRouter.post("/verification/documents", ...requireCustomer, validateBody(bigieVerificationDocumentSchema), async (req, res, next) => {
  try {
    res.status(201).json(await addVerificationDocument(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

readinessRouter.get("/verification/documents", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listOwnDocuments(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

readinessRouter.get("/verification/documents/:id", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await getDocumentForActor(req.auth!.userId, param(req.params.id), false));
  } catch (error) {
    next(error);
  }
});

readinessRouter.post("/declarations", ...requireCustomer, validateBody(bigieParcelDeclarationSchema), async (req, res, next) => {
  try {
    res.status(201).json(await declareParcel(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

readinessRouter.post("/customs-acknowledgements", ...requireCustomer, validateBody(bigieCustomsAcknowledgementSchema), async (req, res, next) => {
  try {
    res.status(201).json(await acknowledgeCustoms(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

readinessRouter.post("/bookings/:id/refuse", ...requireCustomer, validateBody(bigieSafetyRefusalSchema), async (req, res, next) => {
  try {
    res.json(await refuseParcelForSafety(req.auth!.userId, param(req.params.id), req.body.reason));
  } catch (error) {
    next(error);
  }
});

readinessRouter.post("/incidents", ...requireCustomer, validateBody(bigieSafetyIncidentSchema), async (req, res, next) => {
  try {
    res.status(201).json(await reportSafetyIncident(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

readinessRouter.get("/incidents", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listOwnIncidents(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});
