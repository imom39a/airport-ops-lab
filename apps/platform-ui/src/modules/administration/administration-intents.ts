import type { ClientRealm } from "@airline/operational-client";

export type AdministrationAction = "workspace" | "membership" | "grant" | "invite" | "redeem";
export interface UnconfirmedAdministration { id: number; action: AdministrationAction; description: string; tenantId: string | null; workspaceId: string | null }

/** Volatile original uncertainty. Never store bearer tokens or automatically replay. */
class AdministrationIntents {
  private next = 0;
  private records = new Map<number, UnconfirmedAdministration>();
  private value: readonly UnconfirmedAdministration[] = [];
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.value;
  private publish() { this.value = [...this.records.values()]; for (const listener of this.listeners) listener(); }
  begin(original: Omit<UnconfirmedAdministration, "id">) {
    const id = ++this.next;
    let confirmed = false;
    return {
      confirmed: () => { confirmed = true; if (this.records.delete(id)) this.publish(); },
      unconfirmed: () => { if (confirmed) return; this.records.set(id, { id, ...original }); this.publish(); },
    };
  }
}
const owners = new Map<string, AdministrationIntents>();
export function administrationIntents(realm: ClientRealm, actorId: string) {
  const key = JSON.stringify([realm, actorId]);
  let intents = owners.get(key);
  if (!intents) { intents = new AdministrationIntents(); owners.set(key, intents); }
  return intents;
}
