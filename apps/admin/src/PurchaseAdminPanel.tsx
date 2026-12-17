import { useQuery } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type PurchaseRow = {
  id: string;
  status: string;
  productDescription: string;
  estimatedProductAmountMinor: number;
  approvedProductAmountMinor: number | null;
  agreedDeliveryAmountMinor: number;
  currency: string;
  execution: string;
  fundingDisposition: string;
  refundableAmountMinor: number;
  authorizations: Array<{ id: string; component: string; status: string; amountMinor: number; currency: string }>;
};

type EventRow = {
  id: string;
  eventType: string;
  applied: boolean;
  reconciliation: string | null;
};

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
      <p>Inspection only. This screen cannot mark a payment successful.</p>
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
              </td>
              <td>
                {purchase.currency} {purchase.agreedDeliveryAmountMinor}
              </td>
              <td>
                {purchase.execution}
                <div>{purchase.fundingDisposition}</div>
                <div>{purchase.authorizations.map((item) => `${item.component} ${item.status}`).join(", ")}</div>
              </td>
              <td>{purchase.refundableAmountMinor}</td>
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
