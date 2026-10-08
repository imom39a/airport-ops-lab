import { useEffect, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { Button } from "@airline/ui";
import type { NamingController } from "../runtime";
import styles from "./CurrentClient.module.css";

export function CurrentClient({ owner, workspaceId, scopeKey, setupAvailable }: { owner: NamingController; workspaceId: string; scopeKey: string; setupAvailable: boolean }) {
  const frame = useSyncExternalStore(owner.subscribe, owner.snapshot);
  useEffect(() => { void owner.refreshCurrent().catch(() => {}); }, [owner, scopeKey]);
  const current = frame.current;
  return <section className={styles.strip} aria-label="Current client">
    <div className={styles.identity}>{current?.state === "named" ? <><code className={styles.code}>{current.association.profile.code}</code><span>{current.association.profile.friendlyLabel}</span><span className={styles.detail}>{current.association.station}{current.association.position ? ` · terminal ${current.association.position.terminalLabel} · ${current.association.position.locationKind} ${current.association.position.locationLabel}` : " · portable"}</span></> : <span>{current?.state === "unavailable" ? "Client association unavailable" : current?.state === "unnamed" ? "Unnamed client" : "Checking client context"}</span>}</div>
    <div className={styles.actions}><Button variant="ghost" onClick={() => void owner.refreshCurrent().catch(() => {})}>Refresh client binding</Button>{setupAvailable && <Link className={styles.setup} to={`/workspaces/${encodeURIComponent(workspaceId)}/client-naming`}>Client setup</Link>}</div>
  </section>;
}
