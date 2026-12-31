import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type Item = {
  id: string;
  number: number;
  status: string;
  orderStatus: string | null;
  beforeOrder: boolean;
  expired: boolean;
  createdAt: string;
  deliveryLabel: string;
  customer: { fullName: string | null; email: string | null } | null;
  contactPhone: string | null;
  shop: { id: string; name: string; locationLabel: string; phone: string | null } | null;
  chooseShop: boolean;
  candidates: Array<{ id: string; name: string; locationLabel: string; subtotalCents: number }>;
  lines: Array<{ name: string; quantity: number; lineTotalCents: number | null }>;
  itemsSubtotalCents: number | null;
  deliveryFeeCents: number | null;
  serviceFeeCents: number | null;
  totalCents: number | null;
  paymentMethod: string | null;
  paymentStatus: string;
  arrangement: string | null;
  cancelReason: string | null;
};
export type ManualDeliveryList = { needsAction: number; requests: Item[] };

const usd = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const words = (value: string) => value.toLowerCase().replace(/_/g, " ");

function statusOf(item: Item): [string, string] {
  if (item.beforeOrder) {
    if (item.expired) return ["Fee expired", "warn"];
    if (item.status === "AWAITING_FULFILLMENT") return ["Needs delivery fee", "warn"];
    return [item.status === "PRICE_PROPOSED" ? "Waiting for customer" : "Waiting for payment choice", "muted"];
  }
  if (item.status === "DELIVERED") return ["Delivered", "ok"];
  if (item.status === "CANCELLED") return ["Cancelled", "muted"];
  if (item.status === "NEEDS_ATTENTION") return ["Needs attention", "err"];
  if (item.paymentStatus === "PAYMENT_FAILED") return ["Payment failed", "err"];
  if (item.paymentStatus === "PAYMENT_PENDING") return ["Payment pending", "muted"];
  if (item.status === "OUT_FOR_DELIVERY") return ["Out for delivery", "ok"];
  if (item.orderStatus === "READY_FOR_PICKUP") return ["Ready to dispatch", "warn"];
  return [item.orderStatus === "MERCHANT_ACCEPTED" ? "Shop accepted" : "Waiting for shop", "muted"];
}

export function ManualDeliveriesPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const [filter, setFilter] = useState("OPEN");
  const list = useQuery({
    queryKey: ["manual-deliveries", filter],
    queryFn: () => apiRequest<ManualDeliveryList>(`/admin/manual-deliveries?status=${filter}`),
    refetchInterval: 60_000
  });
  return (
    <section className="customs-admin">
      <h2>Manual Deliveries</h2>
      <p className="muted">Marketplace orders for addresses without reliable coordinates. Arrange the delivery and set the fee. The customer confirms it before paying.</p>
      <div className="chip-row">
        {([["OPEN", "Open"], ["ALL", "All"]] as const).map(([id, label]) => (
          <button key={id} type="button" className={filter === id ? "chip chip-active" : "chip"} onClick={() => setFilter(id)}>{label}</button>
        ))}
      </div>
      {list.error ? <p className="notice">{list.error.message}</p> : null}
      {list.isLoading ? <p className="muted">Loading…</p> : null}
      {list.data && !list.data.requests.length ? <p className="muted">No manual deliveries here.</p> : null}
      {list.data?.requests.map((item) => <Card key={`${item.id}-${item.status}-${item.totalCents}`} item={item} apiRequest={apiRequest} />)}
    </section>
  );
}

