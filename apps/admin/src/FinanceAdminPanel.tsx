import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type PolicyRow = { id: string; service: string; status: string; version: number; currency: string; percentageBps: number; minimumMinor: number | null; liveChargeEnabled: boolean };
type SnapshotRow = { id: string; service: string; commissionStatus: string; agreedServiceMinor: number; commissionMinor: number | null; productAmountMinor: number; customerTotalMinor: number; financiallySettled: boolean };
type EarningRow = { id: string; stage: string; grossMinor: number; commissionMinor: number; netMinor: number; outstandingMinor: number; obligationStatus: string; payoutAvailable: boolean; financiallySettled: boolean };
type ProviderRow = { id: string; countryCode: string; currency: string; providerCode: string; payoutAvailable: boolean; transferCreated: boolean };
type CashRow = { id: string; status: string; agreedServiceMinor: number; receivedByDuts: boolean; disputeOpen: boolean };
type ObligationRow = {
  id: string;
  stage?: string;
  obligationStatus: string;
  outstandingMinor: number;
  financiallySettled: boolean;
  collectedRevenue: boolean;
  collectionReferenceRecorded?: boolean;
  verifiedCommissionReceived?: boolean;
  manuallyRecorded?: boolean;
};
type LimitRow = { id: string; maxOutstandingMinor: number; enforcementEnabled: boolean; active: boolean };

function CashLists({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [earningId, setEarningId] = useState("");
  const [reference, setReference] = useState("");
  const [recordError, setRecordError] = useState<string | null>(null);
  const recordCollection = useMutation({
    mutationFn: () =>
      apiRequest(`/admin/commission-obligations/${earningId.trim()}/settle`, {
        method: "POST",
        body: JSON.stringify({ reference: reference.trim(), verified: true })
      }),
    onSuccess: () => {
      setRecordError(null);
      setReference("");
      void queryClient.invalidateQueries({ queryKey: ["admin-commission-obligations"] });
    },
    onError: (err: Error) => setRecordError(err.message)
  });
  const receipts = useQuery({
    queryKey: ["admin-cash-receipts"],
    queryFn: () => apiRequest<{ receipts: CashRow[]; receivedByDuts: boolean }>("/admin/cash-receipts")
  });
  const obligations = useQuery({
    queryKey: ["admin-commission-obligations"],
    queryFn: () => apiRequest<{ obligations: ObligationRow[] }>("/admin/commission-obligations")
  });
  const limits = useQuery({
    queryKey: ["admin-outstanding-limits"],
    queryFn: () => apiRequest<{ limits: LimitRow[]; enforcementEnabled: boolean }>("/admin/outstanding-limits")
  });
  return (
    <>
      <p>
        Cash received by a Bigie is not cash received by DUTS. Outstanding commission is not collected revenue. A verified reference records the commission as received. The Bigie is not paid by this action.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          recordCollection.mutate();
        }}
      >
        <label>
          Obligation id
          <input value={earningId} onChange={(event) => setEarningId(event.target.value)} />
        </label>
        <label>
          External payment reference
          <input value={reference} onChange={(event) => setReference(event.target.value)} />
        </label>
        <button type="submit" disabled={recordCollection.isPending}>Record manual collection</button>
      </form>
      {recordError ? <p>{recordError}</p> : null}
      <p>Limits enforced: {String(limits.data?.enforcementEnabled ?? false)}</p>
      <ul>
        {(receipts.data?.receipts ?? []).map((row) => (
          <li key={row.id}>
            {row.status} · agreed {row.agreedServiceMinor} · disputed {String(row.disputeOpen)} · DUTS received {String(row.receivedByDuts)}
          </li>
        ))}
      </ul>
      <ul>
        {(obligations.data?.obligations ?? []).map((row) => (
          <li key={row.id}>
            {row.obligationStatus} · owed {row.outstandingMinor} · reference recorded {String(row.collectionReferenceRecorded ?? false)} · verified received {String(row.verifiedCommissionReceived ?? false)} · collected revenue {String(row.collectedRevenue)} · Bigie paid {String(row.financiallySettled)}
          </li>
        ))}
      </ul>
      <ul>
        {(limits.data?.limits ?? []).map((row) => (
          <li key={row.id}>
            max {row.maxOutstandingMinor} · enforcement {String(row.enforcementEnabled)} · active {String(row.active)}
          </li>
        ))}
      </ul>
    </>
  );
}

