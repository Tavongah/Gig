import { classifyDeliveryReach, deliveryPriceGuidance, type PriceGuidance } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

export async function priceGuidanceForTask(userId: string, taskId: string): Promise<PriceGuidance> {
  const task = await prisma.bigieTask.findFirst({
    where: { id: taskId, customerId: userId },
    select: {
      locationCity: true,
      destinationCity: true,
      locationLat: true,
      locationLng: true,
      destinationLat: true,
      destinationLng: true,
      deliveryReach: true
    }
  });
  if (!task) throw new AppError("Request not found.", 404, "NOT_FOUND");
  const coord = (value: { toNumber?: () => number } | number | null): number | null => {
    if (value == null) return null;
    const parsed = typeof value === "number" ? value : value.toNumber?.();
    return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : null;
  };
  const settings = await prisma.platformSetting.findUnique({ where: { id: "default" } });
  const reach =
    task.deliveryReach === "LOCAL" || task.deliveryReach === "CITY_TO_CITY"
      ? task.deliveryReach
      : null;
  const classified = reach ?? classifyDeliveryReach(task.locationCity, task.destinationCity);
  return deliveryPriceGuidance({
    reach: classified,
    pickup: { lat: coord(task.locationLat), lng: coord(task.locationLng) },
    destination: { lat: coord(task.destinationLat), lng: coord(task.destinationLng) },
    distance: settings
      ? {
          baseFeeCents: settings.deliveryBaseFeeCents,
          pricePerKmCents: settings.deliveryPricePerKmCents,
          minimumFeeCents: settings.deliveryMinimumFeeCents,
          maxDistanceKm: Number(settings.deliveryMaxDistanceKm)
        }
      : null,
    localGuidanceCents: settings?.bigieLocalGuidanceCents ?? null,
    cityGuidanceCents: settings?.bigieCityGuidanceCents ?? null
  });
}
