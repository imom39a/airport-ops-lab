import { useEffect, useRef, useState } from "react";
import { operationalHistorySchema, type OperationalHistoryEntry } from "@airline/contracts";
import { Disclosure } from "@airline/ui";
import { useModuleContext } from "../platform/module-context";
import { activityActor, agentVisible, historyAction, historyResult } from "./history-wording";
import styles from "./Activity.module.css";

const shown = 40, interval = 3_000;

/**
 * What happened on the open flight or reservation, and who did it.
 * Work by another desk, a simulated agent or AI is counted as new until the operator opens the feed.
 */
export function Activity({ runId, flightId, reservationId, sequence, zone, moduleId, onOthers }: { runId: string; flightId: string; reservationId?: string; /** The run's current sequence. A change means something happened. */ sequence: number; zone?: string; moduleId: string; /** Tells the band that another actor changed this record since the feed was last open. */ onOthers?: (changed: boolean) => void }) {
  const { runtime, transport, actorId } = useModuleContext();
  const [entries, setEntries] = useState<OperationalHistoryEntry[]>([]), [loaded, setLoaded] = useState(false), [failed, setFailed] = useState(false), [open, setOpen] = useState(false);
  // The newest entry the operator has seen. The first read is the baseline: earlier work is not news.
  const seen = useRef<number | null>(null), last = useRef(0), opened = useRef(false);
  const scope = `${runId}:${flightId}:${reservationId ?? ""}`;
  useEffect(() => { seen.current = null; last.current = 0; setEntries([]); setLoaded(false); setFailed(false); }, [scope]);
  useEffect(() => {
    let cancelled = false;
    // The service rebuilds history from receipts. Read at most once per interval, also while the simulation is busy.
    const timer = window.setTimeout(async () => {
      last.current = Date.now();
      const resource = runtime.resource(moduleId), lease = resource.capture();
      try {
        const query = new URLSearchParams({ flightLegId: flightId, ...(reservationId ? { reservationId } : {}) });
        const history = await transport.request({ method: "GET", path: `/runs/${encodeURIComponent(runId)}/history?${query}`, context: lease, decode: operationalHistorySchema.parse });
        if (cancelled || !lease.isCurrent()) return;
        const visible = history.entries.filter(agentVisible);
        if (seen.current === null || opened.current) seen.current = visible[0]?.sequence ?? 0;
        setEntries(visible); setLoaded(true); setFailed(false);
      } catch { if (!cancelled) setFailed(true); }
      finally { resource.dispose(); }
    }, Math.max(0, interval - (Date.now() - last.current)));
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [runtime, transport, moduleId, scope, sequence]);
  const fresh = entries.filter(entry => seen.current !== null && entry.sequence > seen.current && entry.actorId !== actorId).length;
  useEffect(() => { onOthers?.(fresh > 0); }, [fresh > 0]);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: zone ?? "UTC", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return <Disclosure className={styles.activity} aria-label="Activity" open={open} onToggle={event => {
    const next = event.currentTarget.open; opened.current = next; setOpen(next);
    // Opening the feed is reading it. Everything listed is now seen.
    if (next) { seen.current = entries[0]?.sequence ?? seen.current; onOthers?.(false); }
  }} summary={<>Activity{fresh > 0 && !open && <span className={styles.new}>{fresh} new from others</span>}</>}>
    {!loaded && !failed && <p className={styles.note}>Reading activity.</p>}
    {failed && !loaded && <p className={styles.note}>Activity could not be read. It will try again.</p>}
    {loaded && !entries.length && <p className={styles.note}>Nothing has happened here yet.</p>}
    {entries.length > 0 && <ol className={styles.rows} aria-label="Recent activity">{entries.slice(0, shown).map(entry => {
      const result = historyResult(entry), own = entry.actorId === actorId;
      return <li key={entry.sequence} className={styles.row} data-own={own || undefined}>
        <time dateTime={entry.simulationTime}>{time.format(new Date(entry.simulationTime))}</time>
        <span>{historyAction(entry)}{entry.outcome.status !== "committed" && <span className={styles.failed}> · {result.label}{result.detail ? `: ${result.detail}` : ""}</span>}</span>
        <span className={styles.actor}>{activityActor(entry, actorId)}</span>
      </li>;
    })}</ol>}
    {entries.length > shown && <p className={styles.note}>Showing the latest {shown} of {entries.length}.</p>}
  </Disclosure>;
}
