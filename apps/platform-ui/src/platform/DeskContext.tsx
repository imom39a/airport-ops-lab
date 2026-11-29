import { useEffect, useState, useSyncExternalStore } from "react";
import { useLocation } from "react-router";
import type { OperatingRuntimeController } from "../runtime";
import { platform } from "./context";
import { deskLabels, useDesk, type Desk } from "./desk";
import styles from "../PlatformEntry.module.css";

const idle = () => () => {}, none = () => null;

/** Where and when the operator is working: station, desk and station time. The same place on every screen. */
export function DeskContextView({ station, desk, time, paused }: { station?: string; desk: Desk | null; time?: string; paused?: boolean }) {
  if (!station && !desk && !time) return null;
  return <div className={styles.deskContext} role="group" aria-label="Desk context">
    {station && <span><span className="sr-only">Station </span>{station}</span>}
    {desk && <span>{deskLabels[desk]} desk</span>}
    {time && <span className={styles.deskTime}><span className="sr-only">Station time </span><time>{time}</time>{paused && <span className={styles.deskPaused}>Paused</span>}</span>}
  </div>;
}

/** Reads the open operation that a module already owns. The shell never opens or replaces one. */
export function DeskContext({ workspaceId }: { workspaceId: string }) {
  useLocation();
  const desk = useDesk(), [runtime, setRuntime] = useState<OperatingRuntimeController | null>(null);
  // A module creates its runtime while it renders, after this header. Look again once the screen has rendered.
  useEffect(() => { const current = platform.operatingHost.activeRuntime(workspaceId); if (current !== runtime) setRuntime(current); });
  const frame = useSyncExternalStore(runtime?.subscribe ?? idle, runtime?.snapshot ?? none);
  const snapshot = frame?.view?.snapshot, station = frame?.workstation?.station;
  const zone = snapshot?.state.stations.find(row => row.code === station)?.timeZone ?? snapshot?.state.stations[0]?.timeZone;
  const time = snapshot ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: zone ?? "UTC" }).format(new Date(snapshot.clock.simulationTime)) : undefined;
  return <DeskContextView station={station} desk={desk} time={time} paused={snapshot?.clock.state === "paused"} />;
}
