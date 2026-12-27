import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

const QUEUES = [
  ["UNMATCHED", "Unmatched requests"],
  ["ARRANGING", "Being arranged by DUTS"],
  ["ASSIGNED", "Assigned deliveries"],
  ["AWAITING_CUSTOMER_APPROVAL", "Awaiting customer approval"],
  ["AWAITING_PAYMENT", "Awaiting payment"],
  ["ACTIVE", "Active deliveries"],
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
  expectedCostMinor?: number | null;
  actualCostMinor?: number | null;
  customerMessage?: string | null;
  notes?: Array<{ id: string; body: string; internal: boolean }>;
  audit?: Array<{ id: string; action: string; createdAt: string }>;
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
  };
};

type Partner = { id: string; name: string; countryCode: string; confirmationMethod: string; approved: boolean };
type Withdrawal = { id: string; helperId: string; amountMinor: number; feeMinor: number; netMinor: number; currency: string; status: string; paymentReference?: string | null };

export function DeliveryOperationsPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [queue, setQueue] = useState("UNMATCHED");
  const [selected, setSelected] = useState<string | null>(null);
  const [helperId, setHelperId] = useState("");
  const [partnerId, setPartnerId] = useState("");
  const [partnerName, setPartnerName] = useState("");
  const [price, setPrice] = useState("25");
  const [expectedCost, setExpectedCost] = useState("");
  const [actualCost, setActualCost] = useState("");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [disputeNote, setDisputeNote] = useState("");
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
        body: JSON.stringify({ name: partnerName, countryCode: "ZW", confirmationMethod: "SIGNED_HANDOVER" })
      }),
    onSuccess: refresh
  });
  const propose = useMutation({
    mutationFn: (taskId: string) =>
      apiRequest(`/admin/bigie/delivery-ops/${taskId}/price`, {
        method: "POST",
        body: JSON.stringify({
          customerTotalMinor: Math.round(Number(price) * 100),
          currency: "USD",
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
          currency: "USD",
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
            <th>Status</th>
            <th>Queue</th>
          </tr>
        </thead>
        <tbody>
          {(list.data?.cases ?? []).map((row) => (
            <tr key={row.id}>
              <td>
                <button type="button" onClick={() => setSelected(row.taskId)}>
                  {row.taskId.slice(0, 8)}
                </button>
              </td>
              <td>
                {row.task.locationCity ?? row.task.locationCountry} to {row.task.destinationCity ?? row.task.destinationCountry}
              </td>
              <td>{row.task.status}</td>
              <td>{row.queue}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {detail.data?.case ? (
        <div>
          <h3>Request details</h3>
          <p>{detail.data.case.task.description ?? "No description"}</p>
          <p>
            Offer {detail.data.case.task.customerOfferCents != null ? (detail.data.case.task.customerOfferCents / 100).toFixed(2) : "none"} · Confirmed{" "}
            {detail.data.case.task.confirmedPriceCents != null ? (detail.data.case.task.confirmedPriceCents / 100).toFixed(2) : "none"}
          </p>
          <p>{detail.data.case.customerMessage}</p>
          <button type="button" onClick={() => take.mutate(detail.data!.case.taskId)}>
            Take responsibility
          </button>
          <input value={helperId} onChange={(event) => setHelperId(event.target.value)} placeholder="Verified provider user id" />
          <button type="button" onClick={() => assign.mutate(detail.data!.case.taskId)}>
            Assign verified provider
          </button>
          <input value={partnerName} onChange={(event) => setPartnerName(event.target.value)} placeholder="Approved partner name" />
          <button type="button" onClick={() => createPartner.mutate()}>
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
          <button type="button" onClick={() => assignPartner.mutate(detail.data!.case.taskId)}>
            Assign logistics partner
          </button>
          <input value={price} onChange={(event) => setPrice(event.target.value)} placeholder="Revised total USD" />
          <input value={expectedCost} onChange={(event) => setExpectedCost(event.target.value)} placeholder="Expected fulfillment cost" />
          <input value={actualCost} onChange={(event) => setActualCost(event.target.value)} placeholder="Actual fulfillment cost" />
          <button type="button" onClick={() => propose.mutate(detail.data!.case.taskId)}>
            Propose revised price
          </button>
          <button type="button" onClick={() => recordCosts.mutate(detail.data!.case.taskId)}>
            Record fulfillment costs
          </button>
          <input value={note} onChange={(event) => setNote(event.target.value)} placeholder="Internal note" />
          <button type="button" onClick={() => addNote.mutate(detail.data!.case.taskId)}>
            Add internal note
          </button>
          <input value={message} onChange={(event) => setMessage(event.target.value)} placeholder="Support message" />
          <button type="button" onClick={() => send.mutate(detail.data!.case.taskId)}>
            Message customer
          </button>
          <input value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} placeholder="Cancellation reason" />
          <button type="button" onClick={() => cancel.mutate(detail.data!.case.taskId)}>
            Cancel request
          </button>
          <input value={disputeNote} onChange={(event) => setDisputeNote(event.target.value)} placeholder="Dispute note" />
          <button type="button" onClick={() => dispute.mutate(detail.data!.case.taskId)}>
            Open dispute
          </button>
          {(detail.data.case.notes ?? []).map((item) => (
            <p key={item.id}>{item.internal ? "Internal: " : ""}{item.body}</p>
          ))}
          {(detail.data.case.audit ?? []).map((item) => (
            <p key={item.id}>Audit: {item.action}</p>
          ))}
        </div>
      ) : null}
      <h3>Manual withdrawals</h3>
      {withdrawals.data?.withdrawalsRestricted ? <p>Actual withdrawals stay restricted until the settlement arrangement is approved.</p> : null}
      {(withdrawals.data?.withdrawals ?? []).map((row) => (
        <div key={row.id}>
          <p>
            {row.currency} {(row.amountMinor / 100).toFixed(2)} · fee {(row.feeMinor / 100).toFixed(2)} · net {(row.netMinor / 100).toFixed(2)} · {row.status}
          </p>
          <button type="button" onClick={() => reviewWithdrawal.mutate({ id: row.id, action: "APPROVE" })}>
            Approve
          </button>
          <button type="button" onClick={() => reviewWithdrawal.mutate({ id: row.id, action: "REJECT" })}>
            Reject
          </button>
          <input value={paymentReference} onChange={(event) => setPaymentReference(event.target.value)} placeholder="Payment reference" />
          <button type="button" onClick={() => recordPayment.mutate(row.id)}>
            Record payment
          </button>
          <button type="button" onClick={() => confirmPayment.mutate({ id: row.id, success: true })}>
            Confirm paid
          </button>
          <button type="button" onClick={() => confirmPayment.mutate({ id: row.id, success: false })}>
            Mark failed
          </button>
        </div>
      ))}
    </section>
  );
}
