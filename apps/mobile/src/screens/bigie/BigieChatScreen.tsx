import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { GeoPointInput } from "@gigflow/shared";
import {
  BIGIE_AWAITING_CONFIRM_COPY,
  BIGIE_COMPLETED_COPY,
  BIGIE_PILOT_PAYMENT_DISCLOSURE,
  BIGIE_CONFIRMED_COPY,
  BIGIE_HELPER_SELECTED_COPY,
  BIGIE_IN_PROGRESS_COPY,
  BIGIE_OFFER_ACCEPTED_COPY,
  BIGIE_OFFERS_WAITING_COPY,
  applyBigieInput,
  bigieConversationFromTask,
  bigiePrompt,
  classifyDeliveryReach,
  createBigieConversation,
  formatCurrencyAmount,
  formatMoney,
  type PriceGuidance,
  type BigieConversation,
  type BigiePlaceInput
} from "@gigflow/shared";
import { AddressAutocomplete } from "../../components/AddressAutocomplete";
import { AppButton } from "../../components/AppButton";
import { BigieBubble } from "../../components/bigie/BigieBubble";
import { BigieComposer } from "../../components/bigie/BigieComposer";
import { BigieErrorBanner } from "../../components/bigie/BigieErrorBanner";
import { BigieOfferCard } from "../../components/bigie/BigieOfferCard";
import { BigieCashCard, type CashView } from "../../components/bigie/BigieCashCard";
import { ComingSoonCard } from "../../components/bigie/ComingSoonCard";
import { BigieProgressCard } from "../../components/bigie/BigieProgressCard";
import { DeliveryPriceOffer } from "../../components/bigie/DeliveryPriceOffer";
import { BigieOptionChips } from "../../components/bigie/BigieOptionChips";
import { BigieSummaryCard } from "../../components/bigie/BigieSummaryCard";
import { DutsCard } from "../../components/DutsCard";
import { DeliveryAssist } from "../../components/bigie/DeliveryAssist";
import { CustomsDeclarationFields, EMPTY_DECLARATION, readDeclaration, uploadDeclarationFiles, type DeclarationDraft } from "../../components/bigie/CustomsDeclaration";
import { api, type BigieCustomerOfferDto, type BigieTaskDto } from "../../lib/api";
import { useBigieFlag } from "../../lib/bigie-flag";
import { rememberAuthReturnPath } from "../../lib/linking";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieChat">;

function newKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `bigie-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function harareInstant(date: string, time: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return null;
  const parsed = new Date(`${date}T${time}:00+02:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function placeForConversation(place: BigieTaskDto["location"]): BigiePlaceInput | null {
  if (!place?.label) return null;
  return {
    label: place.label,
    area: place.area ?? null,
    line: place.line ?? null,
    city: place.city ?? null,
    region: place.region ?? null,
    country: place.country && place.country.trim().length === 2 ? place.country.trim().toUpperCase() : "",
    lat: place.lat ?? null,
    lng: place.lng ?? null
  };
}

function sendGuestToCustomerSignIn(navigation: Props["navigation"]) {
  rememberAuthReturnPath();
  navigation.navigate("MainTabs", {
    screen: "SignIn",
    params: { screen: "Login", params: { customerOnly: true } }
  });
}

