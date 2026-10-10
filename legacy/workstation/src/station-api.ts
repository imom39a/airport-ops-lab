import { useEffect, useRef, useState, type MutableRefObject } from "react";
import {
  stationBoardEnvelopeSchema,
  stationBoardRequestSchema,
  stationFlightDetailSchema,
  stationReadContextSchema,
  type StationFlightDetail,
  type StationFlightReference,
  type StationBoardEnvelope,
  type StationBoardRequest,
} from "@airline/contracts";
import type { Desk } from "./presentation";

export type StationDraft = {
  station: string;
  direction: "both" | "departures" | "arrivals";
  mode: "calendar" | "upcoming";
  date: string;
  range: boolean;
  startTime: string;
  endTime: string;
  hours: 2 | 4 | 8;
};
export type StationCache = {
  draft: StationDraft;
  applied: StationBoardRequest;
  contextId?: string;
};
export const stationDraft = (station: string): StationDraft => ({
  station,
  direction: "both",
  mode: "calendar",
  date: "",
  range: false,
  startTime: "00:00",
  endTime: "23:59",
  hours: 4,
});
export function stationQuery(
  draft: StationDraft,
  defaultDate = false,
): StationBoardRequest {
  return stationBoardRequestSchema.parse({
    station: draft.station,
    direction: draft.direction,
    mode: draft.mode,
    hours: draft.hours,
    ...(draft.mode === "calendar"
      ? {
          ...(!defaultDate && draft.date ? { date: draft.date } : {}),
          ...(draft.range
            ? { startTime: draft.startTime, endTime: draft.endTime }
            : {}),
        }
      : {}),
  });
}
export function stationPath(
  workspaceId: string,
  query: StationBoardRequest,
  runId?: string,
) {
  const params = new URLSearchParams(
    Object.entries(query).map(([key, value]) => [key, String(value)]),
  );
  if (runId) params.set("runId", runId);
  return `/platform/workspaces/${encodeURIComponent(workspaceId)}/station-board?${params}`;
}
export function stationDetailPath(
  reference: StationFlightReference,
  station: string,
) {
  const params = new URLSearchParams({
    station,
    namespace: reference.namespace,
    contextId: reference.contextId,
  });
  if (reference.runId) params.set("runId", reference.runId);
  return `/platform/workspaces/${encodeURIComponent(reference.workspaceId)}/station-board/flights/${encodeURIComponent(reference.recordId)}?${params}`;
}
class ChangedStationContext extends Error {
  status = 409;
}
/** Recheck a returned reply through the same Station movement-purpose authority. */
export async function revalidateStationRead(
  desk: Pick<Desk, "request">,
  expected: Pick<
    StationBoardEnvelope,
    "workspaceId" | "contextId" | "runId"
  > & { generation?: number },
  station: string,
) {
  const params = new URLSearchParams({
    station,
    contextId: expected.contextId,
  });
  if (expected.runId) params.set("runId", expected.runId);
  const current = stationReadContextSchema.parse(
    await desk.request(
      `/platform/workspaces/${encodeURIComponent(expected.workspaceId)}/station-board/context?${params}`,
    ),
  );
  if (
    current.workspaceId !== expected.workspaceId ||
    current.contextId !== expected.contextId ||
    current.runId !== expected.runId ||
    current.station !== station ||
    (expected.generation !== undefined &&
      current.generation !== expected.generation)
  )
    throw new ChangedStationContext(
      "The current Station read context changed. Refresh the board.",
    );
  return current;
}
export function useStation(
  desk: Desk,
  workspaceId: string,
  runId: string | undefined,
  initialStation: string,
  cache: MutableRefObject<StationCache | null>,
) {
  const [draft, setDraft] = useState(
    () => cache.current?.draft ?? stationDraft(initialStation),
  );
  const [applied, setApplied] = useState(
    () => cache.current?.applied ?? stationQuery(stationDraft(initialStation)),
  );
  const [view, setView] = useState<StationBoardEnvelope | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [detail, setDetail] = useState<StationFlightDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const selected = useRef<StationFlightReference | null>(null);
  const detailSequence = useRef(0);
  const installed = useRef<StationBoardEnvelope | null>(null);
  const sequence = useRef(0);
  const draftVersion = useRef(0);
  const requestedQuery = useRef(applied);
  const currentDraft = useRef(draft);
  const pending = useRef(false);
  const context = useRef(cache.current?.contextId);
  currentDraft.current = draft;
  cache.current = { draft, applied, contextId: context.current };
  const edit = (next: Partial<StationDraft>) => {
    draftVersion.current++;
    setDraft((current) => ({ ...current, ...next }));
    setError("");
  };
  const closeDetail = () => {
    selected.current = null;
    detailSequence.current++;
    setDetail(null);
    setDetailLoading(false);
  };
  const openDetail = async (reference: StationFlightReference) => {
    const currentView = installed.current;
    if (
      !currentView ||
      JSON.stringify(requestedQuery.current) !==
        JSON.stringify(currentView.query)
    )
      return;
    const request = ++detailSequence.current;
    selected.current = reference;
    setDetail(null);
    setDetailLoading(true);
    try {
      const next = stationFlightDetailSchema.parse(
        await desk.request(
          stationDetailPath(reference, currentView.query.station),
        ),
      );
      if (
        request !== detailSequence.current ||
        installed.current?.contextId !== reference.contextId
      )
        return;
      if (
        next.contextId !== reference.contextId ||
        next.movement.reference.recordId !== reference.recordId ||
        next.movement.reference.namespace !== reference.namespace ||
        next.movement.reference.workspaceId !== workspaceId ||
        next.movement.reference.externalId !== reference.externalId ||
        next.movement.reference.runId !== reference.runId
      )
        throw new Error(
          "The exact flight context changed. Refresh the station board.",
        );
      await revalidateStationRead(desk, reference, currentView.query.station);
      if (
        request !== detailSequence.current ||
        installed.current?.contextId !== reference.contextId
      )
        return;
      setDetail(next);
    } catch (failure) {
      if (request === detailSequence.current) {
        const status = (failure as { status?: number }).status;
        if ([401, 403, 409, 410].includes(status ?? 0)) withdraw();
        else closeDetail();
        setError((failure as Error).message);
      }
    } finally {
      if (request === detailSequence.current) setDetailLoading(false);
    }
  };
  const withdraw = () => {
    installed.current = null;
    context.current = undefined;
    setView(null);
    closeDetail();
  };
  const load = async (
    query: StationBoardRequest,
    updateDraft = false,
    retry = true,
  ) => {
    const request = ++sequence.current,
      version = draftVersion.current;
    pending.current = true;
    setLoading(true);
    setError("");
    let paging = false;
    try {
      const first = stationBoardEnvelopeSchema.parse(
        await desk.request(stationPath(workspaceId, query, runId)),
      );
      if (request !== sequence.current) return;
      if (
        first.workspaceId !== workspaceId ||
        first.runId !== runId ||
        first.query.station !== query.station
      )
        throw new ChangedStationContext(
          "The station source context changed. Refresh the station board.",
        );
      if (
        (context.current && context.current !== first.contextId) ||
        (installed.current &&
          JSON.stringify(installed.current.query) !==
            JSON.stringify(first.query))
      )
        closeDetail();
      context.current = first.contextId;
      let next = first;
      const rows = [...first.rows],
        references = new Set(
          first.rows.map(
            (row) =>
              `${row.reference.namespace}:${row.reference.recordId}:${row.direction}`,
          ),
        );
      let pages = 1;
      while (true) {
        if (
          next.rows.some(
            (row) =>
              row.reference.contextId !== first.contextId ||
              row.reference.workspaceId !== workspaceId ||
              row.reference.runId !== runId,
          )
        )
          throw new ChangedStationContext(
            "The exact flight references changed. Refresh the station board.",
          );
        await revalidateStationRead(desk, first, query.station);
        if (request !== sequence.current) return;
        // Each wire page is bounded to 100 rows; the UI holds the validated collection so far.
        const collected = { ...next, rows: [...rows] };
        if (
          collected.collection.complete &&
          rows.length !== collected.collection.total
        )
          throw new ChangedStationContext(
            "The station collection changed before every page arrived. Refresh the station board.",
          );
        installed.current = collected;
        setView(collected);
        setApplied(first.query);
        requestedQuery.current = first.query;
        if (
          (updateDraft || !currentDraft.current.date) &&
          version === draftVersion.current
        )
          setDraft((current) => ({
            ...current,
            date: first.query.date ?? current.date,
          }));
        if (next.collection.complete) break;
        if (
          !next.collection.nextCursor ||
          ++pages > 200 ||
          rows.length > next.collection.total
        )
          throw new ChangedStationContext(
            "The station collection is incomplete. Start a fresh query.",
          );
        paging = true;
        // Keep the original request: a server-resolved default date is not the cursor's submitted query.
        next = stationBoardEnvelopeSchema.parse(
          await desk.request(
            stationPath(
              workspaceId,
              { ...query, cursor: next.collection.nextCursor },
              runId,
            ),
          ),
        );
        if (request !== sequence.current) return;
        if (
          next.contextId !== first.contextId ||
          next.generation !== first.generation ||
          next.workspaceId !== workspaceId ||
          next.runId !== runId ||
          JSON.stringify(next.query) !== JSON.stringify(first.query) ||
          next.collection.total !== first.collection.total ||
          next.collection.matchedTotal !== first.collection.matchedTotal ||
          next.collection.unavailableTotal !== first.collection.unavailableTotal
        )
          throw new ChangedStationContext(
            "The authorized station pages changed. Start a fresh query.",
          );
        for (const row of next.rows) {
          const key = `${row.reference.namespace}:${row.reference.recordId}:${row.direction}`;
          if (references.has(key))
            throw new ChangedStationContext(
              "The station pages repeated an exact flight reference. Start a fresh query.",
            );
          references.add(key);
          rows.push(row);
        }
      }
      if (selected.current) void openDetail(selected.current);
    } catch (failure) {
      if (request !== sequence.current) return;
      const status = (failure as { status?: number }).status;
      if ([401, 403, 409, 410].includes(status ?? 0)) withdraw();
      if (paging && retry && (status === 409 || status === 410)) {
        await load(query, updateDraft, false);
        return;
      }
      setError((failure as Error).message);
    } finally {
      if (request === sequence.current) {
        pending.current = false;
        setLoading(false);
      }
    }
  };
  useEffect(() => {
    void load(requestedQuery.current);
    const timer = setInterval(() => {
      if (!pending.current) void load(requestedQuery.current);
    }, 4000);
    return () => {
      sequence.current++;
      detailSequence.current++;
      selected.current = null;
      installed.current = null;
      clearInterval(timer);
    };
  }, [workspaceId, runId, desk.request]);
  const apply = (next = draft, defaultDate = false) => {
    try {
      const zone = installed.current?.stations.find(
        (station) => station.code === next.station,
      )?.timeZone;
      if (next.mode === "calendar" && !zone && next.range)
        throw new Error(
          "A verified station time zone is required for a calendar range.",
        );
      if (next.mode === "calendar" && zone && !defaultDate && !next.date)
        throw new Error("Choose a valid calendar date.");
      const query = stationQuery(next, defaultDate || !zone);
      closeDetail();
      requestedQuery.current = query;
      void load(query, defaultDate);
    } catch (failure) {
      setError(
        (failure as Error).message.includes("same-day")
          ? "Choose a same-day end time after the start time."
          : (failure as Error).message,
      );
    }
  };
  const isCurrent = (reference: StationFlightReference) =>
    installed.current?.contextId === reference.contextId &&
    selected.current?.recordId === reference.recordId &&
    selected.current?.namespace === reference.namespace &&
    selected.current?.workspaceId === reference.workspaceId;
  const rejectCompletion = (
    failure: unknown,
    reference: StationFlightReference,
  ) => {
    if (!isCurrent(reference)) return;
    const status = (failure as { status?: number }).status;
    if ([401, 403, 409, 410].includes(status ?? 0)) withdraw();
    setError((failure as Error).message);
  };
  const queryChanging =
    !!view &&
    JSON.stringify(requestedQuery.current) !== JSON.stringify(view.query);
  return {
    draft,
    edit,
    applied,
    view,
    error,
    loading,
    queryChanging,
    apply,
    detail,
    detailLoading,
    openDetail,
    closeDetail,
    isCurrent,
    rejectCompletion,
    reportError: setError,
    refresh: () => load(requestedQuery.current),
  };
}
