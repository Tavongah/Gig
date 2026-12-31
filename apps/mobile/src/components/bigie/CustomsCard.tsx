import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, Image, Pressable, Text, View } from "react-native";
import {
  CUSTOMS_CLOSED_STATUSES,
  CUSTOMS_KIND_LABELS,
  CUSTOMS_NO_SELF_FUNDING_COPY,
  CUSTOMS_REQUEST_KINDS,
  CUSTOMS_RESOLUTION_LABELS,
  CUSTOMS_STATUS_LABELS,
  formatCustomsAmount,
  newCustomsKey,
  normalizeCustomsCurrency,
  parseCustomsAmount,
  type CustomsAssistance,
  type CustomsRequestKind,
  type CustomsRequestView,
  type CustomsStatus
} from "@gigflow/shared";
import { api } from "../../lib/api";
import { customsFileBody, pickCustomsFile, type PickedCustomsFile } from "../../lib/pick-customs-file";
import { DUTS } from "../../lib/theme";
import { AppButton } from "../AppButton";
import { DutsCard } from "../DutsCard";
import { ErrorMessage } from "../ErrorMessage";
import { AssistField, CurrencyPicker, CustomsDocuments, errorText } from "./CustomsDeclaration";

const HELPER_COPY: Record<CustomsStatus, string> = {
  PENDING_REVIEW: "DUTS is reviewing your request.",
  INFO_REQUIRED: "DUTS needs more information from you.",
  AWAITING_CUSTOMER: "DUTS is waiting for the customer to confirm.",
  APPROVED: "Approved. No payment has been recorded yet. DUTS will arrange it with you outside the app.",
  FUNDS_SENT: "DUTS recorded that funds were sent. Upload the official receipt after you pay customs.",
  REIMBURSED: "DUTS recorded your reimbursement.",
  REJECTED: "DUTS did not approve this request.",
  RESOLVED: "DUTS closed this customs issue."
};

const CUSTOMER_COPY: Record<CustomsStatus, string> = {
  PENDING_REVIEW: "DUTS is reviewing a customs charge on this delivery and will contact you.",
  INFO_REQUIRED: "DUTS is reviewing a customs charge on this delivery and will contact you.",
  AWAITING_CUSTOMER: "Please confirm this customs charge. DUTS will arrange payment with you outside the app.",
  APPROVED: "DUTS approved this customs charge and is arranging payment outside the app.",
  FUNDS_SENT: "DUTS recorded that funds for this customs charge were sent.",
  REIMBURSED: "DUTS recorded that this customs charge was settled.",
  REJECTED: "This customs request was closed.",
  RESOLVED: "DUTS closed this customs issue."
};

export function CustomsBadge({ assistance }: { assistance?: CustomsAssistance | null }) {
  if (!assistance) return null;
  return (
    <View className="self-start rounded-full px-3 py-1" style={{ backgroundColor: DUTS.bigieBg }}>
      <Text className="text-sm font-bold" style={{ color: "#9A4A00" }}>
        {assistance.blocksDelivery ? "On hold for customs" : "Customs assistance"}
        {assistance.status === "RESOLVED" ? "" : ` · ${CUSTOMS_STATUS_LABELS[assistance.status]}`}
      </Text>
    </View>
  );
}

export function CustomsCard({ token, taskId, currency, readOnly = false }: { token: string; taskId: string; currency?: string | null; readOnly?: boolean }) {
  const [data, setData] = useState<Awaited<ReturnType<typeof api.bigieCustoms>> | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const load = useCallback(() => {
    api.bigieCustoms(token, taskId).then(setData).catch(() => undefined);
  }, [token, taskId]);

  useEffect(() => {
    load();
    const subscription = AppState.addEventListener("change", (state) => state === "active" && load());
    return () => subscription.remove();
  }, [load]);

  if (!data) return null;
  const canReport = data.canReport && !readOnly;
  if (!canReport && !data.requests.length) return null;
  const helper = data.role === "HELPER";

  return (
    <DutsCard className="gap-3 p-4" testID="customs-card">
      <Text className="text-lg font-black text-ink">Customs</Text>
      {data.requests.map((request) => (
        <RequestDetails key={request.id} token={token} request={request} helper={helper} readOnly={readOnly} uploads={data.uploadsAvailable} onChange={load} />
      ))}
      {data.supportMessages?.map((item) => (
        <View key={item.id} className="rounded-xl p-3" style={{ backgroundColor: DUTS.shopBg }}>
          <Text className="text-xs font-bold text-muted">DUTS support</Text>
          <Text className="text-sm leading-5 text-ink">{item.body}</Text>
        </View>
      ))}
      {canReport && !formOpen ? (
        <>
          <Text className="text-sm leading-5 text-muted">{CUSTOMS_NO_SELF_FUNDING_COPY}</Text>
          <AppButton label="Report customs charge" variant="secondary" onPress={() => setFormOpen(true)} />
        </>
      ) : null}
      {canReport && formOpen ? (
        <ReportForm
          token={token}
          taskId={taskId}
          initialCurrency={normalizeCustomsCurrency(currency) ?? "USD"}
          uploads={data.uploadsAvailable}
          onCancel={() => setFormOpen(false)}
          onDone={() => {
            setFormOpen(false);
            load();
          }}
        />
      ) : null}
    </DutsCard>
  );
}

