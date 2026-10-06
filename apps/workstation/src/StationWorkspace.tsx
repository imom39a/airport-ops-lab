import { Plane, MapPin, SlidersHorizontal, Home, Clock3 } from "lucide-react";
import type { ReactNode, MutableRefObject } from "react";
import type {
  StationMovement,
  StationFlightReference,
} from "@airline/contracts";
import type { Desk } from "./presentation";
import type { Workspace } from "./platform-api";
import { useStation, type StationCache } from "./station-api";

const timeFormats = new Map<
  string,
  {
    date: Intl.DateTimeFormat;
    clock: Intl.DateTimeFormat;
    offset: Intl.DateTimeFormat;
    fullClock: Intl.DateTimeFormat;
  }
>();
function formats(zone: string) {
  let result = timeFormats.get(zone);
  if (!result) {
    result = {
      date: new Intl.DateTimeFormat("en-CA", {
        timeZone: zone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }),
      clock: new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }),
      offset: new Intl.DateTimeFormat("en", {
        timeZone: zone,
        timeZoneName: "shortOffset",
      }),
      fullClock: new Intl.DateTimeFormat("en-GB", {
        timeZone: zone,
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZoneName: "shortOffset",
      }),
    };
    timeFormats.set(zone, result);
  }
  return result;
}
export function stationTime(instant: string | null, zone: string | null) {
  if (!instant) return "Unavailable";
  if (!zone) return `${instant.slice(0, 16).replace("T", " ")} UTC`;
  const date = formats(zone).date.format(new Date(instant));
  const clock = formats(zone).fullClock.format(new Date(instant));
  return `${date} · ${clock}`;
}
const groupNames = {
  dated: "Scheduled movements",
  upcoming: "Upcoming movements",
  overdue: "Movement confirmation overdue",
  "date-unavailable": "Date unavailable",
  "time-unavailable": "Time unavailable",
};
const unavailableFact = <span className="station-unavailable">Unavailable</span>;
function MovementTime({
  instant,
  zone,
  scheduleDate,
}: {
  instant: string | null;
  zone: string | null;
  scheduleDate: string | null;
}) {
  if (!instant) return unavailableFact;
  const date = zone
    ? formats(zone).date.format(new Date(instant))
    : instant.slice(0, 10);
  const clock = zone
    ? formats(zone).clock.format(new Date(instant))
    : instant.slice(11, 16);
  const offset = zone
    ? formats(zone)
        .offset.formatToParts(new Date(instant))
        .find((part) => part.type === "timeZoneName")?.value
    : "UTC";
  return (
    <time dateTime={instant} title={stationTime(instant, zone)}>
      <b>{clock}</b>
      <small>
        {date !== scheduleDate && (
          <span className="station-movement-date">{date}</span>
        )}
        {offset}
      </small>
    </time>
  );
}
const identity = (row: StationMovement) =>
  row.flight.displayFlight ??
  (row.flight.operatingFlightNumber
    ? `${row.flight.operatingCarrier ?? ""}${row.flight.operatingFlightNumber}`
    : "Flight unavailable");
