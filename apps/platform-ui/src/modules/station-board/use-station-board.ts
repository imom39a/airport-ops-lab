import { useEffect, useMemo, useRef, useState } from "react";
import { stationBoardRequestSchema, type StationBoardEnvelope, type StationBoardRequest, type StationFlightDetail, type StationFlightReference, type ProductStationRuns } from "@airline/contracts";
import type { ModuleContext } from "../../platform/module-context";
import { createStationApi, StationError, changedStationContext } from "./api";

export interface StationDraft {
  station: string; direction: "both" | "departures" | "arrivals"; mode: "calendar" | "upcoming";
  date: string; startTime: string; endTime: string; range: boolean; hours: 2 | 4 | 8; limit: number;
}
const initialDraft = (station: string): StationDraft => ({ station, direction: "both", mode: "calendar", date: "", startTime: "00:00", endTime: "23:59", range: false, hours: 4, limit: 20 });
function query(draft: StationDraft): StationBoardRequest {
  return stationBoardRequestSchema.parse({ station: draft.station, direction: draft.direction, mode: draft.mode, hours: draft.hours, limit: draft.limit,
    ...(draft.mode === "calendar" ? { ...(draft.date ? { date: draft.date } : {}), ...(draft.range ? { startTime: draft.startTime, endTime: draft.endTime } : {}) } : {}),
  });
}
interface Intent { draft: StationDraft; applied: StationBoardRequest; runId?: string; contextId?: string }
// Only local intent is cached; every remount fetches and revalidates current data.
const intents = new Map<string, Intent>();
const remember = (key: string, value: Intent) => { intents.delete(key); intents.set(key, value); if (intents.size > 10) intents.delete(intents.keys().next().value!); };
const rowKey = (reference: StationFlightReference, direction: string) => `${reference.namespace}:${reference.recordId}:${direction}`;