function Card({ item, apiRequest }: { item: Item; apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [fee, setFee] = useState(item.deliveryFeeCents ? (item.deliveryFeeCents / 100).toFixed(2) : "");
  const [shopId, setShopId] = useState(item.candidates.some((c) => c.id === item.shop?.id) ? item.shop!.id : "");
  const [arrangement, setArrangement] = useState(item.arrangement ?? "");
  const [reason, setReason] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [label, tone] = statusOf(item);

  const cents = /^\d{1,4}(\.\d{1,2})?$/.test(fee.trim()) ? Math.round(Number(fee) * 100) : 0;
  const subtotal = item.chooseShop ? item.candidates.find((c) => c.id === shopId)?.subtotalCents ?? null : item.itemsSubtotalCents;
  const canDispatch = ["CONFIRMED", "FULFILLING"].includes(item.status) && ["MERCHANT_ACCEPTED", "READY_FOR_PICKUP"].includes(item.orderStatus ?? "");
  const canCancel = item.beforeOrder || (["CONFIRMED", "FULFILLING", "NEEDS_ATTENTION", "PAYMENT_FAILED"].includes(item.status) && item.paymentStatus !== "PAYMENT_PENDING");

  async function act(body: object) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await apiRequest(`/admin/manual-deliveries/${item.id}/actions`, { method: "POST", body: JSON.stringify(body) });
      await queryClient.invalidateQueries({ queryKey: ["manual-deliveries"] });
    } catch (err) {
      setError(err instanceof Error ? err.message : "That action failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <div className="panel-header-row">
        <h3>#{item.number} · {item.deliveryLabel}</h3>
        <span className={`status-badge tone-${tone}`}>{label}</span>
      </div>
      <dl className="customs-facts">
        <div>
          <dt>Customer</dt>
          <dd>
            <strong>{item.customer?.fullName ?? "Unknown"}</strong>
            {item.contactPhone ? <a href={`tel:${item.contactPhone}`}>{item.contactPhone}</a> : null}
            {item.customer?.email ? <a href={`mailto:${item.customer.email}`}>{item.customer.email}</a> : null}
          </dd>
        </div>
        <div>
          <dt>Shop</dt>
          <dd>
            {item.shop ? <><strong>{item.shop.name}</strong><span>{item.shop.locationLabel}</span>{item.shop.phone ? <a href={`tel:${item.shop.phone}`}>{item.shop.phone}</a> : null}</> : "Not chosen"}
          </dd>
        </div>
        <div><dt>Requested</dt><dd>{new Date(item.createdAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</dd></div>
        <div>
          <dt>Total</dt>
          <dd>
            {item.totalCents != null ? (
              <>
                <strong>{usd(item.totalCents)}</strong>
                <span>Items {usd(item.itemsSubtotalCents ?? 0)} · Delivery {usd(item.deliveryFeeCents ?? 0)}{item.serviceFeeCents ? ` · Service ${usd(item.serviceFeeCents)}` : ""}</span>
              </>
            ) : "Not set"}
            {item.paymentMethod && item.orderStatus ? <span>{words(item.paymentMethod)} · {words(item.paymentStatus)}</span> : null}
          </dd>
        </div>
        <div className="wide">
          <dt>Items</dt>
          <dd>{item.lines.map((line, i) => <span key={i}>{line.quantity}× {line.name}{line.lineTotalCents != null ? ` · ${usd(line.lineTotalCents)}` : ""}</span>)}</dd>
        </div>
        {item.arrangement && !item.beforeOrder ? <div className="wide"><dt>Arrangement</dt><dd>{item.arrangement}</dd></div> : null}
        {item.cancelReason ? <div className="wide"><dt>Cancellation reason</dt><dd>{item.cancelReason}</dd></div> : null}
      </dl>

      {item.beforeOrder ? (
        <div className="customs-section">
          <h4>{item.status === "AWAITING_FULFILLMENT" ? "Set delivery fee" : "Change delivery fee"}</h4>
          {item.chooseShop && !item.candidates.length ? <p className="muted">No single shop stocks all of these items.</p> : null}
          <div className="form-grid">
            {item.chooseShop ? (
              <label>
                Shop
                <select value={shopId} onChange={(e) => setShopId(e.target.value)}>
                  <option value="">Choose a shop</option>
                  {item.candidates.map((c) => <option key={c.id} value={c.id}>{c.name}, {c.locationLabel} ({usd(c.subtotalCents)})</option>)}
                </select>
              </label>
            ) : null}
            <label>Delivery fee (USD)<input inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></label>
            <label>Delivery arrangement (internal)<input maxLength={500} placeholder="Who will deliver and when" value={arrangement} onChange={(e) => setArrangement(e.target.value)} /></label>
          </div>
          <p className="muted">
            {cents > 0 && subtotal != null ? `Items plus delivery: ${usd(subtotal + cents)}. ` : ""}Any service fee is added. The customer has 24 hours to confirm.
          </p>
          <div>
            <button type="button" className="primary" disabled={busy || cents <= 0 || cents > 100_000 || arrangement.trim().length < 3 || (item.chooseShop && !shopId)}
              onClick={() => void act({ action: "QUOTE", deliveryFeeCents: cents, arrangement: arrangement.trim(), ...(item.chooseShop ? { merchantId: shopId } : {}) })}>
              Send fee to customer
            </button>
          </div>
        </div>
      ) : null}

      {canDispatch ? (
        <div className="customs-section">
          <h4>Dispatch</h4>
          <input aria-label="Delivery arrangement" maxLength={500} value={arrangement} onChange={(e) => setArrangement(e.target.value)} />
          <div><button type="button" className="primary" disabled={busy || arrangement.trim().length < 3} onClick={() => void act({ action: "DISPATCH", arrangement: arrangement.trim() })}>Mark out for delivery</button></div>
        </div>
      ) : null}
      {item.status === "OUT_FOR_DELIVERY" ? <button type="button" className="primary" disabled={busy} onClick={() => void act({ action: "DELIVERED" })}>Mark delivered</button> : null}

      {error ? <p className="customs-error" role="alert">{error}</p> : null}
      {canCancel ? (
        reason === null ? (
          <div><button type="button" className="danger" onClick={() => setReason("")}>Cancel request</button></div>
        ) : (
          <div className="customs-section">
            {item.paymentStatus === "PAID" ? <p className="muted">This order is paid. Arrange the refund separately.</p> : null}
            <input aria-label="Cancellation reason" maxLength={300} placeholder={item.beforeOrder ? "Reason shown to the customer" : "Reason"} value={reason} onChange={(e) => setReason(e.target.value)} />
            <div className="customs-row">
              <button type="button" className="danger" disabled={busy || reason.trim().length < 3} onClick={() => void act({ action: "CANCEL", reason: reason.trim() })}>Confirm cancellation</button>
              <button type="button" onClick={() => setReason(null)}>Keep request</button>
            </div>
          </div>
        )
      ) : null}
    </div>
  );
}
