import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { OperatingMembers, Snapshot } from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";
import { Button, Notice, Panel, StatusBadge } from "@airline/ui";
import type { OperatingRuntimeController } from "../../runtime";
import { roleLabels } from "./presentation";
import styles from "./Lab.module.css";

type MemberObservation = { reply: OperatingMembers; owner: OperatingRuntimeController; ownerLease: ContextLease };
type PendingAction = { kind: "refresh" } | { kind: "revoke"; actorId: string };

export function RunMembers({ runtime, snapshot, actorId }: { runtime: OperatingRuntimeController; snapshot: Snapshot; actorId: string }) {
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const [observed, setObserved] = useState<MemberObservation | null>(null), [busy, setBusy] = useState<PendingAction | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const attempt = useRef(0), inFlight = useRef(false), active = useRef<ReturnType<OperatingRuntimeController["resource"]> | null>(null);
  useEffect(() => {
    setObserved(null); setBusy(null); setProblem(null);
    return () => { ++attempt.current; inFlight.current = false; active.current?.dispose(); active.current = null; };
  }, [runtime, actorId, snapshot.runId, snapshot.run.status, frame.context?.tenantId, frame.context?.workspaceId, frame.context?.runRole, frame.context?.sourceGeneration, frame.context?.visibilityVersion, frame.connection]);
  const enabled = frame.phase === "ready" && frame.view?.snapshot.runId === snapshot.runId && snapshot.run.status === "active" && frame.context?.runRole === "facilitator" && frame.connection === "Current";
  const members = enabled && observed && observed.owner === runtime && runtime.isCurrent(observed.ownerLease) && observed.reply.runId === snapshot.runId && observed.reply.workspaceId === frame.context?.workspaceId && observed.ownerLease.context.actorId === actorId && observed.ownerLease.context.sourceGeneration === frame.context?.sourceGeneration && observed.ownerLease.context.visibilityVersion === frame.context?.visibilityVersion ? observed.reply.members : null;

  async function act(targetActorId?: string) {
    if (!enabled || inFlight.current) return;
    if (targetActorId !== undefined && (targetActorId === actorId || !members?.some(member => member.actorId === targetActorId && !member.revoked))) return;
    const serial = ++attempt.current, resource = runtime.resource("lab"), captured = resource.capture(), ownerLease = runtime.capture();
    const preparation: ContextLease = { ...captured, isCurrent: () => captured.isCurrent() && runtime.isCurrent(ownerLease) && serial === attempt.current && captured.context.actorId === actorId && captured.context.runId === snapshot.runId };
    active.current = resource; inFlight.current = true; setBusy(targetActorId === undefined ? { kind: "refresh" } : { kind: "revoke", actorId: targetActorId }); setProblem(null);
    if (targetActorId === undefined) setObserved(null);
    try {
      const reply = targetActorId === undefined ? await runtime.readRunMembers(preparation) : await runtime.revokeRunMember(targetActorId, preparation);
      if (reply && preparation.isCurrent() && runtime.isCurrent(ownerLease)) setObserved({ reply, owner: runtime, ownerLease });
    } catch (failure) {
      if (preparation.isCurrent()) { setObserved(null); setProblem(failure instanceof Error ? failure.message : "The current run members could not be confirmed."); }
    } finally {
      if (serial === attempt.current) { inFlight.current = false; setBusy(null); }
      if (active.current === resource) active.current = null;
      resource.dispose();
    }
  }

  return <Panel title="Run members" description="Stored run roles appear here. Each request checks your current access." actions={<Button loading={busy?.kind === "refresh"} disabled={!enabled || busy !== null} onClick={() => void act()}>Refresh run members</Button>}>
    {problem && <Notice tone="danger" title="Run members unavailable">{problem}</Notice>}
    {!members && !problem && <p>Refresh the exact run to inspect its current member rows.</p>}
    {members && <div className={styles.records}>
      {members.length === 0 && <p>No run members were returned.</p>}
      {members.map(member => <Panel key={member.actorId} title={roleLabels[member.role]} aria-label={"Run member " + member.actorId} actions={member.actorId !== actorId && !member.revoked ? <Button variant="danger" loading={busy?.kind === "revoke" && busy.actorId === member.actorId} disabled={!enabled || busy !== null} onClick={() => void act(member.actorId)}>Revoke run member</Button> : undefined}>
        <dl className={styles.facts}><div><dt>Actor</dt><dd>{member.actorId}{member.actorId === actorId && <span className={styles.detail}>Your membership</span>}</dd></div><div><dt>Stored run role</dt><dd>{roleLabels[member.role]}</dd></div><div><dt>Membership</dt><dd><StatusBadge tone={member.revoked ? "warning" : "success"}>{member.revoked ? "Revoked" : "Active"}</StatusBadge></dd></div></dl>
      </Panel>)}
    </div>}
  </Panel>;
}