/** Own domain requests, projections and drafts without changing shell authority. */
export function useStationBoard(context: ModuleContext, navigate: (path: string) => void) {
  const stationApi = useMemo(() => createStationApi(context.transport.realm), [context.transport.realm]);
  const firstStation = context.workspace.stations.find(station => station !== "*") ?? "*", saved = useRef(intents.get(context.contextKey));
  const [draft, setDraft] = useState(() => saved.current?.draft ?? initialDraft(firstStation));
  const [applied, setApplied] = useState(() => saved.current?.applied ?? query(initialDraft(firstStation)));
  const [runs, setRuns] = useState<ProductStationRuns["runs"]>([]), [runId, setRunId] = useState<string | undefined>();
  const [runsLoading, setRunsLoading] = useState(context.workspace.mode !== "connected");
  const [view, setView] = useState<StationBoardEnvelope | null>(null), [detail, setDetail] = useState<StationFlightDetail | null>(null);
  const [loading, setLoading] = useState(false), [detailLoading, setDetailLoading] = useState(false), [error, setError] = useState("");
  const [handoffLoading, setHandoffLoading] = useState(false);
  const current = useRef(context), active = useRef(false), installed = useRef(view), selectedRun = useRef(runId), latestDraft = useRef(draft);
  const selectedDetail = useRef<StationFlightDetail | null>(null);
  const draftVersion = useRef(0), boardSequence = useRef(0), detailSequence = useRef(0), runSequence = useRef(0);
  const boardRequest = useRef<AbortController | undefined>(undefined), detailRequest = useRef<AbortController | undefined>(undefined), runRequest = useRef<AbortController | undefined>(undefined);
  const requested = useRef(applied), pending = useRef(false), blocked = useRef(false), previousContext = useRef(saved.current?.contextId);
  // Cursors bind the exact wire query; refresh/remount use the resolved applied query.
  const pageQuery = useRef<StationBoardRequest | undefined>(undefined);
  const automaticRun = useRef(true);
  const handoffRequest = useRef<AbortController | undefined>(undefined), handoffSequence = useRef(0);
  current.current = context; latestDraft.current = draft; selectedRun.current = runId;
  const epoch = () => `${current.current.contextKey}:${current.current.generation}:${selectedRun.current ?? "connected"}`;
  const valid = (captured: string, controller: AbortController) => active.current && !controller.signal.aborted && captured === epoch();
  const cancelHandoff = () => { handoffSequence.current++; handoffRequest.current?.abort(); setHandoffLoading(false); };
  const closeDetail = () => { cancelHandoff(); detailSequence.current++; detailRequest.current?.abort(); selectedDetail.current = null; setDetail(null); setDetailLoading(false); };
  const clear = () => { installed.current = null; pageQuery.current = undefined; setView(null); closeDetail(); };
  const fail = (failure: unknown) => {
    const problem = failure instanceof Error ? failure.message : "Station data could not be read.";
    if (failure instanceof StationError && [401, 403, 404, 409, 410].includes(failure.status)) {
      clear(); blocked.current = true; intents.delete(current.current.contextKey);
      const authorityChanged = [401, 403].includes(failure.status) && failure.code !== "RUN_SCOPE_REQUIRED" && failure.code !== "RUN_EXPIRED";
      const availabilityChanged = failure.status === 404 && ["MODULE_WITHDRAWN", "MODULE_UNAVAILABLE"].includes(failure.code);
      if (authorityChanged || availabilityChanged) void current.current.refreshAccess();
    }
    setError(problem);
  };
  const install = (next: StationBoardEnvelope, expectedQuery: StationBoardRequest, expectedRun: string | undefined) => {
    if (next.workspaceId !== current.current.workspace.id || next.runId !== expectedRun || next.query.station !== expectedQuery.station || next.rows.some(row => row.reference.workspaceId !== next.workspaceId || row.reference.contextId !== next.contextId || row.reference.runId !== next.runId)) throw changedStationContext();
  };
  const load = async (input = requested.current, updateDraft = false, preserveDetail = false) => {
    boardRequest.current?.abort(); const controller = new AbortController(); boardRequest.current = controller;
    const sequence = ++boardSequence.current, version = draftVersion.current, captured = epoch(), workspaceId = current.current.workspace.id, selected = selectedRun.current;
    const retainedDetail = preserveDetail ? selectedDetail.current : null, retainedVersion = detailSequence.current;
    const selectionCurrent = () => retainedDetail !== null && selectedDetail.current === retainedDetail && detailSequence.current === retainedVersion;
    pending.current = true; blocked.current = false; setLoading(true); setError("");
    // An automatic poll retains the selected, confirmed detail until the current
    // source and authority are checked. Explicit queries still retire selection.
    if (!preserveDetail) closeDetail();
    try {
      const next = await stationApi.board(workspaceId, input, selected, controller.signal);
      if (sequence !== boardSequence.current || !valid(captured, controller)) return;
      install(next, input, selected);
      // A wildcard grant discovers server-owned stations without guessing a zone.
      if (input.station === "*" && next.stations.length) { await load({ ...input, station: next.stations[0]!.code }, true); return; }
      if (installed.current?.contextId !== next.contextId) clear();
      await stationApi.revalidate(next, input.station, controller.signal);
      if (sequence !== boardSequence.current || !valid(captured, controller)) return;
      if (previousContext.current && previousContext.current !== next.contextId) saved.current = undefined;
      previousContext.current = next.contextId;
      installed.current = next; setView(next); setApplied(next.query); requested.current = next.query; pageQuery.current = input;
      let retainedDraft = latestDraft.current;
      if (updateDraft && version === draftVersion.current) {
        retainedDraft = { ...retainedDraft, station: next.query.station, date: next.query.date ?? retainedDraft.date };
        latestDraft.current = retainedDraft; setDraft(retainedDraft);
      }
      remember(current.current.contextKey, { draft: retainedDraft, applied: next.query, runId: selected, contextId: next.contextId });
      if (selectionCurrent() && retainedDetail) {
        const row = next.rows.find(row => rowKey(row.reference, row.direction) === rowKey(retainedDetail.movement.reference, retainedDetail.movement.direction));
        // A bounded first page cannot establish that a later-page selection
        // disappeared. Read that exact selection under current authority.
        if (!row && next.collection.complete) closeDetail();
        else if (!row || JSON.stringify(row) !== JSON.stringify(retainedDetail.movement)) {
          const reference = row?.reference ?? retainedDetail.movement.reference;
          const fresh = await stationApi.detail(reference, next.query.station, controller.signal);
          if (sequence !== boardSequence.current || !valid(captured, controller) || !selectionCurrent()) return;
          if (fresh.contextId !== next.contextId || JSON.stringify(fresh.movement.reference) !== JSON.stringify(reference)) throw changedStationContext();
          await stationApi.revalidate(next, next.query.station, controller.signal);
          if (sequence !== boardSequence.current || !valid(captured, controller) || !selectionCurrent()) return;
          selectedDetail.current = fresh; setDetail(fresh);
        }
      }

    } catch (failure) { if (sequence === boardSequence.current && valid(captured, controller)) fail(failure); }
    finally { if (sequence === boardSequence.current && valid(captured, controller)) { pending.current = false; setLoading(false); } }
  };
  const loadMore = async () => {
    const before = installed.current, paging = pageQuery.current;
    if (!before?.collection.nextCursor || !paging || pending.current) return;
    boardRequest.current?.abort(); const controller = new AbortController(); boardRequest.current = controller;
    const sequence = ++boardSequence.current, captured = epoch(); pending.current = true; setLoading(true); setError("");
    try {
      const next = await stationApi.board(before.workspaceId, { ...paging, cursor: before.collection.nextCursor }, before.runId, controller.signal);
      if (sequence !== boardSequence.current || !valid(captured, controller)) return;
      install(next, requested.current, before.runId);
      if (next.contextId !== before.contextId || next.generation !== before.generation || next.collection.total !== before.collection.total || next.collection.matchedTotal !== before.collection.matchedTotal || next.collection.unavailableTotal !== before.collection.unavailableTotal || JSON.stringify(next.query) !== JSON.stringify(before.query)) throw changedStationContext();
      const prior = new Set(before.rows.map(row => rowKey(row.reference, row.direction)));
      if (next.rows.some(row => prior.has(rowKey(row.reference, row.direction)))) throw changedStationContext();
      const rows = [...before.rows, ...next.rows];
      if (rows.length > next.collection.total || next.collection.complete && rows.length !== next.collection.total || !next.collection.complete && !next.collection.nextCursor) throw changedStationContext();
      await stationApi.revalidate(next, before.query.station, controller.signal);
      if (sequence !== boardSequence.current || !valid(captured, controller)) return;
      installed.current = { ...next, rows }; setView(installed.current);
    } catch (failure) { if (sequence === boardSequence.current && valid(captured, controller)) fail(failure); }
    finally { if (sequence === boardSequence.current && valid(captured, controller)) { pending.current = false; setLoading(false); } }
  };
  const openDetail = async (reference: StationFlightReference) => {
    const before = installed.current; if (!before || pending.current) return;
    closeDetail(); const controller = new AbortController(); detailRequest.current = controller;
    const sequence = ++detailSequence.current, captured = epoch(); setDetailLoading(true); setError("");
    try {
      const next = await stationApi.detail(reference, before.query.station, controller.signal);
      if (sequence !== detailSequence.current || !valid(captured, controller)) return;
      if (JSON.stringify(next.movement.reference) !== JSON.stringify(reference) || next.contextId !== before.contextId) throw changedStationContext();
      await stationApi.revalidate(before, before.query.station, controller.signal);
      if (sequence !== detailSequence.current || !valid(captured, controller) || installed.current?.contextId !== before.contextId) return;
      selectedDetail.current = next; setDetail(next);
    } catch (failure) { if (sequence === detailSequence.current && valid(captured, controller)) fail(failure); }
    finally { if (sequence === detailSequence.current && valid(captured, controller)) setDetailLoading(false); }
  };
  const handoff = async (task: "home" | "lobby" | "gate", selected?: StationFlightDetail) => {
    const before = installed.current, run = selectedRun.current;
    if (!before || !run || pending.current || task !== "home" && !selected?.movement.workflows[task]) return;
    cancelHandoff();
    const controller = new AbortController(), lease = current.current.operations.capture();
    handoffRequest.current = controller;
    const sequence = ++handoffSequence.current, captured = epoch(), signal = AbortSignal.any([controller.signal, lease.signal]);
    const stillCurrent = () => sequence === handoffSequence.current && valid(captured, controller) && lease.isCurrent() && installed.current?.contextId === before.contextId;
    setHandoffLoading(true); setError("");
    try {
      let exact: StationFlightDetail | undefined;
      if (task !== "home" && selected) {
        exact = await stationApi.detail(selected.movement.reference, before.query.station, signal);
        if (!stillCurrent()) return;
        if (JSON.stringify(exact.movement.reference) !== JSON.stringify(selected.movement.reference) || exact.contextId !== before.contextId || exact.movement.direction !== "departures" || !exact.movement.workflows[task]) throw changedStationContext();
      }
      await stationApi.revalidate(before, before.query.station, signal);
      if (!stillCurrent()) return;
      const snapshot = await stationApi.destination(before.workspaceId, run, task, signal);
      if (!stillCurrent()) return;
      // Revalidate after full passenger admission too. A held old read cannot navigate or register.
      await stationApi.revalidate(before, before.query.station, signal);
      if (!stillCurrent()) return;
      let destination = "home";
      if (exact) {
        const movement = exact.movement, reference = movement.reference;
        const flight = snapshot.state.flights.find(row => row.id === reference.externalId);
        if (reference.runId !== snapshot.runId || reference.namespace !== `synthetic:${snapshot.runId}` || !flight || flight.originDate !== movement.flight.originDate || flight.departureStation !== before.query.station || flight.departureStation !== movement.flight.departureStation || flight.arrivalStation !== movement.flight.arrivalStation) throw changedStationContext();
        destination = task === "gate" ? `gate/flights/${encodeURIComponent(flight.id)}/boarding` : `home/flights/${encodeURIComponent(flight.id)}/lobby`;
      }
      // The existing destination owner admits this exact run and owns its registration/selection.
      navigate(`/workspaces/${encodeURIComponent(before.workspaceId)}/${destination}?${new URLSearchParams({ runId: snapshot.runId })}`);
    } catch (failure) { if (stillCurrent()) fail(failure); }
    finally { if (stillCurrent()) setHandoffLoading(false); }
  };
  const refreshRuns = async () => {
    runRequest.current?.abort(); const controller = new AbortController(); runRequest.current = controller;
    const sequence = ++runSequence.current, key = current.current.contextKey; setRunsLoading(true); setError("");
    try {
      const next = await stationApi.runs(current.current.workspace.id, controller.signal);
      if (!active.current || sequence !== runSequence.current || key !== current.current.contextKey || controller.signal.aborted) return;
      setRuns(next.runs);
      const remembered = saved.current?.runId;
      if (!selectedRun.current && automaticRun.current) {
        const chosen = remembered ? next.runs.find(run => run.runId === remembered)?.runId : next.runs.length === 1 ? next.runs[0]!.runId : undefined;
        if (chosen || remembered) automaticRun.current = false;
        if (chosen) setRunId(chosen);
      } else if (selectedRun.current && !next.runs.some(run => run.runId === selectedRun.current)) {
        automaticRun.current = false; boardSequence.current++; boardRequest.current?.abort(); pending.current = false; selectedRun.current = undefined;
        clear(); setLoading(false); setRunId(undefined); blocked.current = true; setError("This run is no longer available. Choose an explicitly assigned active run.");
      }
    } catch (failure) { if (active.current && !controller.signal.aborted && sequence === runSequence.current) fail(failure); }
    finally { if (active.current && !controller.signal.aborted && sequence === runSequence.current) setRunsLoading(false); }
  };
  const loadRef = useRef(load); loadRef.current = load;
  useEffect(() => {
    active.current = true;
    if (context.workspace.mode === "connected") void loadRef.current(requested.current, !saved.current); else void refreshRuns();
    const timer = setInterval(() => { if (document.visibilityState === "visible" && !pending.current && !blocked.current && (current.current.workspace.mode === "connected" || selectedRun.current)) void loadRef.current(requested.current, false, true); }, 4000);
    return () => { active.current = false; handoffSequence.current++; handoffRequest.current?.abort(); boardSequence.current++; detailSequence.current++; runSequence.current++; boardRequest.current?.abort(); detailRequest.current?.abort(); runRequest.current?.abort(); clearInterval(timer); };
  }, [context.contextKey]);
  useEffect(() => {
    if (!runId) return;
    const restored = saved.current?.runId === runId ? saved.current : undefined;
    // Restore applied records separately from a possibly newer unsaved draft.
    void loadRef.current(restored?.applied ?? query(initialDraft(firstStation)), !restored);
  }, [runId]);
  const edit = (next: Partial<StationDraft>) => {
    // A newer query draft retires an unconfirmed opening. A confirmed dialog
    // keeps its selection while ordinary current-source refreshes reconcile it.
    if (detailLoading) closeDetail(); else cancelHandoff();
    draftVersion.current++; setDraft(value => { const changed = { ...value, ...next }; remember(context.contextKey, { draft: changed, applied: requested.current, runId, contextId: previousContext.current }); return changed; }); setError(""); };
  const apply = (next = draft, updateDraft = false) => {
    const zone = installed.current?.stations.find(station => station.code === next.station)?.timeZone;
    if (next.mode === "calendar" && next.range && !zone) { setError("A verified station time zone is required for a calendar range."); return; }
    try {
      if (next.mode === "calendar" && zone && !next.date && !updateDraft) throw new Error("A calendar date is required.");
      const input = query(next.mode === "calendar" && !zone ? { ...next, date: "" } : next);
      requested.current = input; void load(input, updateDraft);
    } catch { setError("Choose a valid date and a same-day end time after the start time. The applied results are unchanged."); }
  };
  const chooseRun = (next: string) => { automaticRun.current = false; boardSequence.current++; boardRequest.current?.abort(); pending.current = false; clear(); saved.current = undefined; previousContext.current = undefined; setDraft(initialDraft(firstStation)); setRunId(next); };
  return { draft, applied, edit, apply, view, runs, runId, chooseRun, refreshRuns, runsLoading, loading, error, detail, detailLoading, openDetail, closeDetail, handoffLoading, handoff, refresh: () => void load(), loadMore };
}
