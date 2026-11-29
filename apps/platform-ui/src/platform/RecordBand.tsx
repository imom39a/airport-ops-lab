import type { ReactNode } from "react";
import styles from "./RecordBand.module.css";

export interface RecordBandCount { value: string; label: string; /** Marks a count that needs attention, for example open holds. */ alert?: boolean; /** Another actor changed this count since the operator last opened Activity. */ changed?: boolean }
export interface RecordBandProps {
  /** The accessible name of the band region. */
  label: string;
  /** What is open: a record locator with its party size, or a flight number. */
  identity: { caption: string; value: string; detail?: string };
  route: { from: string; fromName?: string; to: string; toName?: string };
  when: { date: string; departs: string; gate: string };
  /** The state of the record: party check-in state, or boarding state. */
  state: { caption: string; label: string; tone?: "neutral" | "active" | "warning" };
  /** The next thing to do with this record. */
  task?: { caption: string; value: string } | null;
  /** Time to the next cutoff or task. Omitted when no time gate remains. It shares a slot with the task. */
  countdown?: { caption: string; value: string } | null;
  counts: RecordBandCount[];
  /** Blocking alerts for the record, or the one statement of reader state. */
  alerts?: ReactNode;
  /** Extra classes from the screen, for example a height cap inside a fixed console. */
  className?: string;
  /** The second line under the slots: one sentence and disclosures. Alerts sit at its right end. */
  children?: ReactNode;
}

/**
 * The record header band. Lobby and Gate show the same slots in the same positions:
 * identity, route, when, state, next task with its countdown, counts and alerts.
 * Station time is in the top bar, on every screen.
 */
export function RecordBand({ label, identity, route, when, state, task, countdown, counts, alerts, className, children }: RecordBandProps) {
  return <section className={className ? `${styles.band} ${className}` : styles.band} aria-label={label} data-record-band>
    <div className={styles.slots}>
      <div className={styles.identity}><span className={styles.caption}>{identity.caption}</span><strong>{identity.value}</strong>{identity.detail && <span className={styles.detail}>{identity.detail}</span>}</div>
      <div className={styles.route} title={route.fromName && route.toName ? `${route.fromName} to ${route.toName}` : undefined}><strong>{route.from} → {route.to}</strong>{route.fromName && route.toName && <span className={styles.detail}>{route.fromName} to {route.toName}</span>}</div>
      <div className={styles.when}><span className={styles.caption}><span className={styles.wideOnly}>{when.date} · </span>Gate {when.gate}</span><strong>Departs {when.departs}</strong></div>
      <div className={styles.state} data-tone={state.tone ?? "neutral"}><span className={styles.caption}>{state.caption}</span><strong>{state.label}</strong></div>
      {task ? <div className={styles.task}><span className={styles.caption}>{countdown ? <><span className={styles.wideOnly}>{task.caption} · </span>{countdown.caption} <span className={styles.countdownValue}>{countdown.value}</span></> : task.caption}</span><strong>{task.value}</strong></div>
        : countdown && <div className={styles.countdown}><span className={styles.caption}>{countdown.caption}</span><strong>{countdown.value}</strong></div>}
      <div className={styles.counts}>{counts.map(count => <div key={count.label}><strong data-alert={count.alert || undefined}>{count.value}{count.changed && <span className={styles.changed} title="Changed by someone else. Open Activity to see who."><span className="sr-only"> changed by someone else</span></span>}</strong><span>{count.label}</span></div>)}</div>
    </div>
    {(children || alerts) && <div className={styles.extra}>{children}{alerts && <div className={styles.alerts}>{alerts}</div>}</div>}
  </section>;
}
