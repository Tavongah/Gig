import { Text, View } from "react-native";
import { BIGIE_PILOT_PAYMENT_DISCLOSURE, BIGIE_VERIFIED_LABEL, bigieTransportLabel, formatCurrencyAmount, isBigieTransportMethod } from "@gigflow/shared";
import { AppButton } from "../AppButton";
import { DutsCard } from "../DutsCard";

export function BigieOfferCard({
  helperName,
  helperVerified,
  amountCents,
  status,
  submittedAt,
  transportMethod,
  pricePosition,
  pricing,
  currency,
  onAccept
}: {
  helperName: string;
  helperVerified?: boolean;
  amountCents: number;
  status: string;
  submittedAt: string;
  transportMethod?: string | null;
  pricePosition?: "MATCH" | "ABOVE" | "BELOW" | null;
  currency?: string | null;
  pricing?: {
    available: boolean;
    commissionMinor?: number;
    earningsMinor?: number;
    customerTotalMinor?: number;
    platformFeeMinor?: number;
    currency?: string;
    payoutAvailable: boolean;
    estimate: boolean;
  } | null;
  onAccept?: () => void;
}) {
  const when = new Date(submittedAt);
  const submitted = Number.isNaN(when.getTime()) ? "" : when.toLocaleString();
  const code = (currency ?? pricing?.currency ?? "USD").toUpperCase();
  const price = formatCurrencyAmount(amountCents, code);
  const method = isBigieTransportMethod(transportMethod) ? bigieTransportLabel(transportMethod) : null;
  const comparison =
    pricePosition === "MATCH" ? "Matches your price" : pricePosition === "ABOVE" ? "Above your price" : pricePosition === "BELOW" ? "Below your price" : null;
  return (
    <DutsCard className="gap-2 p-4">
      <Text className="text-xs font-bold uppercase tracking-wider text-label">Offer</Text>
      <Text className="text-lg font-black text-ink">
        {helperName} · {price}
      </Text>
      {helperVerified ? <Text className="text-sm text-ink">{BIGIE_VERIFIED_LABEL}. DUTS reviewed the required identity information.</Text> : null}
      {method ? <Text className="text-sm text-ink">{method}</Text> : null}
      {comparison ? <Text className="text-sm text-ink">{comparison}</Text> : null}
      <Text className="text-sm text-ink">Customer total {pricing?.customerTotalMinor != null ? formatCurrencyAmount(pricing.customerTotalMinor, code) : price}</Text>
      <Text className="text-sm text-muted">
        {pricing?.available && pricing.platformFeeMinor != null
          ? `Applicable fees ${formatCurrencyAmount(pricing.platformFeeMinor, code)}.`
          : pricing?.available && pricing.commissionMinor != null
            ? `Applicable fees ${formatCurrencyAmount(pricing.commissionMinor, code)}.`
            : "Fee quote unavailable."}
      </Text>
      <Text className="text-sm leading-5 text-muted">{BIGIE_PILOT_PAYMENT_DISCLOSURE}</Text>
      <Text className="text-sm text-muted">{statusLabel(status)}</Text>
      {submitted ? <Text className="text-sm text-muted">Submitted {submitted}</Text> : null}
      {status === "PROPOSED" && onAccept ? (
        <View className="pt-2">
          <AppButton label="Accept price" onPress={onAccept} />
        </View>
      ) : null}
    </DutsCard>
  );
}

function statusLabel(status: string): string {
  if (status === "PROPOSED") return "Waiting for you";
  if (status === "CONFIRMED") return "Accepted";
  if (status === "SUPERSEDED") return "Replaced by the accepted offer";
  if (status === "WITHDRAWN") return "Withdrawn";
  if (status === "REJECTED") return "Not accepted";
  return status;
}
