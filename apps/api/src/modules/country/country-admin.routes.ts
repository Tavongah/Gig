import { Router } from "express";
import { UserRole } from "@prisma/client";
import { z } from "zod";
import { requireAuth, requireRole } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { listCountryMarkets, listInternationalRoutes, saveCountryMarket, saveInternationalRoute } from "./country.service.js";

const countryWriteSchema = z
  .object({
    name: z.string().trim().min(2).max(80).optional(),
    marketplaceEnabled: z.boolean().optional(),
    localBigieEnabled: z.boolean().optional(),
    internationalParticipation: z.boolean().optional(),
    currencies: z.array(z.string().trim().min(3).max(3)).min(1).max(12).optional(),
    defaultCurrency: z.string().trim().min(3).max(3).optional(),
    operational: z.boolean().optional()
  })
  .strict();

const routeWriteSchema = z
  .object({
    originCountry: z.string().trim().length(2),
    destinationCountry: z.string().trim().length(2),
    activated: z.boolean(),
    operational: z.boolean(),
    currencies: z.array(z.string().trim().min(3).max(3)).max(12)
  })
  .strict();

export const countryAdminRouter = Router();

countryAdminRouter.use(requireAuth, requireRole(UserRole.ADMIN));

countryAdminRouter.get("/countries", async (_req, res, next) => {
  try {
    res.json(await listCountryMarkets());
  } catch (error) {
    next(error);
  }
});

countryAdminRouter.put("/countries/:code", validateBody(countryWriteSchema), async (req, res, next) => {
  try {
    res.json(await saveCountryMarket(String(req.params.code), req.body, req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

countryAdminRouter.get("/international-routes", async (_req, res, next) => {
  try {
    res.json(await listInternationalRoutes());
  } catch (error) {
    next(error);
  }
});

countryAdminRouter.put("/international-routes", validateBody(routeWriteSchema), async (req, res, next) => {
  try {
    res.json(await saveInternationalRoute(req.body, req.auth!.userId));
  } catch (error) {
    next(error);
  }
});
