export type ConfirmedReceipt = {
  confirmed?: boolean;
  status?: string;
  agreedServiceMinor?: number;
  applicableCommissionMinor?: number | null;
  bigieConfirmedAt?: string | null;
};

export type TodayNetResult =
  | { supported: true; netMinor: number }
  | { supported: false; reason: "missing-receipts" | "missing-date" | "missing-commission" };

function isConfirmed(receipt: ConfirmedReceipt): boolean {
  return receipt.confirmed === true || receipt.status === "CONFIRMED";
}

function sameLocalDay(iso: string, now: Date): boolean {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return false;
  return (
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  );
}

/**
 * Today's confirmed cash minus the commission on those receipts.
 * Returns unsupported when a confirmed receipt has no confirmation time,
 * or a receipt from today has no commission figure. An empty list is zero.
 */
export function todayConfirmedNet(receipts: ConfirmedReceipt[] | null | undefined, now = new Date()): TodayNetResult {
  if (!Array.isArray(receipts)) return { supported: false, reason: "missing-receipts" };
  const confirmed = receipts.filter(isConfirmed);
  if (confirmed.some((receipt) => !receipt.bigieConfirmedAt)) {
    return { supported: false, reason: "missing-date" };
  }
  const today = confirmed.filter((receipt) => sameLocalDay(receipt.bigieConfirmedAt!, now));
  if (today.some((receipt) => typeof receipt.applicableCommissionMinor !== "number")) {
    return { supported: false, reason: "missing-commission" };
  }
  const netMinor = today.reduce(
    (sum, receipt) => sum + (receipt.agreedServiceMinor ?? 0) - (receipt.applicableCommissionMinor ?? 0),
    0
  );
  return { supported: true, netMinor };
}

export function courierMatchingLabel(input: {
  failed: boolean;
  state?: string | null;
  deliveryEligible?: boolean;
}): string {
  if (input.failed) return "Couldn't load";
  if (!input.state || input.state === "NOT_APPLIED") return "Not a courier";
  if (input.state === "APPROVED") return input.deliveryEligible ? "On" : "Off";
  if (input.state === "PENDING") return "Under review";
  if (input.state === "SUSPENDED") return "Restricted";
  if (input.state === "REJECTED") return "Not approved";
  return "Unavailable";
}
