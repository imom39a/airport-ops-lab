import { createHash, randomUUID } from "node:crypto";
import type { ConnectedRecord } from "../../../packages/contracts/src/integrations.js";
import { stationBoardRequestSchema, stationBoardEnvelopeSchema, stationFlightDetailSchema, stationReadContextRequestSchema, stationReadContextSchema, type StationMovement, type StationCoverageBinding, type StationBoardEnvelope } from "../../../packages/contracts/src/station-board.js";
import type { IntegrationContext, IntegrationRuntime } from "./integrations/runtime.js";
import { HttpError, canonical } from "./auth.js";
import type { Store } from "./store.js";

export interface StationReadSource {
  records: Array<ConnectedRecord & { movementScope?: { departures?: string; arrivals?: string }; arrivalActualValid?: boolean; upcomingEligible?: { departures: boolean; arrivals: boolean } }>;
  generation: number;
  stations: Array<{ code: string; timeZone: string | null }>;
  clock: { basis: "simulation" | "service"; time: string; state: "paused" | "running" };
  runId?: string;
  sourceContext?: unknown;
  bindings?: ReturnType<IntegrationRuntime["stationSource"]>["bindings"];
  servicing?: { gate: boolean; lobby: boolean };
}
const hash = (value: unknown) => createHash("sha256").update(canonical(value)).digest("hex").slice(0, 32);
const text = (value: unknown) => typeof value === "string" ? value : null;
function authorizeStationRead(ctx: IntegrationContext, station: string) {
  ctx.authorize();
  if (ctx.capabilities && !ctx.capabilities.includes("*") && !ctx.capabilities.includes("flight.read"))
    throw new HttpError(403, "FLIGHT_READ_REQUIRED", "Station movement reads require flight.read permission.");
  if (!ctx.stations.includes("*") && !ctx.stations.includes(station))
    throw new HttpError(403, "STATION_SCOPE_REQUIRED", "Choose an authorized station.");
}
const stationContextId = (ctx: IntegrationContext, source: StationReadSource) => hash({ workspace: ctx.workspaceId, actor: ctx.actorId, visibility: ctx.visibilityVersion, capabilities: ctx.capabilities, airlines: ctx.airlines, stations: ctx.stations, generation: source.generation, run: source.runId, sources: source.sourceContext, servicing: source.servicing });

