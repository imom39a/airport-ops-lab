import { Disclosure, Table } from "@airline/ui";
import type { SourceOperationReceipt } from "@airline/contracts";
import styles from "./SourceReceiptDetails.module.css";

/** Current authorized receipt details. This view does not retain or recover originals. */
export function SourceReceiptDetails({ receipt }: { receipt: SourceOperationReceipt }) {
  return <div className={styles.evidence}>
    <dl className={styles.facts}>
      <div><dt>Dispatch admission</dt><dd>{receipt.dispatchAdmission ?? "Unavailable"}</dd></div>
      <div><dt>Attempts</dt><dd>{receipt.attempts ?? "Unavailable"}</dd></div>
      <div><dt>Next attempt</dt><dd>{receipt.nextAttemptAt ? <time dateTime={receipt.nextAttemptAt}>{receipt.nextAttemptAt}</time> : "Unavailable"}</dd></div>
    </dl>
    {receipt.transitions?.length ? <Disclosure className={styles.history} summary={<>Request transition history</>}>
      <Table caption="Request transition history">
        <thead><tr><th scope="col">Outcome</th><th scope="col">Actor</th><th scope="col">Attempt</th><th scope="col">Recorded</th></tr></thead>
        <tbody>{receipt.transitions.map((transition, index) => <tr key={index}>
          <td>{transition.status}{transition.code ? " · " + transition.code : ""}</td><td>{transition.actorId}</td><td>{transition.attempt}</td>
          <td><time dateTime={new Date(transition.created).toISOString()}>{new Date(transition.created).toISOString()}</time></td>
        </tr>)}</tbody>
      </Table>
    </Disclosure> : <p>{receipt.detailsArchived ? "Request transition history is archived." : "Request transition history is unavailable."}</p>}
  </div>;
}
