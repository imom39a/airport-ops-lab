import { useSyncExternalStore, type HTMLAttributes } from "react";
import { twMerge } from "tailwind-merge";

const key = "airline-platform-developer-mode";
const listeners = new Set<() => void>();
let current: boolean | undefined;
function read(): boolean {
  if (current === undefined) {
    try { current = localStorage.getItem(key) === "on"; }
    catch { current = false; }
  }
  return current;
}
/** Change the participant's display choice. It grants no permission. */
export function setDeveloperMode(on: boolean) {
  if (read() === on) return;
  current = on;
  try { on ? localStorage.setItem(key, "on") : localStorage.removeItem(key); }
  catch { /* Storage is optional; this document keeps the choice. */ }
  for (const listener of listeners) listener();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  const changed = (event: StorageEvent) => { if (event.key === key) { current = event.newValue === "on"; listener(); } };
  window.addEventListener("storage", changed);
  return () => { listeners.delete(listener); window.removeEventListener("storage", changed); };
}
/** Whether this participant chose to see lab and diagnostic detail. Off by default. */
export function useDeveloperMode(): boolean { return useSyncExternalStore(subscribe, read, () => false); }

export interface DeveloperOnlyProps extends HTMLAttributes<HTMLElement> { inline?: boolean }
/**
 * Renders lab and diagnostic detail only in Developer mode, in place, with a quiet marker.
 * It hides content. Authorization stays with the service and the existing grants.
 */
export function DeveloperOnly({ inline, className, children, ...props }: DeveloperOnlyProps) {
  if (!useDeveloperMode()) return null;
  const Tag = inline ? "span" : "div";
  return <Tag {...props} data-developer-only="" className={twMerge(inline ? "border-b border-dashed border-border" : "min-w-0 border-l-2 border-dashed border-border pl-2", className)}>{children}</Tag>;
}
