/** Shared helpers for meeting-place confirmation, city matching, and customs holds. */
import type { BigieTask, Prisma } from "@prisma/client";
import { bigieContainsContact, citiesMatch, cityKey, cleanPlaceText, CUSTOMS_CLOSED_STATUSES, CUSTOMS_DECLARATION_UPDATE_COPY, customsDeclarationComplete } from "@gigflow/shared";
import { prisma } from "../../config/prisma.js";
import { AppError } from "../../lib/errors.js";

type Db = Prisma.TransactionClient | typeof prisma;

export function isInternationalTask(task: {
  deliveryScope?: string | null;
  locationCountry?: string | null;
  destinationCountry?: string | null;
}): boolean {
  if (task.deliveryScope === "INTERNATIONAL") return true;
  return Boolean(task.locationCountry && task.destinationCountry && task.locationCountry !== task.destinationCountry);
}

export function presentCustomsDeclaration(task: BigieTask, contents: string | null) {
  if (!isInternationalTask(task)) return null;
  return {
    contents,
    quantity: task.declaredItemQuantity ?? task.parcelQuantity ?? 1,
    declaredValueMinor: task.declaredValueCents,
    currency: (task.declaredCurrency ?? task.paymentCurrency ?? "USD").toUpperCase(),
    approxWeightGrams: task.approxWeightGrams,
    weightBand: task.weightBand,
    confirmed: task.crossBorderAcknowledged === true
  };
}

export function presentLocationConfirmation(task: BigieTask) {
  return {
    customerConfirmedAt: task.customerLocationConfirmedAt?.toISOString() ?? null,
    helperConfirmedAt: task.helperLocationConfirmedAt?.toISOString() ?? null,
    open: task.status === "OFFER_ACCEPTED" && !task.pickupConfirmedAt && !task.commerceOrderId && !task.commerceCheckoutId
  };
}

/** Declared contents for an eligible Bigie. Contact details are still withheld. */
export function declaredContents(task: BigieTask): string | null {
  const text = task.publicDescription?.trim() || "";
  return text && !bigieContainsContact(text) ? text : null;
}

export const declarationSelect = {
  description: true,
  declaredValueCents: true,
  declaredCurrency: true,
  declaredItemQuantity: true,
  approxWeightGrams: true,
  crossBorderAcknowledged: true
} as const;

type Declared = Parameters<typeof customsDeclarationComplete>[0];

/** Checked on the server for every app version once paid international checkout is open to this customer. */
export async function declarationMissingForPaidDelivery(task: Declared & { customerId: string }): Promise<boolean> {
  if (customsDeclarationComplete(task)) return false;
  const { internationalCheckoutAllowedFor } = await import("./international-checkout.service.js");
  return internationalCheckoutAllowedFor(task.customerId);
}

export function assertDeclarationComplete(task: Declared): void {
  if (!customsDeclarationComplete(task)) throw new AppError(CUSTOMS_DECLARATION_UPDATE_COPY, 409, "CUSTOMS_DECLARATION_REQUIRED");
}

export async function assertAssignableDeclaration(task: BigieTask): Promise<void> {
  if (isInternationalTask(task) && (await declarationMissingForPaidDelivery(task))) assertDeclarationComplete(task);
}

export async function assertNoCustomsHold(db: Db, taskId: string): Promise<void> {
  const hold = await db.bigieCustomsRequest.findFirst({ where: { taskId, blocksDelivery: true }, select: { id: true } });
  if (hold) {
    throw new AppError("This delivery is on hold until DUTS confirms customs clearance.", 409, "CUSTOMS_HOLD");
  }
}

export async function openCustomsByTask(db: Db, taskIds: string[]) {
  const open = new Map<string, { status: string; blocksDelivery: boolean }>();
  if (!taskIds.length) return open;
  const rows = await db.bigieCustomsRequest.findMany({
    where: { taskId: { in: taskIds }, OR: [{ status: { notIn: CUSTOMS_CLOSED_STATUSES } }, { blocksDelivery: true }] },
    select: { taskId: true, status: true, blocksDelivery: true },
    orderBy: { createdAt: "asc" }
  });
  for (const row of rows) {
    if (!row.taskId) continue;
    open.set(row.taskId, {
      status: row.status,
      blocksDelivery: row.blocksDelivery || open.get(row.taskId)?.blocksDelivery === true
    });
  }
  return open;
}

function usableCity(value: string | null | undefined): string | null {
  const city = cleanPlaceText(value, 80);
  return city.length >= 2 && cityKey(city) !== "pending" && cityKey(city) !== "unknown" ? city : null;
}

/** Cities a Bigie gave on their own profile. Never derived from coordinates. */
export async function helperCities(userId: string, db: Db = prisma): Promise<string[]> {
  const user = await db.user.findUnique({
    where: { id: userId },
    select: { city: true, workerProfile: { select: { city: true } } }
  });
  return [usableCity(user?.city), usableCity(user?.workerProfile?.city)].filter((city): city is string => Boolean(city));
}

export function helperCityMatches(cities: string[], task: { locationCity: string | null }): boolean {
  return cities.some((city) => citiesMatch(city, task.locationCity));
}
