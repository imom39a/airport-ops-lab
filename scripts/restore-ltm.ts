import { restoreManifestSchema } from "../apps/service/src/environment-restore-input.js";
import { canonical } from "../apps/service/src/auth.js";
import { DatabaseSync, backup } from "node:sqlite";
import { existsSync, mkdtempSync, linkSync, rmSync, chmodSync, writeFileSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";
import { acquireWriterLease } from "../apps/service/src/writer-lease.js";
import {inspectOperationalSchema} from "../apps/service/src/operational-schema.js";
import { registerWorkLedgerScalar } from "../apps/service/src/work-ledger-json.js";
import { Store } from "../apps/service/src/store.js";
import { setTimeout as delay } from "node:timers/promises";
async function copiedFixtureBarrier(target: string) {
  if (process.env.NODE_ENV !== "test" || process.env.OPS_LTM_RESTORE_TEST_BARRIERS !== "1") return;
  const path = process.env.OPS_LTM_RESTORE_TEST_BARRIER_FILE;
  if (!path) throw Error("Owned restore barrier path is required.");
  writeFileSync(path, JSON.stringify({
    phase: "copied-before-marker",
    pid: process.pid,
    target
  }), {
    flag: "wx",
    mode: 0o600
  });
  while (!existsSync(path + ".release")) await delay(10);
}

/** Offline restore only. Never starts Authority or any recovered worker. */
async function main() {
  const [sourceInput, targetInput, ...extra] = process.argv.slice(2);
  if (!sourceInput || !targetInput || extra.length) throw Error("Usage: restore-ltm <supported-backup> <new-database>. Supply the exact operator manifest through protected standard input.");
  if (process.stdin.isTTY) throw Error("Supply the exact operator manifest through protected standard input.");
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    const value = Buffer.from(chunk);
    bytes += value.length;
    if (bytes > 16384) throw Error("Restore manifest is too large.");
    chunks.push(value);
  }
  const input = restoreManifestSchema.parse(JSON.parse(Buffer.concat(chunks).toString("utf8")));
  const source = resolve(sourceInput),
    target = resolve(targetInput);
  if (!existsSync(source) || existsSync(target)) throw Error("Use an existing supported backup and a new database path.");
  const release = acquireWriterLease(target);
  let store: Store | undefined;
  let releaseStaging: (()=>void) | undefined;
  let stagingDirectory: string | undefined;
  try {
    stagingDirectory = mkdtempSync(join(dirname(target), ".ltm-restore-"));
    chmodSync(stagingDirectory, 0o700);
    const staging = join(stagingDirectory, "restored.sqlite");
    const frozen = new DatabaseSync(source, {
      readOnly: true
    });
    try {
      registerWorkLedgerScalar(frozen);
      if(inspectOperationalSchema(frozen).empty)throw Error("The backup must contain an admitted operational format.");
      const operator = frozen.prepare("SELECT version,revoked FROM deployment_operators WHERE actor_id=?").get(input.actorId);
      const account = frozen.prepare("SELECT authorization_revision AS revision,enabled FROM product_actor_directory WHERE actor_id=?").get(input.actorId);
      if (!operator || operator.revoked || operator.version !== input.operatorVersion || !account || !account.enabled || account.revision !== input.accountRevision) throw Error("The exact current enabled named deployment operator is required.");
      if (!frozen.prepare("SELECT 1 FROM synthetic_environments LIMIT 1").get()) throw Error("The supported backup must retain a synthetic environment inventory.");
      const bindings = frozen.prepare("SELECT environment_id AS environmentId,generation AS bindingGeneration,run_id AS runId FROM environment_bindings ORDER BY environment_id,generation").all();
      if (canonical(bindings) !== canonical(input.bindings)) throw Error("Review all exact retained environment bindings in the frozen backup.");
      await backup(frozen, staging);
      await copiedFixtureBarrier(target);
    } finally {
      frozen.close();
    }
    releaseStaging = acquireWriterLease(staging);
    store = new Store(staging);
    store.db.exec(`CREATE TABLE IF NOT EXISTS environment_restore_markers(environment_id TEXT PRIMARY KEY REFERENCES synthetic_environments(id),restore_id TEXT NOT NULL,bindings TEXT NOT NULL,created INTEGER NOT NULL,verified_id TEXT);`);
    const restoreId = randomUUID();
    store.transaction(() => {
      for (const row of store!.all("SELECT id FROM synthetic_environments")) {
        store!.run("UPDATE synthetic_environments SET maintenance=1 WHERE id=?", row.id);
        store!.run("INSERT OR REPLACE INTO environment_restore_markers VALUES(?,?,?,?,NULL)", row.id, restoreId, JSON.stringify(input.bindings.filter(binding => binding.environmentId === row.id)), Date.now());
      }
    });
    store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    store.close();
    store = undefined;
    // Publish only a marked database. Atomic hard-link creation never replaces a target.
    linkSync(staging, target);
    console.info(JSON.stringify({
      restoreId,
      databasePath: target,
      maintenance: true,
      bindings: input.bindings
    }));
  } finally {
    try { store?.close(); }
    finally {
      try { releaseStaging?.(); }
      finally {
        try { if(stagingDirectory) rmSync(stagingDirectory, {recursive:true,force:true}); }
        finally { release(); }
      }
    }
  }
}
main().catch(() => {
  console.error("Restore rejected. Use a new target and the exact current operator and retained binding manifest.");
  process.exitCode = 1;
});
