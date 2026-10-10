import { useState } from "react";
import { Button, Notice, Panel, Table } from "@airline/ui";
import type { OriginalPartyOperation } from "./party-original";

/** Per-item outcomes stay separate from the aggregate interpretation. */
export function PartyOriginalView({ record, onRecover, onResend, busy = false }: { record: OriginalPartyOperation; onRecover: () => Promise<unknown>; onResend?: () => Promise<unknown>; busy?: boolean }) {
  const [pending, setPending] = useState(false), [problem, setProblem] = useState("");
  async function act(action: () => Promise<unknown>) { setPending(true); setProblem(""); try { await action(); } catch (failure) { setProblem(failure instanceof Error ? failure.message : "Original evidence is unavailable."); } finally { setPending(false); } }
  const receipt = record.receipt;
  return <Panel title="Passenger request">
    <p>{record.request.action === "checkIn" ? "Check-in" : "Boarding"} · {receipt?.progress ?? "Result not confirmed"} · {receipt?.outcome ?? record.outcome ?? "unknown"}</p>
    <p>Original {record.request.operationId} · {record.namespace}</p><p>{record.message}</p>
    {receipt && <Table caption="Original passenger item outcomes"><thead><tr><th scope="col">Passenger leg</th><th scope="col">Item</th><th scope="col">Status</th><th scope="col">Reason</th></tr></thead><tbody>{receipt.items.map(item => <tr key={item.itemId}><td>{item.passengerLegId}</td><td>{item.itemId}</td><td>{item.status}</td><td>{item.code ?? item.providerReason?.code ?? ""}</td></tr>)}</tbody></Table>}
    {problem && <Notice title="Original result unavailable" tone="warning">{problem}</Notice>}
    <Button variant="secondary" loading={busy || pending} onClick={() => void act(onRecover)}>Recover request</Button>
    {onResend && record.state !== "terminal" && <Button variant="secondary" disabled={busy || pending} onClick={() => void act(onResend)}>Resend original request</Button>}
  </Panel>;
}
