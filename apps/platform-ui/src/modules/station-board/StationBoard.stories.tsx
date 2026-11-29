import { useRef, useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { stationBoardRequestSchema, stationFlightDetailSchema, type StationBoardEnvelope, type StationFlightDetail } from "@airline/contracts";
import { catalogStationView } from "../../catalog/fixtures";
import { catalogActionMessage, catalogWorkspace, CatalogEnvironment } from "../../catalog/runtime";
import { StationBoardView } from "./index";
import type { StationDraft, useStationBoard } from "./use-station-board";

function Preview({ scenario = "populated" }: { scenario?: "populated" | "empty" | "partial" | "no-run" | "loading" | "failed" | "refreshing-detail" }) {
  const trigger = useRef<HTMLButtonElement | undefined>(undefined);
  const [draft, setDraft] = useState<StationDraft>({ station: "JFK", direction: "both", mode: "calendar", date: "2026-10-10", startTime: "00:00", endTime: "23:59", range: false, hours: 4, limit: 20 });
  const [applied, setApplied] = useState(catalogStationView.query), [detail, setDetail] = useState<StationFlightDetail | null>(() => scenario === "refreshing-detail" ? stationFlightDetailSchema.parse({ contractVersion: 1, contextId: catalogStationView.contextId, movement: catalogStationView.rows[0], runway: { takeoff: null, landing: null } }) : null);
  const [runId, setRunId] = useState<string | undefined>(scenario === "no-run" ? undefined : "catalog-run");
  const [error, setError] = useState(scenario === "failed" ? "Synthetic connection unavailable. The last confirmed movements remain visible." : "");
  const [view, setView] = useState<StationBoardEnvelope | null>(() => scenario === "no-run" || scenario === "loading" ? null : {
    ...catalogStationView,
    ...(scenario === "empty" ? { rows: [], collection: { complete: true, total: 0, matchedTotal: 0, unavailableTotal: 0 } } : {}),
    ...(scenario === "partial" ? { coverage: { ...catalogStationView.coverage, state: "partial" } } : {}),
  });
  const station: ReturnType<typeof useStationBoard> = {
    draft, applied, view, runId, detail, error, runsLoading: false, loading: scenario === "loading" || scenario === "refreshing-detail", detailLoading: false, handoffLoading: false,
    runs: [{ runId: "catalog-run", preset: "staff-normal", kind: "staff", clock: { ...catalogStationView.clock, basis: "simulation" } }],
    edit: patch => { setDraft(value => ({ ...value, ...patch })); setError(""); },
    apply: (next = draft) => {
      const parsed = stationBoardRequestSchema.safeParse({ contractVersion: 1, station: next.station, direction: next.direction, mode: next.mode, date: next.date, hours: next.hours, limit: next.limit, ...(next.range ? { startTime: next.startTime, endTime: next.endTime } : {}) });
      if (!parsed.success) { setError("Choose a valid date and time range. The applied results are unchanged."); return; }
      setApplied(parsed.data); setError("");
      const rows = catalogStationView.rows.filter(row => next.direction === "both" || row.direction === next.direction);
      setView({ ...catalogStationView, query: parsed.data, rows, collection: { complete: true, total: rows.length, matchedTotal: rows.length, unavailableTotal: 0 } });
    },
    chooseRun: next => { setRunId(next); setView(catalogStationView); }, refreshRuns: async () => { setError(catalogActionMessage); },
    refresh: () => { setError(catalogActionMessage); return undefined; }, loadMore: async () => {}, closeDetail: () => setDetail(null),
    openDetail: async reference => { const movement = view?.rows.find(row => row.reference.recordId === reference.recordId); if (movement) setDetail(stationFlightDetailSchema.parse({ contractVersion: 1, contextId: catalogStationView.contextId, movement, runway: { takeoff: null, landing: null } })); },
    handoff: async () => { setError(catalogActionMessage); },
  };
  return <CatalogEnvironment consoleFrame><StationBoardView workspace={catalogWorkspace} station={station} choices={["JFK"]} selectedZone="America/New_York" ready={!!runId} homeReady={!!view} trigger={trigger} /></CatalogEnvironment>;
}
const meta = {
  title: "App/Station Board/Tasks", component: StationBoardView, tags: ["autodocs"],
  parameters: { layout: "fullscreen", docs: { story: { inline: false, height: "600px" }, description: { component: "The production Station Board view, filters, shared movement tables, source status and exact-flight dialog. Synthetic local state supplies data without starting polling or making operational requests. Open a flight to inspect details and focus restoration." } } },
} satisfies Meta<typeof StationBoardView>;
export default meta;
type Story = StoryObj<typeof Preview>;
export const Movements: Story = { render: () => <Preview /> };
export const Empty: Story = { render: () => <Preview scenario="empty" /> };
export const PartialCoverage: Story = { render: () => <Preview scenario="partial" /> };
export const NoAssignedRun: Story = { render: () => <Preview scenario="no-run" /> };
export const Loading: Story = { render: () => <Preview scenario="loading" /> };
export const FailedRefresh: Story = { render: () => <Preview scenario="failed" /> };

export const RefreshingSelectedDetail: Story = { render: () => <Preview scenario="refreshing-detail" /> };

// The same states with Developer mode on: lab controls, emulators and record identifiers appear in place.
export const MovementsDeveloperMode: Story = { ...Movements, parameters: { ...Movements.parameters, developerMode: "on" } };
