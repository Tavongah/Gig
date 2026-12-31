import { useEffect, useState } from "react";
import { ActivityIndicator, Pressable, Text, View } from "react-native";
import { useQuery } from "@tanstack/react-query";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  BIGIE_AGREED_AMOUNT_COPY,
  BIGIE_HELPER_SUSPENDED_READONLY_COPY,
  BIGIE_NO_BUILTIN_CHAT_COPY,
  BIGIE_NO_INSURANCE_GUARANTEE_COPY,
  BIGIE_PILOT_PAYMENT_DISCLOSURE,
  BIGIE_PROVIDER_PROBLEM_COPY,
  BIGIE_SAFETY_COPY,
  BIGIE_SUPPORT_NO_REFUND_COPY,
  bigieCategoryLabel,
  bigieTransportLabel,
  isBigieTransportMethod,
  formatCurrencyAmount,
  type BigieCategory,
  type BigieOtherKind,
  type BigieTransportMethod
} from "@gigflow/shared";
import { BigieCashCard, type CashView } from "../../components/bigie/BigieCashCard";
import { BigieSupportStatus } from "../../components/bigie/BigieSupportStatus";
import { AppButton } from "../../components/AppButton";
import { DutsCard } from "../../components/DutsCard";
import { DeliveryAssist } from "../../components/bigie/DeliveryAssist";
import { ErrorMessage } from "../../components/ErrorMessage";
import { FormInput } from "../../components/FormInput";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/api";
import { bigieAgeLabel, bigieDollarsToCents } from "../../lib/bigie-offer";
import { useBigieFlag } from "../../lib/bigie-flag";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "HelperJob">;

function detailMethods(value: string[] | undefined): BigieTransportMethod[] {
  return (value ?? []).filter((method): method is BigieTransportMethod => isBigieTransportMethod(method));
}

