import { useEffect, useRef } from "react";
import { useNavigate } from "react-router";
import { FULL_RUN_READ_CAPABILITIES } from "@airline/contracts";
import { Button, Dialog, Label, Select, Notice, Spinner, StatusBadge, useDeveloperMode } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { useStationBoard } from "./use-station-board";
import { Filters } from "./Filters";
import { Movements, flightLabel } from "./Movements";
import { FlightDetails } from "./FlightDetails";
import styles from "./StationBoard.module.css";
import { SourceStatus } from "./SourceStatus";

export default function StationBoard() {
  const context = useModuleContext(), navigate = useNavigate(), station = useStationBoard(context, navigate), trigger = useRef<HTMLButtonElement | undefined>(undefined);
  const choices = station.view?.stations.map(value => value.code) ?? context.workspace.stations.filter(value => value !== "*");
  const selectedZone = station.view?.stations.find(value => value.code === station.draft.station)?.timeZone;
  const ready = context.workspace.mode === "connected" || !!station.runId;
  const homeReady = !!station.view?.runId && context.workspace.modules.some(module => module.id === "home" && module.status === "ready") && (context.workspace.capabilities === undefined || FULL_RUN_READ_CAPABILITIES.every(capability => context.workspace.capabilities!.includes(capability)));
  return <StationBoardView workspace={context.workspace} station={station} choices={choices} selectedZone={selectedZone} ready={ready} homeReady={homeReady} trigger={trigger} />;
}
export function StationBoardView({ workspace, station, choices, selectedZone, ready, homeReady, trigger }: { workspace: import("@airline/contracts").ProductWorkspace; station: ReturnType<typeof useStationBoard>; choices: string[]; selectedZone?: string | null; ready: boolean; homeReady: boolean; trigger: import("react").RefObject<HTMLButtonElement | undefined> }) {
  useEffect(() => { if (!station.detail && trigger.current?.isConnected) trigger.current.focus(); }, [station.detail, trigger]);
  const developer = useDeveloperMode();
  return <section className={styles.station}><div className="flex flex-wrap items-start justify-between gap-4"><div><p className="mb-1 text-xs font-medium text-subtle">{workspace.name}</p><h1 className="text-lg font-semibold tracking-tight">Station Board</h1><p className="mt-1 text-sm text-subtle">A current view of arrivals and departures.</p></div><div className="flex items-center gap-3"><StatusBadge>Read only</StatusBadge><Button variant="secondary" onClick={station.refresh} loading={station.loading} disabled={!ready}>Refresh board</Button></div></div>
    {workspace.mode !== "connected" && (developer || station.runs.length > 1) && <div className="flex flex-wrap items-end gap-3"><div className="min-w-0 flex-1 sm:max-w-md"><Label htmlFor="emulator-run">{developer ? "Emulator run" : "Operation"}</Label><Select id="emulator-run" aria-label={developer ? "Emulator run" : "Operation"} value={station.runId} options={station.runs.map(run => ({ value: run.runId, label: developer ? `${run.preset.replaceAll("-", " ")} · ${run.runId.slice(0, 8)} · ${run.clock.state}` : run.preset.replaceAll("-", " ") }))} onValueChange={station.chooseRun} placeholder={developer ? "Choose an assigned run" : "Choose an operation"} disabled={station.runsLoading || !station.runs.length} className="mt-2" /></div>{developer && <Button variant="ghost" onClick={() => void station.refreshRuns()} loading={station.runsLoading}>Refresh runs</Button>}</div>}
    {homeReady && <Button variant="secondary" onClick={() => void station.handoff("home")} loading={station.handoffLoading}>{developer ? "Return to Home" : "Back to my desk"}</Button>}
    {station.error && <Notice tone="warning" title="Station data could not be updated">{station.error}{station.view && <p className="mt-1">Previously confirmed records remain below.</p>}</Notice>}
    {station.runsLoading && <Spinner label={developer ? "Finding your assigned runs" : "Opening the board"} />}
    {!station.runsLoading && !ready && <Notice title={developer ? "No assigned emulator run" : "No operation is assigned to you"}>{developer ? "An operator must assign your named account as an observer to an active run in this workspace. Refresh runs after assignment." : "Ask your supervisor to assign you to an operation."}</Notice>}
    {ready && <Filters draft={station.draft} stations={choices} timeZone={selectedZone} edit={station.edit} apply={station.apply} />}
    {station.loading && !station.view && <Spinner label={developer ? "Reading Station movements" : "Loading flights"} />}
    {station.view && <div className={styles.results}><div className="flex flex-wrap items-center justify-between gap-2 text-xs text-subtle"><p>{station.view.rows.length} of {station.view.collection.total} {developer ? "movements" : "flights"} loaded · {station.view.collection.complete ? developer ? "All pages loaded" : "All flights shown" : developer ? "More pages remain" : "More flights to load"}</p>{developer && <p>Missing facts are shown as Unavailable.</p>}</div><Movements view={station.view} disabled={station.loading} open={(row, element) => { trigger.current = element; void station.openDetail(row.reference); }} />{!station.view.collection.complete && <Button variant="secondary" onClick={() => void station.loadMore()} loading={station.loading}>Load more flights</Button>}{developer ? <SourceStatus view={station.view} /> : station.view.coverage.state !== "complete" && <Notice tone="warning" title="This board may be incomplete">Some flights may be missing. Confirm with operations before relying on it.</Notice>}</div>}
    {station.detailLoading && <Spinner label="Reading exact flight details" />}
    <Dialog open={!!station.detail} onOpenChange={open => { if (!open) station.closeDetail(); }} title={station.detail ? `${flightLabel(station.detail.movement)} · Flight details` : "Flight details"} description={developer ? "The exact dated movement and its source identity." : "Times and gate for this flight."}>{station.detail && <FlightDetails detail={station.detail} zone={station.view?.station.timeZone ?? null} busy={station.handoffLoading} open={task => void station.handoff(task, station.detail!)} />}</Dialog>
  </section>;
}
