import { useEffect, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { Button, DeveloperOnly, useDeveloperMode } from "@airline/ui";
import type { NamingController } from "../runtime";
import styles from "./CurrentClient.module.css";

export function CurrentClient({ owner, workspaceId, scopeKey, setupAvailable }: { owner: Pick<NamingController, "subscribe" | "snapshot" | "refreshCurrent" | "resetReference">; workspaceId: string; scopeKey: string; setupAvailable: boolean }) {
  const frame = useSyncExternalStore(owner.subscribe, owner.snapshot);
  useEffect(() => { void owner.refreshCurrent().catch(() => {}); }, [owner, scopeKey]);
  const current = frame.current, developer = useDeveloperMode();
  // A reference from another database blocks every write. Every operator gets the way out.
  if (frame.staleReference) return <section className={`${styles.strip} ${styles.stale}`} aria-label="Current client" role="alert">
    <div className={styles.identity}><strong>This desk's setup is out of date.</strong><span className={styles.detail}>This browser remembers a desk from an earlier setup. Changes cannot be saved until you set the desk up again.</span></div>
    <div className={styles.actions}><Button variant="secondary" loading={frame.busy} onClick={() => void owner.resetReference().catch(() => {})}>Set up this desk again</Button></div>
  </section>;
  // An agent sees the desk name. An unnamed or unresolved client is setup detail.
  if (!developer && current?.state !== "named") return null;
  return <section className={styles.strip} aria-label="Current client">
    <div className={styles.identity}>{current?.state === "named" ? <><DeveloperOnly inline className="border-0"><code className={styles.code}>{current.association.profile.code}</code></DeveloperOnly><span>{current.association.profile.friendlyLabel}</span><span className={styles.detail}>{current.association.station}{current.association.position ? ` · terminal ${current.association.position.terminalLabel} · ${current.association.position.locationKind} ${current.association.position.locationLabel}` : " · portable"}</span></> : <span>{current?.state === "unavailable" ? "Client association unavailable" : current?.state === "unnamed" ? "Unnamed client" : "Checking client context"}</span>}</div>
    {developer && <div className={styles.actions}><Button variant="ghost" onClick={() => void owner.refreshCurrent().catch(() => {})}>Refresh client binding</Button>{setupAvailable && <Link className={styles.setup} to={`/workspaces/${encodeURIComponent(workspaceId)}/client-naming`}>Client setup</Link>}</div>}
  </section>;
}
