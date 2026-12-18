import { useQuery } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type TripRow = {
  id: string;
  status: string;
  scope: string;
  route: {
    originCountryCode: string;
    originCity: string;
    destinationCountryCode: string;
    destinationCity: string;
  };
  transportMethod: string;
  weightCapacityGrams: number;
  parcelCapacity: number | null;
  currency: string;
  askingPriceCents: number;
  cancellationNote: string | null;
  description: string | null;
  collectionConditions: string | null;
  bookingCounts: Record<string, number>;
  bookings?: Array<{ settlementStatus: string }>;
  traveller: { id: string; email: string; fullName: string; helperProfile?: { status: string } | null };
};

export function TripAdminPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const tripsQuery = useQuery({
    queryKey: ["admin-trips"],
    queryFn: () => apiRequest<{ internationalBookingAvailable: boolean; trips: TripRow[] }>("/admin/trips")
  });
  const trips = tripsQuery.data?.trips ?? [];

  return (
    <section>
      <h2>Published trips</h2>
      <p>Inspection only. International booking stays off.</p>
      {tripsQuery.isLoading ? <p>Loading trips…</p> : null}
      {tripsQuery.error ? <p>Trips could not be loaded.</p> : null}
      <p data-testid="trip-booking-flag">
        International booking available: {tripsQuery.data?.internationalBookingAvailable ? "yes" : "no"}
      </p>
      <table>
        <thead>
          <tr>
            <th>Traveller</th>
            <th>Route</th>
            <th>Status</th>
            <th>Capacity</th>
            <th>Bookings</th>
            <th>Eligibility</th>
          </tr>
        </thead>
        <tbody>
          {trips.map((trip) => (
            <tr key={trip.id}>
              <td>
                {trip.traveller.fullName}
                <div>{trip.traveller.id}</div>
              </td>
              <td>
                {trip.route.originCity}, {trip.route.originCountryCode} to {trip.route.destinationCity}, {trip.route.destinationCountryCode}
                <div>{trip.scope} · {trip.transportMethod}</div>
                {trip.description ? <div>{trip.description}</div> : null}
                {trip.collectionConditions ? <div>{trip.collectionConditions}</div> : null}
              </td>
              <td>
                {trip.status}
                {trip.cancellationNote ? <div>{trip.cancellationNote}</div> : null}
              </td>
              <td>
                {trip.weightCapacityGrams} g{trip.parcelCapacity == null ? "" : ` · ${trip.parcelCapacity} parcels`}
              </td>
              <td>
                {Object.entries(trip.bookingCounts).map(([status, count]) => `${status} ${count}`).join(", ") || "None"}
                <div>{trip.bookings?.map((booking) => booking.settlementStatus).join(", ")}</div>
              </td>
              <td>{trip.traveller.helperProfile?.status ?? "Not approved"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
