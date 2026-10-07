import { Notice, StatusBadge } from "@airline/ui";
import { useModuleContext } from "../../platform/module-context";
/** Ticket 04 connects established station reads to this contained entry. */
export default function StationBoard() {
  const { workspace } = useModuleContext();
  return <section className="max-w-4xl"><div className="mb-6 flex items-start justify-between gap-4"><div><p className="mb-2 text-xs font-medium text-subtle">{workspace.name}</p><h1 className="text-2xl font-semibold tracking-tight">Station Board</h1><p className="mt-2 text-sm text-subtle">Arrivals and departures in your current station scope.</p></div><StatusBadge>Read only</StatusBadge></div><Notice title="Station view is being prepared">Your access is confirmed. Station records will be connected in the next platform slice.</Notice></section>;
}
