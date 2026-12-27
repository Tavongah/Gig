import { useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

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

function Pager({
  cursor,
  nextCursor,
  onFirst,
  onNext
}: {
  cursor: string | null;
  nextCursor: string | null | undefined;
  onFirst: () => void;
  onNext: () => void;
}) {
  return (
    <div className="recovery-pager">
      <button type="button" disabled={!cursor} onClick={onFirst}>
        First page
      </button>
      <button type="button" disabled={!nextCursor} onClick={onNext}>
        Next page
      </button>
    </div>
  );
}

type HelperRow = {
  id: string;
  userId: string;
  status: string;
  expectedUpdatedAt: string;
  reviewedAt?: string | null;
  reviewedById?: string | null;
  user: { fullName: string };
  transports: Array<{ id: string; method: string; status: string }>;
  identity?: {
    legalName: string | null;
    dateOfBirth: string | null;
    age: number | null;
    ageEligible: boolean;
    idDocumentType: string | null;
    idIssuingCountry: string | null;
    residenceCountry: string | null;
    idExpiresOn: string | null;
    idExpired: boolean;
    identityVerifiedAt: string | null;
    internationalEligibleAt: string | null;
    documentsComplete?: boolean;
    documents: Array<{ id: string; kind: string; reviewStatus: string; contentType: string; byteSize: number }>;
  };
};

type HelperAccount = {
  roles: string[];
  defaultRole: string;
  accountStatus: string;
  courierApprovalStatus: string | null;
};

export function BigieHelperApplicationsPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("PENDING");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const listPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "20");
    if (status) params.set("status", status);
    if (appliedSearch) params.set("q", appliedSearch);
    if (cursor) params.set("cursor", cursor);
    return `/admin/bigie/helpers?${params.toString()}`;
  }, [appliedSearch, cursor, status]);

  const overviewQuery = useQuery({
    queryKey: ["admin-bigie-helper-overview"],
    queryFn: () =>
      apiRequest<{ draft?: number; pending: number; approved: number; rejected: number; suspended: number; prospective?: number }>(
        "/admin/bigie/helpers/overview"
      )
  });

  const listQuery = useQuery({
    queryKey: ["admin-bigie-helpers", listPath],
    queryFn: () => apiRequest<{ helpers: HelperRow[]; nextCursor: string | null }>(listPath)
  });

  const detailQuery = useQuery({
    queryKey: ["admin-bigie-helper", selectedId],
    queryFn: () =>
      apiRequest<{ profile: HelperRow; account: HelperAccount }>(`/admin/bigie/helpers/${selectedId}`),
    enabled: Boolean(selectedId)
  });

  const auditQuery = useQuery({
    queryKey: ["admin-bigie-helper-audit", selectedId],
    queryFn: () =>
      apiRequest<{ events: Array<{ id: string; action: string; createdAt: string }> }>(
        `/admin/bigie/helpers/${selectedId}/audit`
      ),
    enabled: Boolean(selectedId)
  });

  const writeMutation = useMutation({
    mutationFn: async (input: { path: string; body: Record<string, unknown> }) => {
      setActionError(null);
      setActionNotice(null);
      return apiRequest(input.path, { method: "POST", body: JSON.stringify(input.body) });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-helpers"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-helper"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-helper-overview"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-operations"] });
      setActionNotice("Server confirmed the update.");
    },
    onError: (error: Error) => setActionError(error.message)
  });

  const helpers = listQuery.data?.helpers ?? [];
  const overview = overviewQuery.data;
  const detail = detailQuery.data;
  const grantedWorker = detail?.account.roles.includes("WORKER") === true;
  const grantedAdmin = detail?.account.roles.includes("ADMIN") === true;

  return (
    <section className="panel recovery-panel" data-testid="bigie-helper-dashboard">
      <h2>Identity Verification</h2>
      <p className="muted">
        Manual review only. Uploading documents does not approve anyone. Approval does not grant WORKER, ADMIN,
        courier, seller, or affiliate access, and does not change account credentials.
      </p>
      {overview ? (
        <div className="recovery-overview" data-testid="bigie-helper-overview">
          <article>
            <span>Prospective</span>
            <strong>{overview.prospective ?? overview.draft ?? 0}</strong>
          </article>
          <article>
            <span>Pending</span>
            <strong>{overview.pending}</strong>
          </article>
          <article>
            <span>Approved</span>
            <strong>{overview.approved}</strong>
          </article>
          <article>
            <span>Rejected</span>
            <strong>{overview.rejected}</strong>
          </article>
          <article>
            <span>Suspended</span>
            <strong>{overview.suspended}</strong>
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
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setCursor(null);
            }}
          >
            <option value="">All</option>
            <option value="DRAFT">Draft</option>
            <option value="PENDING">Pending review</option>
            <option value="CORRECTIONS_REQUIRED">Corrections required</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="SUSPENDED">Suspended</option>
          </select>
        </label>
        <label>
          Identifier
          <input value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off" />
        </label>
        <button type="submit">Search</button>
      </form>
      {listQuery.error ? <p className="notice">{listQuery.error.message}</p> : null}
      <div className="recovery-layout">
        <div className="recovery-table-wrap">
          <table className="data-table" data-testid="bigie-helper-table">
            <thead>
              <tr>
                <th scope="col">Applicant</th>
                <th scope="col">Status</th>
                <th scope="col">Methods</th>
              </tr>
            </thead>
            <tbody>
              {helpers.map((row) => (
                <tr key={row.id} className={selectedId === row.id ? "recovery-row-active" : undefined}>
                  <td>
                    <button
                      type="button"
                      className="linkish"
                      onClick={() => {
                        setSelectedId(row.id);
                        setReason("");
                        setActionError(null);
                        setActionNotice(null);
                      }}
                    >
                      {row.user.fullName}
                    </button>
                    <div className="muted">{row.id.slice(0, 8)}</div>
                  </td>
                  <td>
                    {statusWords(row.status)}
                    {row.status === "PENDING" && row.identity?.documentsComplete !== true ? " · documents required" : ""}
                  </td>
                  <td>{row.transports.map((item) => item.method).join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {helpers.length === 0 && !listQuery.isLoading ? <p className="muted">No helper applications match.</p> : null}
          <Pager
            cursor={cursor}
            nextCursor={listQuery.data?.nextCursor}
            onFirst={() => setCursor(null)}
            onNext={() => setCursor(listQuery.data?.nextCursor ?? null)}
          />
        </div>
        <aside className="recovery-detail" data-testid="bigie-helper-detail">
          {!selectedId ? <p className="muted">Select an application. Emails, phones, and documents are not shown.</p> : null}
          {detailQuery.error ? <p className="notice">{detailQuery.error.message}</p> : null}
          {detail ? (
            <>
              <h3>{detail.profile.user.fullName}</h3>
              <p data-testid="bigie-helper-status">Status: {statusWords(detail.profile.status)}</p>
              <p data-testid="bigie-helper-roles">Roles: {detail.account.roles.join(", ")}</p>
              <p>Default role: {detail.account.defaultRole}</p>
              <p>Account: {statusWords(detail.account.accountStatus)}</p>
              <p data-testid="bigie-helper-courier">
                Courier approval: {detail.account.courierApprovalStatus ?? "none"}
              </p>
              {grantedWorker || grantedAdmin ? (
                <p className="notice">This account already had {grantedAdmin ? "ADMIN" : "WORKER"} from another path.</p>
              ) : (
                <p className="muted">Helper review does not grant WORKER, ADMIN, or courier.</p>
              )}
              {detail.profile.identity ? (
                <div>
                  <h4>Identity</h4>
                  <p>Legal name: {detail.profile.identity.legalName ?? "Missing"}</p>
                  <p>Date of birth: {detail.profile.identity.dateOfBirth ?? "Missing"}</p>
                  <p>Age: {detail.profile.identity.age ?? "Missing"} {detail.profile.identity.ageEligible ? "(18 or older)" : "(not eligible)"}</p>
                  <p>Residence: {detail.profile.identity.residenceCountry ?? "Missing"}</p>
                  <p>Document: {detail.profile.identity.idDocumentType ?? "Missing"} · {detail.profile.identity.idIssuingCountry ?? "Missing country"}</p>
                  <p>Expires: {detail.profile.identity.idExpiresOn ?? "Missing"} {detail.profile.identity.idExpired ? "(expired)" : ""}</p>
                  <p>Verified: {detail.profile.identity.identityVerifiedAt ? new Date(detail.profile.identity.identityVerifiedAt).toLocaleString() : "Not verified"}</p>
                  <p>International: {detail.profile.identity.internationalEligibleAt ? new Date(detail.profile.identity.internationalEligibleAt).toLocaleString() : "Not approved"}</p>
                  <p>Documents: {detail.profile.identity.documentsComplete ? "Received" : "Waiting for upload"}</p>
                  <p>Reviewed: {detail.profile.reviewedAt ? new Date(detail.profile.reviewedAt).toLocaleString() : "Not reviewed"}</p>
                  <ul>
                    {detail.profile.identity.documents.map((document) => (
                      <li key={document.id}>
                        <button
                          type="button"
                          className="linkish"
                          onClick={() => {
                            const token = localStorage.getItem("gigflow_admin_token");
                            const base = import.meta.env.VITE_API_URL ?? "http://localhost:4000/v1";
                            void fetch(`${base}/admin/bigie/helpers/${detail.profile.id}/identity-documents/${document.id}/content`, {
                              headers: token ? { Authorization: `Bearer ${token}` } : {}
                            }).then(async (response) => {
                              if (!response.ok) {
                                setActionError("The document could not be opened.");
                                return;
                              }
                              const blob = await response.blob();
                              const url = URL.createObjectURL(blob);
                              window.open(url, "_blank", "noopener");
                              window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
                            });
                          }}
                        >
                          {document.kind} · {document.reviewStatus}
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              <ul>
                {detail.profile.transports.map((item) => (
                  <li key={item.id}>
                    {item.method}: {statusWords(item.status)}
                  </li>
                ))}
              </ul>
              <label>
                Reason
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} />
              </label>
              {actionError ? <p className="notice">{actionError}</p> : null}
              {actionNotice ? <p className="muted">{actionNotice}</p> : null}
              <div className="actions recovery-actions">
                <button
                  type="button"
                  data-testid="bigie-helper-approve"
                  disabled={writeMutation.isPending || detail.profile.status !== "PENDING" || detail.profile.identity?.documentsComplete !== true}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/helpers/${detail.profile.id}/approve`,
                      body: { expectedUpdatedAt: detail.profile.expectedUpdatedAt }
                    })
                  }
                >
                  Approve local delivery
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.profile.status !== "APPROVED" || Boolean(detail.profile.identity?.internationalEligibleAt)}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/helpers/${detail.profile.id}/international`,
                      body: { expectedUpdatedAt: detail.profile.expectedUpdatedAt }
                    })
                  }
                >
                  Approve international traveler
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.profile.status !== "PENDING" || !reason.trim()}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/helpers/${detail.profile.id}/corrections`,
                      body: { reason: reason.trim(), expectedUpdatedAt: detail.profile.expectedUpdatedAt }
                    })
                  }
                >
                  Request corrections
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.profile.status !== "PENDING" || !reason.trim()}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/helpers/${detail.profile.id}/reject`,
                      body: { reason: reason.trim(), expectedUpdatedAt: detail.profile.expectedUpdatedAt }
                    })
                  }
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.profile.status !== "APPROVED" || !reason.trim()}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/helpers/${detail.profile.id}/suspend`,
                      body: { reason: reason.trim(), expectedUpdatedAt: detail.profile.expectedUpdatedAt }
                    })
                  }
                >
                  Suspend helper
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || (detail.profile.status !== "APPROVED" && detail.profile.status !== "SUSPENDED") || !reason.trim()}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/helpers/${detail.profile.id}/revoke`,
                      body: { reason: reason.trim(), expectedUpdatedAt: detail.profile.expectedUpdatedAt }
                    })
                  }
                >
                  Revoke verification
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.profile.status !== "SUSPENDED"}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/helpers/${detail.profile.id}/restore`,
                      body: { expectedUpdatedAt: detail.profile.expectedUpdatedAt }
                    })
                  }
                >
                  Restore helper
                </button>
              </div>
              <h4>Audit</h4>
              <ul className="recovery-audit">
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

type TransportRow = {
  id: string;
  userId: string;
  method: string;
  status: string;
  expectedUpdatedAt: string;
  user: { fullName: string };
  helperProfile: { status: string };
  licenceStatus: string;
  registrationStatus: string;
  insuranceStatus: string;
  suitabilityStatus: string;
  documentChecksNote?: string;
  documentCheckClaim?: string;
  vehicles?: Array<{
    id: string;
    method: string;
    plateLast4: string | null;
    status: string;
    expectedUpdatedAt: string;
    makeModelNote: string | null;
  }>;
  documents?: Array<{
    id: string;
    kind: string;
    reviewStatus: string;
    vehicleId: string | null;
    contentType: string;
    byteSize: number;
  }>;
};

export function BigieTransportReviewsPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("PENDING");
  const [method, setMethod] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const listPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "20");
    if (status) params.set("status", status);
    if (method) params.set("method", method);
    if (appliedSearch) params.set("q", appliedSearch);
    if (cursor) params.set("cursor", cursor);
    return `/admin/bigie/transport?${params.toString()}`;
  }, [appliedSearch, cursor, method, status]);

  const overviewQuery = useQuery({
    queryKey: ["admin-bigie-transport-overview"],
    queryFn: () =>
      apiRequest<{ pending: number; approved: number; rejected: number; suspended: number }>(
        "/admin/bigie/transport/overview"
      )
  });

  const listQuery = useQuery({
    queryKey: ["admin-bigie-transport", listPath],
    queryFn: () => apiRequest<{ profiles: TransportRow[]; nextCursor: string | null }>(listPath)
  });

  const detailQuery = useQuery({
    queryKey: ["admin-bigie-transport-detail", selectedId],
    queryFn: () => apiRequest<{ profile: TransportRow }>(`/admin/bigie/transport/${selectedId}`),
    enabled: Boolean(selectedId)
  });

  const auditQuery = useQuery({
    queryKey: ["admin-bigie-transport-audit", selectedId],
    queryFn: () =>
      apiRequest<{ events: Array<{ id: string; action: string; createdAt: string }> }>(
        `/admin/bigie/transport/${selectedId}/audit`
      ),
    enabled: Boolean(selectedId)
  });

  const writeMutation = useMutation({
    mutationFn: async (input: { path: string; body: Record<string, unknown> }) => {
      setActionError(null);
      setActionNotice(null);
      return apiRequest(input.path, { method: "POST", body: JSON.stringify(input.body) });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-transport"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-transport-detail"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-transport-overview"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-operations"] });
      setActionNotice("Server confirmed the update.");
    },
    onError: (error: Error) => setActionError(error.message)
  });

  const profiles = listQuery.data?.profiles ?? [];
  const overview = overviewQuery.data;
  const detail = detailQuery.data?.profile;

  return (
    <section className="panel recovery-panel" data-testid="bigie-transport-dashboard">
      <h2>Bigie transport reviews</h2>
      <p className="muted">
        Each method is independent. Approving or suspending Walker does not change Motorbike, Car, Tricycle, or
        Bakkie. Method approval is recorded, not legally verified. Approving one car method does not approve every
        car. This is not passenger ride-hailing and does not grant WORKER, ADMIN, or DUTS courier approval.
      </p>
      {overview ? (
        <div className="recovery-overview">
          <article>
            <span>Pending</span>
            <strong>{overview.pending}</strong>
          </article>
          <article>
            <span>Approved</span>
            <strong>{overview.approved}</strong>
          </article>
          <article>
            <span>Rejected</span>
            <strong>{overview.rejected}</strong>
          </article>
          <article>
            <span>Suspended</span>
            <strong>{overview.suspended}</strong>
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
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setCursor(null);
            }}
          >
            <option value="">All</option>
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="SUSPENDED">Suspended</option>
          </select>
        </label>
        <label>
          Method
          <select
            value={method}
            onChange={(event) => {
              setMethod(event.target.value);
              setCursor(null);
            }}
          >
            <option value="">Any</option>
            <option value="WALKER">Walker</option>
            <option value="MOTORBIKE">Motorbike</option>
            <option value="CAR">Car</option>
            <option value="TRICYCLE">Tricycle</option>
            <option value="BAKKIE">Bakkie</option>
            <option value="BICYCLE">Bicycle</option>
            <option value="BUS">Bus or kombi</option>
            <option value="VAN">Van</option>
            <option value="TRUCK">Truck</option>
          </select>
        </label>
        <label>
          Identifier
          <input value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off" />
        </label>
        <button type="submit">Search</button>
      </form>
      {listQuery.error ? <p className="notice">{listQuery.error.message}</p> : null}
      <div className="recovery-layout">
        <div className="recovery-table-wrap">
          <table className="data-table" data-testid="bigie-transport-table">
            <thead>
              <tr>
                <th scope="col">Provider</th>
                <th scope="col">Method</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {profiles.map((row) => (
                <tr key={row.id} className={selectedId === row.id ? "recovery-row-active" : undefined}>
                  <td>
                    <button
                      type="button"
                      className="linkish"
                      data-testid={`bigie-transport-row-${row.method}`}
                      onClick={() => {
                        setSelectedId(row.id);
                        setReason("");
                        setActionError(null);
                        setActionNotice(null);
                      }}
                    >
                      {row.user.fullName}
                    </button>
                  </td>
                  <td>{row.method}</td>
                  <td>{statusWords(row.status)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {profiles.length === 0 && !listQuery.isLoading ? <p className="muted">No transport applications match.</p> : null}
          <Pager
            cursor={cursor}
            nextCursor={listQuery.data?.nextCursor}
            onFirst={() => setCursor(null)}
            onNext={() => setCursor(listQuery.data?.nextCursor ?? null)}
          />
        </div>
        <aside className="recovery-detail" data-testid="bigie-transport-detail">
          {!selectedId ? <p className="muted">Select a method. Document images and secrets are not shown.</p> : null}
          {detailQuery.error ? <p className="notice">{detailQuery.error.message}</p> : null}
          {detail ? (
            <>
              <h3>
                {detail.user.fullName} · {detail.method}
              </h3>
              <p data-testid="bigie-transport-status">Status: {statusWords(detail.status)}</p>
              <p>Helper status: {statusWords(detail.helperProfile.status)}</p>
              <p className="muted" data-testid="bigie-transport-doc-claim">
                Recorded DUTS checks, not verified: licence {statusWords(detail.licenceStatus)}, registration{" "}
                {statusWords(detail.registrationStatus)}, insurance {statusWords(detail.insuranceStatus)},
                suitability {statusWords(detail.suitabilityStatus)}. Approving this method is not document verification and does not approve every vehicle.
              </p>
              {detail.documentChecksNote ? <p className="muted">{detail.documentChecksNote}</p> : null}
              <h4>Vehicles</h4>
              <ul data-testid="bigie-transport-vehicles">
                {(detail.vehicles ?? []).map((vehicle) => (
                  <li key={vehicle.id}>
                    {vehicle.method} last4 {vehicle.plateLast4 ?? "—"} · {statusWords(vehicle.status)}
                    <div className="actions recovery-actions">
                      <button
                        type="button"
                        data-testid="bigie-vehicle-approve"
                        disabled={writeMutation.isPending || vehicle.status !== "PENDING"}
                        onClick={() =>
                          writeMutation.mutate({
                            path: `/admin/bigie/vehicles/${vehicle.id}/approve`,
                            body: { expectedUpdatedAt: vehicle.expectedUpdatedAt }
                          })
                        }
                      >
                        Approve vehicle
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {detail.method === "WALKER" ? (
                <p className="muted">Walker does not use motor vehicle records.</p>
              ) : null}
              <h4>Documents</h4>
              <ul data-testid="bigie-transport-documents">
                {(detail.documents ?? []).map((doc) => (
                  <li key={doc.id}>
                    {statusWords(doc.kind)} · {statusWords(doc.reviewStatus)} · {doc.contentType}
                    <div className="actions recovery-actions">
                      <button
                        type="button"
                        data-testid="bigie-document-verify"
                        disabled={writeMutation.isPending || doc.reviewStatus !== "SUBMITTED"}
                        onClick={() =>
                          writeMutation.mutate({
                            path: `/admin/bigie/documents/${doc.id}/verify`,
                            body: {}
                          })
                        }
                      >
                        Record DUTS document check
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              <p className="muted">
                Viewing a document is audited. File contents are not shown in this list and are not legally
                verified.
              </p>
              <label>
                Reason
                <textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} rows={3} />
              </label>
              {actionError ? <p className="notice">{actionError}</p> : null}
              {actionNotice ? <p className="muted">{actionNotice}</p> : null}
              <div className="actions recovery-actions">
                <button
                  type="button"
                  data-testid="bigie-transport-approve"
                  disabled={writeMutation.isPending || detail.status !== "PENDING"}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/transport/${detail.id}/approve`,
                      body: { expectedUpdatedAt: detail.expectedUpdatedAt }
                    })
                  }
                >
                  Approve method
                </button>
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.status !== "PENDING" || !reason.trim()}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/transport/${detail.id}/reject`,
                      body: { reason: reason.trim(), expectedUpdatedAt: detail.expectedUpdatedAt }
                    })
                  }
                >
                  Reject method
                </button>
                <button
                  type="button"
                  data-testid="bigie-transport-suspend"
                  disabled={writeMutation.isPending || detail.status !== "APPROVED" || !reason.trim()}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/transport/${detail.id}/suspend`,
                      body: { reason: reason.trim(), expectedUpdatedAt: detail.expectedUpdatedAt }
                    })
                  }
                >
                  Suspend this method
                </button>
              </div>
              <h4>Audit</h4>
              <ul className="recovery-audit">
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

