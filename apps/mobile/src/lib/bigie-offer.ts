import { parseNewDeliveryUsdToCents } from "@gigflow/shared";

/** Dollars typed by a person, stored as whole cents. More than two decimal places is rejected. */
export function bigieDollarsToCents(text: string): number | null {
  return parseNewDeliveryUsdToCents(text);
}

export function bigieAgeLabel(seconds: number): string {
  if (seconds < 60) return "Just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} hr ago`;
  return `${Math.floor(hours / 24)} days ago`;
}
