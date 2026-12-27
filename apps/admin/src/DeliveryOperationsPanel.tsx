import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

const QUEUES = [
  ["UNMATCHED", "Unmatched"],
  ["ARRANGING", "Being arranged"],
  ["AWAITING_CUSTOMER_APPROVAL", "Awaiting customer approval"],
  ["AWAITING_PAYMENT", "Awaiting payment"],
  ["ASSIGNED", "Assigned"],
  ["ACTIVE", "In progress"],
  ["COMPLETED", "Completed"],
  ["CANCELLED", "Cancelled"]
] as const;

type OpsCase = {
  id: string;
  taskId: string;
  queue: string;
  ownerAdminId?: string | null;
  assignedHelperId?: string | null;
  partnerId?: string | null;
  proposedCustomerTotalMinor?: number | null;
  proposedCurrency?: string | null;
  expectedCostMinor?: number | null;
  actualCostMinor?: number | null;
  costCurrency?: string | null;
  customerMessage?: string | null;
  notes?: Array<{ id: string; body: string; internal: boolean }>;
  audit?: Array<{ id: string; action: string; createdAt: string }>;
  partner?: { id: string; name: string; countryCode: string; confirmationMethod: string } | null;
  task: {
    id: string;
    status: string;
    locationCountry?: string | null;
    destinationCountry?: string | null;
    locationCity?: string | null;
    destinationCity?: string | null;
    description?: string | null;
    customerOfferCents?: number | null;
    confirmedPriceCents?: number | null;
    paymentCurrency?: string | null;
    earningsCurrency?: string | null;
    deliveryConfirmedAt?: string | null;
  };
};

type Partner = { id: string; name: string; countryCode: string; confirmationMethod: string; approved: boolean };
type Provider = { id: string; name: string; country?: string | null };
type Withdrawal = { id: string; helperId: string; amountMinor: number; feeMinor: number; netMinor: number; currency: string; status: string; paymentReference?: string | null };

function money(amountMinor: number | null | undefined, currency?: string | null) {
  if (amountMinor == null) return "none";
  return `${(currency ?? "USD").toUpperCase()} ${(amountMinor / 100).toFixed(2)}`;
}

