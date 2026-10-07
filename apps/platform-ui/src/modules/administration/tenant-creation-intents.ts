import type { ClientRealm } from "@airline/operational-client";

/** Original names survive presentation disposal. They never authorize or retry. */
class TenantCreationIntents {
  private originals = new Set<{ name: string; uncertain: boolean }>();
  private uncertain: readonly string[] = [];
  private listeners = new Set<() => void>();
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  snapshot = () => this.uncertain;
  private publish() {
    this.uncertain = [...this.originals].filter(original => original.uncertain).map(original => original.name);
    for (const listener of this.listeners) listener();
  }
  begin(name: string) {
    const original = { name, uncertain: false }; this.originals.add(original);
    return {
      confirmed: () => { if (this.originals.delete(original)) this.publish(); },
      unconfirmed: () => {
        if (!this.originals.has(original) || original.uncertain) return;
        original.uncertain = true; this.publish();
      },
    };
  }
}
const owners = new Map<string, TenantCreationIntents>();
/** The admitted host supplies the explicit realm and actor. No credential is stored. */
export function tenantCreationIntents(realm: ClientRealm, actorId: string) {
  const key = JSON.stringify([realm, actorId]);
  let intents = owners.get(key);
  if (!intents) { intents = new TenantCreationIntents(); owners.set(key, intents); }
  return intents;
}
