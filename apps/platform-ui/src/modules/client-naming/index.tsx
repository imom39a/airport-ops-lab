import { useRef, useState } from "react";
import { Button, Dialog, Notice, Spinner } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import type { NamingController, NamingFrame } from "../../runtime";
import { AssociationSetup } from "./AssociationSetup";
import { ProfileRegistry } from "./ProfileRegistry";
import { PositionRegistry } from "./PositionRegistry";
import { useNaming } from "./use-naming";
import styles from "./Naming.module.css";

function NamingContent({ owner, frame }: { owner: NamingController; frame: NamingFrame }) {
  return <div className={styles.content}>
    {frame.error && <Notice tone="danger" title="Client naming needs attention">{frame.error}</Notice>}
    {frame.message && <Notice tone="success" title={frame.message} />}
    {frame.original && <Notice tone="warning" title="Naming result not confirmed">Keep this exact original before another change. <code>{frame.original.request.input.operationId}</code><div className={styles.actions}><Button variant="secondary" loading={frame.busy} onClick={() => void owner.recover()}>Recover original naming request</Button><Button variant="secondary" disabled={frame.busy} onClick={() => void owner.retryOriginal()}>Retry exact original</Button></div></Notice>}
    {frame.loading && !frame.registry && <Spinner label="Loading client registry" />}
    {!frame.registry && !frame.loading && <Notice title="Client registry unavailable" tone="warning">Refresh current access and the registry to continue.</Notice>}
    <AssociationSetup owner={owner} frame={frame} />
    <div className={styles.columns}><ProfileRegistry owner={owner} frame={frame} /><PositionRegistry owner={owner} frame={frame} /></div>
  </div>;
}

export default function ClientNaming() {
  const { naming } = useModuleContext(), frame = useNaming(naming);
  const [open, setOpen] = useState(false), trigger = useRef<HTMLButtonElement>(null), dialog = useRef<HTMLDivElement>(null);
  return <section className={styles.page}>
    <div className={styles.heading}><div><h1>Client names</h1><p>Configure this workspace's client registry and this browser's current association.</p></div><div className={styles.actions}><Button variant="secondary" onClick={() => setOpen(true)} ref={trigger}>Open client setup</Button><Button variant="secondary" loading={frame.loading} onClick={() => void naming.refresh()}>Refresh client context</Button></div></div>
    {!open && <NamingContent owner={naming} frame={frame} />}
    <Dialog ref={dialog} title="Client setup" description="Register or associate this browser with a permitted client. Saved identities and unsaved drafts survive closing setup." open={open} onOpenChange={setOpen} onOpenAutoFocus={event => { event.preventDefault(); dialog.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus(); }} onCloseAutoFocus={event => { event.preventDefault(); trigger.current?.focus(); }}>
      {open && <NamingContent owner={naming} frame={frame} />}
    </Dialog>
  </section>;
}