export function HelperJobScreen({ navigation, route }: Props) {
  const session = useSessionStore((state) => state.session);
  const [earningsCurrency, setEarningsCurrency] = useState("USD");
  const { ready, enabled } = useBigieFlag();
  const [price, setPrice] = useState("");
  const [method, setMethod] = useState<BigieTransportMethod | null>(null);
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(null);
  const [counter, setCounter] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [cashView, setCashView] = useState<CashView | null>(null);
  const [cashError, setCashError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [coverConfirmed, setCoverConfirmed] = useState(false);
  const [arrangementsAccepted, setArrangementsAccepted] = useState(false);
  const [carrierAcknowledged, setCarrierAcknowledged] = useState(false);
  const [earningsCopy, setEarningsCopy] = useState<string | null>(null);
  const [counterTotalCopy, setCounterTotalCopy] = useState<string | null>(null);
  const me = useQuery({
    queryKey: ["bigie-helper-me", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieHelperMe(session!.token)
  });
  const myVehicles = useQuery({
    queryKey: ["bigie-helper-vehicles", session?.user.id],
    enabled: Boolean(session && enabled),
    queryFn: () => api.bigieMyVehicles(session!.token)
  });
  const helperStatus = me.data?.profile?.status;
  const approved = helperStatus === "APPROVED";
  const canReadHistory = helperStatus === "APPROVED" || helperStatus === "SUSPENDED";
  const job = useQuery({
    queryKey: ["bigie-helper-job", route.params.taskId, session?.user.id],
    enabled: Boolean(session && enabled && canReadHistory),
    queryFn: () => api.bigieHelperJob(session!.token, route.params.taskId)
  });

  useEffect(() => {
    if (!session) return;
    void api.bigieMarkets(session.token).then((markets) => {
      setEarningsCurrency((markets.profileCountry ?? markets.boardCountry) === "ZA" ? "ZAR" : "USD");
    }).catch(() => undefined);
  }, [session]);

  useEffect(() => {
    if (!ready) return;
    if (!enabled) {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate("MainTabs", { screen: "Home" });
      return;
    }
    if (!session) {
      navigation.navigate("MainTabs", {
        screen: "SignIn",
        params: { screen: "Login", params: { customerOnly: true } }
      });
    }
  }, [enabled, navigation, ready, session]);

  useEffect(() => {
    const detail = job.data?.job;
    if (!session || !detail || detail.deliveryScope !== "INTERNATIONAL" || detail.customerOfferCents == null) return;
    void api.bigieInternationalQuote(session.token, {
      customerTotalMinor: detail.customerOfferCents,
      customerCurrency: (detail.paymentCurrency ?? detail.currency ?? "USD").toUpperCase(),
      providerCurrency: earningsCurrency
    }).then((quote) => {
      setEarningsCopy(`You would earn ${formatCurrencyAmount(quote.providerEarningsMinor, quote.providerEarningsCurrency)} after DUTS fees.`);
    }).catch(() => setEarningsCopy(null));
  }, [earningsCurrency, job.data?.job, session]);

  useEffect(() => {
    const detail = job.data?.job;
    if (!session || !detail || detail.confirmedPriceCents == null || detail.disclosure !== "fulfillment") return;
    let live = true;
    void api.bigieCash(session.token, route.params.taskId).then((saved) => {
      if (live) setCashView(saved.cash as CashView);
    }).catch(() => {
      if (live) setCashError("The payment status could not be loaded.");
    });
    return () => {
      live = false;
    };
  }, [job.data?.job, route.params.taskId, session]);

  async function submit(amountCents: number, kind: "MATCH" | "COUNTER") {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const choices = detailMethods(job.data?.job?.eligibleTransportMethods);
      const current = job.data?.job?.myOffer?.transportMethod;
      const selected =
        choices.length === 1 ? choices[0] : method ?? (current && choices.includes(current as BigieTransportMethod) ? (current as BigieTransportMethod) : null);
      if (!selected) {
        setError("Choose the transport method you will use.");
        setBusy(false);
        return;
      }
      const methodVehicles = (myVehicles.data?.vehicles ?? []).filter(
        (row) => row.method === selected && row.status === "APPROVED"
      );
      const vehicleId =
        selected === "WALKER"
          ? undefined
          : selectedVehicleId && methodVehicles.some((row) => row.id === selectedVehicleId)
            ? selectedVehicleId
            : methodVehicles.length === 1
              ? methodVehicles[0]?.id
              : undefined;
      if (selected !== "WALKER" && !vehicleId) {
        setError("Choose the approved vehicle you will use.");
        setBusy(false);
        return;
      }
      if (job.data?.job?.serviceability === "MANUAL" && !coverConfirmed) {
        setError("Confirm that you can cover the pickup and the destination.");
        setBusy(false);
        return;
      }
      if (!arrangementsAccepted) {
        setError("Agree to the collection and delivery arrangements before you offer.");
        setBusy(false);
        return;
      }
      if (job.data?.job?.deliveryScope === "INTERNATIONAL" && !carrierAcknowledged) {
        setError("Confirm that you know the contents and the baggage limits.");
        setBusy(false);
        return;
      }
      const result = await api.bigieSubmitOffer(session.token, route.params.taskId, amountCents, selected, {
        kind,
        expectedRevision: job.data?.job?.myOffer?.status === "PROPOSED" ? job.data.job.myOffer.revision : undefined,
        selectedVehicleId: vehicleId,
        coverageConfirmed: job.data?.job?.serviceability === "MANUAL" ? coverConfirmed : undefined,
        arrangementsAccepted: true,
        ...(route.params.tripId ? { tripId: route.params.tripId } : {}),
        ...(job.data?.job?.deliveryScope === "INTERNATIONAL" ? { carrierAcknowledged: true as const } : {}),
        ...(job.data?.job?.deliveryScope === "INTERNATIONAL" && kind === "COUNTER" ? { earningsMinor: amountCents, earningsCurrency } : {}),
        currency: (job.data?.job?.paymentCurrency ?? job.data?.job?.currency ?? "USD").toLowerCase()
      });
      setSent(
        result.created
          ? `Offer sent. The customer would pay ${formatCurrencyAmount(result.offer.amountCents, result.offer.currency)}.`
          : `Your offer is with the customer for ${formatCurrencyAmount(result.offer.amountCents, result.offer.currency)}.`
      );
      setCounter(false);
      await job.refetch();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't send that offer.");
    } finally {
      setBusy(false);
    }
  }

  function acceptCustomerPrice() {
    const cents = job.data?.job?.customerOfferCents;
    if (cents == null) {
      setError("This request was created before customer pricing and cannot receive bids.");
      return;
    }
    void submit(cents, "MATCH");
  }

  function sendCounter() {
    const amountCents = bigieDollarsToCents(price);
    if (amountCents == null) {
      setError("Enter a price in dollars and cents, like 12.00.");
      return;
    }
    if (job.data?.job?.deliveryScope !== "INTERNATIONAL" && amountCents === job.data?.job?.customerOfferCents) {
      setError("Another offer has to be a different amount. Use Accept price to match the customer.");
      return;
    }
    if (session && job.data?.job?.deliveryScope === "INTERNATIONAL") {
      void api.bigieInternationalCounteroffer(session.token, {
        providerEarningsMinor: amountCents,
        providerCurrency: earningsCurrency,
        customerCurrency: (job.data?.job?.paymentCurrency ?? job.data?.job?.currency ?? "USD").toUpperCase()
      }).then((quote) => {
        setCounterTotalCopy(`The customer would pay ${formatCurrencyAmount(quote.customerTotalMinor, quote.customerCurrency)}.`);
      }).catch(() => undefined);
    }
    void submit(amountCents, "COUNTER");
  }

  if (!ready || !session || me.isLoading || (canReadHistory && job.isLoading)) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
      </View>
    );
  }

  const detail = job.data?.job;
  const title = bigieCategoryLabel((detail?.category ?? null) as BigieCategory | null, (detail?.otherKind ?? null) as BigieOtherKind | null);
  const fulfillment = detail?.disclosure === "fulfillment";

  return (
    <Screen>
      <View className="gap-4">
        <Text className="text-2xl font-black text-ink">{detail?.availability === "unavailable" ? "Request unavailable" : title}</Text>
        <ErrorMessage message={error ?? (job.error instanceof Error ? job.error.message : null)} />
        {detail?.availability === "unavailable" ? (
          <DutsCard className="gap-2 p-4">
            <Text className="text-base leading-6 text-ink">{detail.message ?? "This request is no longer available."}</Text>
          </DutsCard>
        ) : null}
        {detail && detail.availability !== "unavailable" ? (
          <DutsCard className="gap-2 p-4">
            <Text className="text-xs font-bold uppercase tracking-wider" style={{ color: DUTS.purple }}>
              {fulfillment ? "Accepted" : detail.disclosure === "closed" ? "Closed" : "Open for offers"}
            </Text>
            {detail.description ? <Text className="text-base leading-6 text-ink">{detail.description}</Text> : null}
            {fulfillment ? (
              <>
                {detail.location?.label ? <Text className="text-base leading-6 text-ink">{detail.location.label}</Text> : null}
                {detail.location?.line ? <Text className="text-base leading-6 text-ink">{detail.location.line}</Text> : null}
                {detail.destination?.label ? <Text className="text-base leading-6 text-ink">Drop-off: {detail.destination.label}</Text> : null}
                {detail.destination?.line ? <Text className="text-base leading-6 text-ink">{detail.destination.line}</Text> : null}
                {detail.privateInstructions ? <Text className="text-sm leading-5 text-muted">{detail.privateInstructions}</Text> : null}
                {detail.contactNumber ? (
                  <>
                    <Text className="text-base leading-6 text-ink">{detail.contactNumber}</Text>
                    <Text className="text-sm leading-5 text-muted">{BIGIE_NO_BUILTIN_CHAT_COPY}</Text>
                  </>
                ) : null}
              </>
            ) : (
              <Text className="text-sm leading-5 text-muted">
                {[detail.area, detail.city].filter(Boolean).join(", ") || "Area shared after a customer accepts you."}
              </Text>
            )}
            {detail.preferredTime ? <Text className="text-sm text-muted">{detail.preferredTime}</Text> : null}
            {typeof detail.ageSeconds === "number" ? <Text className="text-sm text-muted">{bigieAgeLabel(detail.ageSeconds)}</Text> : null}
            {detail.confirmedPriceCents != null ? (
              <>
                <Text className="text-base font-black text-ink">Agreed price {formatCurrencyAmount(detail.confirmedPriceCents, detail.paymentCurrency ?? detail.currency ?? "USD")}</Text>
                <Text className="text-sm leading-5 text-muted">{BIGIE_AGREED_AMOUNT_COPY}</Text>
              </>
            ) : null}
            {fulfillment && detail.confirmedPriceCents != null && detail.deliveryScope !== "INTERNATIONAL" ? (
              <BigieCashCard
                agreedServiceMinor={detail.confirmedPriceCents}
                cash={cashView}
                role="bigie"
                busy={busy}
                error={cashError}
                onDeclare={() => {
                  if (!session) return;
                  setCashError(null);
                  void api
                    .bigieConfirmCash(session.token, route.params.taskId)
                    .then((saved) => setCashView(saved.cash as CashView))
                    .catch((reason: unknown) => setCashError(reason instanceof Error ? reason.message : "The cash confirmation could not be saved."));
                }}
                onDispute={() => {
                  if (!session) return;
                  setCashError(null);
                  void api
                    .bigieDisputeCash(session.token, route.params.taskId, "I did not receive the agreed cash.")
                    .then((saved) => setCashView(saved.cash as CashView))
                    .catch((reason: unknown) => setCashError(reason instanceof Error ? reason.message : "The disagreement could not be saved."));
                }}
              />
            ) : null}
            <Text className="text-sm leading-5 text-muted">{BIGIE_PILOT_PAYMENT_DISCLOSURE}</Text>
            <BigieSupportStatus reviews={detail.supportReviews} />
            {fulfillment && (detail.status === "IN_PROGRESS" || detail.status === "AWAITING_CUSTOMER_CONFIRMATION") ? (
              <>
                <Text className="text-sm leading-5 text-muted">{BIGIE_PROVIDER_PROBLEM_COPY}</Text>
                <Text className="text-sm leading-5 text-muted">{BIGIE_SUPPORT_NO_REFUND_COPY}</Text>
                <Text className="text-sm leading-5 text-muted">{BIGIE_SAFETY_COPY}</Text>
                <Text className="text-sm leading-5 text-muted">{BIGIE_NO_INSURANCE_GUARANTEE_COPY}</Text>
                {detail.packageCustodyNote ? (
                  <Text className="text-sm leading-5 text-muted">{detail.packageCustodyNote}</Text>
                ) : null}
              </>
            ) : null}
            {helperStatus === "SUSPENDED" ? (
              <Text className="text-sm leading-5 text-muted">{BIGIE_HELPER_SUSPENDED_READONLY_COPY}</Text>
            ) : null}
          </DutsCard>
        ) : null}
        {session && detail && detail.availability !== "unavailable" ? (
          <DeliveryAssist token={session.token} task={detail} role="helper" readOnly={!approved} onSaved={() => void job.refetch()} />
        ) : null}
        {approved && detail?.availability === "open" && detail.customerOfferCents != null ? (
          <View className="gap-3">
            <Text className="text-base font-black text-ink">The customer is offering {formatCurrencyAmount(detail.customerOfferCents, detail.paymentCurrency ?? detail.currency ?? "USD")}.</Text>
            {detail.deliveryScope === "INTERNATIONAL" ? (
              <View className="flex-row gap-2">
                {["USD", "ZAR", "GBP"].map((code) => (
                  <Pressable key={code} accessibilityRole="button" accessibilityLabel={`Earnings in ${code}`} onPress={() => setEarningsCurrency(code)} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border" style={{ backgroundColor: earningsCurrency === code ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
                    <Text className="text-sm font-bold" style={{ color: earningsCurrency === code ? "#FFFFFF" : DUTS.ink }}>{code}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {earningsCopy ? <Text className="text-sm leading-5 text-muted">{earningsCopy}</Text> : null}
            {counterTotalCopy ? <Text className="text-sm leading-5 text-muted">{counterTotalCopy}</Text> : null}
            <Text className="text-sm leading-5 text-muted">{BIGIE_PILOT_PAYMENT_DISCLOSURE}</Text>
            {detail.serviceability === "MANUAL" ? (
              <Pressable accessibilityRole="button" onPress={() => setCoverConfirmed((current) => !current)} className="min-h-[44px] justify-center">
                <Text className="text-base text-ink">
                  {coverConfirmed ? "I can cover the pickup and the destination" : "Tap to confirm you can cover both places"}
                </Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" onPress={() => setArrangementsAccepted((current) => !current)} className="min-h-[44px] justify-center">
              <Text className="text-base text-ink">
                {arrangementsAccepted ? "I agree to these collection and delivery arrangements" : "Tap to agree to the collection and delivery arrangements"}
              </Text>
            </Pressable>
            {job.data?.job?.deliveryScope === "INTERNATIONAL" ? (
              <Pressable accessibilityRole="button" onPress={() => setCarrierAcknowledged((current) => !current)} className="min-h-[44px] justify-center">
                <Text className="text-base text-ink">
                  {carrierAcknowledged ? "I know the contents and the baggage limits" : "Tap to confirm you know the contents and the baggage limits"}
                </Text>
              </Pressable>
            ) : null}
            {detailMethods(detail.eligibleTransportMethods).length > 1 ? (
              <View className="gap-2">
                <Text className="text-sm font-semibold text-ink">Transport method</Text>
                {detailMethods(detail.eligibleTransportMethods).map((choice) => (
                  <Pressable
                    key={choice}
                    accessibilityRole="button"
                    accessibilityLabel={bigieTransportLabel(choice)}
                    onPress={() => setMethod(choice)}
                    className="min-h-[48px] justify-center rounded-2xl border px-4"
                    style={{ borderColor: method === choice ? DUTS.purple : "#E6E6E6" }}
                  >
                    <Text className="text-base font-semibold text-ink">{bigieTransportLabel(choice)}</Text>
                  </Pressable>
                ))}
              </View>
            ) : detailMethods(detail.eligibleTransportMethods).length === 1 ? (
              <Text className="text-sm text-muted">Using {bigieTransportLabel(detailMethods(detail.eligibleTransportMethods)[0])}</Text>
            ) : null}
            {(() => {
              const chosen =
                detailMethods(detail.eligibleTransportMethods).length === 1
                  ? detailMethods(detail.eligibleTransportMethods)[0]
                  : method;
              const vehicles = (myVehicles.data?.vehicles ?? []).filter(
                (row) => row.method === chosen && row.status === "APPROVED"
              );
              if (!chosen || chosen === "WALKER") return null;
              return (
                <View className="gap-2">
                  <Text className="text-sm font-semibold text-ink">Vehicle</Text>
                  {vehicles.map((vehicle) => (
                    <Pressable
                      key={vehicle.id}
                      accessibilityRole="button"
                      accessibilityLabel={`Vehicle last4 ${vehicle.plateLast4 ?? "none"}`}
                      onPress={() => setSelectedVehicleId(vehicle.id)}
                      className="min-h-[48px] justify-center rounded-2xl border px-4"
                      style={{ borderColor: selectedVehicleId === vehicle.id || (vehicles.length === 1 && !selectedVehicleId) ? DUTS.purple : "#E6E6E6" }}
                    >
                      <Text className="text-base font-semibold text-ink">
                        {bigieTransportLabel(chosen)} last4 {vehicle.plateLast4 ?? "—"}
                      </Text>
                    </Pressable>
                  ))}
                  {vehicles.length === 0 ? (
                    <Text className="text-sm leading-5 text-muted">No approved vehicle is ready for this method.</Text>
                  ) : null}
                </View>
              );
            })()}
            {detail.myOffer?.status === "PROPOSED" ? (
              <Text className="text-base leading-6 text-ink">Your offer is {formatCurrencyAmount(detail.myOffer.amountCents, detail.myOffer.currency)}.</Text>
            ) : null}
            <AppButton label="Accept price" onPress={acceptCustomerPrice} loading={busy} disabled={busy} />
            <AppButton label="Make another offer" variant="secondary" onPress={() => setCounter(true)} disabled={busy} />
            {counter ? (
              <>
                <FormInput
                  label="Your price"
                  value={price}
                  onChangeText={setPrice}
                  placeholder="12.00"
                  keyboardType="decimal-pad"
                  accessibilityLabel="Your price"
                />
                <AppButton label="Submit Offer" onPress={sendCounter} loading={busy} disabled={busy} />
              </>
            ) : null}
          </View>
        ) : null}
        {sent ? <Text className="text-base leading-6 text-ink">{sent}</Text> : null}
        {fulfillment ? (
          <AppButton label="My Accepted Tasks" variant="secondary" onPress={() => navigation.navigate("HelperAccepted")} />
        ) : null}
        <AppButton label="My Offers" variant="secondary" onPress={() => navigation.navigate("HelperOffers")} />
      </View>
    </Screen>
  );
}