export function DeliveryOperationsPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [queue, setQueue] = useState("UNMATCHED");
  const [selected, setSelected] = useState<string | null>(null);
  const [helperId, setHelperId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [partnerName, setPartnerName] = useState("");
  const [partnerCountry, setPartnerCountry] = useState("ZA");
  const [price, setPrice] = useState("25");
  const [currency, setCurrency] = useState("USD");
  const [expectedCost, setExpectedCost] = useState("");
  const [actualCost, setActualCost] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [disputeNote, setDisputeNote] = useState("");
  const [confirmationRef, setConfirmationRef] = useState("");
  const [paymentReference, setPaymentReference] = useState("");
  const list = useQuery({
    queryKey: ["delivery-ops", queue],
    queryFn: () => apiRequest<{ cases: OpsCase[] }>(`/admin/bigie/delivery-ops?queue=${queue}`)
  });
  const detail = useQuery({
    queryKey: ["delivery-ops-case", selected],
    enabled: Boolean(selected),
    queryFn: () => apiRequest<{ case: OpsCase }>(`/admin/bigie/delivery-ops/${selected}`)
  });
  const providers = useQuery({
    queryKey: ["delivery-ops-providers", selected],
    enabled: Boolean(selected),
    queryFn: () => apiRequest<{ providers: Provider[] }>(`/admin/bigie/delivery-ops/${selected}/providers`)
  });
  const partners = useQuery({
    queryKey: ["delivery-ops-partners"],
    queryFn: () => apiRequest<{ partners: Partner[] }>("/admin/bigie/partners")
  });
  const withdrawals = useQuery({
    queryKey: ["delivery-ops-withdrawals"],
    queryFn: () => apiRequest<{ withdrawals: Withdrawal[]; withdrawalsRestricted: boolean }>("/admin/bigie/withdrawals")
  });
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["delivery-ops"] });
    void queryClient.invalidateQueries({ queryKey: ["delivery-ops-case"] });
    void queryClient.invalidateQueries({ queryKey: ["delivery-ops-providers"] });
    void queryClient.invalidateQueries({ queryKey: ["delivery-ops-partners"] });
    void queryClient.invalidateQueries({ queryKey: ["delivery-ops-withdrawals"] });
  };
  const take = useMutation({
    mutationFn: (taskId: string) => apiRequest(`/admin/bigie/delivery-ops/${taskId}/take`, { method: "POST", body: "{}" }),
    onSuccess: refresh
  });
  const assign = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/assign-provider`, { method: "POST", body: JSON.stringify({ helperId }) }),
    onSuccess: refresh
  });
  const assignPartner = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/assign-partner`, { method: "POST", body: JSON.stringify({ partnerId }) }),
    onSuccess: refresh
  });
  const createPartner = useMutation({
    mutationFn: () =>
      apiRequest("/admin/bigie/partners", {
        method: "POST",
        body: JSON.stringify({ name: partnerName, countryCode: partnerCountry.trim().toUpperCase(), confirmationMethod: "SIGNED_HANDOVER" })
      }),
    onSuccess: refresh
  });
  const propose = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/price`, {
        method: "POST",
        body: JSON.stringify({
          customerTotalMinor: Math.round(Number(price) * 100),
          currency: currency.trim().toUpperCase(),
          ...(expectedCost ? { expectedCostMinor: Math.round(Number(expectedCost) * 100) } : {})
        })
      }),
    onSuccess: refresh
  });
  const recordCosts = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/costs`, {
        method: "POST",
        body: JSON.stringify({
          currency: currency.trim().toUpperCase(),
          ...(expectedCost ? { expectedCostMinor: Math.round(Number(expectedCost) * 100) } : {}),
          ...(actualCost ? { actualCostMinor: Math.round(Number(actualCost) * 100) } : {})
        })
      }),
    onSuccess: refresh
  });
  const addNote = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/notes`, { method: "POST", body: JSON.stringify({ body: note, internal: true }) }),
    onSuccess: refresh
  });
  const send = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/messages`, { method: "POST", body: JSON.stringify({ body: message }) }),
    onSuccess: refresh
  });
  const startPartner = useMutation({
    mutationFn: (taskId: string) => apiRequest(`/admin/bigie/delivery-ops/${taskId}/start-partner`, { method: "POST", body: "{}" }),
    onSuccess: refresh
  });
  const confirmPartner = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/confirm-partner`, { method: "POST", body: JSON.stringify({ reference: confirmationRef }) }),
    onSuccess: refresh
  });
  const cancel = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/cancel`, { method: "POST", body: JSON.stringify({ reason: cancelReason }) }),
    onSuccess: refresh
  });
  const dispute = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/dispute`, { method: "POST", body: JSON.stringify({ note: disputeNote }) }),
    onSuccess: refresh
  });
  const reviewWithdrawal = useMutation({
    mutationFn: (input: { id: string; action: "APPROVE" | "REJECT" }) =>
      apiRequest(`/admin/bigie/withdrawals/${input.id}/review`, { method: "POST", body: JSON.stringify({ action: input.action }) }),
    onSuccess: refresh
  });
  const recordPayment = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/admin/bigie/withdrawals/${id}/record-payment`, { method: "POST", body: JSON.stringify({ paymentReference }) }),
    onSuccess: refresh
  });
  const confirmPayment = useMutation({
    mutationFn: (input: { id: string; success: boolean }) =>
      apiRequest(`/admin/bigie/withdrawals/${input.id}/confirm`, { method: "POST", body: JSON.stringify({ success: input.success }) }),
    onSuccess: refresh
  });
  const current = detail.data?.case;
  const payCurrency = current?.task.paymentCurrency ?? current?.proposedCurrency ?? currency;

  return (
    <section>
      <h2>Delivery Operations</h2>
      <div className="commerce-home-grid">
        {QUEUES.map(([id, label]) => (
          <button key={id} type="button" className={queue === id ? "nav-active" : ""} onClick={() => setQueue(id)}>
            {label}
          </button>
        ))}
      </div>
      {list.error ? <p className="notice">{list.error.message}</p> : null}
      <table className="data-table">
        <thead>
          <tr>
            <th>Request</th>
            <th>Route</th>
            <th>Offer</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {(list.data?.cases ?? []).map((row) => (
            <tr key={row.id}>
              <td>
                <button type="button" onClick={() => setSelected(row.taskId)}>
                  Open
                </button>
              </td>
              <td>
                {row.task.locationCity ?? row.task.locationCountry} to {row.task.destinationCity ?? row.task.destinationCountry}
              </td>
              <td>{money(row.task.customerOfferCents, row.task.paymentCurrency)}</td>
              <td>{row.task.status}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {current ? (
        <div>
          <h3>Request details</h3>
          <p>{current.task.description ?? "No description"}</p>
          <p>
            Offer {money(current.task.customerOfferCents, payCurrency)} · Confirmed {money(current.task.confirmedPriceCents, payCurrency)}
          </p>
          {current.proposedCustomerTotalMinor != null ? <p>Proposed {money(current.proposedCustomerTotalMinor, current.proposedCurrency)}</p> : null}
          {current.expectedCostMinor != null || current.actualCostMinor != null ? (
            <p>
              Costs expected {money(current.expectedCostMinor, current.costCurrency)} · actual {money(current.actualCostMinor, current.costCurrency)}
            </p>
          ) : null}
          <p>{current.customerMessage}</p>
          <p>
            Owner {current.ownerAdminId ? "assigned" : "none"} · Provider {current.assignedHelperId ?? "none"} · Partner {current.partner?.name ?? "none"}
          </p>
          <div className="actions">
            <button type="button" onClick={() => take.mutate(current.taskId)}>
              Take responsibility
            </button>
          </div>
          <h4>Assignment</h4>
          <select value={helperId} onChange={(event) => setHelperId(event.target.value)}>
            <option value="">Choose verified provider</option>
            {(providers.data?.providers ?? []).map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.name} {provider.country ? `· ${provider.country}` : ""}
              </option>
            ))}
          </select>
          <button type="button" disabled={!helperId} onClick={() => assign.mutate(current.taskId)}>
            Assign verified provider
          </button>
          <input value={partnerName} onChange={(event) => setPartnerName(event.target.value)} placeholder="Approved partner name" />
          <input value={partnerCountry} onChange={(event) => setPartnerCountry(event.target.value)} placeholder="Partner country" maxLength={2} />
          <button type="button" disabled={partnerName.trim().length < 2} onClick={() => createPartner.mutate()}>
            Record logistics partner
          </button>
          <select value={partnerId} onChange={(event) => setPartnerId(event.target.value)}>
            <option value="">Choose partner</option>
            {(partners.data?.partners ?? []).map((partner) => (
              <option key={partner.id} value={partner.id}>
                {partner.name} · {partner.countryCode}
              </option>
            ))}
          </select>
          <button type="button" disabled={!partnerId} onClick={() => assignPartner.mutate(current.taskId)}>
            Assign logistics partner
          </button>
          <h4>Price and costs</h4>
          <input value={currency} onChange={(event) => setCurrency(event.target.value)} placeholder="Currency" maxLength={3} />
          <input value={price} onChange={(event) => setPrice(event.target.value)} placeholder="Revised customer total" />
          <input value={expectedCost} onChange={(event) => setExpectedCost(event.target.value)} placeholder="Expected fulfillment cost" />
          <input value={actualCost} onChange={(event) => setActualCost(event.target.value)} placeholder="Actual fulfillment cost" />
          <button type="button" onClick={() => propose.mutate(current.taskId)}>
            Propose revised price
          </button>
          <button type="button" onClick={() => recordCosts.mutate(current.taskId)}>
            Record fulfillment costs
          </button>
          <h4>Progress</h4>
          <button type="button" onClick={() => startPartner.mutate(current.taskId)}>
            Start partner delivery
          </button>
          <input value={confirmationRef} onChange={(event) => setConfirmationRef(event.target.value)} placeholder="Delivery confirmation reference" />
          <button type="button" disabled={confirmationRef.trim().length < 2} onClick={() => confirmPartner.mutate(current.taskId)}>
            Record delivery confirmation
          </button>
          <h4>Communication</h4>
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Internal note" />
          <button type="button" onClick={() => addNote.mutate(current.taskId)}>
            Add internal note
          </button>
          <input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Support message" />
          <button type="button" onClick={() => send.mutate(current.taskId)}>
            Message customer
          </button>
          <h4>Cancel or dispute</h4>
          <input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Cancellation reason" />
          <button type="button" onClick={() => cancel.mutate(current.taskId)}>
            Cancel request
          </button>
          <input value={disputeNote} onChange={(event) => setDisputeNote(event.target.value)} placeholder="Dispute note" />
          <button type="button" onClick={() => dispute.mutate(current.taskId)}>
            Open dispute
          </button>
          {(current.notes ?? []).map((item) => (
            <p key={item.id}>
              {item.internal ? "Internal: " : ""}
              {item.body}
            </p>
          ))}
          {(current.audit ?? []).map((item) => (
            <p key={item.id}>Audit: {item.action}</p>
          ))}
        </div>
      ) : null}
      <h3>Manual withdrawals</h3>
      {withdrawals.data?.withdrawalsRestricted ? <p>Actual withdrawals stay restricted until the settlement arrangement is approved.</p> : null}
      {(withdrawals.data?.withdrawals ?? []).map((row) => (
        <div key={row.id}>
          <p>
            {money(row.amountMinor, row.currency)} · fee {money(row.feeMinor, row.currency)} · net {money(row.netMinor, row.currency)} · {row.status}
          </p>
          <button type="button" onClick={() => reviewWithdrawal.mutate({ id: row.id, action: "APPROVE" })}>
            Approve
          </button>
          <button type="button" onClick={() => reviewWithdrawal.mutate({ id: row.id, action: "REJECT" })}>
            Reject
          </button>
          <input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} placeholder="Payment reference" />
          <button type="button" disabled={Boolean(withdrawals.data?.withdrawalsRestricted)} onClick={() => recordPayment.mutate(row.id)}>
            Record payment
          </button>
          <button type="button" disabled={Boolean(withdrawals.data?.withdrawalsRestricted)} onClick={() => confirmPayment.mutate({ id: row.id, success: true })}>
            Confirm paid
          </button>
          <button type="button" disabled={Boolean(withdrawals.data?.withdrawalsRestricted)} onClick={() => confirmPayment.mutate({ id: row.id, success: false })}>
            Mark failed
          </button>
        </div>
      ))}
    </section>
  );
}