/** Completion reuses movement-purpose authority without requiring passenger servicing access. */
export function stationReadContext(ctx: IntegrationContext, source: StationReadSource, input: unknown) {
  const request = stationReadContextRequestSchema.parse(input);
  authorizeStationRead(ctx, request.station);
  const contextId = stationContextId(ctx, source);
  if (request.contextId !== contextId) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "The source or authorized view changed. Refresh the board.");
  return stationReadContextSchema.parse({ contractVersion: 1, workspaceId: ctx.workspaceId, station: request.station, contextId, generation: source.generation, ...(source.runId ? { runId: source.runId } : {}) });
}
function localDate(instant: string | number, zone: string) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(instant));
}
function dateStart(date: string, zone: string) {
  const midnight = Date.parse(`${date}T00:00:00.000Z`);
  let low = midnight - 36 * 3600000, high = midnight + 36 * 3600000;
  while (low < high) { const mid = Math.floor((low + high) / 2); if (localDate(mid, zone) < date) low = mid + 1; else high = mid; }
  return low;
}
function localClock(instant: string | number, zone: string) {
  return new Intl.DateTimeFormat("en-GB", { timeZone: zone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(instant));
}
function localMovement(instant: string, zone: string) {
  const offset = new Intl.DateTimeFormat("en", { timeZone: zone, timeZoneName: "shortOffset" }).formatToParts(new Date(instant)).find((part) => part.type === "timeZoneName")!.value;
  return { date: localDate(instant, zone), time: localClock(instant, zone), offset };
}
export function stationBoard(ctx: IntegrationContext, source: StationReadSource, input: unknown, page?: (view: StationBoardEnvelope, rows: StationMovement[]) => StationBoardEnvelope) {
  ctx.authorize();
  const query = stationBoardRequestSchema.parse(input);
  authorizeStationRead(ctx, query.station);
  const station = source.stations.find((station) => station.code === query.station) ?? { code: query.station, timeZone: null };
  const date = query.mode === "calendar" ? query.date ?? (station.timeZone ? localDate(source.clock.time, station.timeZone) : undefined) : undefined;
  if (date) query.date = date;
  if (query.mode === "upcoming") delete query.date;
  const interval = query.mode === "upcoming" ? { start: source.clock.time, end: new Date(Date.parse(source.clock.time) + query.hours * 3600000).toISOString() } : station.timeZone && date ? { start: new Date(dateStart(date, station.timeZone)).toISOString(), end: new Date(dateStart(new Date(Date.parse(`${date}T12:00:00.000Z`) + 86400000).toISOString().slice(0, 10), station.timeZone)).toISOString() } : { start: null, end: null };
  if (query.mode === "calendar" && query.startTime && query.endTime && station.timeZone && interval.start && interval.end) {
    const formatter = new Intl.DateTimeFormat("en-GB", { timeZone: station.timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
    let start: number | undefined, end: number | undefined;
    for (let time = Date.parse(interval.start); time < Date.parse(interval.end); time += 60000) {
      const clock = formatter.format(new Date(time));
      if (clock >= query.startTime && clock < query.endTime) { start ??= time; end = time + 60000; }
    }
    interval.start = new Date(start ?? Date.parse(interval.end)).toISOString();
    interval.end = new Date(end ?? Date.parse(interval.end)).toISOString();
  }
  const contextId = stationContextId(ctx, source);
  const rows: StationMovement[] = [];
  for (const record of source.records) {
    if (record.kind !== "flightLeg") continue;
    const data = record.data;
    for (const direction of ["departures", "arrivals"] as const) {
      if (query.direction !== "both" && direction !== query.direction) continue;
      const visibleStation = record.movementScope ? record.movementScope[direction] : direction === "departures" ? data.departureStation ?? record.station : data.arrivalStation;
      if (visibleStation !== query.station) continue;
      const scheduled = text(data[direction === "departures" ? "scheduledDeparture" : "scheduledArrival"]);
      const estimated = text(data[direction === "departures" ? "estimatedDeparture" : "estimatedArrival"]);
      const reportedActual = text(data[direction === "departures" ? "actualDeparture" : "actualArrival"]);
      const arrivalUnconfirmed = direction === "arrivals" && (record.arrivalActualValid === false || record.arrivalActualValid === undefined && (data.movementStatus === "diverted" && data.actualArrivalStation !== query.station || data.actualArrivalStation !== undefined && data.actualArrivalStation !== query.station));
      const actual = arrivalUnconfirmed ? null : reportedActual;
      const scheduleDate = scheduled && station.timeZone ? localDate(scheduled, station.timeZone) : null;
      const effective = estimated ?? scheduled;
      if (query.mode === "calendar" && scheduleDate && date && scheduleDate !== date) continue;
      if (query.mode === "calendar" && scheduled && station.timeZone && query.startTime && query.endTime) {
        const clock = localClock(scheduled, station.timeZone);
        if (clock < query.startTime || clock >= query.endTime) continue;
      }
      if (query.mode === "upcoming" && (record.upcomingEligible?.[direction] === false || actual || data.movementStatus === "canceled" || effective && Date.parse(effective) >= Date.parse(interval.end!))) continue;
      const group = query.mode === "upcoming" ? !effective ? "time-unavailable" : Date.parse(effective) < Date.parse(interval.start!) ? "overdue" : "upcoming" : scheduleDate ? "dated" : "date-unavailable";
      rows.push({
        reference: { workspaceId: ctx.workspaceId, namespace: record.provenance.namespace, recordId: record.id, externalId: record.externalId, contextId, ...(source.runId ? { runId: source.runId } : {}) },
        direction, group,
        flight: { operatingCarrier: text(data.operatingCarrier), operatingFlightNumber: text(data.operatingFlightNumber), displayFlight: text(data.displayFlight), originDate: text(data.originDate), departureStation: text(data.departureStation), arrivalStation: text(data.arrivalStation), aircraftId: text(data.aircraftId) },
        movement: { semantics: "gate", scheduled, estimated, actual, gate: direction === "departures" ? text(data.gate) : text(data.arrivalGate) ?? text(data.arrivalStand), scheduleDate, local: scheduled && station.timeZone ? localMovement(scheduled, station.timeZone) : null, effective: estimated ?? scheduled, effectiveBasis: estimated ? "estimated" : scheduled ? "scheduled" : null, varianceMinutes: scheduled && (actual ?? estimated) ? (Date.parse((actual ?? estimated)!) - Date.parse(scheduled)) / 60000 : null, varianceBasis: scheduled && (actual ?? estimated) ? actual ? "actual" : "estimated" : null, status: data.movementStatus === "scheduled" || data.movementStatus === "canceled" || data.movementStatus === "diverted" ? data.movementStatus : null },
        source: { connectionId: record.provenance.connectionId, namespace: record.provenance.namespace, mappingVersion: record.provenance.mappingVersion, configurationVersion: record.provenance.configurationVersion, observedAt: record.provenance.sourceMetadata?.observedAt === "unavailable" ? null : record.provenance.sourceObservedAt, ingestedAt: record.provenance.ingestedAt, revision: record.provenance.sourceMetadata?.revision === "unavailable" ? null : record.provenance.sourceRevision, ordering: record.provenance.sourceMetadata?.ordering ?? "per-entity" },
        workflows: { gate: !!source.runId && direction === "departures" && !!source.servicing?.gate, lobby: !!source.runId && direction === "departures" && !!source.servicing?.lobby },
      });
    }
  }
  rows.sort((a, b) => {
    const rank = (row: StationMovement) => row.group === "dated" || row.group === "upcoming" ? 0 : row.group === "overdue" ? 1 : 2;
    const left = query.mode === "upcoming" ? a.movement.effective : a.movement.scheduled, right = query.mode === "upcoming" ? b.movement.effective : b.movement.scheduled;
    return rank(a) - rank(b) || (left && right ? Date.parse(left) - Date.parse(right) : left ? -1 : right ? 1 : 0) || a.reference.recordId.localeCompare(b.reference.recordId) || a.direction.localeCompare(b.direction);
  });
  const directions = query.direction === "both" ? ["departures", "arrivals"] as const : [query.direction];
  const bindings: StationCoverageBinding[] = (source.bindings ?? []).filter((binding) => binding.station === query.station).flatMap((binding) => directions.map((direction) => {
    const declaredCoverage = binding.declaration?.[direction] ?? "unknown";
    return { connectionId: binding.connectionId, namespace: binding.namespace, airline: binding.airline, station: binding.station, direction, interval, mappingVersion: binding.mappingVersion, configurationVersion: binding.configurationVersion, declaredCoverage, state: !binding.observationReady ? "unknown" as const : (binding.observationCoverage === "partial" || binding.health.state !== "healthy" || binding.freshness.stale || binding.ingestionPaused && !source.runId) && declaredCoverage === "complete" ? "partial" as const : declaredCoverage, ready: binding.ready, ingestionPaused: binding.ingestionPaused, health: { state: binding.health.state, code: binding.health.code ?? null, lastSuccessAt: binding.health.lastSuccessAt ?? null, upstreamObservedAt: binding.health.upstreamObservedAt ?? null }, freshness: binding.freshness };
  }));
  const airlines = ctx.airlines.includes("*") ? [...new Set(bindings.map((binding) => binding.airline))] : ctx.airlines;
  const states = airlines.flatMap((airline) => directions.map((direction) => bindings.find((binding) => binding.airline === airline && binding.direction === direction)?.state ?? "unknown"));
  const declared = source.runId ? "complete" : !states.length || states.every((state) => state === "unknown") ? "unknown" : states.every((state) => state === "complete") ? "complete" : "partial";
  const coverage = query.mode === "calendar" && !station.timeZone ? "unknown" : declared === "complete" && rows.some((row) => row.group === "date-unavailable" || row.group === "time-unavailable") ? "partial" : declared;
  const unavailableTotal = rows.filter((row) => row.group === "date-unavailable" || row.group === "time-unavailable").length;
  const view = stationBoardEnvelopeSchema.parse({ contractVersion: 1, workspaceId: ctx.workspaceId, sourceMode: source.runId ? "emulator" : "connected", contextId, generation: source.generation, ...(source.runId ? { runId: source.runId } : {}), station, stations: source.stations, clock: source.clock, query, rows: rows.slice(0, query.limit), collection: { complete: rows.length <= query.limit, total: rows.length, matchedTotal: rows.length - unavailableTotal, unavailableTotal }, coverage: { state: coverage, bindings, interval, airlines, directions } });
  return page ? page(view, rows) : view;
}

/** A page snapshot lasts one minute and is bound to current facts, grants and owners. */
export class StationBoardReader {
  constructor(private store: Store, private now: () => number) {
    store.db.exec("CREATE TABLE IF NOT EXISTS station_query_pages(id TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,signature TEXT NOT NULL,query_hash TEXT NOT NULL,value TEXT NOT NULL,expires INTEGER NOT NULL)");
  }
  read(ctx: IntegrationContext, source: StationReadSource, input: unknown) {
    ctx.authorize();
    const request = stationBoardRequestSchema.parse(input), { cursor, ...query } = request;
    const queryHash = hash(query);
    const zone = source.stations.find((station) => station.code === request.station)?.timeZone;
    // Empty successful polls renew observation times without replacing current facts or authority.
    const signature = hash({ tenant: ctx.tenantId, workspace: ctx.workspaceId, actor: ctx.actorId, visibility: ctx.visibilityVersion, airlines: ctx.airlines, stations: ctx.stations, capabilities: ctx.capabilities, generation: source.generation, run: source.runId, records: source.records, stationsMetadata: source.stations, context: source.sourceContext, servicing: source.servicing, bindings: source.bindings?.map((binding) => ({ connectionId: binding.connectionId, health: { state: binding.health.state, code: binding.health.code }, stale: binding.freshness.stale, ready: binding.ready, ingestionPaused: binding.ingestionPaused })), simulationTime: source.runId ? source.clock.time : undefined, defaultDate: request.mode === "calendar" && !request.date && zone ? localDate(source.clock.time, zone) : undefined });
    let id: string, offset: number, saved: { view: StationBoardEnvelope; rows: StationMovement[] };
    if (cursor) {
      if (!/^[a-f0-9-]{36}:\d+$/.test(cursor)) throw new HttpError(400, "CURSOR_INVALID", "Use the complete opaque station query cursor.");
      const [pageId, index] = cursor.split(":");
      const row = this.store.get("SELECT * FROM station_query_pages WHERE id=? AND tenant_id=?", pageId, ctx.tenantId);
      if (!row || row.expires <= this.now()) throw new HttpError(410, "CURSOR_EXPIRED", "The station page snapshot expired. Start a fresh query.");
      if (row.signature !== signature || row.query_hash !== queryHash) throw new HttpError(409, "VIEW_REPLACEMENT_REQUIRED", "The query, authorized facts or source owners changed. Start a fresh query.");
      saved = JSON.parse(row.value); id = pageId!; offset = Number(index);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= saved.rows.length || offset % request.limit !== 0) throw new HttpError(400, "CURSOR_INVALID", "The station page position is invalid.");
    } else {
      if (source.records.length > 10000) throw new HttpError(422, "STATION_INVENTORY_LIMIT", "This station view exceeds the declared ten thousand flight inventory bound. Narrow its authorized source scope.");
      let captured: { view: StationBoardEnvelope; rows: StationMovement[] } | undefined;
      stationBoard(ctx, source, query, (view, rows) => { captured = { view, rows }; return view; });
      saved = captured!; id = randomUUID(); offset = 0;
      if (saved.rows.length > request.limit) {
        this.store.run("DELETE FROM station_query_pages WHERE expires<=?", this.now());
        this.store.run("INSERT INTO station_query_pages VALUES(?,?,?,?,?,?)", id, ctx.tenantId, signature, queryHash, JSON.stringify(saved), this.now() + 60000);
        this.store.run("DELETE FROM station_query_pages WHERE id NOT IN (SELECT id FROM station_query_pages ORDER BY expires DESC,id DESC LIMIT 100)");
      }
    }
    ctx.authorize();
    const next = offset + request.limit;
    return stationBoardEnvelopeSchema.parse({ ...saved.view, rows: saved.rows.slice(offset, next), collection: { ...saved.view.collection, complete: next >= saved.rows.length, ...(next < saved.rows.length ? { nextCursor: `${id}:${next}` } : {}) } });
  }
}

export function stationFlightDetail(ctx: IntegrationContext, source: StationReadSource, reference: { station: string; recordId: string; namespace: string; contextId: string }) {
  const record = source.records.find((record) => record.id === reference.recordId && record.provenance.namespace === reference.namespace && record.kind === "flightLeg");
  if (!record) throw new HttpError(404, "FLIGHT_NOT_FOUND", "Choose an exact flight in the current authorized station view.");
  const departureStation = record.movementScope ? record.movementScope.departures : record.data.departureStation ?? record.station;
  const direction = departureStation === reference.station ? "departures" : "arrivals";
  const scheduled = text(record.data[direction === "departures" ? "scheduledDeparture" : "scheduledArrival"]);
  const zone = source.stations.find((station) => station.code === reference.station)?.timeZone;
  const board = stationBoard(ctx, { ...source, records: [record] }, { station: reference.station, ...(scheduled && zone ? { date: localDate(scheduled, zone) } : {}) });
  if (reference.contextId !== board.contextId) throw new HttpError(409, "VIEW_SCOPE_CHANGED", "The source or authorized view changed. Refresh the board.");
  const movement = board.rows[0];
  if (!movement) throw new HttpError(404, "FLIGHT_NOT_FOUND", "The flight is outside the selected station.");
  return stationFlightDetailSchema.parse({ contractVersion: 1, contextId: board.contextId, movement, runway: { takeoff: text(record.data.actualTakeoff), landing: text(record.data.actualLanding) } });
}
