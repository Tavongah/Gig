import { bigieDollarsToCents } from "./bigie-offer";

/** Labels already shown to customers. Unknown codes are omitted rather than renamed. */
const ITEM_LABELS: Record<string, string> = {
  PACKAGE: "A package",
  CLOTHING: "Clothing",
  ELECTRONICS: "Electronics",
  FOOD: "Food",
  KEYS: "Keys",
  FURNITURE: "Furniture",
  APPLIANCE: "An appliance",
  OTHER: "Something else small"
};

const SIZE_LABELS: Record<string, string> = {
  SMALL: "Small",
  MEDIUM: "Medium",
  LARGE: "Large",
  BULKY: "Bulky"
};

const WEIGHT_LABELS: Record<string, string> = {
  LIGHT: "Light",
  MEDIUM: "Medium",
  HEAVY: "Heavy",
  UNKNOWN: "Weight not known"
};

const HIDDEN_LIMIT = 200;

export type RequestTiming =
  | { kind: "asap" }
  | { kind: "scheduled"; start: string | null; end: string | null }
  | { kind: "note"; text: string };

export function placeLine(area?: string | null, city?: string | null): string | null {
  const text = [area?.trim(), city?.trim()].filter(Boolean).join(", ");
  return text || null;
}

export function itemLabel(category?: string | null): string | null {
  if (!category) return null;
  return ITEM_LABELS[category] ?? null;
}

export function sizeLabel(size?: string | null): string | null {
  if (!size) return null;
  return SIZE_LABELS[size] ?? null;
}

export function weightLabel(band?: string | null): string | null {
  if (!band) return null;
  return WEIGHT_LABELS[band] ?? null;
}

export function requestTimings(job: {
  timingMode?: string | null;
  scheduledStart?: string | null;
  scheduledEnd?: string | null;
  preferredTime?: string | null;
}): RequestTiming[] {
  const rows: RequestTiming[] = [];
  if (job.timingMode === "SCHEDULED") {
    rows.push({ kind: "scheduled", start: job.scheduledStart ?? null, end: job.scheduledEnd ?? null });
  } else if (job.timingMode === "ASAP") {
    rows.push({ kind: "asap" });
  }
  const note = job.preferredTime?.trim();
  if (note) rows.push({ kind: "note", text: note });
  return rows;
}

/** Walking, bicycle, and bus do not take a vehicle id. */
export function offerNeedsVehicle(method: string): boolean {
  return method !== "WALKER" && method !== "BICYCLE" && method !== "BUS";
}

export function counterAmountError(text: string, customerCents: number): string | null {
  const cents = bigieDollarsToCents(text);
  if (cents == null) return "Enter a price in dollars and cents, like 12.00.";
  if (cents === customerCents) return "A counteroffer has to be a different amount.";
  return null;
}

export function visibleJobIds<T extends { id: string }>(jobs: readonly T[], hidden: readonly string[]): T[] {
  const hiddenSet = new Set(hidden);
  return jobs.filter((job) => !hiddenSet.has(job.id));
}

export function parseHiddenIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

export function nextHiddenIds(current: readonly string[], taskId: string): string[] {
  return [taskId, ...current.filter((id) => id !== taskId)].slice(0, HIDDEN_LIMIT);
}
