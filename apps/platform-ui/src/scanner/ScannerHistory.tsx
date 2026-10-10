import type { ScannerHistory as History } from "@airline/contracts/scanner";
import type { ScannerPresentation } from "@airline/operational-client";
import { Button, Notice, Panel, StatusBadge } from "@airline/ui";
import { ScannerAttemptDetails, scannerStatusTitle } from "./ScannerFeedback";
import styles from "./Scanner.module.css";

/** Pure owned history view; Gate and the reader use the same original protocol. */
export function ScannerHistory({ history, problem, recovering, onRefresh, onRecover }: {
  history: History | null; problem: string; recovering: readonly string[];
  onRefresh(): void; onRecover(presentation: ScannerPresentation): void;
}) {
  return <Panel title="Scanner history" aria-label="Scanner history" actions={<Button variant="secondary" onClick={onRefresh}>Refresh scanner history</Button>}>
    {problem && <Notice tone="warning" title="Original history unavailable">{problem}</Notice>}
    {[{ label: "Current pairing", rows: history?.current ?? [] }, { label: "Previous pairing", rows: history?.previousPairings ?? [] }].map(group => <section key={group.label} className={styles.history}>
      <h2>{group.label} · {group.rows.length}</h2>
      {group.rows.map(scan => <Panel key={scan.scanId} title={`Original scan ${scan.scanId}`} aria-label={`Original scan ${scan.scanId}`} actions={<StatusBadge tone={scan.status === "boarded" ? "success" : "warning"}>{scannerStatusTitle(scan.status)}</StatusBadge>}>
        <ScannerAttemptDetails scan={scan} />
        <Button variant="secondary" loading={recovering.includes(scan.scanId)} onClick={() => onRecover({ pairingId: scan.pairingId, scanId: scan.scanId, armId: scan.armId, rawPayload: scan.rawPayload })}>Recover original scan</Button>
      </Panel>)}
      {!group.rows.length && <p>No retained presentations in this pairing group.</p>}
    </section>)}
  </Panel>;
}