function MovementTable({
  direction,
  rows,
  zone,
  onDetail,
  changingQuery,
}: {
  direction: "departures" | "arrivals";
  rows: StationMovement[];
  zone: string | null;
  onDetail: (reference: StationFlightReference) => void;
  changingQuery: boolean;
}) {
  const name = direction === "departures" ? "Departures" : "Arrivals";
  return (
    <section className="sheet station-direction">
      <div className="sheet-heading">
        <h2>{name}</h2>
        <span>
          {
            rows.filter(
              (row) =>
                row.group !== "date-unavailable" &&
                row.group !== "time-unavailable",
            ).length
          }{" "}
          matching records
        </span>
      </div>
      <div
        className="station-table-scroll"
        role="region"
        aria-label={`${name} table scroll`}
        tabIndex={0}
      >
        <table aria-label={name}>
          <thead>
            <tr>
              <th>Flight · origin date</th>
              <th>Aircraft</th>
              <th>Scheduled gate</th>
              <th>Estimated gate</th>
              <th>Actual gate</th>
              <th>Variance</th>
              <th>{direction === "departures" ? "To" : "From"}</th>
              <th>Gate / stand</th>
              <th>Status · source</th>
              <th>Details</th>
            </tr>
          </thead>
          {(Object.keys(groupNames) as StationMovement["group"][])
            .filter((group) => rows.some((row) => row.group === group))
            .map((group) => (
              <tbody key={group} aria-label={groupNames[group]}>
                <tr className="station-group">
                  <th colSpan={10}>
                    <h3>{groupNames[group]}</h3>
                  </th>
                </tr>
                {rows
                  .filter((row) => row.group === group)
                  .map((row) => (
                    <tr
                      key={`${row.reference.namespace}:${row.reference.recordId}:${direction}`}
                      data-flight-id={row.reference.externalId}
                    >
                      <td>
                        <strong>{identity(row)}</strong>
                        <small>
                          {row.flight.originDate ?? "Origin date unavailable"}
                        </small>
                      </td>
                      <td>{row.flight.aircraftId ?? unavailableFact}</td>
                      <td>
                        <MovementTime
                          instant={row.movement.scheduled}
                          zone={zone}
                          scheduleDate={row.movement.scheduleDate}
                        />
                      </td>
                      <td>
                        <MovementTime
                          instant={row.movement.estimated}
                          zone={zone}
                          scheduleDate={row.movement.scheduleDate}
                        />
                        {row.movement.effectiveBasis === "scheduled" && (
                          <small>Scheduled fallback</small>
                        )}
                      </td>
                      <td>
                        <MovementTime
                          instant={row.movement.actual}
                          zone={zone}
                          scheduleDate={row.movement.scheduleDate}
                        />
                      </td>
                      <td>
                        {row.movement.varianceMinutes === null
                          ? unavailableFact
                          : row.movement.varianceMinutes === 0
                            ? `No variance (0 min) · ${row.movement.varianceBasis === "actual" ? "Actual" : "Estimated"}`
                            : `${Math.abs(row.movement.varianceMinutes)} min ${row.movement.varianceMinutes < 0 ? "early" : "late"} · ${row.movement.varianceBasis === "actual" ? "Actual" : "Estimated"}`}
                      </td>
                      <td>
                        {(direction === "departures"
                          ? row.flight.arrivalStation
                          : row.flight.departureStation) ?? unavailableFact}
                      </td>
                      <td>{row.movement.gate ?? unavailableFact}</td>
                      <td>
                        {row.movement.status ?? "Status unavailable"}
                        <small>
                          {row.group === "overdue"
                            ? "Movement confirmation overdue"
                            : row.group === "date-unavailable"
                              ? "Date unavailable"
                              : row.group === "time-unavailable"
                                ? "Time unavailable"
                                : ""}
                        </small>
                        <details className="station-row-source">
                          <summary>
                            {row.source.namespace.startsWith("synthetic:")
                              ? "Emulator"
                              : row.source.namespace}{" "}
                            · mapping {row.source.mappingVersion}
                          </summary>
                          <small>
                            Namespace {row.source.namespace} · configuration{" "}
                            {row.source.configurationVersion} · revision{" "}
                            {row.source.revision ?? "Unavailable"} · observed{" "}
                            {row.source.observedAt ?? "Unavailable"} · locally
                            ingested {row.source.ingestedAt} · ordering{" "}
                            {row.source.ordering}
                          </small>
                        </details>
                      </td>
                      <td>
                        <button
                          disabled={changingQuery}
                          onClick={() => onDetail(row.reference)}
                        >
                          Flight details
                        </button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            ))}
        </table>
      </div>
    </section>
  );
}
export function StationWorkspace({
  desk,
  workspace,
  runId,
  initialStation,
  cache,
  clientContext,
  onWorkspaces,
  onDesk,
  onWorkflow,
}: {
  desk: Desk;
  workspace: Workspace;
  runId?: string;
  initialStation: string;
  cache: MutableRefObject<StationCache | null>;
  clientContext: ReactNode;
  onWorkspaces: () => void;
  onDesk?: () => Promise<void>;
  onWorkflow?: (
    reference: StationFlightReference,
    mode: "gate" | "lobby",
    stillCurrent: () => boolean,
  ) => Promise<void>;
}) {
  const board = useStation(desk, workspace.id, runId, initialStation, cache);
  const { draft, view } = board;
  const selectedZone = view?.stations.find(
    (station) => station.code === draft.station,
  )?.timeZone;
  const stations = [
    ...new Set([
      initialStation,
      ...workspace.stations.filter((code) => code !== "*"),
      ...(view?.stations.map((station) => station.code) ?? []),
    ]),
  ];
  const shiftDate = (days: number) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.date)) return board.apply();
    const date = new Date(`${draft.date}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    const next = { ...draft, date: date.toISOString().slice(0, 10) };
    board.edit({ date: next.date });
    board.apply(next);
  };
  return (
    <div className="app station-app">
      <header className="topbar">
        <div className="brand">
          <span className="brandmark">
            <Plane size={18} />
          </span>
          <b>AIRLINE OPS LAB</b>
          <span className="sim-label">
            {workspace.mode === "connected"
              ? "CONNECTED"
              : workspace.mode === "training"
                ? "TRAINING"
                : "SIMULATION"}
          </span>
        </div>
        <div className="run-context" aria-label="Station workspace context">
          <strong>{workspace.name}</strong>
          <span>
            {workspace.role.replaceAll("-", " ")} · source generation{" "}
            {view?.generation ?? workspace.sourceGeneration}
          </span>
        </div>
        <div className="clock">
          <Clock3 size={15} />
          <strong>
            {view
              ? stationTime(view.clock.time, view.station.timeZone)
              : "Loading clock"}
          </strong>
          <span>
            {workspace.mode === "connected"
              ? "Service clock"
              : `Simulation · ${view?.clock.state ?? "loading"}`}
          </span>
        </div>
      </header>
      <nav className="rail" aria-label="Workspaces">
        <button className="active" aria-current="page">
          <MapPin size={21} />
          <span>Station</span>
        </button>
        {onDesk && (
          <button
            onClick={() =>
              void onDesk().catch((error) => board.reportError(error.message))
            }
          >
            <Home size={21} />
            <span>Home</span>
          </button>
        )}
        <button onClick={onWorkspaces}>
          <SlidersHorizontal size={21} />
          <span>Workspaces</span>
        </button>
      </nav>
      <div className="workarea">
        <div className="operating-context">{clientContext}</div>
        <main className="operational-main station-main">
          <div className="page-heading">
            <div>
              <div className="eyebrow">
                {view?.query.station ?? board.applied.station} · STATION
                OVERVIEW
              </div>
              <h1>Station arrivals and departures</h1>
              <p>
                Scheduled and observed gate movements. Flight servicing keeps
                its own access.
              </p>
            </div>
            <button onClick={() => void board.refresh()}>
              Refresh flights
            </button>
          </div>
          <form
            className="sheet station-filters"
            onSubmit={(event) => {
              event.preventDefault();
              board.apply();
            }}
          >
            <label>
              Station
              <select
                aria-label="Station"
                value={draft.station}
                onChange={(event) =>
                  board.edit({
                    station: event.target.value,
                    ...(!view?.stations.find(
                      (station) => station.code === event.target.value,
                    )?.timeZone
                      ? { date: "", range: false }
                      : {}),
                  })
                }
              >
                {stations.map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </select>
            </label>
            <label>
              Direction
              <select
                aria-label="Direction"
                value={draft.direction}
                onChange={(event) =>
                  board.edit({
                    direction: event.target.value as typeof draft.direction,
                  })
                }
              >
                <option value="both">Both</option>
                <option value="departures">Departures</option>
                <option value="arrivals">Arrivals</option>
              </select>
            </label>
            <label>
              Time window
              <select
                aria-label="Time window"
                value={draft.mode === "calendar" ? "calendar" : draft.hours}
                onChange={(event) =>
                  board.edit(
                    event.target.value === "calendar"
                      ? { mode: "calendar" }
                      : {
                          mode: "upcoming",
                          hours: Number(event.target.value) as 2 | 4 | 8,
                        },
                  )
                }
              >
                <option value="calendar">All day / calendar</option>
                <option value="2">Next 2 hours</option>
                <option value="4">Next 4 hours</option>
                <option value="8">Next 8 hours</option>
              </select>
            </label>
            <label>
              Station date
              <input
                type="date"
                value={draft.date}
                disabled={draft.mode !== "calendar" || !selectedZone}
                onChange={(event) => board.edit({ date: event.target.value })}
              />
            </label>
            <div className="station-date-actions">
              <button
                type="button"
                disabled={draft.mode !== "calendar" || !selectedZone}
                onClick={() => shiftDate(-1)}
                aria-label="Previous day"
              >
                ←
              </button>
              <button
                type="button"
                disabled={draft.mode !== "calendar" || !selectedZone}
                onClick={() => board.apply(draft, true)}
              >
                Today
              </button>
              <button
                type="button"
                disabled={draft.mode !== "calendar" || !selectedZone}
                onClick={() => shiftDate(1)}
                aria-label="Next day"
              >
                →
              </button>
            </div>
            <label className="station-range-choice">
              <input
                type="checkbox"
                checked={draft.range}
                disabled={draft.mode !== "calendar" || !selectedZone}
                onChange={(event) =>
                  board.edit({ range: event.target.checked })
                }
              />
              Same-day range
            </label>
            {draft.range && (
              <>
                <label>
                  From time
                  <input
                    type="time"
                    value={draft.startTime}
                    disabled={draft.mode !== "calendar" || !selectedZone}
                    onChange={(event) =>
                      board.edit({ startTime: event.target.value })
                    }
                  />
                </label>
                <label>
                  To time
                  <input
                    type="time"
                    value={draft.endTime}
                    disabled={draft.mode !== "calendar" || !selectedZone}
                    onChange={(event) =>
                      board.edit({ endTime: event.target.value })
                    }
                  />
                </label>
              </>
            )}
            <button className="primary">Get flights</button>
          </form>
          {board.error && (
            <div className="notice" role="alert">
              {board.error}
            </div>
          )}
          {onDesk && desk.snapshot?.run.status === "replaced" && (
            <div className="notice">
              <p>
                This run was reset. Join its replacement to read current
                movements.
              </p>
              <button
                onClick={() =>
                  void desk
                    .rejoin()
                    .catch((error) => board.reportError(error.message))
                }
              >
                Join replacement run
              </button>
            </div>
          )}
          <div className="station-query" role="status">
            {board.loading ? "Refreshing flights. " : ""}
            {view
              ? `Applied: ${view.query.station} · ${view.query.direction} · ${view.query.mode === "calendar" ? (view.query.date ?? "Date unavailable") : `Next ${view.query.hours} hours`} · ${view.coverage.state} coverage · ${view.collection.matchedTotal} matches, ${view.collection.unavailableTotal} unavailable`
              : "Waiting for authorized movement facts."}
            {view && (
              <small>
                Collection{" "}
                {view.collection.complete ? "complete" : "incomplete"}:{" "}
                {view.rows.length} of {view.collection.total} records
              </small>
            )}
            {view?.coverage.interval.start && (
              <small>
                {stationTime(
                  view.coverage.interval.start,
                  view.station.timeZone,
                )}{" "}
                →{" "}
                {stationTime(view.coverage.interval.end, view.station.timeZone)}
              </small>
            )}
            {view && !view.station.timeZone && (
              <small>
                Station time zone unavailable. Calendar placement remains
                unavailable.
              </small>
            )}
          </div>
          {board.queryChanging && (
            <p>
              Previous results remain visible while the new query loads. Flight
              actions will be available when it arrives.
            </p>
          )}
          {view && !view.rows.length && (
            <p>
              {view.collection.complete && view.coverage.state === "complete"
                ? "No matching flights."
                : "No matching records are currently available from the feed. Coverage is incomplete or unknown."}
            </p>
          )}
          {(board.detailLoading || board.detail) && (
            <section
              className="sheet station-detail"
              role="region"
              aria-label="Station flight details"
            >
              <div className="sheet-heading">
                <h2>
                  {board.detail
                    ? identity(board.detail.movement)
                    : "Loading exact flight"}
                </h2>
                <button onClick={board.closeDetail}>
                  Close flight details
                </button>
              </div>
              {board.detail && (
                <>
                  <p>
                    {board.detail.movement.flight.departureStation} →{" "}
                    {board.detail.movement.flight.arrivalStation} · origin date{" "}
                    {board.detail.movement.flight.originDate ?? "Unavailable"}
                  </p>
                  <p>
                    <code>{board.detail.movement.reference.externalId}</code> ·{" "}
                    {board.detail.movement.reference.namespace}
                  </p>
                  <dl>
                    <div>
                      <dt>Scheduled gate</dt>
                      <dd>
                        {stationTime(
                          board.detail.movement.movement.scheduled,
                          view?.station.timeZone ?? null,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Estimated gate</dt>
                      <dd>
                        {stationTime(
                          board.detail.movement.movement.estimated,
                          view?.station.timeZone ?? null,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Actual gate</dt>
                      <dd>
                        {stationTime(
                          board.detail.movement.movement.actual,
                          view?.station.timeZone ?? null,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Gate / stand</dt>
                      <dd>
                        {board.detail.movement.movement.gate ?? "Unavailable"}
                      </dd>
                    </div>
                    <div>
                      <dt>Runway takeoff</dt>
                      <dd>
                        {stationTime(
                          board.detail.runway.takeoff,
                          view?.station.timeZone ?? null,
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt>Runway landing</dt>
                      <dd>
                        {stationTime(
                          board.detail.runway.landing,
                          view?.station.timeZone ?? null,
                        )}
                      </dd>
                    </div>
                  </dl>
                  <p>
                    Source {board.detail.movement.source.namespace} · mapping{" "}
                    {board.detail.movement.source.mappingVersion} ·
                    configuration{" "}
                    {board.detail.movement.source.configurationVersion} ·
                    observed{" "}
                    {board.detail.movement.source.observedAt ?? "Unavailable"} ·
                    ordering {board.detail.movement.source.ordering}
                  </p>
                  {onWorkflow &&
                    (["gate", "lobby"] as const)
                      .filter((mode) => board.detail!.movement.workflows[mode])
                      .map((mode) => (
                        <button
                          key={mode}
                          onClick={() => {
                            const reference = board.detail!.movement.reference;
                            void onWorkflow(reference, mode, () =>
                              board.isCurrent(reference),
                            ).catch((error) => {
                              if (board.isCurrent(reference))
                                board.reportError(error.message);
                            });
                          }}
                        >
                          Open {mode === "gate" ? "Gate" : "Lobby"}
                        </button>
                      ))}
                  {!onWorkflow ||
                  (!board.detail.movement.workflows.gate &&
                    !board.detail.movement.workflows.lobby) ? (
                    <p>
                      Read-only movement details. Passenger work requires
                      separate servicing access and supported data.
                    </p>
                  ) : null}
                </>
              )}
            </section>
          )}
          {view && (
            <div
              className={`station-directions ${view.query.direction !== "both" ? "station-single" : ""}`}
            >
              {view.coverage.directions.map((direction) => (
                <MovementTable
                  key={direction}
                  direction={direction}
                  rows={view.rows.filter((row) => row.direction === direction)}
                  zone={view.station.timeZone}
                  changingQuery={board.queryChanging}
                  onDetail={(reference) => void board.openDetail(reference)}
                />
              ))}
            </div>
          )}
          {view && (
            <details className="sheet station-coverage">
              <summary>
                Source coverage and freshness · {view.coverage.state}
              </summary>
              {view.coverage.bindings.map((binding) => (
                <div
                  key={`${binding.connectionId}:${binding.airline}:${binding.direction}`}
                >
                  <strong>
                    {binding.namespace} · {binding.airline} · {binding.station}{" "}
                    · {binding.direction}
                  </strong>
                  <p>
                    {binding.state} coverage · {binding.health.state} ·{" "}
                    {binding.ingestionPaused
                      ? "Ingestion paused"
                      : "Ingestion active"}{" "}
                    ·{" "}
                    {binding.freshness.ageMs === null
                      ? "Observation freshness unavailable"
                      : binding.freshness.stale
                        ? "Stale observations"
                        : "Within declared freshness limit"}
                  </p>
                  <small>
                    Mapping {binding.mappingVersion} · configuration{" "}
                    {binding.configurationVersion} · source observed{" "}
                    {binding.health.upstreamObservedAt ?? "Unavailable"} ·
                    synchronized {binding.health.lastSuccessAt ?? "Unavailable"}
                  </small>
                </div>
              ))}
            </details>
          )}
        </main>
      </div>
    </div>
  );
}
