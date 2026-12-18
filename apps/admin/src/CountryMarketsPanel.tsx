import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

type ApiRequest = <T>(path: string, options?: RequestInit) => Promise<T>;

type CountryRow = {
  code: string;
  name: string;
  marketplaceEnabled: boolean;
  localBigieEnabled: boolean;
  internationalParticipation: boolean;
  currencies: string[];
  defaultCurrency: string;
  operational: boolean;
  bookingAvailable: boolean;
};

type RouteRow = {
  id: string;
  originCountry: string;
  destinationCountry: string;
  activated: boolean;
  operational: boolean;
  requestAvailable?: boolean;
  currencies: string[];
  bookingAvailable: boolean;
};

export function CountryMarketsPanel({ apiRequest }: { apiRequest: ApiRequest }) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [currencies, setCurrencies] = useState("USD");
  const [defaultCurrency, setDefaultCurrency] = useState("USD");
  const [marketplaceEnabled, setMarketplaceEnabled] = useState(false);
  const [localBigieEnabled, setLocalBigieEnabled] = useState(false);
  const [internationalParticipation, setInternationalParticipation] = useState(false);
  const [operational, setOperational] = useState(false);
  const [origin, setOrigin] = useState("");
  const [destination, setDestination] = useState("");
  const [routeCurrencies, setRouteCurrencies] = useState("USD");
  const [activated, setActivated] = useState(false);
  const [routeOperational, setRouteOperational] = useState(false);

  const countries = useQuery({
    queryKey: ["country-markets"],
    queryFn: () => apiRequest<{ internationalBookingAvailable: boolean; countries: CountryRow[] }>("/admin/countries")
  });
  const routes = useQuery({
    queryKey: ["international-routes"],
    queryFn: () => apiRequest<{ internationalBookingAvailable: boolean; routes: RouteRow[] }>("/admin/international-routes")
  });

  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: ["country-markets"] });
    void queryClient.invalidateQueries({ queryKey: ["international-routes"] });
  };

  const saveCountry = useMutation({
    mutationFn: () =>
      apiRequest(`/admin/countries/${code.trim().toUpperCase()}`, {
        method: "PUT",
        body: JSON.stringify({
          name: name.trim(),
          marketplaceEnabled,
          localBigieEnabled,
          internationalParticipation,
          currencies: currencies.split(",").map((item) => item.trim()).filter(Boolean),
          defaultCurrency: defaultCurrency.trim(),
          operational
        })
      }),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err: Error) => setError(err.message)
  });

  const saveRoute = useMutation({
    mutationFn: () =>
      apiRequest("/admin/international-routes", {
        method: "PUT",
        body: JSON.stringify({
          originCountry: origin.trim(),
          destinationCountry: destination.trim(),
          activated,
          operational: routeOperational,
          currencies: routeCurrencies.split(",").map((item) => item.trim()).filter(Boolean)
        })
      }),
    onSuccess: () => {
      setError(null);
      refresh();
    },
    onError: (err: Error) => setError(err.message)
  });

  return (
    <section className="panel">
      <h2>Markets</h2>
      <p>
        Card payment stays off. A directional route opens a manually settled Zimbabwe delivery only when it is activated,
        operational, and includes USD. Saving a country does not open a corridor, and no corridor starts operational.
      </p>
      {error ? <p className="notice">{error}</p> : null}
      <p>Booking available: {String(countries.data?.internationalBookingAvailable ?? false)}</p>
      <table className="data-table">
        <thead>
          <tr>
            <th>Country</th>
            <th>Marketplace</th>
            <th>Local Bigie</th>
            <th>International</th>
            <th>Currencies</th>
            <th>Operational</th>
            <th>Booking</th>
          </tr>
        </thead>
        <tbody>
          {(countries.data?.countries ?? []).map((row) => (
            <tr key={row.code}>
              <td>
                {row.code} {row.name}
              </td>
              <td>{row.marketplaceEnabled ? "On" : "Off"}</td>
              <td>{row.localBigieEnabled ? "On" : "Off"}</td>
              <td>{row.internationalParticipation ? "On" : "Off"}</td>
              <td>
                {row.currencies.join(", ")} ({row.defaultCurrency})
              </td>
              <td>{row.operational ? "Ready" : "Not ready"}</td>
              <td>{row.bookingAvailable ? "On" : "Off"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="commerce-form"
        onSubmit={(event) => {
          event.preventDefault();
          saveCountry.mutate();
        }}
      >
        <label>
          Code
          <input value={code} onChange={(event) => setCode(event.target.value)} maxLength={2} />
        </label>
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Currencies
          <input value={currencies} onChange={(event) => setCurrencies(event.target.value)} />
        </label>
        <label>
          Default currency
          <input value={defaultCurrency} onChange={(event) => setDefaultCurrency(event.target.value)} maxLength={3} />
        </label>
        <label>
          <input type="checkbox" checked={marketplaceEnabled} onChange={(event) => setMarketplaceEnabled(event.target.checked)} /> Marketplace
        </label>
        <label>
          <input type="checkbox" checked={localBigieEnabled} onChange={(event) => setLocalBigieEnabled(event.target.checked)} /> Local delivery
        </label>
        <label>
          <input
            type="checkbox"
            checked={internationalParticipation}
            onChange={(event) => setInternationalParticipation(event.target.checked)}
          />{" "}
          International participation
        </label>
        <label>
          <input type="checkbox" checked={operational} onChange={(event) => setOperational(event.target.checked)} /> Operational
        </label>
        <button type="submit" disabled={saveCountry.isPending}>
          Save country
        </button>
      </form>
      <h3>Directional routes</h3>
      <table className="data-table">
        <thead>
          <tr>
            <th>Route</th>
            <th>Activated</th>
            <th>Operational</th>
            <th>Currencies</th>
            <th>Requests</th>
            <th>Card payment</th>
          </tr>
        </thead>
        <tbody>
          {(routes.data?.routes ?? []).map((row) => (
            <tr key={row.id}>
              <td>
                {row.originCountry} to {row.destinationCountry}
              </td>
              <td>{row.activated ? "Yes" : "No"}</td>
              <td>{row.operational ? "Ready" : "Not ready"}</td>
              <td>{row.currencies.join(", ") || "—"}</td>
              <td>{row.requestAvailable ? "Open" : "Closed"}</td>
              <td>{row.bookingAvailable ? "On" : "Off"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <form
        className="commerce-form"
        onSubmit={(event) => {
          event.preventDefault();
          saveRoute.mutate();
        }}
      >
        <label>
          Origin
          <input value={origin} onChange={(event) => setOrigin(event.target.value)} maxLength={2} />
        </label>
        <label>
          Destination
          <input value={destination} onChange={(event) => setDestination(event.target.value)} maxLength={2} />
        </label>
        <label>
          Currencies
          <input value={routeCurrencies} onChange={(event) => setRouteCurrencies(event.target.value)} />
        </label>
        <label>
          <input type="checkbox" checked={activated} onChange={(event) => setActivated(event.target.checked)} /> Activated
        </label>
        <label>
          <input type="checkbox" checked={routeOperational} onChange={(event) => setRouteOperational(event.target.checked)} /> Operational
        </label>
        <button type="submit" disabled={saveRoute.isPending}>
          Save route
        </button>
      </form>
    </section>
  );
}
