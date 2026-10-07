import type { SourceConnection } from "@airline/contracts";
import { Button, Checkbox, Label, MultiChoice, Notice, Table } from "@airline/ui";
import type { SourceDraft, SourcesController } from "./controller";
import { valueText } from "./presentation";
import styles from "./Sources.module.css";

export function SourceReview({ connection, draft, controller }: { connection: SourceConnection; draft: SourceDraft; controller: SourcesController }) {
  const comparison = draft.comparison;
  return <div className={styles.stack}>
    <p>Review current observations and the affected capability owners before a transfer or rollback.</p>
    <Button variant="secondary" loading={draft.pending.review} onClick={() => void controller.review(connection.id)}>Review connection</Button>
    {draft.feedback.review && <Notice tone={draft.feedback.review.tone} title="Connection review">{draft.feedback.review.text}</Notice>}
    {!comparison ? <Notice title="Current review required">Fetch a current comparison before activating selected capabilities.</Notice> : <>
      <Notice tone={comparison.activation.mode === "unavailable" ? "warning" : "neutral"} title="Current comparison">
        {comparison.activation.mode === "observations" ? "Partial read-only observations are eligible. Operational actions remain unavailable." : comparison.activation.mode === "operational" ? "Current operational coverage is eligible." : "This candidate is not ready for activation."}
      </Notice>
      <dl className={styles.facts}>
        <div><dt>Candidate connection</dt><dd>{comparison.candidateConnectionId}</dd></div>
        <div><dt>Affected owners</dt><dd>{comparison.activeConnectionIds.join(", ") || "None"}</dd></div>
        <div><dt>Namespace change</dt><dd>{comparison.identity.namespaceChanged ? "Yes" : "No"}</dd></div>
        <div><dt>Missing / added identities</dt><dd>{comparison.identity.missing.length} / {comparison.identity.added.length}</dd></div>
        <div><dt>Mapping versions</dt><dd>{comparison.mapping.activeVersions.join(", ") || "None"} → {comparison.mapping.candidate}</dd></div>
        <div><dt>Policy versions</dt><dd>{comparison.policy.activeVersions.join(", ") || "None"} → {comparison.policy.candidate}</dd></div>
        <div><dt>Candidate coverage</dt><dd>{comparison.activation.coverage}</dd></div>
        <div><dt>Recovery</dt><dd>{comparison.recovery.idempotency} · lookup {comparison.recovery.lookup ? "Supported" : "Unavailable"}</dd></div>
        <div><dt>Authority epoch changed</dt><dd>{comparison.authority.epochChanged ? "Yes" : "No"}</dd></div>
        <div><dt>Active checkpoint</dt><dd>{valueText(comparison.authority.activeCheckpoint)}</dd></div>
        <div><dt>Candidate checkpoint</dt><dd>{valueText(comparison.authority.candidateCheckpoint)}</dd></div>
        <div><dt>Prepared against</dt><dd>{valueText(comparison.authority.preparedAgainst)}</dd></div>
        <div><dt>Inventory capture</dt><dd>{valueText(comparison.authority.candidateInventory)}</dd></div>
      </dl>
      <Table caption="Source candidate scope"><thead><tr><th scope="col">Review</th><th scope="col">Current</th><th scope="col">Candidate</th></tr></thead><tbody><tr><th scope="row">Airlines and stations</th><td>{comparison.scope.active ? `${comparison.scope.active.airlines.join(", ")} · ${comparison.scope.active.stations.join(", ")}` : "No current source"}</td><td>{comparison.scope.candidate.airlines.join(", ")} · {comparison.scope.candidate.stations.join(", ")}</td></tr></tbody></Table>
      <Table caption="Comparison coverage"><thead><tr><th scope="col">Record class</th><th scope="col">Active</th><th scope="col">Candidate</th></tr></thead><tbody>{[...new Set([...Object.keys(comparison.coverage.active), ...Object.keys(comparison.coverage.candidate)])].map(kind => <tr key={kind}><td>{kind}</td><td>{comparison.coverage.active[kind] ?? 0}</td><td>{comparison.coverage.candidate[kind] ?? 0}</td></tr>)}</tbody></Table>
      {!!comparison.differences.length && <Table caption="Changed source facts"><thead><tr><th scope="col">Identity</th><th scope="col">Fields</th></tr></thead><tbody>{comparison.differences.map(item => <tr key={item.identity}><td>{item.identity}</td><td>{item.fields.join(", ")}</td></tr>)}</tbody></Table>}
      <Table caption="Comparison capability owners"><thead><tr><th scope="col">Capability</th><th scope="col">Carrier</th><th scope="col">Station</th><th scope="col">Connection</th></tr></thead><tbody>{comparison.currentBindings.map(binding => <tr key={`${binding.capability}:${binding.airline}:${binding.station}:${binding.connectionId}`}><td>{binding.capability}</td><td>{binding.airline}</td><td>{binding.station}</td><td>{binding.connectionId}</td></tr>)}</tbody></Table>
      <MultiChoice label="Capabilities to activate" value={draft.selected} onValueChange={selected => controller.selectCapabilities(connection.id, selected)} options={connection.capabilities.map(capability => ({ value: capability, label: capability, disabled: !comparison.activation.eligibleCapabilities.includes(capability) }))} />
      <Label className={styles.choice} htmlFor={`source-transfer-${connection.id}`}><Checkbox id={`source-transfer-${connection.id}`} checked={draft.replace} onCheckedChange={checked => controller.transfer(connection.id, checked === true)} />Transfer selected capability owners explicitly</Label>
      <Button loading={draft.pending.activate} disabled={!draft.selected.length || draft.selected.some(capability => !comparison.activation.eligibleCapabilities.includes(capability))} onClick={() => void controller.activate(connection.id, true)}>{connection.generation > 0 && !connection.active ? "Rollback selected capabilities" : "Activate selected capabilities"}</Button>
    </>}
    {draft.feedback.activate && <Notice tone={draft.feedback.activate.tone} title="Activation result">{draft.feedback.activate.text}</Notice>}
  </div>;
}
