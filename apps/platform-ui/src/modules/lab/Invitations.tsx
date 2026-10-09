import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { runInvitationRoleSchema, type RunInvitationReply, type RunInvitationRole, type Snapshot } from "@airline/contracts";
import type { ContextLease } from "@airline/operational-client";
import { Button, FormField, Input, Notice, Panel, Select } from "@airline/ui";
import type { OperatingRuntimeController } from "../../runtime";
import styles from "./Lab.module.css";

const roleLabels: Record<RunInvitationRole, string> = { "airport-agent": "Airport agent", observer: "Observer · read only" };
type IssuedInvitation = { reply: RunInvitationReply; context: Pick<ContextLease["context"], "visibilityVersion" | "sourceGeneration"> };

export function RunInvitations({ runtime, snapshot }: { runtime: OperatingRuntimeController; snapshot: Snapshot }) {
  const frame = useSyncExternalStore(runtime.subscribe, runtime.snapshot);
  const [role, setRole] = useState<RunInvitationRole>("airport-agent"), [issued, setIssued] = useState<IssuedInvitation | null>(null);
  const [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const revision = useRef(0), attempt = useRef(0), inFlight = useRef(false);
  const active = useRef<ReturnType<OperatingRuntimeController["resource"]> | null>(null);
  useEffect(() => {
    setIssued(null); setBusy(false); setProblem(null);
    return () => { ++attempt.current; inFlight.current = false; active.current?.dispose(); active.current = null; };
  }, [runtime, snapshot.runId, snapshot.run.status, frame.context?.runRole, frame.context?.visibilityVersion, frame.context?.sourceGeneration]);
  const enabled = frame.phase === "ready" && snapshot.run.status === "active" && frame.context?.runRole === "facilitator" && frame.connection === "Current";
  const invitation = enabled && issued && issued.reply.runId === snapshot.runId && issued.context.visibilityVersion === frame.context?.visibilityVersion && issued.context.sourceGeneration === frame.context?.sourceGeneration ? issued.reply : null;

  async function issue() {
    if (!enabled || inFlight.current) return;
    const selectedRole = role, serial = ++attempt.current, inputRevision = revision.current, resource = runtime.resource("lab"), captured = resource.capture();
    const sameIntent = () => serial === attempt.current && inputRevision === revision.current;
    const preparation: ContextLease = { ...captured, isCurrent: () => captured.isCurrent() && sameIntent() };
    active.current = resource; inFlight.current = true; setBusy(true); setProblem(null); setIssued(null);
    try {
      const reply = await runtime.createRunInvitation(selectedRole, preparation);
      if (reply && preparation.isCurrent()) setIssued({ reply, context: { visibilityVersion: captured.context.visibilityVersion, sourceGeneration: captured.context.sourceGeneration } });
    } catch (failure) {
      if (preparation.isCurrent()) setProblem(failure instanceof Error ? failure.message : "Invitation creation could not be confirmed.");
    } finally {
      if (serial === attempt.current) { inFlight.current = false; setBusy(false); }
      if (active.current === resource) active.current = null;
      resource.dispose();
    }
  }

  return <div className={styles.controls}>
    <Panel title="Share this run" description="Issue a single-use invitation for this exact current run.">
      <form className={styles.invitationRow} onSubmit={event => { event.preventDefault(); void issue(); }}>
        <FormField id="lab-invitation-role" label="Invitation role">{props => <Select {...props} value={role} options={runInvitationRoleSchema.options.map(value => ({ value, label: roleLabels[value] }))} disabled={!enabled || busy} onValueChange={value => { ++revision.current; setRole(runInvitationRoleSchema.parse(value)); setIssued(null); setProblem(null); }} />}</FormField>
        <Button type="submit" loading={busy} disabled={!enabled || busy}>Create single-use invitation</Button>
      </form>
      {problem && <Notice tone="danger" title="Invitation unavailable">{problem}</Notice>}
    </Panel>
    {invitation && <Panel title="Single-use run invitation" aria-label="Single-use run invitation">
      <dl className={styles.facts}><div><dt>Exact run</dt><dd>{invitation.runId}</dd></div><div><dt>Assigned role</dt><dd>{roleLabels[invitation.role]}</dd></div><div><dt>Expires at</dt><dd><time dateTime={invitation.expiresAt}>{invitation.expiresAt}</time></dd></div></dl>
      <p>Tokens expire after 15 minutes and can be used once.</p>
      <FormField id="lab-invitation-token" label="Invitation token">{props => <Input {...props} value={invitation.token} readOnly autoComplete="off" onFocus={event => event.currentTarget.select()} />}</FormField>
    </Panel>}
  </div>;
}
