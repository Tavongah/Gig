import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type RecoveryListItem = {
  id: string;
  gigId: string;
  courierUserId: string;
  reason: string;
  deliveryStatusSnapshot: string;
  custodyKnown: boolean;
  status: "OPEN" | "RESOLVED";
  assignedAdminId: string | null;
  expectedUpdatedAt: string;
  caseAgeMs: number;
  awaitingAdmin: boolean;
  currentDelivery: {
    gigId: string;
    status: string;
    assignedToIncidentCourier: boolean;
  };
};

type RecoveryDetail = {
  recovery: RecoveryListItem & {
    openedByAdminId: string | null;
    internalNote: string | null;
    resolution: string | null;
    resolvedById: string | null;
    resolvedAt: string | null;
    createdAt: string;
    updatedAt: string;
  };
  incident: {
    deliveryStatusSnapshot: string;
    custodyKnown: boolean;
    reason: string;
    openedAt: string;
  };
  currentDelivery: {
    gigId: string;
    status: string;
    assignedWorkerId: string | null;
    assignedToIncidentCourier: boolean;
    fulfillmentType: string | null;
  };
  supportedActions: string[];
};

type AuditEvent = {
  id: string;
  action: string;
  actorId: string | null;
  createdAt: string;
};

function ageLabel(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  return `${Math.floor(hours / 24)}d`;
}

function statusWords(value: string): string {
  return value.replace(/_/g, " ");
}

