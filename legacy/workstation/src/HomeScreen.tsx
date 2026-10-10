import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import type {
  PassengerLeg,
  Flight,
  OperationalState,
  Passenger,
  Reservation,
} from "@airline/contracts";
import { fullName, time, badge, type Desk } from "./presentation";
import { Search, ChevronRight, Printer } from "lucide-react";

export type HomeSearchCache = { runId: string; q: string; station: string; date: string; kind: string; hasFlights: boolean; results: { flights: Flight[]; reservations: Reservation[]; passengers: Passenger[] } | null };

export function HomeScreen({
  desk,
  openPnr,
  openFlight,
  recent,
  pnr,
  cache,
}: {
  desk: Desk;
  openPnr: (id: string) => void;
  openFlight: (id: string, mode: string) => void;
  recent: string[];
  pnr: Reservation | undefined;
  cache: RefObject<HomeSearchCache | null>;
}) {
  const saved = cache.current?.runId === desk.snapshot!.runId ? cache.current : null;
  const [q, setQ] = useState(saved?.q ?? ""),
    [station, setStation] = useState(saved?.station ?? desk.workstation?.station ?? "JFK"),
    [date, setDate] = useState(saved?.date ?? desk.snapshot!.state.flights[0]?.departureLocalDate ?? "2026-10-04"),
    [kind, setKind] = useState(saved?.kind ?? "all"),
    [results, setResults] = useState<{
      flights: Flight[];
      reservations: Reservation[];
      passengers: Passenger[];
    } | null>(saved?.results ?? null),
    [searching, setSearching] = useState(false);
  const state = desk.snapshot!.state;
  const hasFlights = state.flights.length > 0;
  const hadFlights = useRef(saved?.hasFlights ?? hasFlights);
  const firstFlight = state.flights[0];
  useLayoutEffect(() => {
    if (!hadFlights.current && firstFlight) {
      setStation(firstFlight.departureStation);
      setDate(firstFlight.departureLocalDate ?? firstFlight.originDate);
      setResults(null);
    }
    hadFlights.current = !!firstFlight;
  }, [firstFlight?.id]);
  useEffect(() => { cache.current = { runId: desk.snapshot!.runId, q, station, date, kind, hasFlights, results }; }, [cache, desk.snapshot?.runId, q, station, date, kind, hasFlights, results]);
  const flights = results
    ? results.flights
        .map((f: Flight) =>
          state.flights.find((current) => current.id === f.id),
        )
        .filter((f): f is Flight => f !== undefined)
    : state.flights.filter(flight => flight.departureStation === station && (flight.departureLocalDate ?? flight.originDate) === date);
  const reservations = results ? results.reservations.map(reservation => state.reservations.find(current => current.id === reservation.id)).filter((reservation): reservation is Reservation => !!reservation) : state.reservations.slice(0, 4);
  return (
    <div className="home-grid">
      <section className="sheet">
        <form
          className="search-form"
          onSubmit={async (e) => {
            e.preventDefault();
            setSearching(true);
            try {
              const params = new URLSearchParams({
                q,
                station,
                date,
                type: kind,
              });
              setResults(
                await desk.request<{
                  flights: Flight[];
                  reservations: Reservation[];
                  passengers: Passenger[];
                }>(`/runs/${desk.snapshot!.runId}/search?${params}`),
              );
            } catch (error) {
              desk.setError((error as Error).message);
            } finally {
              setSearching(false);
            }
          }}
        >
          <label>
            Find a flight, PNR, or passenger
            <div className="search-main">
              <input
                aria-label="Find a flight, PNR, or passenger"
                placeholder="LAB102, LAB100, or Rios"
                disabled={searching}
                value={q}
                onChange={(e) => { setQ(e.target.value); setResults(null); }}
              />
              <button className="primary" disabled={searching}>
                <Search size={16} /> {searching ? "Searching" : "Search"}
              </button>
            </div>
          </label>
          <div className="filters">
            {kind !== "pnr" && <><label>
              Station
              <select
                disabled={searching}
                value={station}
                onChange={(e) => { setStation(e.target.value); setResults(null); }}
              >
                {state.stations.map((s) => (
                  <option key={s.code}>{s.code}</option>
                ))}
              </select>
            </label>
            <label>
              Departure date
              <input
                type="date"
                disabled={searching}
                value={date}
                onChange={(e) => { setDate(e.target.value); setResults(null); }}
              />
            </label>
            </>}
            <label>
              Result type
              <select disabled={searching} value={kind} onChange={(e) => { setKind(e.target.value); setResults(null); }}>
                <option value="all">Flights and reservations</option>
                <option value="flight">Flights</option>
                <option value="pnr">Reservations</option>
              </select>
            </label>
          </div>
          <p className="subtle">
            {kind === "pnr" ? "Reservations and passengers in this authorized run." : `Flight scope: ${station} · ${date}.`}
            {kind === "all" && " Reservation and passenger results cover this authorized run."}
          </p>
          {(q || results) && <button type="button" disabled={searching} className="clear-search" onClick={() => { setQ(""); setResults(null); }}>Clear search</button>}
        </form>
        {kind !== "pnr" && <><div className="sheet-heading">
          <h2>{results ? "Flight results" : "Upcoming departures"}</h2>
          <span>Station local times</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Flight / date</th>
                <th>Route</th>
                <th>Departs</th>
                <th>Gate</th>
                <th>Accepted</th>
                <th>Boarded</th>
                <th>Open</th>
              </tr>
            </thead>
            <tbody>
              {flights.map((f: Flight) => {
                const legs = state.passengerLegs.filter(
                  (l) => l.flightLegId === f.id,
                );
                return (
                  <tr key={f.id}>
                    <td>
                      <b className="mono">{f.displayFlight}</b>
                      <small>{f.departureLocalDate ?? f.originDate}</small>
                    </td>
                    <td>
                      <b>
                        {f.departureStation} → {f.arrivalStation}
                      </b>
                    </td>
                    <td className="mono">
                      {time(
                        f.estimatedDeparture,
                        state.stations.find(
                          (s) => s.code === f.departureStation,
                        )?.timeZone,
                      )}
                    </td>
                    <td>{f.gate}</td>
                    <td>
                      {legs.filter((l) => l.accepted).length} / {legs.length}
                    </td>
                    <td>{legs.filter((l) => l.boarded).length}</td>
                    <td className="row-actions">
                      <button onClick={() => openFlight(f.id, "lobby")}>
                        Lobby
                      </button>
                      <button
                        onClick={() => openFlight(f.id, "gate")}
                      >
                        Gate
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {!flights.length && (
          <div className="empty">
            {state.flights.length
              ? "No flight matches this run, station, and departure date. Change the filters or try a flight number."
              : "This run has no flights. A staff facilitator can add a synthetic flight from Run controls."}
          </div>
        )}
        </>}
        {kind !== "flight" && <><div className="sheet-heading">
          <h2>{results ? "Reservation results" : "Recent reservations"}</h2>
          <span>{reservations.length} shown · synthetic PNRs</span>
        </div>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>PNR</th>
                <th>Travellers</th>
                <th>Flight</th>
                <th>Open</th>
              </tr>
            </thead>
            <tbody>
              {reservations.map((r) => (
                <tr key={r.id}>
                  <td className="mono">
                    <b>{r.locator}</b>
                  </td>
                  <td>
                    {r.passengerIds
                      .map((id: string) =>
                        fullName(state.passengers.find((p) => p.id === id)),
                      )
                      .join(" · ")}
                  </td>
                  <td>
                    {
                      state.flights.find(
                        (f) =>
                          f.id ===
                          state.passengerLegs.find((p) =>
                            r.passengerIds.includes(p.passengerId),
                          )?.flightLegId,
                      )?.displayFlight
                    }
                  </td>
                  <td>
                    <button onClick={() => openPnr(r.id)}>
                      Open PNR <ChevronRight size={13} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!reservations.length && (
          <div className="empty">
              No reservation matches this search. Try an exact locator or
            passenger surname.
          </div>
        )}
        </>}
      </section>
      <aside className="inspector">
        <div className="sheet-heading">
          <h2>Desk overview</h2>
        </div>
        <div className="inspector-body">
          <div className="eyebrow">RECENT RESERVATIONS</div>
          {recent.length ? (
            recent.map((id) => {
              const p = state.reservations.find((p) => p.id === id);
              return (
                p && (
                  <button
                    className="recent-pnr"
                    key={id}
                    onClick={() => openPnr(id)}
                  >
                    <span>
                      <b className="mono">{p.locator}</b>
                      <small>
                        {p.passengerIds
                          .map((id) =>
                            fullName(state.passengers.find((x) => x.id === id)),
                          )
                          .join(" · ")}
                      </small>
                    </span>
                    <ChevronRight size={15} />
                  </button>
                )
              );
            })
          ) : (
            <p className="subtle">Opened reservations appear here.</p>
          )}
          {pnr && (
            <button className="primary" onClick={() => openPnr(pnr.id)}>
              Continue in Lobby
            </button>
          )}
          <hr />
          <div className="eyebrow">VIRTUAL DEVICES</div>
          {state.devices.map((d) => (
            <div className="device-line" key={d.id}>
              <span>
                <Printer size={13} /> {d.id}
              </span>
              {badge(d.state)}
              {d.gate && <small>{d.gate}</small>}
            </div>
          ))}
          <hr />
          <div className="eyebrow">YOUR OPERATION</div>
          <p>
            Simulation starts paused. Complete seats, check-in, and bags before
            advancing to boarding.
          </p>
          <p className="subtle">
            Output jobs finish independently of the simulation clock.
          </p>
        </div>
      </aside>
    </div>
  );
}
