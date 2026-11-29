import { useSyncExternalStore } from "react";

/** The desk an airport agent works at. It decides where they land. It carries no permission. */
export type Desk = "lobby" | "gate";
const key = "airline-platform-desk";
const listeners = new Set<() => void>();
let current: Desk | null | undefined;
function read(): Desk | null {
  if (current === undefined) {
    try { const stored = localStorage.getItem(key); current = stored === "lobby" || stored === "gate" ? stored : null; }
    catch { current = null; }
  }
  return current;
}
export function setDesk(desk: Desk) {
  if (read() === desk) return;
  current = desk;
  try { localStorage.setItem(key, desk); }
  catch { /* Storage is optional; this document keeps the choice. */ }
  for (const listener of listeners) listener();
}
/** Catalog previews show a desk, or the first-entry choice, without touching the browser's stored choice. */
export function previewDesk(desk: Desk | null) {
  current = desk;
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }
export function useDesk(): Desk | null { return useSyncExternalStore(subscribe, read, () => null); }
export const deskLabels: Record<Desk, string> = { lobby: "Lobby", gate: "Gate" };
