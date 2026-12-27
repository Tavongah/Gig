import { Router } from "express";
import {
  bigieTripBookingSchema,
  bigieTripCancelSchema,
  bigieTripCounterSchema,
  bigieTripDraftSchema,
  bigieTripPatchSchema
} from "@gigflow/shared";
import { z } from "zod";
import { requireAuth, requireCustomerAccess } from "../../middleware/auth.js";
import { validateBody } from "../../middleware/validate.js";
import { requireActiveBigieAccount } from "./bigie-guard.js";
import {
  acceptTripBooking,
  authorizeTripSettlementFixture,
  cancelTrip,
  cancelTripBooking,
  closeTrip,
  confirmTripDelivery,
  confirmTripPickup,
  counterTripBooking,
  createTrip,
  declineTripBooking,
  getTrip,
  listOwnBookings,
  listOwnTrips,
  publishTrip,
  replayOwnTripBooking,
  searchTrips,
  tripSettlementFixtureAllowed,
  updateTrip
} from "./trip.service.js";

export const tripRouter = Router();

const requireCustomer = [requireAuth, requireCustomerAccess, requireActiveBigieAccount];
const pinSchema = z.object({ pin: z.string().trim().regex(/^\d{4}$/) }).strict();
const emptySchema = z.object({}).strict();

function param(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] ?? "" : value ?? "";
}

tripRouter.get("/search", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(
      await searchTrips({
        originCountry: String(req.query.originCountry ?? ""),
        originCity: String(req.query.originCity ?? ""),
        destinationCountry: String(req.query.destinationCountry ?? ""),
        destinationCity: String(req.query.destinationCity ?? ""),
        weightGrams: req.query.weightGrams ? Number(req.query.weightGrams) : undefined
      })
    );
  } catch (error) {
    next(error);
  }
});

tripRouter.get("/mine", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listOwnTrips(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

tripRouter.get("/bookings/mine", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await listOwnBookings(req.auth!.userId));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/bookings/:bookingId/accept", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    res.json(await acceptTripBooking(req.auth!.userId, param(req.params.bookingId)));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/bookings/:bookingId/counter", ...requireCustomer, validateBody(bigieTripCounterSchema), async (req, res, next) => {
  try {
    res.json(await counterTripBooking(req.auth!.userId, param(req.params.bookingId), req.body.counterPriceCents));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/bookings/:bookingId/decline", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    res.json(await declineTripBooking(req.auth!.userId, param(req.params.bookingId)));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/bookings/:bookingId/cancel", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    res.json(await cancelTripBooking(req.auth!.userId, param(req.params.bookingId)));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/bookings/:bookingId/settlement-fixture", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    if (!tripSettlementFixtureAllowed()) {
      res.status(404).json({ error: "Not found", code: "NOT_FOUND" });
      return;
    }
    res.json(await authorizeTripSettlementFixture(req.auth!.userId, param(req.params.bookingId)));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/bookings/:bookingId/pickup-pin", ...requireCustomer, validateBody(pinSchema), async (req, res, next) => {
  try {
    res.json(await confirmTripPickup(req.auth!.userId, param(req.params.bookingId), req.body.pin));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/bookings/:bookingId/delivery-pin", ...requireCustomer, validateBody(pinSchema), async (req, res, next) => {
  try {
    res.json(await confirmTripDelivery(req.auth!.userId, param(req.params.bookingId), req.body.pin));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/", ...requireCustomer, validateBody(bigieTripDraftSchema), async (req, res, next) => {
  try {
    res.status(201).json(await createTrip(req.auth!.userId, req.body));
  } catch (error) {
    next(error);
  }
});

tripRouter.get("/:id", ...requireCustomer, async (req, res, next) => {
  try {
    res.json(await getTrip(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

tripRouter.patch("/:id", ...requireCustomer, validateBody(bigieTripPatchSchema), async (req, res, next) => {
  try {
    res.json(await updateTrip(req.auth!.userId, param(req.params.id), req.body));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/:id/publish", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    res.json(await publishTrip(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/:id/close", ...requireCustomer, validateBody(emptySchema), async (req, res, next) => {
  try {
    res.json(await closeTrip(req.auth!.userId, param(req.params.id)));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/:id/cancel", ...requireCustomer, validateBody(bigieTripCancelSchema), async (req, res, next) => {
  try {
    res.json(await cancelTrip(req.auth!.userId, param(req.params.id), req.body.note));
  } catch (error) {
    next(error);
  }
});

tripRouter.post("/:id/bookings", ...requireCustomer, validateBody(bigieTripBookingSchema), async (req, res, next) => {
  try {
    const replay = await replayOwnTripBooking(req.auth!.userId, param(req.params.id), req.body.idempotencyKey);
    if (replay) {
      res.status(200).json(replay);
      return;
    }
    res.status(404).json({ error: "Trip not found.", code: "NOT_FOUND" });
  } catch (error) {
    next(error);
  }
});
