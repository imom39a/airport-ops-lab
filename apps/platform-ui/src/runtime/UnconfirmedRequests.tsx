import { useEffect, useId, useReducer, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, Notice, useDeveloperMode } from "@airline/ui";
import { useModuleContext } from "../platform/module-context";

const requestNames: Record<string, string> = {
  checkIn: "Your check-in", assignSeat: "Your seat assignment", resolveHold: "Your hold resolution", acceptBag: "Your bag acceptance",
  printDocument: "Your print request", reprintDocument: "Your reprint request", boardPassenger: "Your boarding scan", bindReader: "Your reader change",
  acknowledgeReadiness: "Your readiness check", startBoarding: "Your start of boarding", pauseBoarding: "Your pause of boarding", closeoutFlight: "Your closeout",
};

// Several actions on one screen share one unconfirmed request. Only the first mounted
// notice for an operation speaks, so the agent sees one message and one button.
const mounted = new Map<string, string[]>(), watchers = new Set<() => void>();
function useFirst(key: string) {
  const id = useId(), [, changed] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    watchers.add(changed);
    mounted.set(key, [...(mounted.get(key) ?? []), id]);
    for (const watcher of watchers) watcher();
    return () => {
      watchers.delete(changed);
      const rest = (mounted.get(key) ?? []).filter(value => value !== id);
      if (rest.length) mounted.set(key, rest); else mounted.delete(key);
      for (const watcher of watchers) watcher();
    };
  }, [key, id]);
  return (mounted.get(key) ?? [id])[0] === id;
}

/**
 * One unconfirmed request blocks further actions in the operation until it is checked.
 * Agents recover here, in place. Developer mode keeps the original wording and the
 * Original operations page.
 *
 * `inline` means the caller already offers recovery beside its own action.
 * `busy` means a request from this screen is still in flight, which is not yet unconfirmed.
 * `moduleId` names the caller's resource owner, so recovery ends with its screen.
 */
export function UnconfirmedRequests({ runId, moduleId, inline, busy: submitting, children }: { runId: string; moduleId: string; inline?: boolean; busy?: boolean; children: ReactNode }) {
  const { originals, runtime, workspace } = useModuleContext(), developer = useDeveloperMode();
  const records = useSyncExternalStore(originals.subscribe, originals.snapshot);
  const [busy, setBusy] = useState(false), [note, setNote] = useState<string | null>(null);
  const first = useFirst(`${workspace.id}:${runId}`);
  const pending = records.filter(row => row.runId === runId && row.workspaceId === workspace.id && row.state !== "terminal");
  if (developer) return pending.length ? <Notice tone="warning" title="Original request unresolved">{children}</Notice> : null;
  if (!first) return null;
  // A rejected result must not vanish with the notice that asked about it.
  if (!pending.length) return note ? <Notice tone="warning" title="Your last request was not done" action={<Button variant="secondary" onClick={() => setNote(null)}>Dismiss</Button>}>{note}</Notice> : null;
  if (inline || submitting) return null;
  async function check() {
    const resource = runtime.resource(moduleId), lease = resource.capture();
    setBusy(true); setNote(null);
    try {
      let unsettled = false, rejected: string | null = null;
      // Resolving asks the service for the original receipt. It never repeats the effect.
      for (const record of pending) {
        const receipt = await originals.resolve(record);
        if (!lease.isCurrent()) return;
        if (!receipt || receipt.outcome.status === "pending") unsettled = true;
        else if (receipt.outcome.status === "rejected") rejected = receipt.outcome.message;
      }
      await runtime.refresh();
      if (!lease.isCurrent()) return;
      setNote(unsettled ? "It is still not confirmed. Check again in a moment, or ask your supervisor." : rejected);
    } catch { if (lease.isCurrent()) setNote("It is still not confirmed. Check again in a moment, or ask your supervisor."); }
    finally { if (lease.isCurrent()) setBusy(false); resource.dispose(); }
  }
  return <Notice tone="warning" title="Your last request did not confirm" action={<Button variant="secondary" loading={busy} aria-label="Check again: last request" onClick={() => void check()}>Check again</Button>}>{requestNames[pending[0]!.envelope.command] ?? "Your last request"} did not confirm. Check it again before your next action.{note && ` ${note}`}</Notice>;
}
