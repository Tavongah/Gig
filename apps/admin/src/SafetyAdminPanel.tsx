import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type ReportRow = {
  id: string;
  targetType: string;
  targetId: string;
  category: string;
  details: string | null;
  status: string;
  createdAt: string;
  reporter: { id: string; fullName: string };
};

const ACTIONS = [
  ["DISMISS", "Dismiss"],
  ["HIDE_LISTING", "Hide listing"],
  ["RESTORE_LISTING", "Restore listing"],
  ["SUSPEND_USER", "Suspend account"]
] as const;

export function SafetyAdminPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const reports = useQuery({
    queryKey: ["admin-safety-reports"],
    queryFn: () => apiRequest<{ reports: ReportRow[] }>("/admin/safety/reports")
  });
  const resolve = useMutation({
    mutationFn: (input: { reportId: string; action: string }) =>
      apiRequest(`/admin/safety/reports/${input.reportId}/resolve`, {
        method: "POST",
        body: JSON.stringify({ action: input.action, note: note.trim() || undefined })
      }),
    onSuccess: async () => {
      setError(null);
      setNote("");
      await queryClient.invalidateQueries({ queryKey: ["admin-safety-reports"] });
    },
    onError: (cause: Error) => setError(cause.message)
  });

  return (
    <section className="panel">
      <h2>Content reports</h2>
      <p className="muted">Reporter names stay in this admin view. Hiding a listing does not delete orders or messages.</p>
      <label>
        Note
        <input value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} />
      </label>
      {error ? <p className="error">{error}</p> : null}
      {(reports.data?.reports ?? []).map((report) => (
        <article key={report.id} className="commerce-home-card">
          <strong>
            {report.category} · {report.targetType} · {report.status}
          </strong>
          <p>
            Reporter: {report.reporter.fullName}
            <br />
            Target: {report.targetId}
          </p>
          {report.details ? <p>{report.details}</p> : null}
          <div className="row">
            {ACTIONS.map(([action, label]) => (
              <button
                key={action}
                type="button"
                disabled={resolve.isPending || report.status !== "OPEN"}
                onClick={() => resolve.mutate({ reportId: report.id, action })}
              >
                {label}
              </button>
            ))}
          </div>
        </article>
      ))}
      {reports.data && reports.data.reports.length === 0 ? <p className="muted">No reports.</p> : null}
    </section>
  );
}
