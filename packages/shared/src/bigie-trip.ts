import { z } from "zod";
import { BIGIE_ITEM_CATEGORIES, BIGIE_PARCEL_SIZES, BIGIE_TRANSPORT_METHODS } from "./bigie-transport.js";

/**
 * Published-trip transport is the on-demand list plus methods a traveller can declare.
 * Declaring a method does not approve it for every route, and it does not set a vehicle limit.
 */
export const TRIP_TRANSPORT_METHODS = [...BIGIE_TRANSPORT_METHODS, "TRAIN", "AIR"] as const;

export type TripTransportMethod = (typeof TRIP_TRANSPORT_METHODS)[number];

const tripTransportSchema = z.enum(TRIP_TRANSPORT_METHODS);
const parcelSizeSchema = z.enum(BIGIE_PARCEL_SIZES);
const itemCategorySchema = z.enum(BIGIE_ITEM_CATEGORIES);

export const bigieTripStopSchema = z
  .object({
    countryCode: z.string().trim().length(2),
    city: z.string().trim().min(1).max(80),
    arriveAt: z.string().datetime().optional(),
    departAt: z.string().datetime().optional()
  })
  .strict();

export const bigieTripDraftSchema = z
  .object({
    originCountryCode: z.string().trim().length(2),
    originCity: z.string().trim().min(1).max(80),
    destinationCountryCode: z.string().trim().length(2),
    destinationCity: z.string().trim().min(1).max(80),
    originTimezone: z.string().trim().min(1).max(64),
    destinationTimezone: z.string().trim().min(1).max(64),
    departureAt: z.string().datetime(),
    arrivalAt: z.string().datetime(),
    transportMethod: tripTransportSchema,
    weightCapacityGrams: z.number().int().positive().max(2_000_000),
    parcelCapacity: z.number().int().positive().max(500).nullable().optional(),
    maxParcelSize: parcelSizeSchema,
    acceptedCategories: z.array(itemCategorySchema).min(1).max(8),
    pricingModel: z.enum(["PER_KG", "PER_PARCEL"]),
    askingPriceCents: z.number().int().positive().max(100_000_000),
    currency: z.string().trim().length(3),
    handoverNotes: z.string().trim().max(280).optional(),
    description: z.string().trim().max(500).optional(),
    collectionConditions: z.string().trim().max(280).optional(),
    stops: z.array(bigieTripStopSchema).min(2).max(12)
  })
  .strict();

export const bigieTripPatchSchema = bigieTripDraftSchema.partial().strict();

export const bigieTripBookingSchema = z
  .object({
    idempotencyKey: z.string().trim().min(8).max(120),
    pickupStopId: z.string().uuid(),
    dropoffStopId: z.string().uuid(),
    parcelDescription: z.string().trim().min(1).max(160),
    parcelQuantity: z.number().int().positive().max(20),
    weightGrams: z.number().int().positive().max(2_000_000),
    parcelSize: parcelSizeSchema,
    category: itemCategorySchema,
    fragile: z.boolean().optional(),
    proposedPriceCents: z.number().int().positive().max(100_000_000).optional()
  })
  .strict();

export const bigieTripCounterSchema = z
  .object({
    counterPriceCents: z.number().int().positive().max(100_000_000)
  })
  .strict();

export const bigieTripCancelSchema = z
  .object({
    note: z.string().trim().max(280).optional()
  })
  .strict();

export type BigieTripDraftInput = z.infer<typeof bigieTripDraftSchema>;
export type BigieTripBookingInput = z.infer<typeof bigieTripBookingSchema>;

/** Whole cents. Per kilogram uses gram-precision integer division and drops a partial gram. */
export function tripAskingPriceCents(input: {
  pricingModel: "PER_KG" | "PER_PARCEL";
  askingPriceCents: number;
  weightGrams: number;
  parcelQuantity: number;
}): number {
  if (input.pricingModel === "PER_KG") {
    return Number((BigInt(input.weightGrams) * BigInt(input.askingPriceCents)) / 1000n);
  }
  return input.askingPriceCents * input.parcelQuantity;
}