function ReportForm({
  token,
  taskId,
  initialCurrency,
  uploads,
  onCancel,
  onDone
}: {
  token: string;
  taskId: string;
  initialCurrency: string;
  uploads: boolean;
  onCancel: () => void;
  onDone: () => void;
}) {
  const key = useRef(newCustomsKey());
  const [kind, setKind] = useState<CustomsRequestKind | null>(null);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState(initialCurrency);
  const [details, setDetails] = useState("");
  const [file, setFile] = useState<PickedCustomsFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const evidenceLabel = kind === "ALREADY_PAID" ? "official receipt" : "customs assessment";

  async function pick() {
    setError(null);
    try {
      const picked = await pickCustomsFile();
      if (picked) setFile(picked);
    } catch (err) {
      setError(errorText(err, "That file could not be added."));
    }
  }

  async function submit() {
    if (busy || !kind) return;
    const amountMinor = parseCustomsAmount(amount);
    const code = normalizeCustomsCurrency(currency);
    if (!amountMinor || !code) return setError("Enter the amount charged.");
    if (kind === "ALREADY_PAID" && uploads && !file) return setError("Attach the official receipt.");
    setBusy(true);
    setError(null);
    try {
      await api.bigieReportCustoms(token, taskId, {
        idempotencyKey: key.current,
        kind,
        amountMinor,
        currency: code,
        ...(details.trim() ? { details: details.trim() } : {}),
        ...(file ? { evidence: customsFileBody(file) } : {})
      });
      onDone();
    } catch (err) {
      setError(errorText(err, "The customs charge was not sent."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View className="gap-3">
      {CUSTOMS_REQUEST_KINDS.map((option) => (
        <Pressable
          key={option}
          accessibilityRole="radio"
          accessibilityState={{ selected: kind === option }}
          onPress={() => {
            setKind(option);
            setError(null);
          }}
          className="min-h-[52px] justify-center rounded-2xl border px-4 py-3"
          style={{ borderColor: kind === option ? DUTS.purple : DUTS.border, backgroundColor: kind === option ? "#F4EEFF" : "#FFFFFF" }}
        >
          <Text className="text-base font-bold text-ink">{CUSTOMS_KIND_LABELS[option]}</Text>
        </Pressable>
      ))}
      {kind ? (
        <>
          <AssistField label="Amount charged" value={amount} onChangeText={setAmount} placeholder="25.00" keyboardType="decimal-pad" />
          <CurrencyPicker value={currency} onChange={setCurrency} />
          {uploads ? (
            <View className="gap-2">
              {file?.claimedType.startsWith("image/") ? (
                <Image source={{ uri: file.file }} resizeMode="contain" style={{ width: "100%", height: 160, borderRadius: 12, backgroundColor: DUTS.surface }} />
              ) : file ? (
                <Text className="text-sm text-ink">{file.name}</Text>
              ) : null}
              <AppButton label={file ? `Replace ${evidenceLabel}` : `Upload ${evidenceLabel}`} variant="secondary" size="md" onPress={() => void pick()} />
              {kind === "FUNDS_NEEDED" && !file ? (
                <Text className="text-sm leading-5 text-muted">An official assessment is enough. If you don't have one yet, send the request and add it later. DUTS needs it before approving.</Text>
              ) : null}
            </View>
          ) : (
            <Text className="text-sm leading-5 text-muted">Uploads are unavailable right now. Send the request and DUTS will ask you for the document.</Text>
          )}
          <AssistField label="Additional information (optional)" value={details} onChangeText={setDetails} multiline maxLength={1000} placeholder="Anything DUTS should know" />
          <ErrorMessage message={error} />
          <AppButton label="Send to DUTS" loading={busy} disabled={busy} onPress={() => void submit()} />
        </>
      ) : null}
      <AppButton label="Cancel" variant="secondary" size="md" disabled={busy} onPress={onCancel} />
    </View>
  );
}

function RequestDetails({
  token,
  request,
  helper,
  readOnly,
  uploads,
  onChange
}: {
  token: string;
  request: CustomsRequestView;
  helper: boolean;
  readOnly: boolean;
  uploads: boolean;
  onChange: () => void;
}) {
  const [reply, setReply] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = CUSTOMS_CLOSED_STATUSES.includes(request.status);
  const messages = request.history.filter((event) => event.message);
  const hasReceipt = request.documents.some((doc) => doc.kind === "RECEIPT" && doc.reviewStatus !== "REJECTED");
  const hasEvidence = request.documents.some((doc) => (doc.kind === "ASSESSMENT" || doc.kind === "RECEIPT") && doc.reviewStatus !== "REJECTED");
  const nextKind: "ASSESSMENT" | "RECEIPT" | "SUPPORTING" = closed
    ? "SUPPORTING"
    : (request.status === "FUNDS_SENT" || request.kind === "ALREADY_PAID") && !hasReceipt ? "RECEIPT" : !hasEvidence ? "ASSESSMENT" : "SUPPORTING";

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await action();
      setReply("");
      onChange();
    } catch (err) {
      setError(errorText(err, "That update was not saved."));
    } finally {
      setBusy(false);
    }
  }

  async function upload() {
    setError(null);
    try {
      const file = await pickCustomsFile();
      if (file) await run(() => api.bigieAddCustomsDocument(token, request.id, { kind: nextKind, ...customsFileBody(file) }));
    } catch (err) {
      setError(errorText(err, "That file could not be added."));
    }
  }

  return (
    <View className="gap-2 border-t border-border pt-3">
      {closed && !request.blocksDelivery ? (
        <Text className="text-sm font-bold text-muted">{CUSTOMS_STATUS_LABELS[request.status]}</Text>
      ) : (
        <CustomsBadge assistance={request} />
      )}
      <Text className="text-2xl font-black text-ink">{formatCustomsAmount(request.amountMinor, request.currency)}</Text>
      {helper ? <Text className="text-sm text-muted">{CUSTOMS_KIND_LABELS[request.kind]}</Text> : null}
      <Text className="text-base leading-6 text-ink">{helper && request.status === "FUNDS_SENT" && hasReceipt
          ? "DUTS recorded that funds were sent and received your receipt."
          : (helper ? HELPER_COPY : CUSTOMER_COPY)[request.status]}</Text>
      {request.blocksDelivery ? (
        <Text className="text-sm leading-5 text-ink">
          Clearance: not confirmed. Delivery cannot be completed until DUTS confirms that customs released the goods.
          {helper && hasReceipt ? " A payment receipt alone does not confirm clearance." : ""}
        </Text>
      ) : null}
      {request.clearance ? (
        <Text className="text-sm font-bold" style={{ color: DUTS.success }}>
          Customs clearance confirmed on {request.clearance.clearedAt.slice(0, 10)}
        </Text>
      ) : null}
      {request.resolution && !(request.clearance && request.resolution === "CLEARED") ? (
        <Text className="text-sm font-bold text-ink">{CUSTOMS_RESOLUTION_LABELS[request.resolution]}</Text>
      ) : null}
      {request.payment ? (
        <Text className="text-sm leading-5" style={{ color: DUTS.success }}>
          Recorded payment: {formatCustomsAmount(request.payment.amountMinor, request.payment.currency)} on {request.payment.paidOn}
          {request.payment.reference ? ` · Ref ${request.payment.reference}` : ""}
        </Text>
      ) : null}
      {request.customerDecision && !closed ? (
        <Text className="text-sm text-muted">{helper ? "The customer" : "You"} {request.customerDecision === "CONFIRM" ? "confirmed" : "declined"} this charge.</Text>
      ) : null}
      {request.details ? <Text className="text-sm leading-5 text-muted">{request.details}</Text> : null}
      {messages.map((event) => (
        <View key={event.id} className="rounded-xl p-3" style={{ backgroundColor: DUTS.surface }}>
          <Text className="text-xs font-bold text-muted">{event.actorRole === "ADMIN" ? "DUTS" : event.actorRole === "HELPER" ? "Bigie" : "Customer"}</Text>
          <Text className="text-sm leading-5 text-ink">{event.message}</Text>
        </View>
      ))}
      <CustomsDocuments token={token} documents={request.documents} />
      <ErrorMessage message={error} />
      {helper && (!closed || request.blocksDelivery) && !readOnly ? (
        <>
          {uploads ? (
            <AppButton
              label={nextKind === "RECEIPT" ? "Upload official receipt" : nextKind === "ASSESSMENT" ? "Upload customs assessment" : request.blocksDelivery ? "Add clearance document" : "Add another document"}
              variant={nextKind === "SUPPORTING" ? "secondary" : "primary"}
              size="md"
              disabled={busy}
              onPress={() => void upload()}
            />
          ) : null}
          {request.status === "INFO_REQUIRED" ? (
            <>
              <AssistField label="Reply to DUTS" value={reply} onChangeText={setReply} multiline maxLength={500} />
              <AppButton label="Send reply" variant="secondary" size="md" disabled={busy || reply.trim().length < 2} onPress={() => void run(() => api.bigieReplyCustoms(token, request.id, reply.trim()))} />
            </>
          ) : null}
        </>
      ) : null}
      {!helper && request.status === "AWAITING_CUSTOMER" ? (
        <>
          <AppButton label="I agree to this charge" disabled={busy} onPress={() => void run(() => api.bigieRespondCustoms(token, request.id, "CONFIRM"))} />
          <AppButton label="I can't pay this" variant="secondary" size="md" disabled={busy} onPress={() => void run(() => api.bigieRespondCustoms(token, request.id, "DECLINE"))} />
        </>
      ) : null}
    </View>
  );
}
