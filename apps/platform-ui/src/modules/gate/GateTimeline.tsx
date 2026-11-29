import { Button, Disclosure } from "@airline/ui";
import type { GateTaskId, GateTimeline as Timeline, GateTimelineTask } from "./timeline";
import styles from "./GateTimeline.module.css";

const stateWords: Record<GateTimelineTask["state"], string> = { done: "Done", current: "Do now", waiting: "Waiting", blocked: "Blocked", upcoming: "Later" };

/**
 * The ordered Gate tasks, opened from the band. Each task states what it needs.
 * A task opens its panel only when it has one.
 */
export function GateTimeline({ timeline, open, onToggle, openTask }: { timeline: Timeline; open?: boolean; onToggle?: (open: boolean) => void; openTask?: (task: GateTaskId) => void }) {
  const done = timeline.tasks.filter(task => task.state === "done").length;
  return <Disclosure className={styles.timeline} aria-label="Gate tasks in order" open={open} onToggle={onToggle ? event => onToggle(event.currentTarget.open) : undefined} summary={<>All tasks · {done} of {timeline.tasks.length} done</>}>
    <ol className={styles.tasks} aria-label="Gate tasks in order">{timeline.tasks.map((task, index) => <li key={task.id} className={styles.task} data-state={task.state} aria-current={timeline.current?.id === task.id ? "step" : undefined}>
      <span className={styles.order} aria-hidden="true">{task.state === "done" ? "✓" : index + 1}</span>
      <div className={styles.body}><strong>{task.label}</strong><p>{task.detail}</p></div>
      <span className={styles.state}>{stateWords[task.state]}</span>
      {openTask && timeline.current?.id === task.id && (task.id === "reconcile" || task.id === "closeout") && <Button variant="secondary" onClick={() => openTask(task.id)}>Open Closeout</Button>}
    </li>)}</ol>
  </Disclosure>;
}
