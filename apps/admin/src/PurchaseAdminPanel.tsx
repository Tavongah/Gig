import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type PurchaseRow = {
  id: string;
  status: string;
  productDescription: string;
  estimatedProductAmountMinor: number;
  approvedProductAmountMinor: number | null;
  actualProductAmountMinor: number | null;
  agreedDeliveryAmountMinor: number;
  currency: string;
  execution: string;
  executionBlockReason: string | null;
  fundingDisposition: string;
  fundingPaymentReference: string | null;
  reimbursementStatus: string | null;
  reimbursementMinor: number | null;
  reimbursementPaymentReference: string | null;
  refundableAmountMinor: number;
  refundPaymentReference: string | null;
  evidenceObjectKey: string | null;
  authorizations: Array<{ id: string; component: string; status: string; amountMinor: number; currency: string }>;
};

type EventRow = {
  id: string;
  eventType: string;
  applied: boolean;
  reconciliation: string | null;
};

function PurchaseActions({ apiRequest, purchase }: { apiRequest: ApiRequest; purchase: PurchaseRow }) {
  const queryClient = useQueryClient();
  const [reference, setReference] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const refresh = () => void queryClient.invalidateQueries({ queryKey: ["admin-purchases"] });
  const act = useMutation({
    mutationFn: (path: string) =>
      apiRequest(path, {
        method: "POST",
        body: path.endsWith("/authorize") ? undefined : JSON.stringify({ paymentReference: reference.trim() })
      }),
    onSuccess: () => {
      setMessage("Recorded. This does not create a card charge.");
      setReference("");
      refresh();
    },
    onError: (error: Error) => setMessage(error.message)
  });

  return (
    <div>
      <div>Receipt {purchase.evidenceObjectKey ?? "not uploaded"}</div>
      <div>Funding reference {purchase.fundingPaymentReference ?? "none"}</div>
      <div>
        Reimbursement {purchase.reimbursementStatus ?? "none"} {purchase.reimbursementMinor ?? ""} {purchase.reimbursementPaymentReference ?? ""}
      </div>
      <div>Refund reference {purchase.refundPaymentReference ?? "none"}</div>
      <input value={reference} onChange={(event) => setReference(event.target.value)} placeholder="External payment reference" />
      <button type="button" disabled={act.isPending || reference.trim().length < 6} onClick={() => act.mutate(`/admin/purchases/${purchase.id}/verify-funding`)}>
        Verify funding
      </button>
      <button type="button" disabled={act.isPending} onClick={() => act.mutate(`/admin/purchases/${purchase.id}/authorize`)}>
        Authorize purchase
      </button>
      <button type="button" disabled={act.isPending || reference.trim().length < 6} onClick={() => act.mutate(`/admin/purchases/${purchase.id}/reimbursement`)}>
        Record reimbursement
      </button>
      <button type="button" disabled={act.isPending || reference.trim().length < 6} onClick={() => act.mutate(`/admin/purchases/${purchase.id}/refund`)}>
        Record refund
      </button>
      {message ? <div>{message}</div> : null}
    </div>
  );
}

export function PurchaseAdminPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const purchasesQuery = useQuery({
    queryKey: ["admin-purchases"],
    queryFn: () => apiRequest<{ purchases: PurchaseRow[] }>("/admin/purchases")
  });
  const eventsQuery = useQuery({
    queryKey: ["admin-provider-events"],
    queryFn: () => apiRequest<{ events: EventRow[] }>("/admin/provider-events")
  });
  const purchases = purchasesQuery.data?.purchases ?? [];
  const events = eventsQuery.data?.events ?? [];

  return (
    <section>
      <h2>Buy & Deliver</h2>
      <p>
        Record an external payment reference only after the money has actually moved. These actions do not charge a card.
        Purchasing stays blocked until funding is verified and the purchase is separately authorized. Disputes stay in Operations.
      </p>
      {purchasesQuery.isLoading ? <p>Loading purchases…</p> : null}
      {purchasesQuery.error ? <p>Purchases could not be loaded.</p> : null}
      <table>
        <thead>
          <tr>
            <th>Request</th>
            <th>Product</th>
            <th>Delivery</th>
            <th>Funding</th>
            <th>Refund</th>
            <th>Record</th>
          </tr>
        </thead>
        <tbody>
          {purchases.map((purchase) => (
            <tr key={purchase.id}>
              <td>
                {purchase.productDescription}
                <div>{purchase.status}</div>
              </td>
              <td>
                {purchase.currency} {purchase.approvedProductAmountMinor ?? purchase.estimatedProductAmountMinor}
                <div>Receipt amount {purchase.actualProductAmountMinor ?? "—"}</div>
              </td>
              <td>
                {purchase.currency} {purchase.agreedDeliveryAmountMinor}
              </td>
              <td>
                {purchase.execution}
                <div>{purchase.fundingDisposition}</div>
                <div>{purchase.executionBlockReason ?? ""}</div>
                <div>{purchase.authorizations.map((item) => `${item.component} ${item.status}`).join(", ")}</div>
              </td>
              <td>{purchase.refundableAmountMinor}</td>
              <td>
                <PurchaseActions apiRequest={apiRequest} purchase={purchase} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Inconsistent provider events</h3>
      {eventsQuery.error ? <p>Provider events could not be loaded.</p> : null}
      <ul>
        {events.map((event) => (
          <li key={event.id}>
            {event.eventType} · {event.applied ? "applied" : "not applied"}
            {event.reconciliation ? ` · ${event.reconciliation}` : ""}
          </li>
        ))}
      </ul>
    </section>
  );
}
