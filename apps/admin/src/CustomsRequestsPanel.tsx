import { useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

const BASE = "/admin/bigie/customs";
const CURRENCIES = ["USD", "ZAR", "GBP", "ZWG", "EUR", "BWP", "ZMW", "MZN", "KES", "AED", "CAD", "AUD", "CNY"];
const STATUS: Record<string, [string, string]> = {
  PENDING_REVIEW: ["Pending review", "warn"],
  INFO_REQUIRED: ["Additional information required", "warn"],
  AWAITING_CUSTOMER: ["Awaiting customer confirmation", "warn"],
  APPROVED: ["Approved", "warn"],
  FUNDS_SENT: ["Funds sent", "ok"],
  REIMBURSED: ["Reimbursed", "ok"],
  REJECTED: ["Rejected", "err"],
  RESOLVED: ["Resolved", "muted"]
};
const KIND: Record<string, string> = { FUNDS_NEEDED: "Needs funds", ALREADY_PAID: "Already paid" };
const RESOLUTION: Record<string, string> = {
  CLEARED: "Cleared through customs",
  CUSTOMER_REFUSED: "Customer refused to pay",
  CANNOT_CLEAR: "Goods cannot be cleared",
  RETURNED_TO_SENDER: "Returned to sender",
  OTHER: "Other lawful resolution"
};
const DOC: Record<string, string> = {
  ASSESSMENT: "Customs assessment",
  RECEIPT: "Official receipt",
  SUPPORTING: "Supporting document",
  PAYMENT_PROOF: "Payment proof",
  PACKAGE_PHOTO: "Package photo",
  PACKAGE_DOCUMENT: "Package document"
};
const EVENT: Record<string, string> = {
  SUBMITTED: "Submitted",
  DOCUMENT_ADDED: "Document added",
  DOCUMENT_VERIFIED: "Document verified",
  DOCUMENT_REJECTED: "Document rejected",
  HELPER_REPLY: "Bigie replied",
  CUSTOMER_CONFIRM: "Customer confirmed",
  CUSTOMER_DECLINE: "Customer declined",
  APPROVE: "Approved",
  REJECT: "Rejected",
  REQUEST_INFO: "More information requested",
  ASK_CUSTOMER: "Customer asked to confirm",
  NOTE: "Internal note",
  CONTACT: "Support message sent",
  HOLD_ON: "Delivery put on hold",
  HOLD_OFF: "Delivery hold lifted",
  PAYMENT_RECORDED: "Manual payment recorded",
  CLEARANCE_CONFIRMED: "Customs clearance confirmed",
  MINIMIZED: "Personal details removed",
  RESOLVE: "Resolved"
};
const BASIS: Record<string, string> = {
  CLEARANCE_DOCUMENT: "Verified customs release document",
  CUSTOMS_AUTHORITY: "Confirmed with the customs authority or clearing agent",
  BIGIE_CONFIRMED_RELEASE: "The Bigie confirmed the goods were released"
};
const ACTIVE = ["OFFER_ACCEPTED", "IN_PROGRESS", "AWAITING_CUSTOMER_CONFIRMATION"];
const REVIEWABLE = ["PENDING_REVIEW", "INFO_REQUIRED", "AWAITING_CUSTOMER"];
const ACCEPT = "image/jpeg,image/png,image/webp,application/pdf";

type Person = { id: string; fullName: string | null; email: string | null; phoneNumber: string | null } | null;
type Route = { originCountry: string | null; originCity: string | null; destinationCountry: string | null; destinationCity: string | null };
type Doc = { id: string; kind: string; contentType: string; reviewStatus: string; createdAt: string };
type FileBody = { file: string; claimedType: string };
type Row = {
  id: string;
  taskId: string;
  deliveryStatus: string | null;
  kind: string;
  status: string;
  amountMinor: number;
  currency: string;
  route: Route;
  blocksDelivery: boolean;
  customerDecision: string | null;
  createdAt: string;
  customer: Person;
  helper: Person;
};
type Detail = Row & {
  clearance: { clearedAt: string; basis: string } | null;
  clearanceNote: string | null;
  retention: { detachedAt: string | null; minimizedAt: string | null; retainUntil: string | null };
  details: string | null;
  resolution: string | null;
  packageInfo: { contents: string | null; quantity: number; declaredValueMinor: number | null; currency: string; approxWeightGrams: number | null; confirmed: boolean };
  documents: Doc[];
  packageDocuments: Doc[];
  supportMessages: Array<{ id: string; body: string; createdAt: string }>;
  payment: { kind: string; amountMinor: number; currency: string; paidOn: string; reference: string } | null;
  history: Array<{ id: string; action: string; actorRole: string; actorName: string | null; fromStatus: string | null; toStatus: string | null; message: string | null; internal: boolean; createdAt: string; detail: { kind?: string; reference?: string; basis?: string } | null }>;
};
export type CustomsList = { unresolved: number; counts: Record<string, number>; requests: Row[] };

const cur = (code: string) => (code === "ZWG" ? "ZiG" : code);
const amount = (minor: number) => (minor / 100).toFixed(2);
const money = (minor: number, code: string) => `${cur(code)} ${amount(minor)}`;
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const routeText = (r: Route) => `${[r.originCity, r.originCountry].filter(Boolean).join(", ")} → ${[r.destinationCity, r.destinationCountry].filter(Boolean).join(", ")}`;
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" });
const words = (value: string | null) => (value ?? "Unknown").toLowerCase().replace(/_/g, " ");
const newKey = () => `customs-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
const post = (body: unknown): RequestInit => ({ method: "POST", body: JSON.stringify(body) });

function toMinor(value: string): number {
  const text = value.trim().replace(/,/g, "");
  const minor = /^\d{1,8}(\.\d{1,2})?$/.test(text) ? Math.round(Number(text) * 100) : 0;
  if (minor <= 0) throw new Error("Enter a valid amount.");
  return minor;
}

function readFile(file: File): Promise<FileBody> {
  return new Promise((resolve, reject) => {
    if (!ACCEPT.split(",").includes(file.type)) return reject(new Error("Choose a JPG, PNG, WebP or PDF file."));
    if (file.size > 5 * 1024 * 1024) return reject(new Error("Choose a file smaller than 5 MB."));
    const reader = new FileReader();
    reader.onload = () => resolve({ file: String(reader.result), claimedType: file.type });
    reader.onerror = () => reject(new Error("That file could not be read."));
    reader.readAsDataURL(file);
  });
}

function Badge({ status }: { status: string }) {
  const [label, tone] = STATUS[status] ?? [status, "muted"];
  return <span className={`status-badge tone-${tone}`}>{label}</span>;
}

function CurrencySelect({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  return (
    <label>
      Currency
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {CURRENCIES.map((code) => <option key={code} value={code}>{cur(code)}</option>)}
      </select>
    </label>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="customs-section">
      <h4>{title}</h4>
      {children}
    </div>
  );
}

export function CustomsRequestsPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState("OPEN");
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const list = useQuery({
    queryKey: ["customs-list", filter],
    queryFn: () => apiRequest<CustomsList>(`${BASE}?status=${filter}`),
    refetchInterval: 60_000
  });
  const counts = list.data?.counts ?? {};
  const total = Object.values(counts).reduce((sum, n) => sum + n, 0);
  const filters: Array<[string, string, number]> = [
    ["OPEN", "Unresolved", list.data?.unresolved ?? 0],
    ["ALL", "All", total],
    ...Object.entries(STATUS).map(([id, [label]]): [string, string, number] => [id, label, counts[id] ?? 0])
  ];

  if (selected) return <CustomsDetail key={selected} id={selected} apiRequest={apiRequest} onBack={() => setSelected(null)} />;

  return (
    <section className="customs-admin">
      <div className="panel-header-row">
        <h2>Customs Requests</h2>
        <button type="button" onClick={() => setCreating((open) => !open)}>{creating ? "Close" : "New request"}</button>
      </div>
      <p className="muted">Customs payments are arranged outside DUTS. Record them here after the money has moved. They stay separate from earnings and delivery fees.</p>
      {creating ? (
        <CreateForm
          apiRequest={apiRequest}
          onCreated={(id) => {
            setCreating(false);
            setSelected(id);
            void queryClient.invalidateQueries({ queryKey: ["customs-list"] });
          }}
        />
      ) : null}
      <div className="chip-row">
        {filters.map(([id, label, n]) => (
          <button key={id} type="button" className={filter === id ? "chip chip-active" : "chip"} onClick={() => setFilter(id)}>
            {label} ({n})
          </button>
        ))}
      </div>
      {list.error ? <p className="notice">{list.error.message}</p> : null}
      {list.isLoading ? <p className="muted">Loading…</p> : null}
      {list.data && !list.data.requests.length ? <p className="muted">No customs requests here.</p> : null}
      {list.data?.requests.length ? (
        <div className="customs-scroll">
          <table className="data-table">
            <thead>
              <tr><th>Status</th><th>Amount</th><th>Delivery</th><th>Customer</th><th>Bigie</th><th>Submitted</th><th /></tr>
            </thead>
            <tbody>
              {list.data.requests.map((row) => (
                <tr key={row.id}>
                  <td><Badge status={row.status} />{row.blocksDelivery ? <div className="recovery-urgent">Delivery on hold</div> : null}</td>
                  <td><strong>{money(row.amountMinor, row.currency)}</strong><div className="muted">{KIND[row.kind]}</div></td>
                  <td>{routeText(row.route)}<div className="muted">#{row.taskId.slice(0, 8)} · {words(row.deliveryStatus)}</div></td>
                  <td>{row.customer?.fullName ?? "Removed"}</td>
                  <td>{row.helper?.fullName ?? "Removed"}</td>
                  <td>{when(row.createdAt)}</td>
                  <td><button type="button" onClick={() => setSelected(row.id)}>Open</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function run(work: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That action failed.");
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

function CreateForm({ apiRequest, onCreated }: { apiRequest: ApiRequest; onCreated: (id: string) => void }) {
  const [key] = useState(newKey);
  const [taskId, setTaskId] = useState("");
  const [kind, setKind] = useState("FUNDS_NEEDED");
  const [value, setValue] = useState("");
  const [currency, setCurrency] = useState("USD");
  const [details, setDetails] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const { busy, error, run } = useAction();
  return (
    <form
      className="panel"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          const body = { idempotencyKey: key, kind, amountMinor: toMinor(value), currency, ...(details.trim() ? { details: details.trim() } : {}), ...(file ? { evidence: await readFile(file) } : {}) };
          const saved = await apiRequest<{ request: { id: string } }>(`${BASE}/tasks/${encodeURIComponent(taskId.trim())}`, post(body));
          onCreated(saved.request.id);
        });
      }}
    >
      <h3>New customs request</h3>
      <div className="form-grid">
        <label>Delivery ID<input required value={taskId} onChange={(e) => setTaskId(e.target.value)} /></label>
        <label>Type<select value={kind} onChange={(e) => setKind(e.target.value)}>{Object.entries(KIND).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        <label>Amount charged<input required inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <CurrencySelect value={currency} onChange={setCurrency} />
        <label>{kind === "ALREADY_PAID" ? "Official receipt" : "Customs assessment"}<input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
        <label>Additional information<input maxLength={1000} value={details} onChange={(e) => setDetails(e.target.value)} /></label>
      </div>
      {error ? <p className="customs-error" role="alert">{error}</p> : null}
      <button className="primary" disabled={busy}>Create request</button>
    </form>
  );
}

function Contact({ label, person }: { label: string; person: Person }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <strong>{person?.fullName ?? "Removed"}</strong>
        {person?.email ? <a href={`mailto:${person.email}`}>{person.email}</a> : null}
        {person?.phoneNumber ? <a href={`tel:${person.phoneNumber}`}>{person.phoneNumber}</a> : null}
      </dd>
    </div>
  );
}

function CustomsDetail({ id, apiRequest, onBack }: { id: string; apiRequest: ApiRequest; onBack: () => void }) {
  const queryClient = useQueryClient();
  const query = useQuery({ queryKey: ["customs-detail", id], queryFn: () => apiRequest<{ request: Detail }>(`${BASE}/${id}`) });
  const { busy, error, run } = useAction();
  const [message, setMessage] = useState("");
  const [note, setNote] = useState("");
  const [contact, setContact] = useState("");
  const [resolution, setResolution] = useState("CLEARED");
  const [outcome, setOutcome] = useState("");
  const [docKind, setDocKind] = useState("RECEIPT");
  const [basis, setBasis] = useState("");
  const [basisDoc, setBasisDoc] = useState("");
  const [clearanceNote, setClearanceNote] = useState("");
  const [preview, setPreview] = useState<{ id: string; uri: string } | null>(null);

  const send = (path: string, body: unknown, after?: () => void) =>
    run(async () => {
      const saved = await apiRequest<{ request: Detail }>(`${BASE}/${id}/${path}`, post(body));
      queryClient.setQueryData(["customs-detail", id], { request: saved.request });
      void queryClient.invalidateQueries({ queryKey: ["customs-list"] });
      after?.();
    });
  const act = (action: string, extra: object = {}, after?: () => void) => void send("actions", { action, ...extra }, after);
  const withMessage = message.trim() ? { message: message.trim() } : {};
  const clearMessage = () => setMessage("");

  const view = (doc: Doc) =>
    run(async () => {
      if (preview?.id === doc.id) return setPreview(null);
      const file = await apiRequest<{ contentType: string; dataUrl: string }>(`${BASE}/documents/${doc.id}?format=data`);
      if (file.contentType !== "application/pdf") return setPreview({ id: doc.id, uri: file.dataUrl });
      const bytes = Uint8Array.from(atob(file.dataUrl.slice(file.dataUrl.indexOf(",") + 1)), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `customs-${doc.id}.pdf`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
    });

  const r = query.data?.request;
  const back = <button type="button" onClick={onBack}>← All customs requests</button>;
  if (!r) return <section className="customs-admin">{back}<p className={query.error ? "notice" : "muted"}>{query.error?.message ?? "Loading…"}</p></section>;

  const reviewable = REVIEWABLE.includes(r.status);
  const closed = r.status === "REJECTED" || r.status === "RESOLVED";
  const evidence = r.kind === "ALREADY_PAID" ? ["RECEIPT"] : ["ASSESSMENT", "RECEIPT"];
  const verified = r.documents.some((doc) => evidence.includes(doc.kind) && doc.reviewStatus === "VERIFIED");

  const archived = Boolean(r.retention.minimizedAt);
  const takesEvidence = !archived && (!closed || r.blocksDelivery);
  const active = ACTIVE.includes(r.deliveryStatus ?? "");
  const unpaid = r.kind === "FUNDS_NEEDED" && (reviewable || r.status === "APPROVED");
  const releaseDocs = r.documents.filter((doc) => doc.kind === "SUPPORTING" && doc.reviewStatus === "VERIFIED");
  const chosenDoc = releaseDocs.some((doc) => doc.id === basisDoc) ? basisDoc : releaseDocs[0]?.id ?? "";
  const canClear = Boolean(basis) && clearanceNote.trim().length >= 2 && (basis !== "CLEARANCE_DOCUMENT" || Boolean(chosenDoc));

  const docRow = (doc: Doc, review: boolean) => (
    <li key={doc.id}>
      <div className="customs-row">
        <strong>{DOC[doc.kind] ?? doc.kind}</strong>
        {review || doc.reviewStatus !== "SUBMITTED" ? (
          <span className={`status-badge tone-${doc.reviewStatus === "VERIFIED" ? "ok" : doc.reviewStatus === "REJECTED" ? "err" : "warn"}`}>{words(doc.reviewStatus)}</span>
        ) : null}
        <button type="button" disabled={busy} onClick={() => void view(doc)}>{doc.contentType === "application/pdf" ? "Download PDF" : preview?.id === doc.id ? "Hide" : "View"}</button>
        {review && takesEvidence && doc.reviewStatus !== "VERIFIED" ? <button type="button" disabled={busy} onClick={() => void send(`documents/${doc.id}/review`, { decision: "VERIFIED" })}>Verify</button> : null}
        {review && takesEvidence && doc.reviewStatus !== "REJECTED" ? <button type="button" className="danger" disabled={busy} onClick={() => void send(`documents/${doc.id}/review`, { decision: "REJECTED" })}>Reject document</button> : null}
      </div>
      {preview?.id === doc.id ? <img className="customs-preview" src={preview.uri} alt={DOC[doc.kind]} /> : null}
    </li>
  );

  return (
    <section className="customs-admin">
      {back}
      <div className="panel">
        <div className="panel-header-row">
          <h2>{money(r.amountMinor, r.currency)} · {KIND[r.kind]}</h2>
          <Badge status={r.status} />
        </div>
        <dl className="customs-facts">
          <div><dt>Route</dt><dd>{routeText(r.route)}</dd></div>
          <div><dt>Delivery</dt><dd><code>{r.taskId}</code><span>{words(r.deliveryStatus)}{r.blocksDelivery ? " · on hold for customs" : ""}</span></dd></div>
          <Contact label="Customer" person={r.customer} />
          <Contact label="Bigie" person={r.helper} />
          <div><dt>Submitted</dt><dd>{when(r.createdAt)}</dd></div>
          <div><dt>Customer response</dt><dd>{r.customerDecision === "CONFIRM" ? "Confirmed" : r.customerDecision === "DECLINE" ? "Declined" : "None yet"}</dd></div>
          <div className="wide">
            <dt>Package</dt>
            <dd>
              {r.packageInfo.contents ?? "No description"}
              <span className="muted">
                Quantity {r.packageInfo.quantity}
                {r.packageInfo.declaredValueMinor != null ? ` · Value ${money(r.packageInfo.declaredValueMinor, r.packageInfo.currency)}` : ""}
                {r.packageInfo.approxWeightGrams ? ` · About ${r.packageInfo.approxWeightGrams / 1000} kg` : ""}
                {r.packageInfo.confirmed ? " · Declaration confirmed" : ""}
              </span>
            </dd>
          </div>
          {r.details ? <div className="wide"><dt>Additional information</dt><dd>{r.details}</dd></div> : null}
          {r.resolution ? <div className="wide"><dt>Resolution</dt><dd>{RESOLUTION[r.resolution] ?? r.resolution}</dd></div> : null}
        </dl>
        {r.retention.detachedAt || r.retention.retainUntil ? (
          <p className="muted">
            {r.retention.detachedAt ? `The delivery or an account was deleted on ${day(r.retention.detachedAt)}. ` : ""}
            {archived ? "Personal details were removed and this record is kept for audit only. " : r.retention.detachedAt ? "Personal details will be removed once this request is closed. " : ""}
            {r.retention.retainUntil ? `Kept until ${day(r.retention.retainUntil)}.` : ""}
          </p>
        ) : null}
        {r.packageDocuments.length ? <ul className="customs-list">{r.packageDocuments.map((doc) => docRow(doc, false))}</ul> : null}
      </div>

      {error ? <p className="customs-error sticky" role="alert">{error}</p> : null}

      <div className="customs-columns">
        <div className="panel">
          <Section title="Documents">
            {r.documents.length ? <ul className="customs-list">{r.documents.map((doc) => docRow(doc, true))}</ul> : <p className="muted">No documents uploaded yet.</p>}
            {!takesEvidence ? null : (
              <div className="customs-row">
                <select aria-label="Document type" value={docKind} onChange={(e) => setDocKind(e.target.value)}>
                  {["ASSESSMENT", "RECEIPT", "SUPPORTING", "PAYMENT_PROOF"].map((k) => <option key={k} value={k}>{DOC[k]}</option>)}
                </select>
                <label className="customs-upload">
                  Upload document
                  <input
                    type="file"
                    accept={ACCEPT}
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = "";
                      if (file) void run(async () => {
                        const saved = await apiRequest<{ request: Detail }>(`${BASE}/${id}/documents`, post({ kind: docKind, ...(await readFile(file)) }));
                        queryClient.setQueryData(["customs-detail", id], saved);
                      });
                    }}
                  />
                </label>
              </div>
            )}
          </Section>

          {reviewable || r.status === "APPROVED" ? (
            <Section title="Decision">
              {reviewable && !verified ? <p className="muted">Verify {r.kind === "ALREADY_PAID" ? "an official receipt" : "a customs assessment or receipt"} to approve.</p> : null}
              <textarea aria-label="Message for this decision" rows={2} maxLength={500} placeholder="Message (required to reject or request information)" value={message} onChange={(e) => setMessage(e.target.value)} />
              <div className="customs-row">
                {reviewable ? <button type="button" className="primary" disabled={busy || !verified} onClick={() => act("APPROVE", withMessage, clearMessage)}>Approve</button> : null}
                {reviewable ? <button type="button" disabled={busy || message.trim().length < 2} onClick={() => act("REQUEST_INFO", withMessage, clearMessage)}>Request more information</button> : null}
                {reviewable && r.status !== "AWAITING_CUSTOMER" ? <button type="button" disabled={busy} onClick={() => act("ASK_CUSTOMER", withMessage, clearMessage)}>Ask customer to confirm</button> : null}
                <button type="button" className="danger" disabled={busy || message.trim().length < 2} onClick={() => act("REJECT", withMessage, clearMessage)}>Reject</button>
              </div>
              {r.blocksDelivery ? <p className="muted">Rejecting the request keeps the delivery on hold.</p> : null}
            </Section>
          ) : null}

          {r.payment ? (
            <Section title="Recorded payment">
              <p><strong>{money(r.payment.amountMinor, r.payment.currency)}</strong> · {STATUS[r.payment.kind]?.[0]} on {r.payment.paidOn} · Ref {r.payment.reference}</p>
            </Section>
          ) : r.status === "APPROVED" ? (
            <Section title={r.kind === "ALREADY_PAID" ? "Record manual reimbursement" : "Record manual payment"}>
              <PaymentForm
                request={r}
                busy={busy}
                onSubmit={(build) =>
                  void run(async () => {
                    const saved = await apiRequest<{ request: Detail }>(`${BASE}/${id}/payment`, post(await build()));
                    queryClient.setQueryData(["customs-detail", id], { request: saved.request });
                    void queryClient.invalidateQueries({ queryKey: ["customs-list"] });
                  })
                }
              />
            </Section>
          ) : null}

          <Section title="Customs clearance">
            {r.clearance ? (
              <p>
                <span className="status-badge tone-ok">Cleared</span> {when(r.clearance.clearedAt)} · {BASIS[r.clearance.basis] ?? r.clearance.basis}
                {r.clearanceNote ? <><br />{r.clearanceNote}</> : null}
              </p>
            ) : (
              <p><span className="status-badge tone-warn">Not confirmed</span></p>
            )}
            <div className="customs-row">
              <span>{r.blocksDelivery ? "Delivery completion is blocked." : "Delivery completion is allowed."}</span>
              {!r.blocksDelivery && active && !archived ? <button type="button" disabled={busy} onClick={() => act("HOLD", { blocksDelivery: true })}>Put on hold</button> : null}
            </div>
            {r.clearance || archived || (closed && !r.blocksDelivery) ? null : unpaid ? (
              <p className="muted">Record the payment, reject the request, or record another outcome before confirming clearance.</p>
            ) : (
              <>
                <p className="muted">Payment and receipts do not confirm clearance. Confirm only when customs has released the goods.</p>
                <select aria-label="How clearance was confirmed" value={basis} onChange={(e) => setBasis(e.target.value)}>
                  <option value="">How was clearance confirmed?</option>
                  {Object.entries(BASIS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                </select>
                {basis === "CLEARANCE_DOCUMENT" ? (
                  releaseDocs.length ? (
                    <select aria-label="Release document" value={chosenDoc} onChange={(e) => setBasisDoc(e.target.value)}>
                      {releaseDocs.map((doc) => <option key={doc.id} value={doc.id}>Supporting document added {when(doc.createdAt)}</option>)}
                    </select>
                  ) : <p className="muted">Upload the release document as a supporting document and verify it first.</p>
                ) : null}
                <textarea aria-label="Clearance details" rows={2} maxLength={500} placeholder="Who confirmed the release and when (internal)" value={clearanceNote} onChange={(e) => setClearanceNote(e.target.value)} />
                <div>
                  <button
                    type="button"
                    className="primary"
                    disabled={busy || !canClear}
                    onClick={() => act("CONFIRM_CLEARANCE", { basis, message: clearanceNote.trim(), ...(basis === "CLEARANCE_DOCUMENT" ? { documentId: chosenDoc } : {}) }, () => {
                      setBasis("");
                      setClearanceNote("");
                    })}
                  >
                    {r.blocksDelivery ? "Confirm clearance and lift hold" : "Confirm clearance"}
                  </button>
                </div>
              </>
            )}
          </Section>

          {!closed ? (
            <Section title="Resolution">
              {closed ? null : (
                <>
                  <select aria-label="Resolution" value={resolution} onChange={(e) => setResolution(e.target.value)}>
                    {Object.entries(RESOLUTION).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
                  </select>
                  <textarea aria-label="Resolution details" rows={2} maxLength={500} placeholder={resolution === "CLEARED" ? "Details shared with both sides (optional)" : "Agreed outcome, shared with both sides"} value={outcome} onChange={(e) => setOutcome(e.target.value)} />
                  <p className="muted">Resolving does not complete or cancel the delivery.{resolution !== "CLEARED" && resolution !== "OTHER" ? " The delivery stays on hold until clearance is confirmed or you cancel it in Delivery Operations." : ""}{resolution === "CLEARED" && !r.clearance ? " Confirm customs clearance first." : ""}</p>
                  <div><button type="button" disabled={busy || (resolution === "CLEARED" ? !r.clearance : outcome.trim().length < 2)} onClick={() => act("RESOLVE", { resolution, ...(outcome.trim() ? { message: outcome.trim() } : {}) })}>Mark resolved</button></div>
                </>
              )}
            </Section>
          ) : null}
        </div>

        <div className="panel">
          {archived || r.deliveryStatus === "DELETED" ? null : <Section title="Contact customer and Bigie">
            {r.supportMessages.map((item) => <p key={item.id} className="customs-message">{item.body}<span className="muted"> · {when(item.createdAt)}</span></p>)}
            <textarea aria-label="Support message" rows={2} maxLength={500} placeholder="Both the customer and the Bigie will see this" value={contact} onChange={(e) => setContact(e.target.value)} />
            <div><button type="button" disabled={busy || contact.trim().length < 2} onClick={() => void send("contact", { message: contact.trim() }, () => setContact(""))}>Send support message</button></div>
          </Section>}
          {archived ? null : <Section title="Internal notes">
            <textarea aria-label="Internal note" rows={2} maxLength={2000} placeholder="Visible to administrators only" value={note} onChange={(e) => setNote(e.target.value)} />
            <div><button type="button" disabled={busy || !note.trim()} onClick={() => act("NOTE", { message: note.trim() }, () => setNote(""))}>Add note</button></div>
          </Section>}
          <Section title="History">
            <ol className="customs-history">
              {[...r.history].reverse().map((event) => (
                <li key={event.id}>
                  <strong>{EVENT[event.action] ?? event.action}</strong>
                  {event.detail?.kind ? ` · ${DOC[event.detail.kind] ?? event.detail.kind}` : ""}
                  {event.detail?.basis ? ` · ${BASIS[event.detail.basis] ?? event.detail.basis}` : ""}
                  {event.detail?.reference ? ` · Ref ${event.detail.reference}` : ""}
                  {event.internal ? <span className="status-badge tone-muted">Internal</span> : null}
                  {event.message ? <div>{event.message}</div> : null}
                  <div className="muted">
                    {event.actorName ?? words(event.actorRole)} ({event.actorRole === "HELPER" ? "Bigie" : words(event.actorRole)}) · {when(event.createdAt)}
                    {event.toStatus && event.toStatus !== event.fromStatus ? ` · ${STATUS[event.toStatus]?.[0] ?? event.toStatus}` : ""}
                  </div>
                </li>
              ))}
            </ol>
          </Section>
        </div>
      </div>
    </section>
  );
}

function PaymentForm({ request, busy, onSubmit }: { request: Detail; busy: boolean; onSubmit: (build: () => Promise<object>) => void }) {
  const [key] = useState(newKey);
  const [value, setValue] = useState(amount(request.amountMinor));
  const [currency, setCurrency] = useState(request.currency);
  const [reference, setReference] = useState("");
  const today = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
  const [paidOn, setPaidOn] = useState(today);
  const [file, setFile] = useState<File | null>(null);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(async () => ({ idempotencyKey: key, amountMinor: toMinor(value), currency, reference: reference.trim(), paidOn, ...(file ? { evidence: await readFile(file) } : {}) }));
      }}
    >
      <p className="muted">Record only a payment already made outside DUTS. One payment can be recorded per request.</p>
      <div className="form-grid">
        <label>Actual amount paid<input required inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></label>
        <CurrencySelect value={currency} onChange={setCurrency} />
        <label>Payment reference<input required minLength={3} maxLength={120} value={reference} onChange={(e) => setReference(e.target.value)} /></label>
        <label>Payment date<input required type="date" max={today} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} /></label>
        <label>Proof of payment (optional)<input type="file" accept={ACCEPT} onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
      </div>
      <button className="primary" disabled={busy}>Record payment</button>
    </form>
  );
}
