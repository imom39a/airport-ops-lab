import { workspaceModeSchema } from "@airline/contracts";
import { Button, FormField, Input, Notice, Panel, Select } from "@airline/ui";
import type { AccessAdministration } from "./use-access-administration";
import styles from "./Administration.module.css";

export function WorkspaceSetup({ model }: { model: AccessAdministration }) {
  if (!model.tenantAdmin) return <Notice title="Tenant setup requires an administrator">Choose a tenant where you have a current administrator membership.</Notice>;
  const draft = model.workspaceDraft;
  return <Panel title="Create a workspace" description="Choose its mode and bounded airline and station scope. Operating grants remain explicit.">
    <form className={styles.form} onSubmit={event => { event.preventDefault(); model.createWorkspace(); }}>
      <FormField id="workspace-name" label="Workspace name">{props => <Input {...props} required maxLength={120} autoComplete="off" value={draft.name} onChange={event => model.editWorkspace({ ...draft, name: event.target.value })} />}</FormField>
      <FormField id="workspace-mode" label="Workspace mode">{props => <Select {...props} value={draft.mode} options={[{ value: "training", label: "Training" }, { value: "connected", label: "Connected" }, { value: "demo", label: "Demo" }]} onValueChange={value => model.editWorkspace({ ...draft, mode: workspaceModeSchema.parse(value) })} />}</FormField>
      <div className={styles.fieldPair}><FormField id="workspace-airlines" label="Workspace airlines" hint="Comma-separated airline codes.">{props => <Input {...props} required autoComplete="off" value={draft.airlines} onChange={event => model.editWorkspace({ ...draft, airlines: event.target.value })} />}</FormField><FormField id="workspace-stations" label="Workspace stations" hint="Comma-separated station codes.">{props => <Input {...props} required autoComplete="off" value={draft.stations} onChange={event => model.editWorkspace({ ...draft, stations: event.target.value })} />}</FormField></div>
      <Button type="submit" disabled={model.pending.workspace || !draft.name.trim()}>Create workspace</Button>
    </form>
  </Panel>;
}