export function FinanceAdminPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [service, setService] = useState("SEND_AND_DELIVER");
  const [percentageBps, setPercentageBps] = useState("2000");
  const [minimumMinor, setMinimumMinor] = useState("50");
  const policies = useQuery({
    queryKey: ["admin-commission-policies"],
    queryFn: () => apiRequest<{ policies: PolicyRow[] }>("/admin/commission-policies")
  });
  const snapshots = useQuery({
    queryKey: ["admin-financial-snapshots"],
    queryFn: () => apiRequest<{ snapshots: SnapshotRow[] }>("/admin/financial-snapshots")
  });
  const earnings = useQuery({
    queryKey: ["admin-bigie-earnings"],
    queryFn: () => apiRequest<{ earnings: EarningRow[] }>("/admin/bigie-earnings")
  });
  const providers = useQuery({
    queryKey: ["admin-payout-readiness"],
    queryFn: () => apiRequest<{ providers: ProviderRow[]; transferCreated: boolean }>("/admin/payout-readiness")
  });
  const createDraft = useMutation({
    mutationFn: () =>
      apiRequest("/admin/commission-policies", {
        method: "POST",
        body: JSON.stringify({
          service,
          basis: "PERCENTAGE_WITH_MINIMUM",
          currency: "usd",
          percentageBps: Number(percentageBps),
          minimumMinor: Number(minimumMinor),
          version: (policies.data?.policies.length ?? 0) + 1,
          effectiveFrom: new Date().toISOString()
        })
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["admin-commission-policies"] })
  });

  return (
    <section>
      <h2>Pricing and earnings</h2>
      <p>
        The proposed draft is 20 percent of the agreed delivery fee, with a 50 cent minimum. Saving a draft does not activate it.
        Activation stays locked. Outstanding commission is not money DUTS has received. Product reimbursement is recorded on Buy & Deliver, not in this commission total.
      </p>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          createDraft.mutate();
        }}
      >
        <label>
          Service
          <input value={service} onChange={(event) => setService(event.target.value)} />
        </label>
        <label>
          Percentage basis points
          <input value={percentageBps} onChange={(event) => setPercentageBps(event.target.value)} />
        </label>
        <label>
          Minimum commission in cents
          <input value={minimumMinor} onChange={(event) => setMinimumMinor(event.target.value)} />
        </label>
        <button type="submit">Save draft policy</button>
      </form>
      <h3>Policies</h3>
      <ul>
        {(policies.data?.policies ?? []).map((row) => (
          <li key={row.id}>
            {row.service} · v{row.version} · {row.status} · {row.percentageBps} bps · minimum {row.minimumMinor ?? "none"} {row.currency} · live charge {String(row.liveChargeEnabled)}
          </li>
        ))}
      </ul>
      <h3>Snapshots</h3>
      <ul>
        {(snapshots.data?.snapshots ?? []).map((row) => (
          <li key={row.id}>
            {row.service} · agreed fee {row.agreedServiceMinor} · commission {row.commissionMinor ?? "unavailable"} · product {row.productAmountMinor} · {row.commissionStatus} · settled {String(row.financiallySettled)}
          </li>
        ))}
      </ul>
      <h3>Earnings</h3>
      <ul>
        {(earnings.data?.earnings ?? []).map((row) => (
          <li key={row.id}>
            {row.stage} · fee {row.grossMinor} · commission owed {row.commissionMinor} · Bigie net {row.netMinor} · outstanding {row.outstandingMinor} · {row.obligationStatus} · collected revenue false · settled {String(row.financiallySettled)}
          </li>
        ))}
      </ul>
      <h3>Cash confirmations</h3>
      <CashLists apiRequest={apiRequest} />
      <h3>Payout readiness</h3>
      <p>Transfers created: {String(providers.data?.transferCreated ?? false)}</p>
      <ul>
        {(providers.data?.providers ?? []).map((row) => (
          <li key={row.id}>
            {row.countryCode} {row.currency} {row.providerCode} · available {String(row.payoutAvailable)} · transfer {String(row.transferCreated)}
          </li>
        ))}
      </ul>
    </section>
  );
}
