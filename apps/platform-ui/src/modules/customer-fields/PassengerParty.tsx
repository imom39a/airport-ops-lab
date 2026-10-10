import { useEffect, useState, useSyncExternalStore } from "react";
import { Button, Notice } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { PartyOriginalView } from "../../runtime/views";
import type { OperationalFieldsController } from "./fields-controller";
import { PassengerPartyController, type PassengerPartyState } from "./party-controller";
import styles from "./Fields.module.css";

const empty: PassengerPartyState = { selected: [], busy: false, context: null, problem: "" };
const emptySnapshot = () => empty, emptySubscribe = () => () => {};
export function usePassengerParty(fields: OperationalFieldsController) {
  const context = useModuleContext(), [owner, setOwner] = useState<PassengerPartyController>();
  useEffect(() => {
    const controller = new PassengerPartyController({ fields, tenantId: context.workspace.tenantId, workspaceId: context.workspace.id, actorId: context.actorId,
      transport: context.transport, originals: context.originals, captureNaming: () => context.naming.capture() });
    setOwner(controller); return controller.dispose;
  }, [fields, context.workspace.id, context.actorId, context.transport, context.originals, context.naming]);
  const state = useSyncExternalStore(owner?.subscribe ?? emptySubscribe, owner?.snapshot ?? emptySnapshot);
  return { owner, state };
}
export function PassengerPartyActions({ controller }: { controller: PassengerPartyController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot);
  return <>
    <div className={styles.actions}>
      <Button variant="secondary" disabled={!controller.canApprove("checkIn")} onClick={() => void controller.approve("checkIn")}>Approve check-in</Button>
      <Button variant="secondary" disabled={!controller.canApprove("board")} onClick={() => void controller.approve("board")}>Approve boarding</Button>
      <Button disabled={!controller.can("checkIn")} onClick={() => void controller.submit("checkIn")}>Check in selected</Button>
      <Button disabled={!controller.can("board")} onClick={() => void controller.submit("board")}>Board selected</Button>
      <span>{state.selected.length} selected</span>
    </div>
    {state.context && <p className={styles.hint}>Controlled source {state.context.installation.namespace} · {state.context.installation.environment}. Approval applies to its current action owners: {[...new Set(state.context.owners.map(owner => owner.connectionId))].join(", ") || "None available"}.</p>}
    {state.problem && <Notice title="Passenger action" tone="warning">{state.problem}</Notice>}
  </>;
}
export function PassengerPartyRequest({ controller }: { controller: PassengerPartyController }) {
  useSyncExternalStore(controller.subscribe, controller.snapshot);
  const original = controller.original();
  return original ? <PartyOriginalView record={original} onRecover={controller.recover} onResend={controller.resend} busy={controller.snapshot().busy} /> : null;
}