type SupportRow = {
  id: string;
  taskId: string;
  reason: string;
  status: string;
  taskStatus: string | null;
  assignedAdminId: string | null;
  awaitingAdmin: boolean;
  openedByParticipant?: boolean;
  participantNote?: string | null;
  participantReports?: Array<{ id: string; reporterRole: string; createdAt: string; note: string }>;
  caseAgeMs: number;
  expectedUpdatedAt?: string;
  internalNote?: string | null;
  resolutionNote?: string | null;
  incident?: { reason: string; openedAt: string };
  currentTask?: {
    id: string;
    status: string | null;
    acceptedTransportMethod: string | null;
    confirmedPriceCents: number | null;
    expectedUpdatedAt?: string | null;
  };
};

export function BigieSupportPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState("OPEN");
  const [reason, setReason] = useState("");
  const [assigned, setAssigned] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [resolution, setResolution] = useState("");
  const [cancelReason, setCancelReason] = useState("");
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);

  const listPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "20");
    if (status) params.set("status", status);
    if (reason) params.set("reason", reason);
    if (assigned) params.set("assigned", assigned);
    if (appliedSearch) params.set("q", appliedSearch);
    if (cursor) params.set("cursor", cursor);
    return `/admin/bigie/support-reviews?${params.toString()}`;
  }, [appliedSearch, assigned, cursor, reason, status]);

  const overviewQuery = useQuery({
    queryKey: ["admin-bigie-support-overview"],
    queryFn: () =>
      apiRequest<{
        open: number;
        resolved: number;
        completionDisagreement: number;
        cancelAfterStart: number;
        providerSuspended: number;
        transportSuspended: number;
        unassigned: number;
      }>("/admin/bigie/support-reviews/overview")
  });

  const listQuery = useQuery({
    queryKey: ["admin-bigie-support", listPath],
    queryFn: () => apiRequest<{ reviews: SupportRow[]; nextCursor: string | null }>(listPath)
  });

  const detailQuery = useQuery({
    queryKey: ["admin-bigie-support-detail", selectedId],
    queryFn: () => apiRequest<{ review: SupportRow }>(`/admin/bigie/support-reviews/${selectedId}`),
    enabled: Boolean(selectedId)
  });

  const auditQuery = useQuery({
    queryKey: ["admin-bigie-support-audit", selectedId],
    queryFn: () =>
      apiRequest<{ events: Array<{ id: string; action: string; createdAt: string }> }>(
        `/admin/bigie/support-reviews/${selectedId}/audit`
      ),
    enabled: Boolean(selectedId)
  });

  function stamp(): string | undefined {
    return detailQuery.data?.review.expectedUpdatedAt;
  }

  const writeMutation = useMutation({
    mutationFn: async (input: { path: string; method?: string; body: Record<string, unknown> }) => {
      setActionError(null);
      setActionNotice(null);
      return apiRequest(input.path, {
        method: input.method ?? "POST",
        body: JSON.stringify(input.body)
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-support"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-support-detail"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-bigie-support-overview"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-operations"] });
      setActionNotice("Server confirmed the update.");
    },
    onError: (error: Error) => setActionError(error.message)
  });

  const reviews = listQuery.data?.reviews ?? [];
  const overview = overviewQuery.data;
  const detail = detailQuery.data?.review;
  const urgent =
    detail?.reason === "PROVIDER_SUSPENDED" ||
    detail?.reason === "TRANSPORT_SUSPENDED" ||
    detail?.reason === "COMPLETION_DISAGREEMENT";

  return (
    <section className="panel recovery-panel" data-testid="bigie-support-dashboard">
      <h2>Bigie support</h2>
      <p className="muted">
        Resolving a review does not complete the task, invent customer confirmation, reassign custody, or refund
        a direct payment. Starting a task is not collection. Support resolve is not handover or return.
      </p>
      {overview ? (
        <div className="recovery-overview" data-testid="bigie-support-overview">
          <article>
            <span>Open</span>
            <strong>{overview.open}</strong>
          </article>
          <article>
            <span>Resolved</span>
            <strong>{overview.resolved}</strong>
          </article>
          <article className={overview.completionDisagreement > 0 ? "highlight-card" : undefined}>
            <span>Completion disagreements</span>
            <strong>{overview.completionDisagreement}</strong>
          </article>
          <article className={overview.cancelAfterStart > 0 ? "highlight-card" : undefined}>
            <span>Cancel after start</span>
            <strong>{overview.cancelAfterStart}</strong>
          </article>
          <article className={overview.providerSuspended > 0 ? "highlight-card" : undefined}>
            <span>Suspended providers</span>
            <strong>{overview.providerSuspended}</strong>
          </article>
          <article className={overview.transportSuspended > 0 ? "highlight-card" : undefined}>
            <span>Suspended transport</span>
            <strong>{overview.transportSuspended}</strong>
          </article>
          <article>
            <span>Unassigned</span>
            <strong>{overview.unassigned}</strong>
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
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setCursor(null);
            }}
          >
            <option value="">All</option>
            <option value="OPEN">Open</option>
            <option value="RESOLVED">Resolved</option>
          </select>
        </label>
        <label>
          Reason
          <select
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              setCursor(null);
            }}
          >
            <option value="">Any</option>
            <option value="COMPLETION_DISAGREEMENT">Completion disagreement</option>
            <option value="CANCEL_AFTER_START">Cancel after start</option>
            <option value="ACCEPTED_NOT_STARTED">Accepted not started</option>
            <option value="IN_PROGRESS_OVERDUE">In progress overdue</option>
            <option value="PROVIDER_SUSPENDED">Provider suspended</option>
            <option value="TRANSPORT_SUSPENDED">Transport suspended</option>
            <option value="PROVIDER_CUSTOMER_UNAVAILABLE">Provider: customer unavailable</option>
            <option value="PROVIDER_INCORRECT_PICKUP">Provider: incorrect pickup</option>
            <option value="PROVIDER_GOODS_DIFFER">Provider: goods differ</option>
            <option value="PROVIDER_UNSAFE">Provider: unsafe</option>
            <option value="PROVIDER_ACCESS">Provider: access</option>
            <option value="PROVIDER_MISSING_DAMAGED">Provider: missing or damaged</option>
            <option value="PROVIDER_UNABLE_TO_COMPLETE">Provider: unable to complete</option>
            <option value="PROVIDER_CUSTODY_UNCERTAINTY">Provider: custody uncertainty</option>
            <option value="PROVIDER_OTHER">Provider: other</option>
          </select>
        </label>
        <label>
          Ownership
          <select
            value={assigned}
            onChange={(event) => {
              setAssigned(event.target.value);
              setCursor(null);
            }}
          >
            <option value="">Any</option>
            <option value="unassigned">Unassigned</option>
            <option value="assigned">Assigned</option>
            <option value="mine">Mine</option>
          </select>
        </label>
        <label>
          Identifier
          <input value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off" />
        </label>
        <button type="submit">Search</button>
      </form>
      {listQuery.error ? <p className="notice">{listQuery.error.message}</p> : null}
      <div className="recovery-layout">
        <div className="recovery-table-wrap">
          <table className="data-table" data-testid="bigie-support-table">
            <thead>
              <tr>
                <th scope="col">Review</th>
                <th scope="col">Reason</th>
                <th scope="col">Task now</th>
                <th scope="col">Age</th>
              </tr>
            </thead>
            <tbody>
              {reviews.map((row) => (
                <tr key={row.id} className={selectedId === row.id ? "recovery-row-active" : undefined}>
                  <td>
                    <button
                      type="button"
                      className="linkish"
                      data-testid={`bigie-support-row-${row.reason}`}
                      onClick={() => {
                        setSelectedId(row.id);
                        setNote("");
                        setResolution("");
                        setCancelReason("");
                        setCancelConfirm(false);
                        setActionError(null);
                        setActionNotice(null);
                      }}
                    >
                      {row.id.slice(0, 8)}
                    </button>
                    {row.awaitingAdmin ? <div className="muted">Unassigned</div> : null}
                    {row.openedByParticipant ? (
                      <div className="muted" data-testid="bigie-support-participant">
                        Participant request
                      </div>
                    ) : null}
                  </td>
                  <td>
                    {statusWords(row.reason)}
                    {row.reason === "PROVIDER_SUSPENDED" || row.reason === "TRANSPORT_SUSPENDED" ? (
                      <div className="recovery-urgent">{statusWords(row.reason)}</div>
                    ) : null}
                  </td>
                  <td>{row.taskStatus ? statusWords(row.taskStatus) : "—"}</td>
                  <td>{ageLabel(row.caseAgeMs)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {reviews.length === 0 && !listQuery.isLoading ? <p className="muted">No support reviews match.</p> : null}
          <Pager
            cursor={cursor}
            nextCursor={listQuery.data?.nextCursor}
            onFirst={() => setCursor(null)}
            onNext={() => setCursor(listQuery.data?.nextCursor ?? null)}
          />
        </div>
        <aside className="recovery-detail" data-testid="bigie-support-detail">
          {!selectedId ? (
            <p className="muted">Select a review. Streets, phones, and private drafts are not shown in this list.</p>
          ) : null}
          {detailQuery.error ? <p className="notice">{detailQuery.error.message}</p> : null}
          {detail ? (
            <>
              <h3>Review {detail.id.slice(0, 8)}</h3>
              <section className="recovery-snapshot">
                <h4>Incident snapshot</h4>
                <p>Reason: {statusWords(detail.incident?.reason ?? detail.reason)}</p>
                <p>Opened: {detail.incident ? new Date(detail.incident.openedAt).toLocaleString() : "—"}</p>
                <p className="muted">No persisted task-status snapshot exists on this model. The reason and opened time are the incident record.</p>
              </section>
              <section className="recovery-snapshot">
                <h4>Current task</h4>
                <p>Status now: {detail.currentTask?.status ? statusWords(detail.currentTask.status) : "—"}</p>
                <p>Method: {detail.currentTask?.acceptedTransportMethod ?? "—"}</p>
                <p>
                  Agreed amount:{" "}
                  {detail.currentTask?.confirmedPriceCents != null
                    ? `$${(detail.currentTask.confirmedPriceCents / 100).toFixed(2)} display only`
                    : "—"}
                </p>
              </section>
              {urgent ? (
                <p className="notice recovery-urgent-note">
                  Keep the task state as stored. Admin resolution does not complete, refund, or reassign custody.
                </p>
              ) : null}
              {detail.openedByParticipant ? <p data-testid="bigie-support-participant">Participant request</p> : null}
              {detail.participantNote ? (
                <p data-testid="bigie-support-participant-note">Participant explanation: {detail.participantNote}</p>
              ) : null}
              <ul data-testid="bigie-support-participant-reports">
                {(detail.participantReports ?? []).map((row) => (
                  <li key={row.id}>
                    {statusWords(row.reporterRole)} report · {row.note}
                  </li>
                ))}
              </ul>
              {detail.internalNote ? (
                <p data-testid="bigie-support-internal-note">Internal note: {detail.internalNote}</p>
              ) : null}
              {detail.resolutionNote ? <p>Resolution: {detail.resolutionNote}</p> : null}
              <p className="muted">Internal notes stay off customer and provider screens.</p>
              <label>
                Internal note
                <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} rows={3} />
              </label>
              {actionError ? <p className="notice">{actionError}</p> : null}
              {actionNotice ? <p className="muted">{actionNotice}</p> : null}
              <div className="actions recovery-actions">
                <button
                  type="button"
                  disabled={writeMutation.isPending || detail.status !== "OPEN"}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/support-reviews/${detail.id}`,
                      method: "PATCH",
                      body: { assignToSelf: true, expectedUpdatedAt: stamp() }
                    })
                  }
                >
                  Claim case
                </button>
                <button
                  type="button"
                  data-testid="bigie-support-save-note"
                  disabled={writeMutation.isPending || !note.trim() || detail.status !== "OPEN"}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/support-reviews/${detail.id}`,
                      method: "PATCH",
                      body: { internalNote: note.trim(), expectedUpdatedAt: stamp() }
                    })
                  }
                >
                  Save note
                </button>
              </div>
              <label>
                Resolution note
                <textarea
                  value={resolution}
                  onChange={(event) => setResolution(event.target.value)}
                  maxLength={2000}
                  rows={3}
                />
              </label>
              <div className="actions recovery-actions">
                <button
                  type="button"
                  data-testid="bigie-support-resolve"
                  disabled={writeMutation.isPending || !resolution.trim() || detail.status !== "OPEN"}
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/support-reviews/${detail.id}/resolve`,
                      body: { resolutionNote: resolution.trim(), expectedUpdatedAt: stamp() }
                    })
                  }
                >
                  Resolve review
                </button>
              </div>
              <p className="muted">
                Force-cancel is exceptional. It does not refund or settle a direct payment. Customer cancel-after-start
                and expanded dispute settlement belong to a later stage.
              </p>
              <label>
                Force-cancel reason
                <textarea
                  value={cancelReason}
                  onChange={(event) => setCancelReason(event.target.value)}
                  maxLength={500}
                  rows={2}
                />
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={cancelConfirm}
                  onChange={(event) => setCancelConfirm(event.target.checked)}
                />{" "}
                I understand this does not refund or settle a direct payment.
              </label>
              <div className="actions recovery-actions">
                <button
                  type="button"
                  data-testid="bigie-support-force-cancel"
                  disabled={
                    writeMutation.isPending || !cancelReason.trim() || !cancelConfirm || !detail.taskId
                  }
                  onClick={() =>
                    writeMutation.mutate({
                      path: `/admin/bigie/tasks/${detail.taskId}/force-cancel`,
                      body: {
                        reason: cancelReason.trim(),
                        expectedUpdatedAt: detail.currentTask?.expectedUpdatedAt ?? undefined
                      }
                    })
                  }
                >
                  Force-cancel task
                </button>
              </div>
              <h4>Audit</h4>
              <ul className="recovery-audit">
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

type TaskRow = {
  id: string;
  status: string;
  category: string | null;
  acceptedTransportMethod: string | null;
  confirmedPriceCents: number | null;
  offerCount: number;
  supportReviewCount: number;
  awaitingAvailability?: boolean;
  locationCountry?: string | null;
  destinationCountry?: string | null;
  locationCity?: string | null;
  destinationCity?: string | null;
};

export function BigieTaskMonitorPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const [status, setStatus] = useState("");
  const [search, setSearch] = useState("");
  const [appliedSearch, setAppliedSearch] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const listPath = useMemo(() => {
    const params = new URLSearchParams();
    params.set("limit", "20");
    if (status) params.set("status", status);
    if (appliedSearch) params.set("q", appliedSearch);
    if (cursor) params.set("cursor", cursor);
    return `/admin/bigie/tasks?${params.toString()}`;
  }, [appliedSearch, cursor, status]);

  const overviewQuery = useQuery({
    queryKey: ["admin-bigie-task-overview"],
    queryFn: () =>
      apiRequest<{
        live: number;
        statuses: Record<string, number>;
        demand?: {
          requests: number;
          local: number;
          international: number;
          awaitingAvailability: number;
          accepted: number;
          completed: number;
          prospectiveBigies: number;
          proposedFeeAverageCents: number;
          origins: Array<{ country: string | null; count: number }>;
          destinations: Array<{ country: string | null; count: number }>;
        };
      }>("/admin/bigie/tasks/overview")
  });

  const listQuery = useQuery({
    queryKey: ["admin-bigie-tasks", listPath],
    queryFn: () => apiRequest<{ tasks: TaskRow[]; nextCursor: string | null }>(listPath)
  });

  const detailQuery = useQuery({
    queryKey: ["admin-bigie-task", selectedId],
    queryFn: () =>
      apiRequest<{
        task: {
          id: string;
          status: string;
          publicDescription: string | null;
          acceptedTransportMethod: string | null;
          confirmedPriceCents: number | null;
          customerOfferCents: number | null;
          directPaymentNote: string;
          packageCustody?: string;
          packageCustodyNote?: string;
          handoverConfirmationMethod?: string;
          custodyEvents?: Array<{
            id: string;
            kind: string;
            status: string;
            confirmationMethod: string | null;
          }>;
        };
        offers: Array<{
          id: string;
          amountCents: number;
          status: string;
          kind: string | null;
          revision: number;
          transportMethod: string | null;
        }>;
        supportReviews: Array<{ id: string; reason: string; status: string }>;
        readOnly: boolean;
      }>(`/admin/bigie/tasks/${selectedId}`),
    enabled: Boolean(selectedId)
  });

  const auditQuery = useQuery({
    queryKey: ["admin-bigie-task-audit", selectedId],
    queryFn: () =>
      apiRequest<{ events: Array<{ id: string; action: string; createdAt: string }> }>(
        `/admin/bigie/tasks/${selectedId}/audit`
      ),
    enabled: Boolean(selectedId)
  });

  const tasks = listQuery.data?.tasks ?? [];
  const overview = overviewQuery.data;
  const detail = detailQuery.data;

  return (
    <section className="panel recovery-panel" data-testid="bigie-task-monitor">
      <h2>Bigie task monitor</h2>
      <p className="muted">
        Read-only. Private drafts do not dump conversation. Offers show persisted revision only. Package custody is
        unknown on existing tasks. Started is not collected. Finished is not handed over.
      </p>
      {overview ? (
        <div className="recovery-overview">
          <article>
            <span>Live</span>
            <strong>{overview.live}</strong>
          </article>
          {overview.demand ? (
            <>
              <article>
                <span>Requests</span>
                <strong>{overview.demand.requests}</strong>
              </article>
              <article>
                <span>Local</span>
                <strong>{overview.demand.local}</strong>
              </article>
              <article>
                <span>International</span>
                <strong>{overview.demand.international}</strong>
              </article>
              <article>
                <span>Awaiting availability</span>
                <strong>{overview.demand.awaitingAvailability}</strong>
              </article>
              <article>
                <span>Accepted</span>
                <strong>{overview.demand.accepted}</strong>
              </article>
              <article>
                <span>Completed</span>
                <strong>{overview.demand.completed}</strong>
              </article>
              <article>
                <span>Prospective Bigies</span>
                <strong>{overview.demand.prospectiveBigies}</strong>
              </article>
              <article>
                <span>Average proposed fee</span>
                <strong>${(overview.demand.proposedFeeAverageCents / 100).toFixed(2)}</strong>
              </article>
            </>
          ) : null}
          {Object.entries(overview.statuses).map(([key, value]) => (
            <article key={key}>
              <span>{statusWords(key)}</span>
              <strong>{value}</strong>
            </article>
          ))}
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
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setCursor(null);
            }}
          >
            <option value="">All</option>
            <option value="DRAFT">Draft</option>
            <option value="OPEN_FOR_OFFERS">Open for offers</option>
            <option value="OFFER_ACCEPTED">Offer accepted</option>
            <option value="IN_PROGRESS">In progress</option>
            <option value="AWAITING_CUSTOMER_CONFIRMATION">Awaiting confirmation</option>
            <option value="COMPLETED">Completed</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </label>
        <label>
          Identifier
          <input value={search} onChange={(event) => setSearch(event.target.value)} autoComplete="off" />
        </label>
        <button type="submit">Search</button>
      </form>
      {listQuery.error ? <p className="notice">{listQuery.error.message}</p> : null}
      <div className="recovery-layout">
        <div className="recovery-table-wrap">
          <table className="data-table" data-testid="bigie-task-table">
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col">Status</th>
                <th scope="col">Method</th>
                <th scope="col">Offers</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((row) => (
                <tr key={row.id} className={selectedId === row.id ? "recovery-row-active" : undefined}>
                  <td>
                    <button type="button" className="linkish" onClick={() => setSelectedId(row.id)}>
                      {row.id.slice(0, 8)}
                    </button>
                    <div className="muted">{row.category ?? "draft"}</div>
                  </td>
                  <td>
                    {statusWords(row.status)}
                    {row.awaitingAvailability ? <div className="muted">Awaiting availability</div> : null}
                    {row.locationCountry && row.destinationCountry ? (
                      <div className="muted">
                        {row.locationCountry} {row.locationCity ?? ""} to {row.destinationCountry} {row.destinationCity ?? ""}
                      </div>
                    ) : null}
                  </td>
                  <td>{row.acceptedTransportMethod ?? "—"}</td>
                  <td>{row.offerCount}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {tasks.length === 0 && !listQuery.isLoading ? <p className="muted">No tasks match.</p> : null}
          <Pager
            cursor={cursor}
            nextCursor={listQuery.data?.nextCursor}
            onFirst={() => setCursor(null)}
            onNext={() => setCursor(listQuery.data?.nextCursor ?? null)}
          />
        </div>
        <aside className="recovery-detail" data-testid="bigie-task-detail">
          {!selectedId ? <p className="muted">Select a task. This monitor has no mutation controls.</p> : null}
          {detailQuery.error ? <p className="notice">{detailQuery.error.message}</p> : null}
          {detail ? (
            <>
              <h3>Task {detail.task.id.slice(0, 8)}</h3>
              <p>Status: {statusWords(detail.task.status)}</p>
              {detail.task.publicDescription ? <p>{detail.task.publicDescription}</p> : null}
              <p>Method: {detail.task.acceptedTransportMethod ?? "—"}</p>
              <p>
                Agreed amount:{" "}
                {detail.task.confirmedPriceCents != null
                  ? `$${(detail.task.confirmedPriceCents / 100).toFixed(2)}`
                  : "—"}
              </p>
              <p className="muted">{detail.task.directPaymentNote}</p>
              <p className="muted" data-testid="bigie-task-custody">
                Package custody: {detail.task.packageCustody ?? "UNKNOWN"}.{" "}
                {detail.task.packageCustodyNote ??
                  "DUTS has not recorded collection, handover, or return. Started is not collected. Finished is not handed over."}
              </p>
              <p className="muted" data-testid="bigie-task-handover-method">
                {detail.task.handoverConfirmationMethod ??
                  "Secure recipient-specific confirmation is not implemented. Customer receipt confirmation does not prove a third-party recipient's identity."}
              </p>
              <ul data-testid="bigie-task-custody-events">
                {(detail.task.custodyEvents ?? []).map((event) => (
                  <li key={event.id}>
                    {statusWords(event.kind)} · {statusWords(event.status)} · {event.confirmationMethod ?? "report"}
                  </li>
                ))}
              </ul>
              <h4>Persisted offers</h4>
              <ul>
                {detail.offers.map((offer) => (
                  <li key={offer.id}>
                    {statusWords(offer.status)} · {(offer.amountCents / 100).toFixed(2)} · rev {offer.revision}
                    {offer.kind ? ` · ${offer.kind}` : ""} {offer.transportMethod ?? ""}
                  </li>
                ))}
              </ul>
              <h4>Support reviews</h4>
              <ul>
                {detail.supportReviews.map((review) => (
                  <li key={review.id}>
                    {statusWords(review.reason)} · {review.status}
                  </li>
                ))}
              </ul>
              <h4>Audit</h4>
              <ul className="recovery-audit">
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

type OpsAlert = {
  id: string;
  kind: string;
  priority: string;
  source: string;
  sourceId: string;
  taskId: string;
  label: string;
  createdAt: string;
  acknowledged: boolean;
};

export function OperationalAlertsPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const listed = useQuery({
    queryKey: ["admin-ops-alerts"],
    queryFn: () =>
      apiRequest<{
        alerts: OpsAlert[];
        counts: Record<string, number>;
        priorityRules: Record<string, string>;
      }>("/admin/operations/alerts")
  });
  const ack = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ resolved: boolean; message: string }>(
        `/admin/operations/alerts/${encodeURIComponent(id)}/ack`,
        { method: "POST", body: JSON.stringify({}) }
      ),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-ops-alerts"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-operations"] });
    }
  });
  const counts = listed.data?.counts;
  const alerts = listed.data?.alerts ?? [];

  return (
    <section className="panel recovery-panel" data-testid="ops-alerts-panel">
      <h2>Operational alerts</h2>
      <p className="muted">
        Derived from open support reviews and custody events. Acknowledging an alert does not resolve
        the support case and does not change custody. Counts are live database totals, not estimates.
      </p>
      <p className="muted" data-testid="ops-alerts-priority">
        Priority: P0 unsafe · P1 uncertain custody / missing-damaged · P2 suspend during active task /
        cancel after collection · P3 conflicting custody · P4 completion disagreement.
      </p>
      {counts ? (
        <div className="recovery-overview" data-testid="ops-alerts-overview">
          <article>
            <span>Open</span>
            <strong>{counts.open ?? 0}</strong>
          </article>
          <article>
            <span>Unsafe</span>
            <strong>{counts.unsafe ?? 0}</strong>
          </article>
          <article>
            <span>Uncertain custody</span>
            <strong>{counts.uncertainCustody ?? 0}</strong>
          </article>
          <article>
            <span>Missing/damaged</span>
            <strong>{counts.missingDamaged ?? 0}</strong>
          </article>
          <article>
            <span>Suspend active</span>
            <strong>{counts.suspendActive ?? 0}</strong>
          </article>
          <article>
            <span>Cancel after collection</span>
            <strong>{counts.cancelAfterCollection ?? 0}</strong>
          </article>
          <article>
            <span>Conflicting custody</span>
            <strong>{counts.conflictingCustody ?? 0}</strong>
          </article>
          <article>
            <span>Completion disagreement</span>
            <strong>{counts.completionDisagreement ?? 0}</strong>
          </article>
        </div>
      ) : null}
      <ul data-testid="ops-alerts-list">
        {alerts.map((alert) => (
          <li key={alert.id}>
            <strong>
              {alert.priority} · {alert.label}
            </strong>
            <span className="muted"> task {alert.taskId.slice(0, 8)}</span>
            <button type="button" onClick={() => ack.mutate(alert.id)}>
              Acknowledge without resolving
            </button>
          </li>
        ))}
      </ul>
      {ack.data?.message ? <p className="muted">{ack.data.message}</p> : null}
      {listed.isError ? <p className="muted">Could not load operational alerts.</p> : null}
    </section>
  );
}

type OutboxHealth = {
  pending: number;
  oldestPendingAgeSeconds: number | null;
  processing: number;
  failed: number;
  dead: number;
  retryBacklog: number;
  lastSuccessfulWorkerAt: string | null;
  lastSuccessfulSchedulerAt: string | null;
};

type FailedOutboxRow = {
  id: string;
  type: string;
  status: string;
  attemptCount: number;
  lastErrorClass: string | null;
  createdAt: string;
  nextAttemptAt: string;
};

export function NotificationHealthPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const listed = useQuery({
    queryKey: ["admin-notification-health"],
    queryFn: () =>
      apiRequest<{ health: OutboxHealth; failed: FailedOutboxRow[] }>("/admin/operations/notification-health")
  });
  const replay = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{ ok: boolean }>(`/admin/operations/outbox/${encodeURIComponent(id)}/replay`, {
        method: "POST",
        body: JSON.stringify({})
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["admin-notification-health"] });
      await queryClient.invalidateQueries({ queryKey: ["admin-operations"] });
    }
  });
  const health = listed.data?.health;
  const failed = listed.data?.failed ?? [];

  return (
    <section className="panel recovery-panel" data-testid="notification-health-panel">
      <h2>Notification delivery</h2>
      <p className="muted">
        Measured outbox counts. Payloads, device tokens, and secrets are not shown. Replay does not
        edit event content and will not duplicate an existing in-app row.
      </p>
      {health ? (
        <div className="recovery-overview" data-testid="notification-health-overview">
          <article>
            <span>Pending</span>
            <strong>{health.pending}</strong>
          </article>
          <article>
            <span>Oldest pending age (s)</span>
            <strong>{health.oldestPendingAgeSeconds ?? 0}</strong>
          </article>
          <article>
            <span>Processing</span>
            <strong>{health.processing}</strong>
          </article>
          <article>
            <span>Failed</span>
            <strong>{health.failed}</strong>
          </article>
          <article>
            <span>Retry backlog</span>
            <strong>{health.retryBacklog}</strong>
          </article>
          <article>
            <span>Last worker</span>
            <strong>{health.lastSuccessfulWorkerAt ? health.lastSuccessfulWorkerAt.slice(11, 19) : "none"}</strong>
          </article>
          <article>
            <span>Last scheduler</span>
            <strong>{health.lastSuccessfulSchedulerAt ? health.lastSuccessfulSchedulerAt.slice(11, 19) : "none"}</strong>
          </article>
        </div>
      ) : null}
      <ul data-testid="notification-health-failed">
        {failed.map((row) => (
          <li key={row.id}>
            <strong>
              {row.status} · {row.type}
            </strong>
            <span className="muted"> attempts {row.attemptCount}</span>
            <button type="button" onClick={() => replay.mutate(row.id)}>
              Replay without duplicating inbox
            </button>
          </li>
        ))}
      </ul>
      {listed.isError ? <p className="muted">Could not load notification health.</p> : null}
    </section>
  );
}