export function DeliveryRecoveryPanel({
  apiRequest
}: {
  apiRequest: <T>(path: string, options?: RequestInit) => Promise<T>;
}) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<"OPEN" | "RESOLVED" | "">("OPEN");
  const [custody, setCustody] = useState<"" | "true" | "false">("");
  const [assigned, setAssigned] = useState<"" | "unassigned" | "assigned" | "mine">("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const listPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "20");
    if (status) params.set("status", status);
    if (custody) params.set("custodyKnown", custody);
    if (assigned) params.set("assigned", assigned);
    if (appliedSearch) params.set("q", appliedSearch);
    if (cursor) params.set("cursor", cursor);
    return `/admin/delivery-recoveries?${params.toString()}`;
  }, [assigned, appliedSearch, cursor, custody, status]);

  const overviewQuery = useQuery({
    queryKey: ["admin-recovery-overview"],
    queryFn: () =>
      apiRequest<{
        statuses: { OPEN: number; RESOLVED: number };
        openCustodyKnown: number;
        openPrePickup: number;
        openAwaitingAdmin: number;
        oldestOpenAgeMs: number | null;
      }>("/admin/delivery-recoveries/overview")
  });

  const listQuery = useQuery({
    queryKey: ["admin-recoveries", listPath],
    queryFn: () => apiRequest<{ recoveries: RecoveryListItem[]; nextCursor: string | null }>(listPath)
  });

  const detailQuery = useQuery({
    queryKey: ["admin-recovery", selectedId],
    queryFn: () => apiRequest<RecoveryDetail>(`/admin/delivery-recoveries/${selectedId}`),
    enabled: Boolean(selectedId)
  });

  const auditQuery = useQuery({
    queryKey: ["admin-recovery-audit", selectedId],
    queryFn: () => apiRequest<{ events: AuditEvent[] }>(`/admin/delivery-recoveries/${selectedId}/audit`),
    enabled: Boolean(selectedId)
  });

  function expectedUpdatedAt(): string | undefined {
    return detailQuery.data?.recovery.expectedUpdatedAt;
  }

  const writeMutation = useMutation({
    mutationFn: async (input: { path: string; body: Record<string, unknown> }) => {
      setActionError(null);
      setActionNotice(null);
      return apiRequest(input.path, { method: "POST", body: JSON.stringify(input.body) });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-recoveries"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-recovery"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-recovery-audit"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-recovery-overview"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-operations"] });
      const confirmed = selectedId
        ? await apiRequest<RecoveryDetail>(`/admin/delivery-recoveries/${selectedId}`).catch(() => null)
        : null;
      if (confirmed) {
        queryClient.setQueryData(["admin-recovery", selectedId], confirmed);
        setActionNotice("Server confirmed the update.");
      }
    },
    onError: (error: Error) => {
      setActionError(error.message);
      if (selectedId) void detailQuery.refetch();
    }
  });

  const recoveries = listQuery.data?.recoveries ?? [];
  const overview = overviewQuery.data;
  const detail = detailQuery.data;
  const postPickupOpen = detail?.recovery.status === "OPEN" && detail.recovery.custodyKnown;
  const canRelease = detail?.supportedActions.includes("release_before_pickup") === true;
  const canAck = detail?.supportedActions.includes("acknowledge_unassigned") === true;
  const auditActions = new Set((auditQuery.data?.events ?? []).map((event) => event.action));
  const canResolveRelease = auditActions.has("delivery.recovery_release_before_pickup");
  const canResolveAck = auditActions.has("delivery.recovery_acknowledge_unassigned");

  return (
    <section className="panel recovery-panel" data-testid="delivery-recovery-dashboard">
      <h2>Delivery recovery</h2>
      <p className="muted">
        Exception cases only. This does not charge, refund, transfer, or change historical payments.
      </p>

      {overview ? (
        <div className="recovery-overview" data-testid="delivery-recovery-overview">
          <article>
            <span>Open</span>
            <strong>{overview.statuses.OPEN}</strong>
          </article>
          <article>
            <span>Resolved</span>
            <strong>{overview.statuses.RESOLVED}</strong>
          </article>
          <article className={overview.openCustodyKnown > 0 ? "highlight-card" : ""}>
            <span>Open with known custody</span>
            <strong>{overview.openCustodyKnown}</strong>
          </article>
          <article>
            <span>Awaiting admin</span>
            <strong>{overview.openAwaitingAdmin}</strong>
          </article>
          <article>
            <span>Pre-pickup open</span>
            <strong>{overview.openPrePickup}</strong>
          </article>
          <article>
            <span>Oldest open</span>
            <strong>{overview.oldestOpenAgeMs == null ? "—" : ageLabel(overview.oldestOpenAgeMs)}</strong>
          </article>
        </div>
      ) : null}

      <form
        className="recovery-filters"
        onSubmit={(event) => {
          event.preventDefault();
          setCursor(null);
          setAppliedSearch(search.trim());
        }}
      >
        <label>
          Status
          <select value={status} onChange={(event) => { setStatus(event.target.value as typeof status); setCursor(null); }}>
            <option value="">All</option>
            <option value="OPEN">Open</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        </label>
        <label>
          Custody
          <select value={custody} onChange={(event) => { setCustody(event.target.value as typeof custody); setCursor(null); }}>
            <option value="">Any</option>
            <option value="false">Pre-pickup</option>
            <option value="true">Known custody</option>
          </select>
        </label>
        <label>
          Ownership
          <select value={assigned} onChange={(event) => { setAssigned(event.target.value as typeof assigned); setCursor(null); }}>
            <option value="">Any</option>
            <option value="unassigned">Awaiting admin</option>
            <option value="assigned">Claimed</option>
            <option value="mine">Mine</option>
          </select>
        </label>
        <label>
          Identifier
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Recovery, gig, or courier id"
            autoComplete="off"
          />
        </label>
        <button type="submit">Search</button>
      </form>

      {listQuery.error ? <p className="notice">{listQuery.error.message}</p> : null}
      {listQuery.isLoading ? <p className="muted">Loading recoveries…</p> : null}

      <div className="recovery-layout">
        <div className="recovery-table-wrap">
          <table className="data-table" data-testid="delivery-recovery-table">
            <thead>
              <tr>
                <th scope="col">Case</th>
                <th scope="col">Status</th>
                <th scope="col">Incident</th>
                <th scope="col">Current</th>
                <th scope="col">Age</th>
              </tr>
            </thead>
            <tbody>
              {recoveries.map((row) => (
                <tr
                  key={row.id}
                  className={selectedId === row.id ? "recovery-row-active" : undefined}
                >
                  <td>
                    <button
                      type="button"
                      className="linkish"
                      onClick={() => {
                        setSelectedId(row.id);
                        setNote("");
                        setActionError(null);
                        setActionNotice(null);
                      }}
                    >
                      {row.id.slice(0, 8)}
                    </button>
                    <div className="muted">{row.reason.replace(/_/g, " ")}</div>
                  </td>
                  <td>
                    {row.status}
                    {row.awaitingAdmin ? <div className="muted">Awaiting admin</div> : null}
                    {row.status === "OPEN" && row.custodyKnown ? (
                      <div className="recovery-urgent">Known custody</div>
                    ) : null}
                  </td>
                  <td>{statusWords(row.deliveryStatusSnapshot)}</td>
                  <td>{statusWords(row.currentDelivery.status)}</td>
                  <td>{ageLabel(row.caseAgeMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {recoveries.length === 0 && !listQuery.isLoading ? <p className="muted">No recovery cases match.</p> : null}
          <div className="recovery-pager">
            <button type="button" disabled={!cursor} onClick={() => setCursor(null)}>
              First page
            </button>
            <button
              type="button"
              disabled={!listQuery.data?.nextCursor}
              onClick={() => setCursor(listQuery.data?.nextCursor ?? null)}
            >
              Next page
            </button>
          </div>
        </div>

        <aside className="recovery-detail" data-testid="delivery-recovery-detail">
          {!selectedId ? <p className="muted">Select a case. Customer addresses, phones, PINs, and payments are not shown.</p> : null}
          {detailQuery.isLoading ? <p className="muted">Loading case…</p> : null}
          {detailQuery.error ? <p className="notice">{detailQuery.error.message}</p> : null}
          {detail ? (
            <>
              <h3>Case {detail.recovery.id.slice(0, 8)}</h3>
              <p className="muted">Gig {detail.recovery.gigId.slice(0, 8)} · Courier {detail.recovery.courierUserId.slice(0, 8)}</p>
              <section className="recovery-snapshot">
                <h4>Incident snapshot</h4>
                <p>Reason: {statusWords(detail.incident.reason)}</p>
                <p>Delivery then: {statusWords(detail.incident.deliveryStatusSnapshot)}</p>
                <p>Custody known then: {detail.incident.custodyKnown ? "Yes" : "No"}</p>
                <p>Opened: {new Date(detail.incident.openedAt).toLocaleString()}</p>
              </section>
              <section className="recovery-snapshot">
                <h4>Current delivery</h4>
                <p>Status now: {statusWords(detail.currentDelivery.status)}</p>
                <p>
                  Assignment:{" "}
                  {detail.currentDelivery.assignedToIncidentCourier
                    ? "Still with the incident courier"
                    : "No longer assigned to that courier"}
                </p>
              </section>
              {postPickupOpen ? (
                <p className="notice recovery-urgent-note">
                  After pickup the package may still be with the courier. Leave this recovery open. There is no safe automatic reassignment.
                </p>
              ) : null}
              {detail.recovery.internalNote ? <p>Internal note: {detail.recovery.internalNote}</p> : null}
              {detail.recovery.resolution ? <p>Resolution: {statusWords(detail.recovery.resolution)}</p> : null}

              <label>
                Internal note
                <textarea
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  maxLength={2000}
                  rows={3}
                />
              </label>
              {actionError ? <p className="notice">{actionError}</p> : null}
              {actionNotice ? <p className="muted">{actionNotice}</p> : null}
              <div className="actions recovery-actions">
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.recovery.status !== "OPEN"}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/delivery-recoveries/${detail.recovery.id}/claim`,
                      body: { expectedUpdatedAt: expectedUpdatedAt() }
                    })
                  }
                >
                  {writeMutation.isPending ? "Working…" : "Claim case"}
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || !note.trim() || detail.recovery.status !== "OPEN"}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/delivery-recoveries/${detail.recovery.id}/note`,
                      body: { reason: note.trim(), expectedUpdatedAt: expectedUpdatedAt() }
                    })
                  }
                >
                  Save note
                </button>
                {canRelease ? (
                  <button
                    type="button"
                    disabled={writeMutation.isPending}
                    onClick={() =>
                      writeMutation.mutate({
                        path: `/admin/delivery-recoveries/${detail.recovery.id}/actions/release_before_pickup`,
                        body: { expectedUpdatedAt: expectedUpdatedAt() }
                      })
                    }
                  >
                    Release before pickup
                  </button>
                ) : null}
                {canAck ? (
                  <button
                    type="button"
                    disabled={writeMutation.isPending}
                    onClick={() =>
                      writeMutation.mutate({
                        path: `/admin/delivery-recoveries/${detail.recovery.id}/actions/acknowledge_unassigned`,
                        body: { expectedUpdatedAt: expectedUpdatedAt() }
                      })
                    }
                  >
                    Acknowledge unassigned
                  </button>
                ) : null}
                {canResolveRelease && detail.recovery.status === "OPEN" ? (
                  <button
                    type="button"
                    disabled={writeMutation.isPending}
                    onClick={() =>
                      writeMutation.mutate({
                        path: `/admin/delivery-recoveries/${detail.recovery.id}/resolve`,
                        body: { resolution: "RELEASED_BEFORE_PICKUP", expectedUpdatedAt: expectedUpdatedAt() }
                      })
                    }
                  >
                    Resolve released
                  </button>
                ) : null}
                {canResolveAck && detail.recovery.status === "OPEN" ? (
                  <button
                    type="button"
                    disabled={writeMutation.isPending}
                    onClick={() =>
                      writeMutation.mutate({
                        path: `/admin/delivery-recoveries/${detail.recovery.id}/resolve`,
                        body: { resolution: "ACKNOWLEDGED_UNASSIGNED", expectedUpdatedAt: expectedUpdatedAt() }
                      })
                    }
                  >
                    Resolve acknowledged
                  </button>
                ) : null}
              </div>
              {!canRelease && !canAck && detail.recovery.status === "OPEN" ? (
                <p className="muted">No safe automatic action. Record findings and keep the case open.</p>
              ) : null}

              <h4>Audit</h4>
              <ul className="recovery-audit" data-testid="delivery-recovery-audit">
                {(auditQuery.data?.events ?? []).map((event) => (
                  <li key={event.id}>
                    {event.action} · {new Date(event.createdAt).toLocaleString()}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </aside>
      </div>
    </section>
  );
}
