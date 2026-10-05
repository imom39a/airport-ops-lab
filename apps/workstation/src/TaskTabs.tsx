import type { ReactNode } from "react";

export function TaskTabs({ id, label, items, value, onChange }: {
  id: string;
  label: string;
  items: readonly string[];
  value: string;
  onChange: (value: string) => void;
}) {
  return <div className="tabs task-tabs" role="tablist" aria-label={label}>
    {items.map((item, index) => <button key={item} id={`${id}-tab-${index}`}
      type="button" role="tab" aria-selected={value === item}
      aria-controls={`${id}-panel-${index}`} tabIndex={value === item ? 0 : -1}
      className={value === item ? "active" : ""}
      onClick={() => onChange(item)}
      onKeyDown={(event) => {
        const next = event.key === "ArrowRight" ? (index + 1) % items.length
          : event.key === "ArrowLeft" ? (index + items.length - 1) % items.length
          : event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 : -1;
        if (next < 0) return;
        event.preventDefault();
        onChange(items[next]!);
        document.getElementById(`${id}-tab-${next}`)?.focus();
      }}>{item}</button>)}
  </div>;
}

export function TaskPanel({ id, items, value, children, className = "" }: {
  id: string;
  items: readonly string[];
  value: string;
  children: ReactNode;
  className?: string;
}) {
  const index = items.indexOf(value);
  return <>
    <section id={`${id}-panel-${index}`} role="tabpanel"
      aria-labelledby={`${id}-tab-${index}`} className={className}>{children}</section>
    {items.map((item, position) => item === value ? null : <section key={item}
      id={`${id}-panel-${position}`} role="tabpanel" aria-labelledby={`${id}-tab-${position}`} hidden />)}
  </>;
}

export function ActionFeedback({ desk, commands, targetId, targetIds, showReceipt = true }: {
  desk: import("./presentation").Desk;
  commands: readonly string[];
  targetId?: string;
  targetIds?: readonly string[];
  showReceipt?: boolean;
}) {
  const uncertain = desk.uncertain;
  const receipt = desk.receipt;
  const targets = targetIds ?? (targetId ? [targetId] : []);
  const matches = (payload: Record<string, unknown>) => !targets.length || targets.some(target => Object.values(payload).includes(target));
  if (uncertain && commands.includes(uncertain.envelope.command) && matches(uncertain.envelope.payload)) return <div className="task-feedback warning" role="status">
    <strong>Result not confirmed</strong>
    <span>Keep the original request. Recover its outcome before continuing.</span>
    <button disabled={desk.busy} onClick={desk.resolve}>Resolve original request</button>
  </div>;
  if (desk.freshness !== "Current") return <div className="task-feedback warning" role="status">
    <strong>{desk.freshness}</strong>
    <span>Wait for the current operation state before continuing. The desk reconnects and recovers its updates automatically.</span>
  </div>;
  if (!showReceipt || !receipt || receipt.runId !== desk.snapshot?.runId || !commands.includes(receipt.command)) return null;
  if (targets.length && (desk.completedOperation?.receipt.operationId !== receipt.operationId || !matches(desk.completedOperation.envelope.payload))) return null;
  return <div className={`task-feedback ${receipt.outcome.status === "rejected" ? "warning" : "success"}`} role="status">
    <strong>{receipt.outcome.status === "rejected" ? "Action needs attention" : "Completed"}</strong>
    <span>{receipt.outcome.message}</span>
  </div>;
}
