import {
  productStationRunsSchema, stationBoardEnvelopeSchema, stationFlightDetailSchema, stationReadContextSchema,
  type StationBoardEnvelope, type StationBoardRequest, type StationFlightReference,
} from "@airline/contracts";

export class StationError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}
const changed = () => new StationError(409, "VIEW_SCOPE_CHANGED", "The Station source or authorized view changed. Refresh the board.");
async function read<T>(path: string, parse: (value: unknown) => T, signal: AbortSignal): Promise<T> {
  let response: Response;
  try { response = await fetch(path, { signal, credentials: "same-origin" }); }
  catch (error) { if (signal.aborted) throw error; throw new StationError(0, "NETWORK_UNAVAILABLE", "Station could not connect. Try refreshing the board."); }
  const value = await response.json().catch(() => null);
  if (!response.ok) throw new StationError(response.status, value?.error?.code ?? "REQUEST_FAILED", value?.error?.message ?? "Station data could not be read.");
  try { return parse(value); } catch { throw new StationError(502, "RESPONSE_UNAVAILABLE", "Station returned an unreadable response. Try refreshing the board."); }
}
const root = (workspaceId: string) => `/api/v1/app/workspaces/${encodeURIComponent(workspaceId)}/station-board`;
function parameters(input: Record<string, unknown>, runId?: string) {
  const params = new URLSearchParams(Object.entries(input).filter(([, value]) => value !== undefined).map(([key, value]) => [key, String(value)]));
  if (runId) params.set("runId", runId);
  return params;
}
export const stationApi = {
  runs: (workspaceId: string, signal: AbortSignal) => read(`${root(workspaceId)}/runs`, productStationRunsSchema.parse, signal),
  board: (workspaceId: string, query: StationBoardRequest, runId: string | undefined, signal: AbortSignal) => read(`${root(workspaceId)}?${parameters(query, runId)}`, stationBoardEnvelopeSchema.parse, signal),
  detail: (reference: StationFlightReference, station: string, signal: AbortSignal) => read(`${root(reference.workspaceId)}/flights/${encodeURIComponent(reference.recordId)}?${parameters({ station, namespace: reference.namespace, contextId: reference.contextId }, reference.runId)}`, stationFlightDetailSchema.parse, signal),
  async revalidate(expected: Pick<StationBoardEnvelope, "workspaceId" | "contextId" | "runId" | "generation">, station: string, signal: AbortSignal) {
    const current = await read(`${root(expected.workspaceId)}/context?${parameters({ station, contextId: expected.contextId }, expected.runId)}`, stationReadContextSchema.parse, signal);
    if (current.workspaceId !== expected.workspaceId || current.contextId !== expected.contextId || current.runId !== expected.runId || current.generation !== expected.generation || current.station !== station) throw changed();
  },
};
export const changedStationContext = changed;
