import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
/** Hold a separate SQLite lock for the authority's lifetime. The kernel releases it on crash. */
export function acquireWriterLease(databasePath: string): () => void {
  if (databasePath === ":memory:") return () => {};
  const leasePath = resolve(databasePath) + ".writer.sqlite";
  mkdirSync(dirname(leasePath), { recursive: true });
  const lease = new DatabaseSync(leasePath);
  try {
    lease.exec(
      "PRAGMA busy_timeout=0; PRAGMA journal_mode=DELETE; CREATE TABLE IF NOT EXISTS authority_lease (id INTEGER PRIMARY KEY); BEGIN EXCLUSIVE;",
    );
  } catch (error) {
    lease.close();
    throw new Error(
      "Another authority process owns this SQLite database, or the local writer lease cannot be acquired.",
      { cause: error },
    );
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    try {
      lease.exec("ROLLBACK");
    } finally {
      lease.close();
    }
  };
}
