import { useEffect, useState, useSyncExternalStore } from "react";
import { canonicalKindSchema } from "@airline/contracts";
import { Disclosure, Button, Checkbox, FormField, MultiChoice, Notice, Panel, Select, Spinner, StatusBadge, Table } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
import { fieldEntityKey, fieldKindLabels, fieldLiveLabels, fieldRecordTitle, OperationalFieldsController, type OperationalFieldsModel } from "./fields-controller";
import { LocalCapture } from "./LocalCapture";
import { QueryControls } from "./QueryControls";
import { fieldValueLabel, RecordDetails } from "./RecordDetails";
import { usePassengerParty, PassengerPartyActions, PassengerPartyRequest } from "./PassengerParty";
import { partyReadinessLabel } from "./party-controller";
import styles from "./Fields.module.css";

export function OperationalFields() {
  const context = useModuleContext(), [controller, setController] = useState<OperationalFieldsController>();
  useEffect(() => {
    const owner = new OperationalFieldsController({ workspace: context.workspace, transport: context.transport, capture: () => context.operations.capture(), runtime: context.runtime });
    setController(owner); void owner.start(); return owner.dispose;
  }, [context.contextKey, context.transport, context.operations, context.runtime]);
  return controller ? <OperationalRecords controller={controller} /> : <Spinner label="Opening operational fields" />;
}
export function OperationalRecords({ controller }: { controller: OperationalFieldsModel }) {
  const context = useModuleContext();
  const party = usePassengerParty(controller);
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot), fields = controller.fields(), rows = controller.visibleRecords(), queryFields = controller.queryFieldIds();
  const selected = state.projection?.records.find(row => fieldEntityKey(row.record) === state.selectedEntity);
  async function exportPage() {
    const result = await controller.exportPage(); if (!result) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2) + "\n"], { type: "application/json" }));
    const link = document.createElement("a"); link.href = url; link.download = `customer-fields-${state.kind}.json`; link.click(); URL.revokeObjectURL(url);
  }
  return <Panel title="Operational records" description="Select an exact installation and record type. Local contributions describe this desk's work." actions={<Button variant="secondary" disabled={!state.namespace || state.loading} onClick={() => void controller.refresh()}>Refresh records</Button>}>
    {context.workspace.mode !== "connected" && <div className={styles.actions}>
      <FormField id="fields-operating-run" label="Fields operating run">{props => <Select {...props} value={state.runId || "runless"} options={[{ value: "runless", label: "Runless field catalog" }, ...state.runs.map(run => ({ value: run.runId, label: `${run.preset.split("-").map(word => word[0]!.toUpperCase() + word.slice(1)).join(" ")} · ${run.runId.slice(0, 8)} · ${run.status === "active" ? "Active" : "Replaced"}`, disabled: run.status !== "active" }))]} disabled={state.runsLoading} onValueChange={choice => void controller.chooseRun(choice)} />}</FormField>
      <Button variant="secondary" loading={state.runsLoading} onClick={() => void controller.refreshRuns()}>Refresh Fields runs</Button>
    </div>}
    {state.runProblem && <Notice title="Assigned Fields runs" tone="warning">{state.runProblem}</Notice>}
    <div className={styles.grid}>
      <FormField id="operational-installation" label="Operational source installation">{props => <Select {...props} value={state.namespace} placeholder="Select an installation" options={state.installations.map(installation => ({ value: installation.namespace, label: `${installation.namespace} · ${installation.environment}` }))} onValueChange={controller.chooseInstallation} />}</FormField>
      <FormField id="operational-record-kind" label="Operational record type">{props => <Select {...props} value={state.kind} placeholder="Select a record type" disabled={!state.catalog} options={canonicalKindSchema.options.map(kind => ({ value: kind, label: fieldKindLabels[kind] }))} onValueChange={controller.chooseKind} />}</FormField>
    </div>
    {state.problem && <Notice title="Operational field view" tone="danger">{state.problem}</Notice>}
    {state.namespace && state.kind && <div className={styles.actions}><StatusBadge tone={state.live === "current" ? "success" : state.live === "disconnected" || state.live === "unavailable" ? "warning" : "neutral"}>{fieldLiveLabels[state.live]}</StatusBadge>{state.live === "disconnected" && <span className={styles.hint}>Displayed values await a current live update.</span>}</div>}
    {state.kind && state.catalog && <>
      <FormField id="operational-layout" label="Field layout">{props => <Select {...props} value={state.layoutId} options={[{ value: "columns", label: "Selected columns" }, ...state.catalog!.layouts.filter(layout => layout.entityKind === state.kind).map(layout => ({ value: layout.layoutId, label: layout.label }))]} onValueChange={controller.chooseLayout} />}</FormField>
      <Disclosure summary={<>Choose columns · {state.columns.length} / 20</>}><MultiChoice label="Operational columns" value={state.columns} onValueChange={controller.chooseColumns} options={fields.map(field => ({ value: field.fieldId, label: field.label, disabled: queryFields.includes(field.fieldId) || state.columns.length >= 20 && !state.columns.includes(field.fieldId) }))} /></Disclosure>
      <QueryControls controller={controller} state={state} />
    </>}
    {/* Query results grow below the active capture controls. */}
    {selected && state.projection && <LocalCapture fields={controller} row={selected} />}
    {state.loading && <Spinner label="Loading selected field view" />}
    {!state.namespace && <p className={styles.hint}>Choose an installation before reading operational values.</p>}
    {state.projection && <>
      {state.kind === "passengerLeg" && context.workspace.mode === "connected" && party.owner && <PassengerPartyActions controller={party.owner} />}
      <div className={styles.actions}><StatusBadge>{state.kind ? fieldKindLabels[state.kind] : "Records"} · {state.projection.records.length} records · page {state.previous.length + 1}</StatusBadge><span className={styles.hint}>Coverage {state.projection.coverage.state} · schema {state.projection.schemaRevision} · source {state.projection.sourceGeneration}</span></div>
      {rows.length ? <Table caption="Selected operational field records" regionClassName={styles.tableRegion}>
        <thead><tr>{state.kind === "passengerLeg" && context.workspace.mode === "connected" && <th scope="col">Select</th>}<th scope="col">Record</th>{state.projection.fields.map(field => <th key={field.fieldId} scope="col">{field.label}</th>)}{state.kind === "passengerLeg" && context.workspace.mode === "connected" && <th scope="col">Controlled actions</th>}</tr></thead>
        <tbody>{rows.map(row => <tr key={fieldEntityKey(row.record)} aria-selected={state.selectedEntity === fieldEntityKey(row.record)}>
          {state.kind === "passengerLeg" && context.workspace.mode === "connected" && <td><Checkbox aria-label={`Select passenger leg ${row.record.id}`} disabled={party.state.busy || !state.context?.canOperate} checked={party.state.selected.includes(row.record.id)} onCheckedChange={checked => party.owner?.selected(row.record.id, checked === true)} /></td>}
          <td><Button variant="ghost" data-entity-id={row.record.id} aria-label={`Open record ${row.record.id}`} onClick={() => controller.selectEntity(fieldEntityKey(row.record))}>{fieldRecordTitle(row.record)}</Button><span className={styles.identity}>{row.record.namespace} · {row.record.kind} · {row.record.id}</span></td>
          {state.projection!.fields.map(field => { const entry = row.fields.find(entry => entry.fieldId === field.fieldId); return <td key={field.fieldId} className={styles.typedValue}>{fieldValueLabel(entry?.value, entry?.targetLabel)}</td>; })}
          {state.kind === "passengerLeg" && context.workspace.mode === "connected" && <td>Check-in: {partyReadinessLabel(row, "checkIn")}<br />Boarding: {partyReadinessLabel(row, "board")}<span className={styles.identity}>Operating leg {row.record.relationships.operatingLegId?.id ?? "Unavailable"}</span></td>}
        </tr>)}</tbody>
      </Table> : <p>{state.projection.records.length ? "No records on this page match Find." : "No authorized records match this view."}</p>}
      <div className={styles.actions}><Button variant="secondary" disabled={state.loading || !state.previous.length} onClick={controller.previous}>Previous records</Button><Button variant="secondary" disabled={state.loading || !state.projection.nextCursor} onClick={controller.next}>Next records</Button><Button variant="secondary" disabled={state.loading} onClick={() => void exportPage()}>Export selected field page</Button></div>
      {state.kind === "passengerLeg" && context.workspace.mode === "connected" && party.owner && <PassengerPartyRequest controller={party.owner} />}
    </>}
    {selected && state.projection && <RecordDetails projection={state.projection} row={selected} />}
  </Panel>;
}
