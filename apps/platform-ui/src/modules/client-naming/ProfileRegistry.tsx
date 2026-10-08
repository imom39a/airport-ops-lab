import { Button, FormField, Input, Notice, Panel, Select, StatusBadge, Table } from "@airline/ui";
import type { NamingController, NamingFrame } from "../../runtime";
import styles from "./Naming.module.css";

export function ProfileRegistry({ owner, frame }: { owner: NamingController; frame: NamingFrame }) {
  const registry = frame.registry;
  if (!registry) return null;
  const { drafts } = frame, disabled = frame.busy || !!frame.original;
  const selected = registry.profiles.find(row => row.id === drafts.selectedProfileId);
  const editor = drafts.profile, editing = editor && registry.profiles.find(row => row.id === editor.profileId);
  const editable = registry.canAdmin || registry.canRegister && selected?.kind === "portable";
  const positions = registry.positions.filter(row => row.lifecycle === "active");
  const positionOptions = positions.map(row => ({ value: row.id, label: `${row.code} · ${row.terminalLabel} · ${row.locationKind} ${row.locationLabel}` }));
  return <div className={styles.content}>
    <Panel title="Client registry" description="A client code identifies an operational position or portable client. It never grants access.">
      <Table caption="Permitted client profiles" className={styles.table}><thead><tr><th scope="col">Client</th><th scope="col">Kind</th><th scope="col">Permitted stations</th><th scope="col">Status</th><th scope="col">Selection</th></tr></thead><tbody>
        {registry.profiles.map(row => <tr key={row.id}><td><code className={styles.code}>{row.code}</code><span>{row.friendlyLabel ?? "No friendly label"}</span></td><td>{row.kind === "portable" ? "Portable" : "Fixed"}</td><td>{row.stations.join(", ")}</td><td><StatusBadge tone={row.lifecycle === "active" ? "success" : "warning"}>{row.lifecycle}</StatusBadge></td><td><Button variant="secondary" disabled={row.lifecycle !== "active"} aria-pressed={row.id === drafts.selectedProfileId} onClick={() => owner.selectProfile(row.id)}>Select {row.friendlyLabel ?? row.code}</Button></td></tr>)}
      </tbody></Table>
      {!registry.profiles.length && <p className={styles.empty}>No permitted client profiles. Register a portable profile or ask a tenant administrator to configure a fixed position.</p>}
    </Panel>
    {registry.canRegister && <Panel title="Register a portable client" description="The registry allocates one reserved 14-character NOMAD code. Its friendly label can change without changing that code."><form className={styles.form} onSubmit={event => { event.preventDefault(); void owner.mutate({ action: "profile.create.portable", input: { operationId: crypto.randomUUID(), kind: "portable", ...(drafts.portableLabel.trim() ? { friendlyLabel: drafts.portableLabel.trim() } : {}) } }); }}>
      <FormField id="portable-profile-label" label="Portable profile label" hint="Optional. Use a label that helps operators recognize this client.">{props => <Input {...props} maxLength={200} value={drafts.portableLabel} onChange={event => owner.updateDraft({ portableLabel: event.target.value })} />}</FormField>
      <Button type="submit" disabled={disabled} loading={frame.busy}>Register portable profile</Button>
    </form></Panel>}
    {registry.canAdmin && <Panel title="Register a fixed client" description="Multiple profiles may share one logical position. Each uses that position's reserved code."><form className={styles.form} onSubmit={event => { event.preventDefault(); if (!drafts.selectedPositionId) return; void owner.mutate({ action: "profile.create.fixed", input: { operationId: crypto.randomUUID(), kind: "fixed", servicePositionId: drafts.selectedPositionId, ...(drafts.fixedLabel.trim() ? { friendlyLabel: drafts.fixedLabel.trim() } : {}) } }); }}>
      <FormField id="fixed-service-position" label="Fixed service position">{props => <Select {...props} value={drafts.selectedPositionId ?? ""} options={positionOptions} onValueChange={value => { if (positions.some(row => row.id === value)) owner.updateDraft({ selectedPositionId: value }); }} />}</FormField>
      {drafts.selectedPositionId && !positions.some(row => row.id === drafts.selectedPositionId) && <Notice title="Selected service position unavailable" tone="warning">Choose a currently permitted active position before registering a fixed client.</Notice>}
      <FormField id="fixed-profile-label" label="Fixed profile label">{props => <Input {...props} value={drafts.fixedLabel} maxLength={200} onChange={event => owner.updateDraft({ fixedLabel: event.target.value })} />}</FormField>
      <Button type="submit" disabled={disabled || !positions.some(row => row.id === drafts.selectedPositionId)}>Register fixed profile</Button>
    </form></Panel>}
    {selected && editable && selected.lifecycle === "active" && <Panel title="Edit selected profile" description={`${selected.code} · revision ${selected.revision}`}>
      {!editor ? <Button variant="secondary" onClick={() => owner.updateDraft({ profile: { profileId: selected.id, label: selected.friendlyLabel ?? "", positionId: selected.servicePositionId ?? "", revision: selected.revision } })}>Edit profile</Button> : editing ? <form className={styles.form} onSubmit={event => { event.preventDefault(); void owner.mutate({ action: "profile.update", targetId: editor.profileId, input: { operationId: crypto.randomUUID(), expectedRevision: editor.revision, friendlyLabel: editor.label.trim() || null, ...(editing.kind === "fixed" && registry.canAdmin && editor.positionId ? { servicePositionId: editor.positionId } : {}) } }); }}>
        <FormField id="profile-friendly-label" label="Client friendly label">{props => <Input {...props} value={editor.label} maxLength={200} onChange={event => owner.updateDraft({ profile: { ...editor, label: event.target.value } })} />}</FormField>
        {editing.kind === "fixed" && registry.canAdmin && <FormField id="reassign-profile-position" label="Reassign fixed position">{props => <Select {...props} value={editor.positionId} options={positionOptions} onValueChange={value => { if (positions.some(row => row.id === value)) owner.updateDraft({ profile: { ...editor, positionId: value } }); }} />}</FormField>}
        {editing.revision !== editor.revision && <Notice title="Saved profile changed" tone="warning">Your unsaved draft remains. Discard it and reopen the current profile before another save.</Notice>}
        <div className={styles.actions}><Button type="submit" disabled={disabled || editing.revision !== editor.revision || editing.kind === "fixed" && !positions.some(row => row.id === editor.positionId)}>Save client profile</Button><Button variant="secondary" onClick={() => owner.discardProfileDraft()}>Discard profile draft</Button></div>
      </form> : <Notice title="Selected profile unavailable" tone="warning">This exact profile is outside current access. Choose another permitted profile.</Notice>}
      <div className={styles.actions}><Button variant="danger" disabled={disabled} onClick={() => void owner.mutate({ action: "profile.retire", targetId: selected.id, input: { operationId: crypto.randomUUID(), expectedRevision: selected.revision } })}>Retire selected profile</Button></div>
    </Panel>}
  </div>;
}
