import { useSyncExternalStore } from "react";
import { Button, FormField, Input, Notice, Panel, Select } from "@airline/ui";
import { SourceOriginalView } from "../../runtime/views";
import type { SourceRequestsController } from "./requests-controller";
import styles from "./Sources.module.css";

export function SourceRequests({ controller }: { controller: SourceRequestsController }) {
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot), unavailable = controller.unavailable();
  const options = controller.flights().map(record => ({ value: record.id, label: `${record.operatingSubject!.operatingCarrier} ${record.operatingSubject!.operatingFlightNumber} · ${record.station} · ${record.provenance.namespace}` }));
  return <div className={styles.stack}>
    <Panel title="Connected gate request" description="Choose the dated operating flight and its current action owner. Confirmation describes the original provider result.">
      <form className={styles.stack} onSubmit={event => { event.preventDefault(); void controller.submit(); }}>
        <FormField id="source-request-flight" label="Connected operating flight">{props => <Select {...props} value={state.recordId || undefined} options={options} placeholder="Choose an operating flight" disabled={!options.length} onValueChange={id => controller.chooseRecord(id)} />}</FormField>
        <FormField id="source-request-gate" label="New source gate" hint="Use up to 12 uppercase letters, digits, spaces or hyphens.">{props => <Input {...props} value={state.gate} onChange={event => controller.editGate(event.target.value)} />}</FormField>
        {unavailable && <Notice title="Request unavailable">{unavailable}</Notice>}
        <div className={styles.actions}><Button type="submit" loading={state.busy} disabled={!!unavailable}>Request gate change</Button><Button type="button" variant="ghost" onClick={() => controller.clearDraft()}>Clear request draft</Button></div>
      </form>
    </Panel>
    {state.problem && <Notice title="Source request result" tone="warning">{state.problem}</Notice>}
    {state.original && <SourceOriginalView record={state.original} busy={state.busy} onResolve={() => controller.resolve()} onResume={() => controller.resume()} onAcknowledge={() => controller.acknowledge()} />}
  </div>;
}
