import { Button, Notice, Panel } from "@airline/ui";
import type { ReaderFault } from "./reader-controller";
import styles from "./Scanner.module.css";

const controls: { fault: ReaderFault; label: string }[] = [
  { fault: "wrong-flight", label: "Load wrong-flight pass" },
  { fault: "outdated-pass", label: "Load outdated pass" },
  { fault: "malformed-payload", label: "Load malformed payload" },
  { fault: "lost-reply", label: "Hide next boarding reply" },
];

/** Samples remain separate from a deliberate Scan and its Original result. */
export function ScannerFaults({ disabled, loading, notice, onFault }: { disabled: boolean; loading: readonly ReaderFault[]; notice: string; onFault: (fault: ReaderFault) => void }) {
  return <Panel title="Faults" aria-label="Facilitator faults" description="Controlled samples use the current paired reader. Loading a sample does not send a scan.">
    <div className={styles.actions}>{controls.map(control => <Button key={control.fault} variant="secondary" disabled={disabled} loading={loading.includes(control.fault)} onClick={() => onFault(control.fault)}>{control.label}</Button>)}</div>
    {notice && <Notice title="Reply fault armed">{notice}</Notice>}
  </Panel>;
}
