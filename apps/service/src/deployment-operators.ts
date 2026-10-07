import { randomUUID } from "node:crypto";
import { HttpError } from "./auth.js";
import type { CredentialAuthority } from "./credential-authority.js";
import type { Store } from "./store.js";

/** Offline grants describe deployment duties. They confer no operational or tenant scope. */
export class DeploymentOperators {
  constructor(private readonly store: Store, private readonly now: () => number, private readonly namedActorExists: (actorId: string) => boolean) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS deployment_operators (
      actor_id TEXT PRIMARY KEY, revoked INTEGER NOT NULL CHECK(revoked IN (0,1)), version INTEGER NOT NULL, updated INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS deployment_operator_audit (
      id TEXT PRIMARY KEY, action TEXT NOT NULL, subject_actor_id TEXT NOT NULL, created INTEGER NOT NULL
    );`);
  }
  has(actorId: string) {
    return !!this.store.get("SELECT 1 FROM deployment_operators WHERE actor_id=? AND revoked=0", actorId);
  }
  require(authority: CredentialAuthority) {
    const actor = authority.current();
    if (authority.reference.realm !== "product" || !this.has(actor.actor_id))
      throw new HttpError(403, "OPERATOR_REQUIRED", "An explicit named deployment operator grant is required.");
    return actor;
  }
  /** Called by the offline CLI under the same writer lease as the service. */
  assign(actorId: string, revoked = false) {
    if (!this.namedActorExists(actorId)) throw new Error("Provision this named account before assigning deployment authority.");
    this.store.transaction(() => {
      this.store.run("INSERT INTO deployment_operators VALUES(?,?,1,?) ON CONFLICT(actor_id) DO UPDATE SET revoked=excluded.revoked,version=deployment_operators.version+1,updated=excluded.updated", actorId, revoked ? 1 : 0, this.now());
      this.store.run("INSERT INTO deployment_operator_audit VALUES(?,?,?,?)", randomUUID(), revoked ? "operator.revoked" : "operator.assigned", actorId, this.now());
      this.store.run("DELETE FROM deployment_operator_audit WHERE id NOT IN (SELECT id FROM deployment_operator_audit ORDER BY rowid DESC LIMIT 1000)");
    });
    return { action: revoked ? "revoke-operator" : "assign-operator", actorId, operator: this.has(actorId) };
  }
  history() {
    return { entries: this.store.all("SELECT action,subject_actor_id AS subjectActorId,'offline' AS source,created FROM deployment_operator_audit ORDER BY rowid DESC LIMIT 100") };
  }
}
