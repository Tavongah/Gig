import { useQuery } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type VerificationRow = { id: string; status: string; purpose: string; manualReview: boolean; automatedIdentityVerification: boolean };
type RouteRow = { id: string; originCountry: string; destinationCountry: string; liveBookingEnabled: boolean; paymentProviderReady: boolean };
type DeclarationRow = { id: string; status: string; legallyCleared: boolean };
type IncidentRow = { id: string; kind: string };

export function ReadinessAdminPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const verifications = useQuery({
    queryKey: ["admin-verifications"],
    queryFn: () => apiRequest<{ verifications: VerificationRow[]; internationalBookingAvailable: boolean }>("/admin/traveller-verifications")
  });
  const routes = useQuery({
    queryKey: ["admin-route-readiness"],
    queryFn: () => apiRequest<{ routes: RouteRow[]; internationalBookingAvailable: boolean }>("/admin/route-readiness")
  });
  const declarations = useQuery({
    queryKey: ["admin-declarations"],
    queryFn: () => apiRequest<{ declarations: DeclarationRow[]; legallyCleared: boolean }>("/admin/declarations")
  });
  const incidents = useQuery({
    queryKey: ["admin-safety-incidents"],
    queryFn: () => apiRequest<{ incidents: IncidentRow[] }>("/admin/safety-incidents")
  });

  return (
    <section>
      <h2>International readiness</h2>
      <p>Inspection and manual review only. This screen cannot turn on international booking, purchase funding, or a live payment.</p>
      <p>Booking available: {String(verifications.data?.internationalBookingAvailable ?? false)}</p>
      <h3>Traveller review</h3>
      <ul>
        {(verifications.data?.verifications ?? []).map((row) => (
          <li key={row.id}>
            {row.purpose} · {row.status} · manual {String(row.manualReview)} · automated identity {String(row.automatedIdentityVerification)}
          </li>
        ))}
      </ul>
      <h3>Routes</h3>
      <ul>
        {(routes.data?.routes ?? []).map((row) => (
          <li key={row.id}>
            {row.originCountry} to {row.destinationCountry} · live booking {String(row.liveBookingEnabled)} · payment flag {String(row.paymentProviderReady)}
          </li>
        ))}
      </ul>
      <h3>Declarations</h3>
      <ul>
        {(declarations.data?.declarations ?? []).map((row) => (
          <li key={row.id}>
            {row.status} · legally cleared {String(row.legallyCleared)}
          </li>
        ))}
      </ul>
      <h3>Safety incidents</h3>
      <ul>
        {(incidents.data?.incidents ?? []).map((row) => (
          <li key={row.id}>{row.kind}</li>
        ))}
      </ul>
    </section>
  );
}
