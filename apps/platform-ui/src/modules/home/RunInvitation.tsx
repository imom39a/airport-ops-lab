import { useEffect, useRef, useState } from "react";
import { Button, FormField, Input, Notice, Panel } from "@airline/ui";
import type { ContextLease } from "@airline/operational-client";
import type { OperatingRuntimeController } from "../../runtime";
import styles from "./RunInvitation.module.css";

/** Home owns recipient entry, including accounts that cannot open Lab. */
export function RunInvitation({ runtime, destination, onJoined }: {
  runtime: OperatingRuntimeController;
  destination: string;
  onJoined(runId: string): void;
}) {
  const [token, setToken] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const revision = useRef(0), attempt = useRef(0), inFlight = useRef(false);
  const active = useRef<ReturnType<OperatingRuntimeController["resource"]> | null>(null);
  useEffect(() => {
    setBusy(false); setProblem(null);
    return () => { ++attempt.current; inFlight.current = false; active.current?.dispose(); active.current = null; };
  }, [runtime, destination]);

  async function redeem() {
    const value = token.trim();
    if (!value || inFlight.current) return;
    const serial = ++attempt.current, inputRevision = revision.current, resource = runtime.resource("home"), captured = resource.capture();
    const sameIntent = () => serial === attempt.current && inputRevision === revision.current;
    const preparation: ContextLease = { ...captured, isCurrent: () => captured.isCurrent() && sameIntent() };
    active.current = resource; inFlight.current = true; setBusy(true); setProblem(null);
    try {
      const runId = await runtime.redeemRunInvitation(value, preparation);
      // A successful attach intentionally replaces the captured run lease.
      // The mounted destination and unchanged token still own navigation.
      const current = runtime.snapshot();
      if (runId && sameIntent() && current.phase === "ready" && current.view?.snapshot.runId === runId) onJoined(runId);
    } catch (failure) {
      if (preparation.isCurrent()) setProblem(failure instanceof Error ? failure.message : "This run invitation could not be redeemed.");
    } finally {
      if (serial === attempt.current) { inFlight.current = false; setBusy(false); }
      if (active.current === resource) active.current = null;
      resource.dispose();
    }
  }

  return <Panel title="Join an operating run" aria-label="Join an operating run">
    <p className={styles.description}>Use the single-use invitation from a facilitator in this workspace.</p>
    <form className={styles.form} onSubmit={event => { event.preventDefault(); void redeem(); }}>
      <div className={styles.field}><FormField id="home-run-invitation" label="Run invitation token">{props => <Input {...props} autoComplete="off" value={token} onChange={event => { ++revision.current; setToken(event.target.value); setProblem(null); }} />}</FormField></div>
      <Button type="submit" loading={busy} disabled={busy || !token.trim()}>Join this run</Button>
    </form>
    {problem && <div role="region" aria-label="Run invitation feedback"><Notice tone="danger" title="Run invitation unavailable">{problem}</Notice></div>}
  </Panel>;
}