export function BigieChatScreen({ navigation, route }: Props) {
  const session = useSessionStore((state) => state.session);
  const { ready, enabled } = useBigieFlag();
  const [conversation, setConversation] = useState<BigieConversation>(() => createBigieConversation());
  const [taskId, setTaskId] = useState<string | null>(route.params?.taskId ?? null);
  const [priceGuidance, setPriceGuidance] = useState<PriceGuidance | null>(null);
  const [idempotencyKey, setIdempotencyKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [taskView, setTaskView] = useState<BigieTaskDto | null>(null);
  const [cashView, setCashView] = useState<CashView | null>(null);
  const [cashError, setCashError] = useState<string | null>(null);
  const [ecoCashPhone, setEcoCashPhone] = useState("");
  const [ecoCashStatus, setEcoCashStatus] = useState<string | null>(null);
  const [accepting, setAccepting] = useState<BigieCustomerOfferDto | null>(null);
  const [opsView, setOpsView] = useState<{ message: string | null; proposedCustomerTotalMinor: number | null; proposedCurrency?: string | null; customerApproved: boolean } | null>(null);
  const [paymentCurrency, setPaymentCurrency] = useState("USD");
  const [lifecycleError, setLifecycleError] = useState<string | null>(null);
  const lifecycleRef = useRef<null | (() => Promise<void>)>(null);
  const [placeText, setPlaceText] = useState("");
  const [placeGeo, setPlaceGeo] = useState<GeoPointInput | null>(null);
  const [environment, setEnvironment] = useState<"local" | "international">("local");
  const [boardCountry, setBoardCountry] = useState<string | null>(null);
  const [localAvailable, setLocalAvailable] = useState(true);
  const [localMessage, setLocalMessage] = useState<string | null>(null);
  const [countryDraft, setCountryDraft] = useState("");
  const [originDraft, setOriginDraft] = useState("");
  const [destinationDraft, setDestinationDraft] = useState("");
  const [routeMessage, setRouteMessage] = useState<string | null>(null);
  const [timingMode, setTimingMode] = useState<"ASAP" | "SCHEDULED">("ASAP");
  const [scheduleDate, setScheduleDate] = useState("");
  const [scheduleStart, setScheduleStart] = useState("");
  const [scheduleEnd, setScheduleEnd] = useState("");
  const [parcelQuantity, setParcelQuantity] = useState("");
  const [declaredValue, setDeclaredValue] = useState("");
  const [declaration, setDeclaration] = useState<DeclarationDraft>(EMPTY_DECLARATION);
  const [weightKg, setWeightKg] = useState("");
  const fromCountry = conversation.fields.location?.country;
  const toCountry = conversation.fields.destination?.country;
  const crossBorder = Boolean(fromCountry && toCountry && fromCountry !== toCountry);
  const [fragile, setFragile] = useState(false);
  const [secrets, setSecrets] = useState<{ pickupPin: string; deliveryPin: string } | null>(null);
  const taskIdRef = useRef<string | null>(route.params?.taskId ?? null);
  const pendingRef = useRef<{ optionKey?: string | null; text?: string | null; place?: BigieConversation["fields"]["location"] } | null>(null);
  const scrollRef = useRef<ScrollView>(null);

  useEffect(() => {
    if (!ready) return;
    if (!enabled) {
      if (navigation.canGoBack()) navigation.goBack();
      else navigation.navigate("MainTabs", { screen: "Home" });
      return;
    }
    if (!session && (route.params?.taskId || taskId)) sendGuestToCustomerSignIn(navigation);
  }, [enabled, navigation, ready, route.params?.taskId, session, taskId]);

  useEffect(() => {
    if (!session || !enabled) return;
    let cancel = false;
    void api
      .bigieMarkets(session.token)
      .then((markets) => {
        if (cancel) return;
        setBoardCountry(markets.boardCountry);
        setLocalAvailable(markets.local.available);
        setLocalMessage(markets.local.message);
        setCountryDraft(markets.boardCountry ?? "");
      })
      .catch(() => {
        if (cancel) return;
        setBoardCountry((current) => current ?? "ZW");
        setLocalAvailable(true);
      });
    return () => {
      cancel = true;
    };
  }, [enabled, session]);

  useEffect(() => {
    const id = route.params?.taskId;
    if (!session || !id || !enabled) return;
    let cancel = false;
    setBusy(true);
    void api
      .bigieGetTask(session.token, id)
      .then(({ task }) => {
        if (cancel) return;
        hydrate(task);
        void api.bigieCustomerOps(session.token, id).then((ops) => {
          if (!cancel) setOpsView(ops);
        }).catch(() => undefined);
      })
      .catch((err: unknown) => {
        if (!cancel) setError(err instanceof Error ? err.message : "Couldn't open that request.");
      })
      .finally(() => {
        if (!cancel) setBusy(false);
      });
    return () => {
      cancel = true;
    };
  }, [enabled, route.params?.taskId, session]);

  useEffect(() => {
    setPlaceText("");
    setPlaceGeo(null);
  }, [conversation.step]);

  useEffect(() => {
    if (!session || !taskId || conversation.step !== "price") return;
    let live = true;
    void api.bigiePriceGuidance(session.token, taskId).then((saved) => {
      if (live) setPriceGuidance(saved.guidance);
    }).catch(() => {
      if (live) setPriceGuidance(null);
    });
    return () => {
      live = false;
    };
  }, [session, taskId, conversation.step]);

  useEffect(() => {
    if (!session || !taskView?.id || taskView.confirmedPriceCents == null || taskView.deliveryScope === "INTERNATIONAL") {
      setCashView(null);
      return;
    }
    let live = true;
    void api.bigieCash(session.token, taskView.id).then((saved) => {
      if (live) setCashView(saved.cash as CashView);
    }).catch(() => {
      if (live) setCashError("The payment status could not be loaded.");
    });
    return () => {
      live = false;
    };
  }, [session, taskView?.id, taskView?.confirmedPriceCents, taskView?.deliveryScope]);

  function hydrate(task: BigieTaskDto) {
    taskIdRef.current = task.id;
    setTaskId(task.id);
    setIdempotencyKey(task.idempotencyKey);
    const next = bigieConversationFromTask({
      category: task.category,
      otherKind: task.otherKind,
      description: task.description,
      publicDescription: task.publicDescription,
      instructions: task.instructions,
      privateInstructions: task.privateInstructions,
      contactShareConsent: task.contactShareConsent,
      contactNumber: task.contactNumber,
      preferredTime: task.preferredTime,
      handoff: task.handoff,
      location: placeForConversation(task.location),
      destination: placeForConversation(task.destination),
      itemCategory: task.itemCategory,
      parcelSize: task.parcelSize,
      sizeDeclared: task.sizeDeclared,
      weightBand: task.weightBand,
      handlingNotes: task.handlingNotes,
      preferredMethod: task.preferredMethod,
      recommendTransport: task.recommendTransport,
      customerOfferCents: task.customerOfferCents,
      transcript: (task.transcript ?? []).map((entry) => ({
        step: entry.step,
        speaker: entry.speaker,
        body: entry.body,
        optionKey: entry.optionKey
      }))
    });
    const isDraft = task.status === "DRAFT";
    setConfirmed(!isDraft);
    setTaskView(task);
    setAccepting(null);
    setConversation(isDraft ? next : { ...next, step: "summary" });
  }

  function startOver() {
    taskIdRef.current = null;
    setTaskId(null);
    setIdempotencyKey(newKey());
    setConversation(createBigieConversation());
    setConfirmed(false);
    setTaskView(null);
    setAccepting(null);
    setError(null);
    setSecrets(null);
    setTimingMode("ASAP");
    setScheduleDate("");
    setScheduleStart("");
    setScheduleEnd("");
    setParcelQuantity("");
    setDeclaredValue("");
    setDeclaration(EMPTY_DECLARATION);
    setWeightKg("");
    setFragile(false);
    pendingRef.current = null;
  }

  function addressCountry(explicit?: string | null): string {
    const code = explicit?.trim().toUpperCase();
    if (code && code.length === 2) return code;
    return boardCountry ?? "ZW";
  }

  async function chooseCountry() {
    if (!session) return;
    setBusy(true);
    setError(null);
    try {
      const markets = await api.bigieSetBrowsingCountry(session.token, countryDraft.trim());
      setBoardCountry(markets.boardCountry);
      setLocalAvailable(markets.local.available);
      setLocalMessage(markets.local.message);
      startOver();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That country code was not accepted.");
    } finally {
      setBusy(false);
    }
  }

  async function lookUpRoute() {
    if (!session) return;
    setBusy(true);
    setError(null);
    setRouteMessage(null);
    try {
      const route = await api.bigieRoute(session.token, originDraft.trim(), destinationDraft.trim());
      setRouteMessage(route.message);
    } catch (err) {
      setRouteMessage(err instanceof Error ? err.message : "That route could not be checked.");
    } finally {
      setBusy(false);
    }
  }

  async function commit(input: { optionKey?: string | null; text?: string | null; place?: BigieConversation["fields"]["location"] }) {
    if (!session || confirmed) return;
    const result = applyBigieInput(conversation, input);
    if (!result.accepted || !result.persist) {
      setConversation(result.conversation);
      setError(null);
      return;
    }
    pendingRef.current = input;
    setBusy(true);
    setError(null);
    try {
      let id = taskIdRef.current;
      if (!id) {
        const created = await api.bigieCreateDraft(session.token, idempotencyKey);
        id = created.task.id;
        taskIdRef.current = id;
        setTaskId(id);
      }
      await api.bigiePatchTask(session.token, id, {
        ...result.persist,
        transcript: result.appended
      });
      setConversation(result.conversation);
      pendingRef.current = null;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Bigie couldn't save that. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function confirmRequest() {
    if (!session || confirmed) return;
    setBusy(true);
    setError(null);
    try {
      let id = taskIdRef.current;
      if (!id) {
        const created = await api.bigieCreateDraft(session.token, idempotencyKey);
        id = created.task.id;
        taskIdRef.current = id;
        setTaskId(id);
      }
      const fields = conversation.fields;
      const scheduledStartAt = timingMode === "SCHEDULED" ? harareInstant(scheduleDate, scheduleStart) : null;
      const scheduledEndAt = timingMode === "SCHEDULED" ? harareInstant(scheduleDate, scheduleEnd) : null;
      if (timingMode === "SCHEDULED" && (!scheduledStartAt || !scheduledEndAt)) {
        setError("Enter the pickup date as YYYY-MM-DD and both times as HH:MM.");
        return;
      }
      const customs = crossBorder ? readDeclaration(declaration, { quantity: parcelQuantity.trim() || "1", weightKg, fallbackCurrency: "USD" }) : null;
      if (customs && "error" in customs) {
        setError(customs.error ?? "Complete the customs declaration.");
        return;
      }
      const customsFields = customs && "fields" in customs ? customs.fields : null;
      const quantity = !crossBorder && parcelQuantity.trim() ? Number(parcelQuantity) : null;
      if (quantity != null && (!Number.isInteger(quantity) || quantity < 1 || quantity > 99)) {
        setError("Quantity needs to be a whole number from 1 to 99.");
        return;
      }
      const declared = !crossBorder && declaredValue.trim() ? Math.round(Number(declaredValue) * 100) : null;
      if (declared != null && (!Number.isInteger(declared) || declared < 0)) {
        setError("Declared value needs to be a number.");
        return;
      }
      await api.bigiePatchTask(session.token, id, {
        category: fields.category,
        otherKind: fields.otherKind,
        description: fields.description,
        publicDescription: fields.publicDescription,
        instructions: fields.instructions,
        privateInstructions: fields.privateInstructions,
        contactShareConsent: fields.contactShareConsent,
        contactNumber: fields.contactShareConsent === true ? fields.contactNumber : null,
        preferredTime: fields.preferredTime,
        handoff: fields.handoff,
        location: fields.location,
        destination: fields.destination,
        itemCategory: fields.itemCategory,
        parcelSize: fields.parcelSize,
        sizeDeclared: fields.sizeDeclared,
        weightBand: fields.weightBand,
        handlingNotes: fields.handlingNotes,
        preferredMethod: fields.preferredMethod,
        recommendTransport: fields.recommendTransport,
        timingMode,
        scheduledStart: scheduledStartAt,
        scheduledEnd: scheduledEndAt,
        ...(quantity != null ? { parcelQuantity: quantity } : {}),
        ...(declared != null ? { declaredValueCents: declared } : {}),
        ...(customsFields
          ? {
              ...customsFields,
              sizeDeclared: true,
              weightBand: fields.weightBand ?? (customsFields.approxWeightGrams <= 5000 ? "LIGHT" : customsFields.approxWeightGrams <= 15000 ? "MEDIUM" : "HEAVY")
            }
          : {}),
        fragile
      });
      if (customsFields) await uploadDeclarationFiles(session.token, id, declaration);
      const saved = await api.bigieConfirmTask(session.token, id);
      setConfirmed(saved.task.status !== "DRAFT");
      setTaskView(saved.task);
      setSecrets(saved.secrets);
      setConversation((current) => ({
        ...current,
        step: "summary",
        entries: current.entries.some((entry) => entry.body === BIGIE_CONFIRMED_COPY)
          ? current.entries
          : [...current.entries, { step: "summary", speaker: "SCRIPT", body: BIGIE_CONFIRMED_COPY, optionKey: "confirm" }]
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't confirm this request.");
    } finally {
      setBusy(false);
    }
  }

  function threadCopy(task: BigieTaskDto | null): string | null {
    if (!task) return null;
    if (task.status === "OFFER_ACCEPTED") return BIGIE_HELPER_SELECTED_COPY;
    if (task.status === "IN_PROGRESS") return BIGIE_IN_PROGRESS_COPY;
    if (task.status === "AWAITING_CUSTOMER_CONFIRMATION") return BIGIE_AWAITING_CONFIRM_COPY;
    if (task.status === "COMPLETED") return BIGIE_COMPLETED_COPY;
    if (task.status === "CANCELLED") return "This request was cancelled.";
    return null;
  }

  async function runLifecycle(action: "complete" | "disagree" | "cancel", note?: string) {
    if (!session || !taskView) return;
    const execute = async () => {
      if (!session || !taskView) return;
      setBusy(true);
      setLifecycleError(null);
      try {
        const saved =
          action === "complete"
            ? await api.bigieConfirmCompletion(session.token, taskView.id)
            : action === "disagree"
              ? await api.bigieDisagreeCompletion(session.token, taskView.id, note)
              : await api.bigieCancelTask(session.token, taskView.id, note ?? "");
        setTaskView(saved.task);
        setConfirmed(saved.task.status !== "DRAFT");
      } catch (err) {
        setLifecycleError(err instanceof Error ? err.message : "Bigie couldn't update this request.");
      } finally {
        setBusy(false);
      }
    };
    lifecycleRef.current = () => runLifecycle(action, note);
    await execute();
  }

  async function acceptOffer() {
    if (!session || !taskView || !accepting) return;
    setBusy(true);
    setError(null);
    try {
      if (accepting.revision == null || !accepting.transportMethod) {
        setError("This offer has changed. Please review the updated price before accepting.");
        setBusy(false);
        return;
      }
      const saved = await api.bigieAcceptOffer(
        session.token,
        taskView.id,
        accepting.id,
        accepting.amountCents,
        accepting.revision,
        accepting.transportMethod,
        true,
        accepting.currency
      );
      const fresh = await api.bigieGetTask(session.token, saved.task.id);
      setTaskView(fresh.task);
      setAccepting(null);
      setConfirmed(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't accept that offer.");
    } finally {
      setBusy(false);
    }
  }

  async function refreshPayment() {
    if (!session || !taskView) return;
    const saved = await api.bigieGetTask(session.token, taskView.id);
    setTaskView(saved.task);
  }

  async function payInternational(purpose: "DELIVERY_FEE" | "PRODUCT_BUDGET") {
    if (!session || !taskView) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.bigieInternationalCheckout(session.token, taskView.id, purpose, paymentCurrency);
      if (result.checkoutUrl) await Linking.openURL(result.checkoutUrl);
      await refreshPayment();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Checkout could not be opened.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      const taskId = route.params?.taskId;
      if (state !== "active" || !session || !taskId) return;
      void api.bigieGetTask(session.token, taskId).then(({ task }) => setTaskView(task)).catch(() => undefined);
    });
    return () => subscription.remove();
  }, [session, route.params?.taskId]);

  if (!ready) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
        <Text className="mt-3 text-base text-muted">Opening Bigie</Text>
      </View>
    );
  }

  if (!enabled) return null;

  if (!route.params?.taskId && !taskId) {
    const international = route.params?.scope === "international";
    return (
      <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
        <Text className="text-3xl font-black text-ink">Bigie</Text>
        <AppButton
          label="Post a trip"
          onPress={() =>
            session
              ? navigation.navigate("BigieTrips", { mode: "publish", scope: international ? "international" : "local" })
              : sendGuestToCustomerSignIn(navigation)
          }
        />
        <AppButton
          label="Send a package"
          onPress={() => navigation.navigate("BigieProductRequest", { scope: international ? "international" : "local" })}
        />
        <AppButton
          label="My deliveries"
          variant="secondary"
          onPress={() => (session ? navigation.navigate("BigieRequests") : sendGuestToCustomerSignIn(navigation))}
        />
        <AppButton
          label="My trips"
          variant="secondary"
          onPress={() => (session ? navigation.navigate("BigieTrips", { mode: "mine" }) : sendGuestToCustomerSignIn(navigation))}
        />
        <AppButton
          label="Earnings"
          variant="secondary"
          onPress={() => (session ? navigation.navigate("BigieEarnings") : sendGuestToCustomerSignIn(navigation))}
        />
        <AppButton
          label="Messages"
          variant="secondary"
          onPress={() => (session ? navigation.navigate("BigieMessages") : sendGuestToCustomerSignIn(navigation))}
        />
        <AppButton
          label="Go online"
          variant="secondary"
          onPress={() => (session ? navigation.navigate("BigieHelper") : sendGuestToCustomerSignIn(navigation))}
        />
      </ScrollView>
    );
  }

  if (!session) {
    return (
      <View className="flex-1 items-center justify-center bg-background">
        <ActivityIndicator color={DUTS.purple} />
        <Text className="mt-3 text-base text-muted">Taking you to customer sign-in</Text>
      </View>
    );
  }

  const prompt = bigiePrompt(conversation);
  const statusCopy = threadCopy(taskView);
  const localComposerOpen = environment === "local" && localAvailable;
  const showSummary =
    localComposerOpen &&
    prompt.input === "summary" &&
    (taskView == null || taskView.status === "DRAFT" || taskView.status === "OPEN_FOR_OFFERS");

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: DUTS.background }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <ScrollView
        ref={scrollRef}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 }}
        onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
      >
        <Text className="mb-3 text-2xl font-black text-ink">Delivery</Text>
        {taskView?.deliveryScope === "INTERNATIONAL" ? (
          <Text className="mb-3 text-sm leading-5 text-muted">International delivery</Text>
        ) : (
          <Text className="mb-3 text-sm leading-5 text-muted">Local delivery</Text>
        )}
        {taskView?.status === "DRAFT" ? (
          <AppButton label="Continue this request" onPress={() => navigation.navigate("BigieProductRequest")} />
        ) : null}
        {showSummary && !confirmed ? (
          <DutsCard className="mb-3 gap-3 p-4">
            <Text className="text-base font-black text-ink">Parcel and timing</Text>
            {classifyDeliveryReach(conversation.fields.location?.city, conversation.fields.destination?.city) === "CITY_TO_CITY" ? (
              <Text className="text-sm font-semibold text-ink">City-to-city</Text>
            ) : null}
            {classifyDeliveryReach(conversation.fields.location?.city, conversation.fields.destination?.city) === "LOCAL" ? (
              <Text className="text-sm font-semibold text-ink">Local</Text>
            ) : null}
            <Text className="text-sm leading-5 text-muted">A small parcel can stay as it is. Add these only when they matter.</Text>
            <View className="flex-row gap-2">
              <Pressable accessibilityRole="button" onPress={() => setTimingMode("ASAP")} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border border-border">
                <Text className="text-base font-bold text-ink">{timingMode === "ASAP" ? "As soon as possible" : "As soon as possible"}</Text>
              </Pressable>
              <Pressable accessibilityRole="button" onPress={() => setTimingMode("SCHEDULED")} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border border-border">
                <Text className="text-base font-bold text-ink">Schedule</Text>
              </Pressable>
            </View>
            {timingMode === "SCHEDULED" ? (
              <View className="gap-2">
                <TextInput value={scheduleDate} onChangeText={setScheduleDate} placeholder="Date YYYY-MM-DD" accessibilityLabel="Pickup date" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
                <TextInput value={scheduleStart} onChangeText={setScheduleStart} placeholder="Start HH:MM" accessibilityLabel="Pickup window start" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
                <TextInput value={scheduleEnd} onChangeText={setScheduleEnd} placeholder="End HH:MM" accessibilityLabel="Pickup window end" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
                <Text className="text-sm leading-5 text-muted">Times use the Zimbabwe clock.</Text>
              </View>
            ) : null}
            <TextInput value={parcelQuantity} onChangeText={setParcelQuantity} placeholder="Quantity, if more than one" accessibilityLabel="Parcel quantity" keyboardType="number-pad" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
            {crossBorder ? (
              <CustomsDeclarationFields draft={declaration} onChange={setDeclaration} weightKg={weightKg} onWeight={setWeightKg} fallbackCurrency="USD" />
            ) : (
              <TextInput value={declaredValue} onChangeText={setDeclaredValue} placeholder="Declared value in USD, optional" accessibilityLabel="Declared value" keyboardType="decimal-pad" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
            )}
            <Pressable accessibilityRole="button" onPress={() => setFragile((current) => !current)} className="min-h-[44px] justify-center">
              <Text className="text-base text-ink">{fragile ? "Fragile: yes" : "Fragile: no"}</Text>
            </Pressable>
          </DutsCard>
        ) : null}
        {secrets ? (
          <DutsCard className="mb-3 gap-2 p-4">
            <Text className="text-base font-black text-ink">Pickup code {secrets.pickupPin}</Text>
            <Text className="text-base font-black text-ink">Delivery code {secrets.deliveryPin}</Text>
            <Text className="text-sm leading-5 text-muted">Give the pickup code to your delivery person and the delivery code to the person receiving the parcel. These codes are shown once.</Text>
          </DutsCard>
        ) : null}
        {showSummary ? (
          <BigieSummaryCard
            fields={conversation.fields}
            edits={prompt.options}
            confirming={busy}
            confirmed={confirmed}
            onConfirm={() => void confirmRequest()}
            onEdit={(key) => void commit({ optionKey: key })}
            onRequests={() => navigation.navigate("BigieRequests")}
          />
        ) : null}
        {taskView && taskView.status === "OPEN_FOR_OFFERS" && (taskView.offers?.length ?? 0) > 0 ? (
          <BigieBubble speaker="SCRIPT" body={BIGIE_OFFERS_WAITING_COPY} />
        ) : null}
        {statusCopy ? <BigieBubble speaker="SCRIPT" body={statusCopy} /> : null}
        {taskView?.internationalPayment?.deliveryFee.payable || taskView?.internationalPayment?.productBudget?.payable ? (
          <DutsCard className="mb-3 gap-3 p-4">
            <Text className="text-base font-black text-ink">Pay now</Text>
            <Text className="text-sm leading-5 text-muted">
              Checkout opens on Stripe. Apple Pay and Google Pay appear there only when this device and the Stripe account support them.
            </Text>
            {taskView.internationalPayment?.deliveryFee.payable && taskView.internationalPayment.deliveryFee.amountMinor != null ? (
              <AppButton
                label={`Pay delivery fee ${formatCurrencyAmount(taskView.internationalPayment.deliveryFee.amountMinor, taskView.internationalPayment.deliveryFee.currency)}`}
                onPress={() => void payInternational("DELIVERY_FEE")}
                loading={busy}
                disabled={busy}
              />
            ) : null}
            {taskView.internationalPayment?.productBudget?.payable && taskView.internationalPayment.productBudget.amountMinor != null ? (
              <AppButton
                label={`Pay product budget ${formatCurrencyAmount(taskView.internationalPayment.productBudget.amountMinor, taskView.internationalPayment.productBudget.currency)}`}
                onPress={() => void payInternational("PRODUCT_BUDGET")}
                loading={busy}
                disabled={busy}
              />
            ) : null}
            <Text className="text-sm text-muted">
              Delivery fee {taskView.internationalPayment?.deliveryFee.status ?? "UNPAID"}
              {taskView.internationalPayment?.productBudget ? ` · Product budget ${taskView.internationalPayment.productBudget.status}` : ""}
            </Text>
          </DutsCard>
        ) : null}
        {taskView && taskView.confirmedPriceCents != null && taskView.deliveryScope !== "INTERNATIONAL" ? (
          <BigieCashCard
            agreedServiceMinor={taskView.confirmedPriceCents}
            cash={cashView}
            role="customer"
            busy={busy}
            error={cashError}
            onDeclare={() => {
              if (!session || !taskView) return;
              setCashError(null);
              void api
                .bigieDeclareCash(session.token, taskView.id)
                .then((saved) => setCashView(saved.cash as CashView))
                .catch((error: unknown) => setCashError(error instanceof Error ? error.message : "The cash confirmation could not be saved."));
            }}
            onDispute={() => {
              if (!session || !taskView) return;
              setCashError(null);
              void api
                .bigieDisputeCash(session.token, taskView.id, "The cash does not match what we agreed.")
                .then((saved) => setCashView(saved.cash as CashView))
                .catch((error: unknown) => setCashError(error instanceof Error ? error.message : "The disagreement could not be saved."));
            }}
            ecoCashPhone={ecoCashPhone}
            onEcoCashPhone={setEcoCashPhone}
            ecoCashStatus={ecoCashStatus}
            onPayEcoCash={() => {
              if (!session || !taskView) return;
              setCashError(null);
              void api
                .bigieStartLocalEcoCash(session.token, taskView.id, ecoCashPhone)
                .then((saved) => setEcoCashStatus(saved.status))
                .catch((error: unknown) => setCashError(error instanceof Error ? error.message : "EcoCash could not be started."));
            }}
            onConfirmEcoCash={() => {
              if (!session || !taskView) return;
              setCashError(null);
              void api
                .bigieConfirmLocalEcoCash(session.token, taskView.id)
                .then((saved) => setEcoCashStatus(saved.status))
                .catch((error: unknown) => setCashError(error instanceof Error ? error.message : "EcoCash could not be confirmed."));
            }}
          />
        ) : null}
        {taskView && taskView.deliveryScope !== "INTERNATIONAL" && taskView.localPayment?.productBudget && !taskView.localPayment.productBudget.paid ? (
          <DutsCard className="mb-3 gap-3 p-4">
            <Text className="text-base font-black text-ink">Pay the approved product budget with EcoCash USD</Text>
            <Text className="text-sm leading-6 text-muted">
              The product budget stays separate from the delivery fee. DUTS confirms EcoCash only after Smile&Pay reports the payment.
            </Text>
            <TextInput
              value={ecoCashPhone}
              onChangeText={setEcoCashPhone}
              keyboardType="phone-pad"
              accessibilityLabel="EcoCash number for the product budget"
              placeholder="0772123456"
            />
            <AppButton
              label={`Pay product budget ${formatMoney(taskView.localPayment.productBudget.amountMinor)}`}
              onPress={() => {
                if (!session || !taskView) return;
                setCashError(null);
                void api
                  .bigieStartLocalEcoCash(session.token, taskView.id, ecoCashPhone, "PRODUCT_BUDGET")
                  .then((saved) => setEcoCashStatus(saved.status))
                  .catch((error: unknown) => setCashError(error instanceof Error ? error.message : "EcoCash could not be started."));
              }}
              loading={busy}
              disabled={busy || !ecoCashPhone.trim()}
            />
            <AppButton
              label="Check product budget payment"
              variant="secondary"
              onPress={() => {
                if (!session || !taskView) return;
                setCashError(null);
                void api
                  .bigieConfirmLocalEcoCash(session.token, taskView.id, "PRODUCT_BUDGET")
                  .then((saved) => setEcoCashStatus(saved.status))
                  .catch((error: unknown) => setCashError(error instanceof Error ? error.message : "EcoCash could not be confirmed."));
              }}
              disabled={busy}
            />
            {ecoCashStatus ? <Text className="text-sm text-ink">EcoCash status: {ecoCashStatus}</Text> : null}
          </DutsCard>
        ) : null}
        {taskView && taskView.status !== "DRAFT" ? (
          <View className="mb-3 gap-3">
            <DeliveryAssist token={session.token} task={taskView} role="customer" onSaved={() => void refreshPayment().catch(() => undefined)} />
          </View>
        ) : null}
        {taskView ? (
          <BigieProgressCard
            task={taskView}
            busy={busy}
            error={lifecycleError}
            onConfirmCompletion={() => void runLifecycle("complete")}
            onConfirmReceipt={() => {
              if (!session || !taskView) return;
              void api.bigieConfirmReceipt(session.token, taskView.id).then(async () => {
                const saved = await api.bigieGetTask(session.token, taskView.id);
                setTaskView(saved.task);
              });
            }}
            onDisagree={(text) => void runLifecycle("disagree", text)}
            onCancel={(reason) => void runLifecycle("cancel", reason)}
            onRetry={() => {
              const again = lifecycleRef.current;
              if (again) void again();
            }}
          />
        ) : null}
        {opsView?.message ? <BigieBubble speaker="SCRIPT" body={opsView.message} /> : null}
        {opsView?.proposedCustomerTotalMinor && !opsView.customerApproved ? (
          <DutsCard className="mb-3 gap-3 p-4">
            <Text className="text-base font-black text-ink">DUTS proposed {formatCurrencyAmount(opsView.proposedCustomerTotalMinor, opsView.proposedCurrency ?? taskView?.paymentCurrency ?? "USD")}</Text>
            <Text className="text-sm leading-5 text-muted">Payment stays closed until you approve this final price.</Text>
            <AppButton
              label="Approve price"
              onPress={() => {
                if (!session || !taskView) return;
                void api.bigieApproveOpsPrice(session.token, taskView.id).then(() => api.bigieCustomerOps(session.token, taskView.id).then(setOpsView));
              }}
            />
          </DutsCard>
        ) : null}
        {taskView?.deliveryScope === "INTERNATIONAL" && taskView.internationalPayment?.electronicPaymentsAvailable ? (
          <View className="mb-3 flex-row gap-2">
            {["USD", "ZAR"].map((code) => (
              <Pressable key={code} accessibilityRole="button" accessibilityLabel={`Pay in ${code}`} onPress={() => setPaymentCurrency(code)} className="min-h-[44px] flex-1 items-center justify-center rounded-2xl border" style={{ backgroundColor: paymentCurrency === code ? DUTS.purple : DUTS.card, borderColor: DUTS.border }}>
                <Text className="text-sm font-bold" style={{ color: paymentCurrency === code ? "#FFFFFF" : DUTS.ink }}>{code}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {taskView?.deliveryScope === "INTERNATIONAL" && taskView.customerOfferCents != null && !taskView.internationalPayment?.electronicPaymentsAvailable ? (
          <Text className="mb-3 text-sm leading-5 text-muted">
            Indicative price {formatCurrencyAmount(taskView.customerOfferCents, taskView.paymentCurrency ?? "USD")}. Paid checkout stays closed until this route is ready.
          </Text>
        ) : null}
        {taskView?.legacyPricingMessage ? <BigieBubble speaker="SCRIPT" body={taskView.legacyPricingMessage} /> : null}
        {taskView?.offers?.map((offer) => (
          <View key={offer.id} className="mb-3">
            <BigieOfferCard
              helperName={offer.helperName}
              helperVerified={offer.helperVerified}
              amountCents={offer.amountCents}
              status={offer.status}
              submittedAt={offer.submittedAt}
              transportMethod={offer.transportMethod}
              pricePosition={offer.pricePosition}
              pricing={offer.pricing}
              currency={offer.currency}
              onAccept={offer.status === "PROPOSED" && taskView.status === "OPEN_FOR_OFFERS" ? () => setAccepting(offer) : undefined}
            />
          </View>
        ))}
        {accepting ? (
          <DutsCard className="mb-3 gap-3 p-4">
            <Text className="text-base font-black text-ink">
              Accept {accepting.helperName} for {formatCurrencyAmount(accepting.amountCents, accepting.currency)} and the collection and delivery arrangements?
            </Text>
            <Text className="text-sm leading-5 text-ink">
              Pickup: {taskView?.pickupArrangement === "MEETING_POINT" ? "Meeting point" : "Home or business"}. Delivery: {taskView?.deliveryArrangement === "MEETING_POINT" ? "Meeting point" : "Home or business"}.
            </Text>
            <Text className="text-sm leading-5 text-muted">
              {BIGIE_PILOT_PAYMENT_DISCLOSURE} {BIGIE_OFFER_ACCEPTED_COPY}
            </Text>
            <AppButton label="Accept Offer" onPress={() => void acceptOffer()} loading={busy} disabled={busy} />
            <AppButton label="Not now" variant="secondary" disabled={busy} onPress={() => setAccepting(null)} />
          </DutsCard>
        ) : null}
      </ScrollView>
      <View className="gap-3 border-t border-border bg-background px-5 py-4">
        {error ? (
          <BigieErrorBanner
            message={error}
            onRetry={() => {
              const id = route.params?.taskId ?? taskId;
              if (session && id) {
                void api.bigieGetTask(session.token, id).then(({ task }) => hydrate(task)).catch(() => undefined);
              }
            }}
          />
        ) : null}
        <AppButton label="My deliveries" variant="secondary" onPress={() => navigation.navigate("BigieRequests")} />
      </View>
    </KeyboardAvoidingView>
  );
}
