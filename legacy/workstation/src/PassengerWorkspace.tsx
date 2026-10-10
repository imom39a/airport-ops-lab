import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
  type RefObject,
} from "react";
import { operationalHistorySchema } from "@airline/contracts";
import {
  refreshHistory,
  appendHistory,
  HistoryLifetime,
  type HistoryPage,
} from "@airline/operational-client";
import type {
  PassengerLeg,
  Flight,
  OperationalState,
  Passenger,
  Reservation,
} from "@airline/contracts";
import { fullName, status, time, badge, type Desk } from "./presentation";
import { ActionFeedback } from "./TaskTabs";

export type RosterFilters = {
  filter: string;
  category: string;
  scrollTop?: number;
  scrollLeft?: number;
};

export function Roster({
  state,
  legs,
  selected,
  setSelected,
  activeId,
  setActive,
  gate,
  cache,
  scope = "",
}: {
  state: OperationalState;
  legs: PassengerLeg[];
  selected: string[];
  setSelected: Dispatch<SetStateAction<string[]>>;
  activeId: string;
  setActive: (id: string) => void;
  gate: boolean;
  cache?: RefObject<Record<string, RosterFilters>>;
  scope?: string;
}) {
  const [filter, setFilter] = useState(() => cache?.current[scope]?.filter ?? ""),
    [category, setCategory] = useState(() => cache?.current[scope]?.category ?? "all");
  const scrollRegion = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const saved = cache?.current[scope];
    if (scrollRegion.current && saved) {
      scrollRegion.current.scrollTop = saved.scrollTop ?? 0;
      scrollRegion.current.scrollLeft = saved.scrollLeft ?? 0;
    }
  }, [cache, scope]);
  useEffect(() => {
    if (cache) cache.current[scope] = { ...cache.current[scope], filter, category };
  }, [cache, scope, filter, category]);
  const visible = legs.filter((l) => {
    const p = state.passengers.find((p) => p.id === l.passengerId),
      r = state.reservations.find((r) => r.id === p?.reservationId);
    return (
      `${fullName(p)} ${r?.locator} ${l.seat ?? ""}`
        .toLowerCase()
        .includes(filter.toLowerCase()) &&
      (category === "all" ||
        (category === "accepted" && l.accepted) ||
        (category === "boarded" && l.boarded) ||
        (category === "remaining" && l.accepted && !l.boarded) ||
        (category === "hold" && !!l.hold) ||
        (category === "not-accepted" && !l.accepted))
    );
  });
  return (
    <>
      <div className="roster-filters">
        <input
          aria-label="Filter passenger, PNR, or seat"
          placeholder="Filter passenger, PNR, or seat"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        <select
          aria-label="Passenger category"
          value={category}
          onChange={(e) => setCategory(e.target.value)}
        >
          <option value="all">All passengers</option>
          <option value="accepted">Accepted</option>
          <option value="boarded">Boarded</option>
          <option value="remaining">Accepted, not boarded</option>
          <option value="hold">Review holds</option>
          <option value="not-accepted">Not accepted</option>
        </select>
        <span>
          {visible.length} of {legs.length} travellers
        </span>
      </div>
      <div ref={scrollRegion} className={"table-scroll " + (gate ? "manifest-scroll" : "")}
        onScroll={(event) => {
          if (cache) cache.current[scope] = {
            filter, category,
            scrollTop: event.currentTarget.scrollTop,
            scrollLeft: event.currentTarget.scrollLeft,
          };
        }}>
        <table className="roster">
          <thead>
            <tr>
              {!gate && <th>
                <span className="sr-only">Select</span>
              </th>}
              <th>Passenger / PNR</th>
              <th>Seat</th>
              <th>Acceptance</th>
              <th>Cabin</th>
              <th>Bags</th>
              <th>SSR</th>
              <th>Boarding</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((l) => {
              const p = state.passengers.find((p) => p.id === l.passengerId),
                r = state.reservations.find((r) => r.id === p?.reservationId);
              return (
                <tr key={l.id} className={activeId === l.id ? "selected" : ""}>
                  {!gate && <td>
                    <input
                      type="checkbox"
                      aria-label={`Select ${fullName(p)}`}
                      checked={selected.includes(l.id)}
                      onChange={(e) =>
                        setSelected((ids: string[]) =>
                          e.target.checked
                            ? [...ids, l.id]
                            : ids.filter((x) => x !== l.id),
                        )
                      }
                    />
                  </td>}
                  <td>
                    <button
                      id={`traveller-${l.id}`}
                      className="text-button"
                      onClick={() => setActive(l.id)}
                    >
                      {fullName(p)}
                    </button>
                    <small className="mono">{r?.locator ?? "—"}</small>
                  </td>
                  <td>
                    <b className="mono">{l.seat ?? "—"}</b>
                  </td>
                  <td>{badge(status(l))}</td>
                  <td>
                    {state.coupons.find((c) => c.id === l.couponId)?.cabin}
                  </td>
                  <td>
                    {state.bags.filter((b) => b.passengerLegId === l.id).length}
                  </td>
                  <td>{p?.ssrs?.length ? "WCHR" : "—"}</td>
                  <td>{l.boarded ? "Boarded" : l.accepted ? "Awaiting boarding" : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {!visible.length && (
        <div className="empty">
          No travellers match this category or filter.
        </div>
      )}
    </>
  );
}
export function Seats({
  desk,
  active,
  activePerson,
  flight,
  disabled,
}: {
  desk: Desk;
  active: PassengerLeg | undefined;
  activePerson: Passenger | undefined;
  flight: Flight;
  disabled: boolean;
}) {
  const [chosen, setChosen] = useState("");
  const [assignment, setAssignment] = useState<{
    name: string;
    seat: string;
    message: string;
    success: boolean;
  } | null>(null);
  const s = desk.snapshot!.state;
  useEffect(() => {
    setChosen("");
    setAssignment(null);
  }, [active?.id, flight.id]);
  const layout = s.layouts.find((l) => l.id === flight.layoutId)!;
  const cabin = s.coupons.find((c) => c.id === active?.couponId)?.cabin;
  const target = s.seats.find(
    (t) => t.flightLegId === flight.id && t.label === chosen,
  );
  return (
    <section className="seat-panel">
      <div className="sheet-heading">
        <div>
          <h2>Choose a seat for {fullName(activePerson)}</h2>
          <span>
            Current seat {active?.seat ?? "not assigned"} ·{" "}
            {cabin ?? "Select a traveller"}
          </span>
        </div>
        <button
          className="primary"
          disabled={
            disabled ||
            !active ||
            !target ||
            !!target.passengerLegId ||
            active.boarded
          }
          onClick={async () => {
            const r = await desk.command(
              "assignSeat",
              { passengerLegId: active!.id, seat: chosen },
              {
                passengerLegRevision: active!.revision,
                targetSeatRevision: target!.revision,
              },
            );
            if (r)
              setAssignment({
                name: fullName(activePerson),
                seat: chosen,
                message: r.outcome.message,
                success: r.outcome.status === "committed",
              });
          }}
        >
          Assign {chosen || "seat"}
        </button>
      </div>
      <ActionFeedback desk={desk} commands={["assignSeat"]} targetId={active?.id} showReceipt={!assignment} />
      {assignment && (
        <div className="assignment-result" role="status">
          {badge(assignment.success ? "Completed" : "Review required")}
          <strong>
            {assignment.name} · seat {assignment.seat}
          </strong>
          <span>{assignment.message}</span>
        </div>
      )}
      <div className="seat-legend">
        <span>
          <i /> Free
        </span>
        <span>
          <i className="occupied" /> Occupied
        </span>
        <span>
          <i className="chosen" /> Selected
        </span>
        <span>
          ABC <span className="muted">aisle</span> DEF · Fictional{" "}
          {layout.capacity}-seat layout
        </span>
      </div>
      <div className="seatmap">
        {["Premium", "Main"].map((c) => (
          <div key={c} className="cabin">
            <h3>{c}</h3>
            <div className="seat-rows">
              {Array.from(
                new Set(
                  layout.seats.filter((s) => s.cabin === c).map((s) => s.row),
                ),
              ).map((row) => (
                <div className="seat-row" key={row}>
                  <span>{row}</span>
                  {layout.seats
                    .filter((t) => t.row === row)
                    .map((t) => {
                      const seat = s.seats.find(
                        (x) =>
                          x.flightLegId === flight.id && x.label === t.label,
                      );
                      const occupied = !!seat?.passengerLegId;
                      return (
                        <button
                          key={t.label}
                          aria-label={`Seat ${t.label}${occupied ? ", occupied" : ", free"}${t.cabin !== cabin ? ", different cabin" : ""}`}
                          aria-pressed={chosen === t.label}
                          disabled={disabled || occupied || t.cabin !== cabin}
                          className={`${occupied ? "occupied" : ""} ${chosen === t.label ? "chosen" : ""} ${t.column === "D" ? "aisle" : ""} ${active?.seat === t.label ? "mine" : ""}`}
                          onClick={() => setChosen(t.label)}
                        >
                          {t.label}
                        </button>
                      );
                    })}
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
export function Documents({
  desk,
  active,
  disabled,
}: {
  desk: Desk;
  active: PassengerLeg;
  disabled: boolean;
}) {
  const state = desk.snapshot!.state;
  const document = state.boardingDocuments.find(
    (d) => d.id === active.boardingDocumentId,
  );
  const jobs = state.printJobs.filter((j) => j.documentId === document?.id);
  const printer = state.devices.find((d) => d.type === "passPrinter");
  return (
    <section className="document-panel">
      <h4>Virtual boarding pass</h4>
      {document && <ActionFeedback desk={desk} commands={["printDocument", "reprintDocument"]} targetId={document.id} />}
      {document ? (
        <>
          <div className="pass">
            <div className="eyebrow">LAB AIR · SYNTHETIC PASS</div>
            <strong>
              {fullName(
                state.passengers.find((p) => p.id === active.passengerId),
              )}
            </strong>
            <div>
              Seat <b>{document.seat}</b> · revision {document.revision}
            </div>
            <label>
              Virtual scan token
              <input
                readOnly
                value={document.token}
                aria-label="Virtual boarding pass token"
                onFocus={(e) => e.target.select()}
              />
            </label>
          </div>
          <div className="output-line">
            {badge(
              document.outputState === "failed"
                ? "Output failed"
                : document.outputState === "pending"
                  ? "Recording"
                  : document.outputState === "issued"
                    ? "Output required"
                    : "Completed",
            )}
            <button
              disabled={disabled || !printer}
              onClick={() =>
                desk.command(
                  jobs.length ? "reprintDocument" : "printDocument",
                  {
                    documentId: document.id,
                    documentKind: "pass",
                    deviceId: printer!.id,
                  },
                  { documentRevision: document.revision },
                )
              }
            >
              {jobs.length ? "Reprint pass" : "Output pass"}
            </button>
          </div>
          {jobs.slice(-3).map((j) => (
            <div key={j.id} className="job-line">
              {badge(
                j.state === "failed"
                  ? "Output failed"
                  : j.state === "pending"
                    ? "Recording"
                    : "Completed",
              )}
              <small>
                {j.failureReason ?? "Virtual pass output"} · {j.deviceId}
              </small>
            </div>
          ))}
        </>
      ) : (
        <p className="subtle">
          Check in this traveller to issue their virtual pass.
        </p>
      )}
    </section>
  );
}
export function Bags({
  desk,
  active,
  activePerson,
  disabled,
}: {
  desk: Desk;
  active: PassengerLeg | undefined;
  activePerson: Passenger | undefined;
  disabled: boolean;
}) {
  const [weight, setWeight] = useState("18");
  const s = desk.snapshot!.state;
  const bags = s.bags.filter((b) => b.passengerLegId === active?.id);
  const printer = s.devices.find((d) => d.type === "bagTagPrinter");
  return (
    <section className="bag-panel">
      <div className="sheet-heading">
        <h2>Bags · {fullName(activePerson)}</h2>
        <span>One bag · up to 23 kg · before cutoff</span>
      </div>
      {active && <ActionFeedback desk={desk} commands={["acceptBag", "reprintDocument"]} targetIds={[active.id, ...bags.map(bag => bag.id)]} />}
      <form
        className="bag-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (active && printer)
            desk.command(
              "acceptBag",
              {
                passengerLegId: active.id,
                weightKg: Number(weight),
                deviceId: printer.id,
              },
              { passengerLegRevision: active.revision },
            );
        }}
      >
        <label>
          Bag weight (kg)
          <input
            type="number"
            min="0.1"
            max="23"
            step="0.1"
            required
            value={weight}
            onChange={(e) => setWeight(e.target.value)}
          />
        </label>
        <button
          className="primary"
          disabled={disabled || !active?.accepted || bags.length > 0}
        >
          Accept one bag
        </button>
        {!active?.accepted && (
          <span>Check in the traveller before accepting a bag.</span>
        )}
      </form>
      {bags.map((b) => (
        <div className="bag-record" key={b.id}>
          <div>
            <strong className="mono">Tag {b.licensePlate}</strong>
            <p>
              {b.weightKg} kg · Accepted ·{" "}
              {b.loaded ? "Loading observed" : "Not yet loaded"}
            </p>
            {badge(
              b.tagOutputState === "failed"
                ? "Output failed"
                : b.tagOutputState === "pending"
                  ? "Recording"
                  : "Completed",
            )}
          </div>
          <button
            disabled={disabled}
            onClick={() =>
              desk.command(
                "reprintDocument",
                {
                  documentId: b.id,
                  documentKind: "bag",
                  deviceId: printer!.id,
                },
                { documentRevision: b.revision },
              )
            }
          >
            Reprint bag tag
          </button>
        </div>
      ))}
      {s.printJobs
        .filter((j) => bags.some((b) => b.id === j.documentId))
        .map((j) => (
          <div className="job-line" key={j.id}>
            {badge(
              j.state === "failed"
                ? "Output failed"
                : j.state === "pending"
                  ? "Recording"
                  : "Completed",
            )}{" "}
            {j.deviceId} {j.failureReason}
          </div>
        ))}
    </section>
  );
}
export function History({
  desk,
  reservation,
  flight,
}: {
  desk: Desk;
  reservation: Reservation | undefined;
  flight?: Flight;
}) {
  const [historyPage, setHistoryPage] = useState<HistoryPage>({ entries: [] });
  const { entries, nextBefore } = historyPage;
  const [loading, setLoading] = useState(false),
    [error, setError] = useState("");
  const historyScope = useRef("");
  const lifetime = useRef<HistoryLifetime | null>(null);
  useEffect(() => {
    const token = new HistoryLifetime(
      `${desk.snapshot!.runId}:${reservation?.id}`,
    );
    lifetime.current = token;
    return () => token.close();
  }, [desk.snapshot!.runId, reservation?.id]);
  const runId = desk.snapshot!.runId;
  const historyLegs = desk.snapshot!.state.passengerLegs.filter((leg) =>
    reservation?.passengerIds.includes(leg.passengerId),
  );
  const historyFlight =
    flight && historyLegs.some((leg) => leg.flightLegId === flight.id)
      ? flight
      : desk.snapshot!.state.flights.find(
          (candidate) => candidate.id === historyLegs[0]?.flightLegId,
        );
  const historyZone = desk.snapshot!.state.stations.find(
    (station) =>
      station.code ===
      (historyFlight?.departureStation ?? desk.workstation?.station),
  )?.timeZone;
  const sequence = desk.view!.appliedSequence;
  const renderedScope = useRef(`${runId}:${reservation?.id}`);
  renderedScope.current = `${runId}:${reservation?.id}`;
  useEffect(() => {
    let alive = true;
    const scope = `${runId}:${reservation?.id}`;
    const sameScope = historyScope.current === scope;
    historyScope.current = scope;
    if (!sameScope) {
      setHistoryPage({ entries: [] });
      setError("");
    }
    if (!reservation) {
      setHistoryPage({ entries: [] });
      return;
    }
    setLoading(true);
    desk
      .request(
        `/runs/${runId}/history?reservationId=${encodeURIComponent(reservation.id)}`,
      )
      .then((raw) => {
        const history = operationalHistorySchema.parse(raw);
        if (history.runId !== runId || history.reservationId !== reservation.id)
          throw Error("History context changed. Open the reservation again.");
        if (!alive) return;
        setHistoryPage((previous) =>
          sameScope
            ? refreshHistory(previous, {
                entries: history.entries,
                nextBefore: history.nextBefore,
              })
            : { entries: history.entries, nextBefore: history.nextBefore },
        );
        setError("");
      })
      .catch((e) => {
        if (alive) setError((e as Error).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [runId, reservation?.id, sequence]);
  const older = async () => {
    if (!reservation || nextBefore === undefined) return;
    const token = lifetime.current;
    const requestedBefore = nextBefore;
    if (!token?.accepts(lifetime.current, renderedScope.current)) return;
    setLoading(true);
    try {
      const raw = await desk.request(
        `/runs/${runId}/history?reservationId=${encodeURIComponent(reservation.id)}&before=${requestedBefore}`,
      );
      if (!token.accepts(lifetime.current, renderedScope.current)) return;
      const history = operationalHistorySchema.parse(raw);
      if (history.runId !== runId || history.reservationId !== reservation.id)
        throw Error("History context changed. Open the reservation again.");
      setHistoryPage((previous) =>
        appendHistory(
          previous,
          { entries: history.entries, nextBefore: history.nextBefore },
          requestedBefore,
        ),
      );
      setError("");
    } catch (e) {
      if (token.accepts(lifetime.current, renderedScope.current))
        setError((e as Error).message);
    } finally {
      if (token.accepts(lifetime.current, renderedScope.current))
        setLoading(false);
    }
  };
  return (
    <section className="reservation-history">
      <div className="sheet-heading">
        <h2>
          Reservation history{reservation ? ` · ${reservation.locator}` : ""}
        </h2>
        {loading && badge("Loading")}
      </div>
      {error && (
        <p className="notice" role="status">
          {error}
        </p>
      )}
      {!reservation ? (
        <p>Select a reservation to view its history.</p>
      ) : (
        <>
          <table>
            <thead>
              <tr>
                <th>Simulation time</th>
                <th>Action and attribution</th>
                <th>Result and context</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.sequence}>
                  <td>{time(entry.simulationTime, historyZone)}</td>
                  <td>
                    <strong>{entry.command.replace(/([A-Z])/g, " $1")}</strong>
                    <div>
                      {entry.actorKind} · {entry.actorId}
                    </div>
                    <div>Workstation {entry.workstationId}</div>
                  </td>
                  <td>
                    {badge(
                      entry.outcome.status === "committed"
                        ? "Completed"
                        : "Review required",
                    )}
                    <p>{entry.outcome.message}</p>
                    <dl>
                      {entry.facts.map((fact, index) => (
                        <div key={index}>
                          <dt>{fact.label}</dt>
                          <dd>{fact.value}</dd>
                        </div>
                      ))}
                    </dl>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!loading && !entries.length && (
            <p>No operations have been recorded for this reservation.</p>
          )}
          {nextBefore !== undefined && (
            <button disabled={loading} onClick={older}>
              Load older history
            </button>
          )}
        </>
      )}
    </section>
  );
}
