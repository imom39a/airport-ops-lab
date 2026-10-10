import type { OperatingContext } from "@airline/contracts";
import type { ReactNode } from "react";
import { Notice, Panel, Table } from "@airline/ui";
import styles from "./TrainingComparison.module.css";

type Training = NonNullable<OperatingContext["training"]>;
function fact(value: string | number | null | undefined) {
  return value === undefined || value === null ? "Unavailable" : String(value);
}

/** Only current admitted observations describe the separate pinned and synthetic facts. */
export function TrainingComparison({ training, actions }: { training: Training; actions?: ReactNode }) {
  const comparison = training.comparison;
  return <Panel title="Pinned training flight" aria-label="Pinned training flight" actions={actions}>
    <dl className={styles.identity}>
      <div><dt>Imported record</dt><dd>{training.importedFlight.id}</dd></div>
      <div><dt>Source revision</dt><dd>{training.importedFlight.provenance.sourceRevision}</dd></div>
      <div><dt>Imported generation</dt><dd>{training.sourceGeneration}</dd></div>
      <div><dt>Current source revision</dt><dd>{fact(training.currentExternalFlight?.provenance.sourceRevision)}</dd></div>
      <div><dt>Current source observation</dt><dd>{fact(training.currentExternalFlight?.provenance.sourceObservedAt)}</dd></div>
    </dl>
    {comparison && <Table caption="Training flight comparison">
      <thead><tr><th scope="col">Flight fact</th><th scope="col">Pinned import</th><th scope="col">Current source · read only</th><th scope="col">Synthetic operation</th></tr></thead>
      <tbody>
        {([ ["Gate", "gate"], ["Aircraft", "aircraftId"], ["Scheduled departure", "scheduledDeparture"], ["Scheduled arrival", "scheduledArrival"], ["Estimated departure", "estimatedDeparture"], ["Estimated arrival", "estimatedArrival"] ] as const).map(([label, key]) =>
          <tr key={key}><th scope="row">{label}</th>{[comparison.imported, comparison.current, comparison.synthetic].map((value, index) => <td key={index}>{fact(value?.[key])}</td>)}</tr>)}
        {([ ["Booked passengers", "booked"], ["Accepted passengers", "accepted"], ["Boarded passengers", "boarded"], ["Accepted bags", "bagsAccepted"], ["Loaded bags", "bagsLoaded"] ] as const).map(([label, key]) =>
          <tr key={key}><th scope="row">{label}</th>{[comparison.imported, comparison.current, comparison.synthetic].map((value, index) => <td key={index}>{fact(value?.counts[key])}</td>)}</tr>)}
      </tbody>
    </Table>}
    {!training.overlayReady && <Notice title="Current source unavailable">Pinned facts remain separate. Missing current source facts stay unavailable.</Notice>}
    <p className={styles.explanation}>Source counts describe observations. Synthetic counts come from this run. Source wall time cannot advance the simulation or replace passengers and occupied seats.</p>
  </Panel>;
}
