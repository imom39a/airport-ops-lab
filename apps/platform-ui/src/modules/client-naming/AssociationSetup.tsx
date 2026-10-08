import { Button, FormField, Notice, Panel, Select } from "@airline/ui";
import type { NamingController, NamingFrame } from "../../runtime";
import styles from "./Naming.module.css";

export function AssociationSetup({ owner, frame }: { owner: NamingController; frame: NamingFrame }) {
  const registry = frame.registry, current = frame.current;
  if (!registry || !current) return null;
  const selected = registry.profiles.find(row => row.id === frame.drafts.selectedProfileId && row.lifecycle === "active");
  const position = selected?.kind === "fixed" ? registry.positions.find(row => row.id === selected.servicePositionId && row.lifecycle === "active") : undefined;
  const station = selected?.kind === "fixed" ? position?.station ?? "" : frame.drafts.station;
  const disabled = frame.busy || !!frame.original;
  const airports = registry.airports.filter(row => !selected || selected.stations.includes("*") || selected.stations.includes(row.code));
  return <Panel title="This browser's association" description="Choose its client and current station. Another browser keeps its own association.">
    {current.state === "unavailable" && <Notice title="Remembered client association unavailable" tone="warning">The remembered assignment cannot authorize new work. Refresh current access or explicitly forget it before new setup.</Notice>}
    {registry.canRegister && <form className={styles.form} onSubmit={event => {
      event.preventDefault(); if (!selected || !airports.some(row => row.code === station)) return;
      const { associationId, revision } = current.reference;
      void owner.mutate({ action: "association.save", input: { operationId: crypto.randomUUID(), profileId: selected.id, station, expectedBrowserRevision: current.reference.bindingRevision, ...(associationId && revision !== null ? { associationId, expectedRevision: revision } : {}) } });
    }}>
      <FormField id="associated-client-profile" label="Client profile">{props => <Select {...props} value={frame.drafts.selectedProfileId ?? ""} options={registry.profiles.filter(row => row.lifecycle === "active").map(row => ({ value: row.id, label: `${row.code}${row.friendlyLabel ? ` · ${row.friendlyLabel}` : ""}` }))} onValueChange={value => { if (registry.profiles.some(row => row.id === value && row.lifecycle === "active")) owner.selectProfile(value); }} />}</FormField>
      {frame.drafts.selectedProfileId && !selected && <Notice title="Selected client profile unavailable" tone="warning">Choose a currently permitted active profile. This exact selection is no longer available.</Notice>}
      <FormField id="associated-client-station" label="Client work station">{props => <Select {...props} value={station} disabled={selected?.kind === "fixed"} options={airports.map(row => ({ value: row.code, label: `${row.code} · ${row.name}` }))} onValueChange={value => { if (selected?.kind !== "fixed" && airports.some(row => row.code === value)) owner.updateDraft({ station: value }); }} />}</FormField>
      <Button type="submit" disabled={disabled || !selected || !airports.some(row => row.code === station) || current.state === "unavailable" && current.reference.revision === null}>Associate profile</Button>
    </form>}
    <div className={styles.actions}><Button variant="secondary" disabled={disabled || !current.reference.associationId && current.state !== "unavailable"} onClick={() => void owner.mutate({ action: "association.forget", input: { operationId: crypto.randomUUID(), expectedBrowserRevision: current.reference.bindingRevision, expectedAssociationId: current.reference.associationId, ...(current.reference.revision !== null ? { expectedRevision: current.reference.revision } : {}) } })}>Forget this browser association</Button></div>
    <p className={styles.hint}>Forgetting detaches this browser. Profiles and reserved names remain in the registry.</p>
  </Panel>;
}
