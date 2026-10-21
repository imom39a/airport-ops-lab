import {registerWorkLedgerScalar} from "../apps/service/src/work-ledger-json.js";
import { DatabaseSync, backup } from 'node:sqlite';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const source = resolve(process.env.OPS_DATABASE_PATH ?? './data/airline-ops.sqlite');
const destination = process.argv[2];
if (!destination) throw new Error('Usage: pnpm backup <new-backup-path>');
if (!existsSync(source)) throw new Error('The configured database does not exist.');
if (existsSync(destination)) throw new Error('Choose a new backup path; existing backups are preserved.');
mkdirSync(dirname(resolve(destination)), { recursive: true });
const database = new DatabaseSync(source, { readOnly: true });
try {
  registerWorkLedgerScalar(database);
  await backup(database, resolve(destination));
  console.log(`Database-consistent backup saved to ${resolve(destination)}`);
} finally { database.close(); }
