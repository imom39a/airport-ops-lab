import type { SourceConnection } from "@airline/contracts";

export const unavailable = "Unavailable";
export function valueText(value: unknown): string {
  if (value === undefined || value === null || value === "") return unavailable;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
export const scopeInput = (value: string) => value.split(",").map(item => item.trim()).filter(Boolean);
export const connectionStatus = (connection: SourceConnection) => connection.active ? "Active" : connection.generation > 0 ? "Retired" : "Prepared";
export const connectionLabel = (connection: SourceConnection) => `${connection.label} · ${connection.id.slice(0, 8)}`;
export const checkpointText = (connection: SourceConnection) => connection.checkpoint ? `${connection.checkpoint.epoch} / ${connection.checkpoint.cursor}` : unavailable;
