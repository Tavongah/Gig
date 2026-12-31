import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { bigieCategoryLabel, bigieTransportLabel, formatCurrencyAmount, isBigieTransportMethod, type BigieCategory, type BigieOtherKind, type BigieTransportMethod } from "@gigflow/shared";
import { AppButton } from "../../../components/AppButton";
import { DutsCard } from "../../../components/DutsCard";
import { CustomsDeclarationSummary } from "../../../components/bigie/CustomsDeclaration";
import { ErrorMessage } from "../../../components/ErrorMessage";
import { FormInput } from "../../../components/FormInput";
import { api, type BigieJobDto, type BigieVehicleDto } from "../../../lib/api";
import { bigieDollarsToCents } from "../../../lib/bigie-offer";
import {
  counterAmountError,
  itemLabel,
  offerNeedsVehicle,
  placeLine,
  requestTimings,
  sizeLabel,
  weightLabel,
  type RequestTiming
} from "../../../lib/bigie-request-card";
import { DUTS } from "../../../lib/theme";

function clock(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function timingText(row: RequestTiming): string {
  if (row.kind === "asap") return "As soon as possible";
  if (row.kind === "note") return row.text;
  const start = clock(row.start);
  const end = clock(row.end);
  if (start && end) return `${start} – ${end}`;
  return start ?? "Scheduled";
}

function methodsOf(job: BigieJobDto): BigieTransportMethod[] {
  return (job.eligibleTransportMethods ?? []).filter((method): method is BigieTransportMethod => isBigieTransportMethod(method));
}

export function BigieRequestCard({
  job,
  token,
  userId,
  vehicles,
  onOpen,
  onHide,
  tripId
}: {
  job: BigieJobDto;
  token: string;
  userId: string;
  vehicles: BigieVehicleDto[];
  onOpen: () => void;
  onHide: () => void;
  tripId?: string | null;
}) {
  const queryClient = useQueryClient();
  const [method, setMethod] = useState<BigieTransportMethod | null>(null);
  const [vehicleId, setVehicleId] = useState<string | null>(null);
  const [cover, setCover] = useState(false);
  const [arrangements, setArrangements] = useState(false);
  const [carrier, setCarrier] = useState(false);
  const [counter, setCounter] = useState(false);
  const [price, setPrice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const title = bigieCategoryLabel((job.category ?? null) as BigieCategory | null, (job.otherKind ?? null) as BigieOtherKind | null);
  const description = job.publicDescription?.trim() || job.description?.trim() || "";
  const pickup = placeLine(job.area, job.city);
  const dropoff = placeLine(job.destinationArea, job.destinationCity);
  const item = itemLabel(job.itemCategory);
  const size = sizeLabel(job.parcelSize);
  const weight = weightLabel(job.weightBand);
  const timings = requestTimings(job);
  const methods = methodsOf(job);
  const chosen = methods.length === 1 ? methods[0] : method;
  const methodVehicles =
    chosen && offerNeedsVehicle(chosen) ? vehicles.filter((row) => row.method === chosen && row.status === "APPROVED") : [];
  const lockedOffer = job.myOffer != null && job.myOffer.status !== "PROPOSED";
  const fee = job.customerOfferCents;

  async function submit(kind: "MATCH" | "COUNTER", amountCents: number) {
    if (!chosen) {
      setError("Choose the transport you will use.");
      return;
    }
    const needsVehicle = offerNeedsVehicle(chosen);
    const selectedVehicle =
      !needsVehicle
        ? undefined
        : vehicleId && methodVehicles.some((row) => row.id === vehicleId)
          ? vehicleId
          : methodVehicles.length === 1
            ? methodVehicles[0]?.id
            : undefined;
    if (needsVehicle && !selectedVehicle) {
      setError("Choose the approved vehicle you will use.");
      return;
    }
    if (job.serviceability === "MANUAL" && !cover) {
      setError("Confirm that you can cover the pickup and the destination.");
      return;
    }
    if (!arrangements) {
      setError("Agree to the collection and delivery arrangements before you offer.");
      return;
    }
    if (job.deliveryScope === "INTERNATIONAL" && !carrier) {
      setError("Confirm that you know the contents and the baggage limits.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await api.bigieSubmitOffer(token, job.id, amountCents, chosen, {
        kind,
        expectedRevision: job.myOffer?.status === "PROPOSED" ? job.myOffer.revision : undefined,
        selectedVehicleId: selectedVehicle,
        coverageConfirmed: job.serviceability === "MANUAL" ? true : undefined,
        tripId: tripId ?? undefined,
        arrangementsAccepted: true,
        ...(job.deliveryScope === "INTERNATIONAL" ? { carrierAcknowledged: true as const } : {})
      });
      setSent(result.created ? `Offer sent for ${formatCurrencyAmount(result.offer.amountCents, result.offer.currency)}.` : `Your offer is ${formatCurrencyAmount(result.offer.amountCents, result.offer.currency)}.`);
      setCounter(false);
      await queryClient.invalidateQueries({ queryKey: ["bigie-helper-shell-jobs", userId] });
      await queryClient.invalidateQueries({ queryKey: ["bigie-helper-job", job.id] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send that offer.");
    } finally {
      setBusy(false);
    }
  }

  function accept() {
    if (fee == null) {
      setError("This request has no proposed service fee.");
      return;
    }
    void submit("MATCH", fee);
  }

  function sendCounter() {
    if (fee == null) {
      setError("This request has no proposed service fee.");
      return;
    }
    const problem = counterAmountError(price, fee);
    if (problem) {
      setError(problem);
      return;
    }
    const amountCents = bigieDollarsToCents(price);
    if (amountCents == null) return;
    void submit("COUNTER", amountCents);
  }

  return (
    <DutsCard className="gap-4 p-5" testID="bigie-request-card">
      <View className="gap-1">
        {description ? <Text className="text-sm font-bold text-muted">{title}</Text> : null}
        <Text className="text-xl font-black leading-7 text-ink">{description || title}</Text>
      </View>

      {pickup ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-muted">Pickup</Text>
          <Text className="text-base text-ink">{pickup}</Text>
        </View>
      ) : null}
      {dropoff ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-muted">Drop-off</Text>
          <Text className="text-base text-ink">{dropoff}</Text>
        </View>
      ) : null}
      <Text className="text-sm leading-5 text-muted">Exact address stays private until a customer accepts you.</Text>
      {job.requestLabel ? <Text className="text-sm font-bold text-ink">{job.marketplace ? "Marketplace delivery" : job.requestLabel}</Text> : null}
      {job.pickupArrangement ? (
        <Text className="text-base text-ink">Pickup: {job.pickupArrangement === "MEETING_POINT" ? "Meeting point" : "Home or business"}</Text>
      ) : null}
      {job.deliveryArrangement ? (
        <Text className="text-base text-ink">Delivery: {job.deliveryArrangement === "MEETING_POINT" ? "Meeting point" : "Home or business"}</Text>
      ) : null}
      {job.hasCollectionNote ? (
        <Text className="text-sm leading-5 text-muted">Collection instructions are shared after you are accepted.</Text>
      ) : null}
      {job.marketplace ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-ink">Marketplace delivery</Text>
          {job.merchantName ? <Text className="text-base text-ink">Collect from {job.merchantName}</Text> : null}
          {job.items?.map((item) => (
            <Text key={`${item.name}-${item.quantity}`} className="text-base text-ink">
              {item.quantity}× {item.name}
            </Text>
          ))}
          {job.collectionNote ? <Text className="text-sm leading-5 text-muted">{job.collectionNote}</Text> : null}
        </View>
      ) : null}

      {item || size || weight || job.parcelQuantity || job.fragile ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-muted">Parcel</Text>
          {item ? <Text className="text-base text-ink">{item}</Text> : null}
          {size || weight ? <Text className="text-base text-ink">{[size, weight].filter(Boolean).join(" · ")}</Text> : null}
          {weight ? <Text className="text-sm leading-5 text-muted">This is a capacity limit, not a measured weight.</Text> : null}
          {job.deliveryReach === "CITY_TO_CITY" ? <Text className="text-base text-ink">City-to-city</Text> : null}
          {job.deliveryReach === "LOCAL" ? <Text className="text-base text-ink">Local</Text> : null}
          {job.parcelQuantity ? <Text className="text-base text-ink">Quantity {job.parcelQuantity}</Text> : null}
          {job.fragile === true ? <Text className="text-base font-semibold text-ink">Fragile</Text> : null}
        </View>
      ) : null}

      {job.customsDeclaration ? <CustomsDeclarationSummary token={token} taskId={job.id} declaration={job.customsDeclaration} role="helper" /> : null}

      {timings.length ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-muted">When</Text>
          {timings.map((row) => (
            <Text key={`${row.kind}-${row.kind === "note" ? row.text : row.kind}`} className="text-base text-ink">
              {timingText(row)}
            </Text>
          ))}
        </View>
      ) : null}

      {fee != null ? (
        <View className="gap-1">
          <Text className="text-sm font-bold text-muted">Service fee</Text>
          <Text className="text-2xl font-black text-ink">{formatCurrencyAmount(fee, job.paymentCurrency ?? job.currency ?? "USD")}</Text>
          <Text className="text-sm text-muted">Cash</Text>
        </View>
      ) : null}

      {job.myOffer?.status === "PROPOSED" ? (
        <Text className="text-base leading-6 text-ink">Your offer is {formatCurrencyAmount(job.myOffer.amountCents, job.myOffer.currency)}. The customer still chooses.</Text>
      ) : null}
      {job.myOffer?.status === "REJECTED" ? <Text className="text-base leading-6 text-ink">Your offer was not accepted.</Text> : null}
      {job.myOffer?.status === "WITHDRAWN" ? <Text className="text-base leading-6 text-ink">Your offer was withdrawn.</Text> : null}
      {job.myOffer?.status === "SUPERSEDED" ? <Text className="text-base leading-6 text-ink">Your offer was replaced.</Text> : null}

      {sent ? <Text className="text-base leading-6 text-ink">{sent}</Text> : null}
      <ErrorMessage message={error} />

      {fee != null && !lockedOffer ? (
        <View className="gap-3">
          {methods.length > 1 ? (
            <View className="gap-2">
              <Text className="text-sm font-bold text-muted">Transport</Text>
              {methods.map((choice) => (
                <Pressable
                  key={choice}
                  accessibilityRole="button"
                  accessibilityLabel={bigieTransportLabel(choice)}
                  onPress={() => {
                    setMethod(choice);
                    setVehicleId(null);
                  }}
                  className="min-h-[48px] justify-center rounded-2xl border px-4"
                  style={{ borderColor: method === choice ? DUTS.purple : DUTS.border }}
                >
                  <Text className="text-base font-semibold text-ink">{bigieTransportLabel(choice)}</Text>
                </Pressable>
              ))}
            </View>
          ) : methods.length === 1 ? (
            <Text className="text-sm text-muted">Using {bigieTransportLabel(methods[0])}</Text>
          ) : null}

          {chosen && offerNeedsVehicle(chosen) ? (
            <View className="gap-2">
              <Text className="text-sm font-bold text-muted">Vehicle</Text>
              {methodVehicles.map((vehicle) => (
                <Pressable
                  key={vehicle.id}
                  accessibilityRole="button"
                  onPress={() => setVehicleId(vehicle.id)}
                  className="min-h-[48px] justify-center rounded-2xl border px-4"
                  style={{ borderColor: vehicleId === vehicle.id || (methodVehicles.length === 1 && !vehicleId) ? DUTS.purple : DUTS.border }}
                >
                  <Text className="text-base font-semibold text-ink">
                    {bigieTransportLabel(chosen)} last4 {vehicle.plateLast4 ?? "—"}
                  </Text>
                </Pressable>
              ))}
              {methodVehicles.length === 0 ? <Text className="text-sm leading-5 text-muted">No approved vehicle is ready for this method.</Text> : null}
            </View>
          ) : null}

          {job.serviceability === "MANUAL" ? (
            <Pressable accessibilityRole="button" onPress={() => setCover((current) => !current)} className="min-h-[44px] justify-center">
              <Text className="text-base text-ink">{cover ? "I can cover both places" : "Tap to confirm you can cover both places"}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" onPress={() => setArrangements((current) => !current)} className="min-h-[44px] justify-center">
            <Text className="text-base text-ink">
              {arrangements ? "I agree to these collection and delivery arrangements" : "Tap to agree to the collection and delivery arrangements"}
            </Text>
          </Pressable>
          {job.deliveryScope === "INTERNATIONAL" ? (
            <Pressable accessibilityRole="button" onPress={() => setCarrier((current) => !current)} className="min-h-[44px] justify-center">
              <Text className="text-base text-ink">
                {carrier ? "I know the contents and the baggage limits" : "Tap to confirm you know the contents and the baggage limits"}
              </Text>
            </Pressable>
          ) : null}

          <AppButton label={fee != null ? `Accept ${formatCurrencyAmount(fee, job.paymentCurrency ?? job.currency ?? "USD")}` : "Accept"} onPress={accept} loading={busy} disabled={busy} />
          <AppButton label="Counteroffer" variant="secondary" onPress={() => setCounter(true)} disabled={busy} />
          {counter ? (
            <>
              <FormInput
                label="Your price"
                value={price}
                onChangeText={setPrice}
                placeholder="12.00"
                keyboardType="decimal-pad"
                accessibilityLabel="Counteroffer price"
              />
              <AppButton label="Send counteroffer" onPress={sendCounter} loading={busy} disabled={busy} />
            </>
          ) : null}
        </View>
      ) : null}

      <Pressable accessibilityRole="button" accessibilityLabel="Decline" onPress={onHide} className="min-h-[44px] justify-center">
        <Text className="text-base font-semibold text-ink">Decline</Text>
        <Text className="text-sm leading-5 text-muted">Hides it on this phone. The customer is not notified.</Text>
      </Pressable>
      <Pressable accessibilityRole="button" onPress={onOpen} className="min-h-[44px] justify-center">
        <Text className="text-base font-semibold" style={{ color: DUTS.purple }}>
          Details
        </Text>
      </Pressable>
    </DutsCard>
  );
}
