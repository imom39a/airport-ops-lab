import {independentWorkNumericAdmission} from './work-ledger-admission.js';
import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';
import {registerWorkLedgerScalar, splitWorkArray} from './work-ledger-json.js';

/** Exact supported core, owned by Store; additive application tables remain separate. */
export const LEGACY_OPERATIONAL_CORE_SQL = [
  "CREATE TABLE metadata(key TEXT PRIMARY KEY,value TEXT NOT NULL)",
  "CREATE TABLE sessions(token_hash TEXT PRIMARY KEY,actor_id TEXT UNIQUE NOT NULL,csrf TEXT NOT NULL,staff INTEGER NOT NULL DEFAULT 0,created INTEGER NOT NULL,expires INTEGER NOT NULL)",
  "CREATE TABLE runs(id TEXT PRIMARY KEY,preset TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,replacement TEXT,created INTEGER NOT NULL,activity INTEGER NOT NULL,retained_until INTEGER NOT NULL,sequence INTEGER NOT NULL DEFAULT 0,state TEXT NOT NULL,initial_state TEXT NOT NULL,clock TEXT NOT NULL,pending TEXT NOT NULL)",
  "CREATE TABLE memberships(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,role TEXT NOT NULL,revoked INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(run_id,actor_id))",
  "CREATE TABLE invitations(token_hash TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,role TEXT NOT NULL,expires INTEGER NOT NULL,used INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE workstations(id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,mode TEXT NOT NULL,reader_id TEXT,fault_delay INTEGER NOT NULL DEFAULT 0,lose_reply INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE receipts(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,envelope TEXT NOT NULL,receipt TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(run_id,actor_id,operation_id))",
  "CREATE TABLE intents(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,operation_id TEXT NOT NULL,envelope TEXT NOT NULL,target TEXT NOT NULL,result TEXT NOT NULL,PRIMARY KEY(run_id,actor_id,operation_id))",
  "CREATE TABLE journal(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,sequence INTEGER NOT NULL,created INTEGER NOT NULL,event TEXT NOT NULL,PRIMARY KEY(run_id,sequence))",
  "CREATE TABLE admissions(admission_key TEXT NOT NULL,created INTEGER NOT NULL)",
  "CREATE INDEX admissions_key ON admissions(admission_key,created)",
  "CREATE TABLE seat_occupancy(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,flight_leg_id TEXT NOT NULL,seat TEXT NOT NULL,passenger_leg_id TEXT NOT NULL,PRIMARY KEY(run_id,flight_leg_id,seat),UNIQUE(run_id,passenger_leg_id))",
  "CREATE TABLE previews(id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,actor_id TEXT NOT NULL,expires INTEGER NOT NULL,preview TEXT NOT NULL)",
  "CREATE TABLE login_attempts(admission_key TEXT NOT NULL,created INTEGER NOT NULL)"
];
export const RUN_PAYLOAD_SQL = "CREATE TABLE run_payloads(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('state','initial','pending')),value TEXT NOT NULL,PRIMARY KEY(run_id,kind))";
export const VERSION4_OPERATIONAL_CORE_SQL = LEGACY_OPERATIONAL_CORE_SQL.map(sql => sql.startsWith('CREATE TABLE runs(') ? "CREATE TABLE runs(id TEXT PRIMARY KEY,preset TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,replacement TEXT,created INTEGER NOT NULL,activity INTEGER NOT NULL,retained_until INTEGER NOT NULL,sequence INTEGER NOT NULL DEFAULT 0,clock TEXT NOT NULL)" : sql).concat(RUN_PAYLOAD_SQL);
export const LEDGER_RUN_SQL = "CREATE TABLE runs(id TEXT PRIMARY KEY,preset TEXT NOT NULL,kind TEXT NOT NULL,status TEXT NOT NULL,replacement TEXT,created INTEGER NOT NULL,activity INTEGER NOT NULL,retained_until INTEGER NOT NULL,sequence INTEGER NOT NULL DEFAULT 0,clock TEXT NOT NULL,work_count INTEGER NOT NULL CHECK(work_count>=0))";
export const LEDGER_PAYLOAD_SQL = "CREATE TABLE run_payloads(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,kind TEXT NOT NULL CHECK(kind IN ('state','initial')),value TEXT NOT NULL,PRIMARY KEY(run_id,kind))";
export const LEDGER_WORK_SQL = "CREATE TABLE run_work(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,ordinal INTEGER NOT NULL CHECK(ordinal>=0),value TEXT NOT NULL,roundtrip_safe INTEGER GENERATED ALWAYS AS (ltm_work_roundtrip_safe(value)) STORED,fast_shape INTEGER GENERATED ALWAYS AS (CASE WHEN roundtrip_safe=1 AND json_valid(value) THEN CASE WHEN json_type(value)='object'\n AND instr(value,'\\u')=0\n AND (length(value)-length(replace(value,'\"id\"','')))=4\n AND (length(value)-length(replace(value,'\"kind\"','')))=6\n AND (length(value)-length(replace(value,'\"dueTime\"','')))=9\n AND (length(value)-length(replace(value,'\"timeBasis\"','')))=11\n AND (length(value)-length(replace(value,'\"order\"','')))=7\n AND (length(value)-length(replace(value,'\"status\"','')))=8\n AND (length(value)-length(replace(value,'\"attempt\"','')))=9\n AND (length(value)-length(replace(value,'\"operationId\"','')))=13\n AND (length(value)-length(replace(value,'\"payload\"','')))=9\n AND (length(value)-length(replace(value,'\"workstationId\"','')))=15\n AND (length(value)-length(replace(value,'\"retryAt\"','')))<= 9\n AND (length(value)-length(replace(value,'\"blockedContext\"','')))<= 16\n AND json_type(value,'$.id')='text'\n AND length(json_extract(value,'$.id'))>0\n AND json_type(value,'$.operationId')='text'\n AND length(json_extract(value,'$.operationId'))>0\n AND json_type(value,'$.workstationId')='text'\n AND length(json_extract(value,'$.workstationId'))>0\n AND json_type(value,'$.payload')='object'\n AND json_extract(value,'$.kind') IN ('check-in','pass-output','bag-accept','boarding','gate-change','flight-movement','print','bag-load')\n AND json_extract(value,'$.status') IN ('pending','blocked','done','cancelled','failed')\n AND json_extract(value,'$.timeBasis') IN ('simulation','wall')\n AND json_type(value,'$.order')='integer'\n AND json_extract(value,'$.order') BETWEEN -9007199254740991 AND 9007199254740991\n AND json_type(value,'$.attempt')='integer'\n AND json_extract(value,'$.attempt') BETWEEN 0 AND 9007199254740991\n AND (CASE WHEN json_type(value,'$.dueTime')='text' THEN\n CASE WHEN length(json_extract(value,'$.dueTime'))=24 AND json_extract(value,'$.dueTime') GLOB '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' THEN\n  CASE WHEN strftime('%Y-%m-%dT%H:%M:%fZ',julianday(json_extract(value,'$.dueTime')))=json_extract(value,'$.dueTime') THEN 1 ELSE 0 END\n ELSE 0 END\nELSE 0 END)=1\n AND CASE WHEN json_type(value,'$.retryAt') IS NULL THEN 1 ELSE (\nCASE WHEN json_type(value,'$.retryAt')='text' THEN\n CASE WHEN length(json_extract(value,'$.retryAt'))=24 AND json_extract(value,'$.retryAt') GLOB '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' THEN\n  CASE WHEN strftime('%Y-%m-%dT%H:%M:%fZ',julianday(json_extract(value,'$.retryAt')))=json_extract(value,'$.retryAt') THEN 1 ELSE 0 END\n ELSE 0 END\nELSE 0 END\n) END=1\n AND (json_type(value,'$.blockedContext') IS NULL OR json_type(value,'$.blockedContext')='text') THEN 1 ELSE 0 END ELSE 0 END) STORED,\nwork_id TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.id') ELSE NULL END) STORED,\nstatus TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.status') ELSE NULL END) STORED,\ntime_basis TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.timeBasis') ELSE NULL END) STORED,\ndue_time TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.dueTime') ELSE NULL END) STORED,\nretry_at TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.retryAt') ELSE NULL END) STORED,\nwork_order INTEGER GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.order') ELSE NULL END) STORED,PRIMARY KEY(run_id,ordinal))";
export const LEDGER_SHAPE_INDEX_SQL = "CREATE INDEX run_work_shape ON run_work(run_id,fast_shape,ordinal)";
export const LEDGER_SCHEDULE_INDEX_SQL = "CREATE INDEX run_work_schedule ON run_work(run_id,status,time_basis,due_time,ordinal)";
export const LEDGER_IDENTITY_INDEX_SQL = "CREATE INDEX run_work_identity ON run_work(run_id,work_id,ordinal)";
export const FORMAT5_OPERATIONAL_CORE_SQL = LEGACY_OPERATIONAL_CORE_SQL.map(sql=>sql.startsWith('CREATE TABLE runs(')?LEDGER_RUN_SQL:sql).concat(LEDGER_PAYLOAD_SQL,LEDGER_WORK_SQL,LEDGER_SHAPE_INDEX_SQL,LEDGER_SCHEDULE_INDEX_SQL,LEDGER_IDENTITY_INDEX_SQL);
/** Format6 has an explicitly closed native gateway; old format5 SQL is not a facade. */
export const LEDGER_VALUE_SQL = "CREATE TABLE run_work_values(occurrence INTEGER PRIMARY KEY AUTOINCREMENT,run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,value TEXT NOT NULL,roundtrip_safe INTEGER GENERATED ALWAYS AS (ltm_work_roundtrip_safe(value)) STORED,fast_shape INTEGER GENERATED ALWAYS AS (CASE WHEN roundtrip_safe=1 AND json_valid(value) THEN CASE WHEN json_type(value)='object'\n AND instr(value,'\\u')=0\n AND (length(value)-length(replace(value,'\"id\"','')))=4\n AND (length(value)-length(replace(value,'\"kind\"','')))=6\n AND (length(value)-length(replace(value,'\"dueTime\"','')))=9\n AND (length(value)-length(replace(value,'\"timeBasis\"','')))=11\n AND (length(value)-length(replace(value,'\"order\"','')))=7\n AND (length(value)-length(replace(value,'\"status\"','')))=8\n AND (length(value)-length(replace(value,'\"attempt\"','')))=9\n AND (length(value)-length(replace(value,'\"operationId\"','')))=13\n AND (length(value)-length(replace(value,'\"payload\"','')))=9\n AND (length(value)-length(replace(value,'\"workstationId\"','')))=15\n AND (length(value)-length(replace(value,'\"retryAt\"','')))<= 9\n AND (length(value)-length(replace(value,'\"blockedContext\"','')))<= 16\n AND json_type(value,'$.id')='text'\n AND length(json_extract(value,'$.id'))>0\n AND json_type(value,'$.operationId')='text'\n AND length(json_extract(value,'$.operationId'))>0\n AND json_type(value,'$.workstationId')='text'\n AND length(json_extract(value,'$.workstationId'))>0\n AND json_type(value,'$.payload')='object'\n AND json_extract(value,'$.kind') IN ('check-in','pass-output','bag-accept','boarding','gate-change','flight-movement','print','bag-load')\n AND json_extract(value,'$.status') IN ('pending','blocked','done','cancelled','failed')\n AND json_extract(value,'$.timeBasis') IN ('simulation','wall')\n AND json_type(value,'$.order')='integer'\n AND json_extract(value,'$.order') BETWEEN -9007199254740991 AND 9007199254740991\n AND json_type(value,'$.attempt')='integer'\n AND json_extract(value,'$.attempt') BETWEEN 0 AND 9007199254740991\n AND (CASE WHEN json_type(value,'$.dueTime')='text' THEN\n CASE WHEN length(json_extract(value,'$.dueTime'))=24 AND json_extract(value,'$.dueTime') GLOB '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' THEN\n  CASE WHEN strftime('%Y-%m-%dT%H:%M:%fZ',julianday(json_extract(value,'$.dueTime')))=json_extract(value,'$.dueTime') THEN 1 ELSE 0 END\n ELSE 0 END\nELSE 0 END)=1\n AND CASE WHEN json_type(value,'$.retryAt') IS NULL THEN 1 ELSE (\nCASE WHEN json_type(value,'$.retryAt')='text' THEN\n CASE WHEN length(json_extract(value,'$.retryAt'))=24 AND json_extract(value,'$.retryAt') GLOB '20[0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9].[0-9][0-9][0-9]Z' THEN\n  CASE WHEN strftime('%Y-%m-%dT%H:%M:%fZ',julianday(json_extract(value,'$.retryAt')))=json_extract(value,'$.retryAt') THEN 1 ELSE 0 END\n ELSE 0 END\nELSE 0 END\n) END=1\n AND (json_type(value,'$.blockedContext') IS NULL OR json_type(value,'$.blockedContext')='text') THEN 1 ELSE 0 END ELSE 0 END) STORED,\nwork_id TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.id') ELSE NULL END) STORED,\nstatus TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.status') ELSE NULL END) STORED,\ntime_basis TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.timeBasis') ELSE NULL END) STORED,\ndue_time TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.dueTime') ELSE NULL END) STORED,\nretry_at TEXT GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.retryAt') ELSE NULL END) STORED,\nwork_order INTEGER GENERATED ALWAYS AS (CASE WHEN fast_shape=1 THEN json_extract(value,'$.order') ELSE NULL END) STORED,UNIQUE(run_id,occurrence))";
export const LEDGER_ORDER_SQL = "CREATE TABLE run_work_order(run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,ordinal INTEGER NOT NULL CHECK(ordinal>=0),occurrence INTEGER UNIQUE,encoded_input TEXT,PRIMARY KEY(run_id,ordinal),FOREIGN KEY(run_id,occurrence) REFERENCES run_work_values(run_id,occurrence) ON DELETE CASCADE)";
export const LEDGER_READ_SQL = "CREATE VIEW run_work_read(run_id,ordinal,value,roundtrip_safe,fast_shape,work_id,status,time_basis,due_time,retry_at,work_order) AS SELECT o.run_id,o.ordinal,v.value,v.roundtrip_safe,v.fast_shape,v.work_id,v.status,v.time_basis,v.due_time,v.retry_at,v.work_order FROM run_work_order o JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence";
export const LEDGER_VALUE_INDEX_SQL = ["CREATE INDEX run_work_values_shape ON run_work_values(run_id,fast_shape,occurrence)", "CREATE INDEX run_work_values_schedule ON run_work_values(run_id,status,time_basis,due_time,occurrence)", "CREATE INDEX run_work_values_identity ON run_work_values(run_id,work_id,occurrence)"];
export const LEDGER_GATEWAY_TRIGGER_SQL = ["CREATE TRIGGER run_work_order_shape BEFORE INSERT ON run_work_order WHEN NOT ((NEW.occurrence IS NULL AND NEW.encoded_input IS NOT NULL) OR (NEW.occurrence IS NOT NULL AND NEW.encoded_input IS NULL)) BEGIN SELECT RAISE(ABORT,'Unsupported WorkLedger write.');END", "CREATE TRIGGER run_work_order_insert AFTER INSERT ON run_work_order WHEN NEW.encoded_input IS NOT NULL BEGIN INSERT INTO run_work_values(run_id,value) VALUES(NEW.run_id,NEW.encoded_input);UPDATE run_work_order SET occurrence=last_insert_rowid(),encoded_input=NULL WHERE rowid=NEW.rowid;END", "CREATE TRIGGER run_work_order_null_input BEFORE UPDATE OF encoded_input ON run_work_order WHEN NEW.encoded_input IS NULL AND OLD.encoded_input IS NULL BEGIN SELECT RAISE(ABORT,'Unsupported WorkLedger write.');END", "CREATE TRIGGER run_work_order_replace AFTER UPDATE OF encoded_input ON run_work_order WHEN NEW.encoded_input IS NOT NULL BEGIN UPDATE run_work_values SET value=NEW.encoded_input WHERE run_id=NEW.run_id AND occurrence=NEW.occurrence;UPDATE run_work_order SET encoded_input=NULL WHERE rowid=NEW.rowid;END", "CREATE TRIGGER run_work_order_occurrence BEFORE UPDATE OF occurrence ON run_work_order WHEN OLD.occurrence IS NOT NULL AND NEW.occurrence IS NOT OLD.occurrence BEGIN SELECT RAISE(ABORT,'Unsupported WorkLedger identity.');END", "CREATE TRIGGER run_work_order_run BEFORE UPDATE OF run_id ON run_work_order WHEN NEW.run_id IS NOT OLD.run_id BEGIN SELECT RAISE(ABORT,'Unsupported WorkLedger identity.');END", "CREATE TRIGGER run_work_order_delete AFTER DELETE ON run_work_order BEGIN DELETE FROM run_work_values WHERE run_id=OLD.run_id AND occurrence=OLD.occurrence;END", "CREATE TRIGGER run_work_order_parent BEFORE INSERT ON run_work_order WHEN NOT EXISTS(SELECT 1 FROM runs WHERE id=NEW.run_id) BEGIN SELECT RAISE(ABORT,'Unsupported WorkLedger parent.');END"];
export const OPERATIONAL_CORE_SQL = LEGACY_OPERATIONAL_CORE_SQL.map(sql=>sql.startsWith('CREATE TABLE runs(')?LEDGER_RUN_SQL:sql).concat(LEDGER_PAYLOAD_SQL,LEDGER_VALUE_SQL,LEDGER_ORDER_SQL,LEDGER_READ_SQL,...LEDGER_VALUE_INDEX_SQL,...LEDGER_GATEWAY_TRIGGER_SQL);
/** Format7 retains canonical format6 rows and adds one owned census index. */
export const LEDGER_CENSUS_COVER_INDEX_SQL = "CREATE INDEX run_work_values_census_cover ON run_work_values(run_id,occurrence,typeof(value))";
export const FORMAT7_OPERATIONAL_CORE_SQL = OPERATIONAL_CORE_SQL.concat(LEDGER_CENSUS_COVER_INDEX_SQL);
const descriptorPins: Record<string,string> = {
  "metadata": "f7d485fb45dbeb97f1cc09ef982167df46d5193a974b6862b35d0b52880cb5be",
  "sessions": "b2f90f05269989b000810eacf5ba2850929e6b9902299a414871f76767e028a8",
  "runs": "0b6efaa58ad94f059c69a9054132f66b8d4c97291cbb816b6c14b74d5105b9e3",
  "memberships": "a26128d5735d0994e0d653c4944673cc333ee6c4438a51ebb4fce64b160921e6",
  "invitations": "085b2fce57dd7ebd833d352499297b60a46e9be31b23756590e146e6ff00750b",
  "workstations": "39b9bd06b70dfbee75ee415f76886377603b50c575346165a439d8cf3c9a2e70",
  "receipts": "0a12101ec00a37474451f9c941eaeb86fcde83c393eb2314b638f4b44d0e9c58",
  "intents": "a10351c4a44aa8c57bd2266740cf55947bc432f3b67c4d8e8c86dff1442ee933",
  "journal": "23b53ddfe09ffa6722a9dd1624bb6849ff46d04aa6321e9fc0d44c0b4a4d5ccb",
  "admissions": "a73b8095525e662c91a10f2e8bd4ba37ae41bc97693314b0474575da4d81a53e",
  "seat_occupancy": "bc77a178218166dde7feaf4827d0bea9572939c7ef200f173f93fdb39a140ac9",
  "previews": "2eb9465b6ee9cd8d188f89bbec734e561ae23871338b4434e70d8249b204ba5b",
  "login_attempts": "0663ff052480e7bd93465e563e9f2419d97f697bd49c94e6db326829bb5fb37d"
};

function descriptor(db: DatabaseSync, table: string) {
  return {
    columns: db.prepare('SELECT cid,name,type,"notnull",dflt_value,pk FROM pragma_table_info(?) ORDER BY cid').all(table).map(r=>[r.cid,r.name,r.type,r.notnull,r.dflt_value,r.pk]),
    foreignKeys: db.prepare('SELECT * FROM pragma_foreign_key_list(?) ORDER BY id,seq').all(table).map(r=>[r.id,r.seq,r.table,r.from,r.to,r.on_update,r.on_delete,r.match]),
    indexes: db.prepare('SELECT * FROM pragma_index_list(?)').all(table).map(r=>[r.unique,r.origin,r.partial,db.prepare('SELECT seqno,cid,name FROM pragma_index_info(?) ORDER BY seqno').all(r.name).map(c=>[c.seqno,c.cid,c.name])]).sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b))),
  };
}

function unsupported(): never { throw new Error('Unsupported operational schema.'); }
function inspectShape(db: DatabaseSync, version: 'legacy' | '4' | '5') {
  const schema = db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'").all();
  if(schema.some(row=>['run_work_values','run_work_order','run_work_read'].includes(String(row.name))))unsupported();
  if (version !== '5' && schema.some(row => row.name === 'run_work')) unsupported();
  if (version === 'legacy' && schema.some(row => row.name === 'run_payloads')) unsupported();
  const pins = version === 'legacy' ? descriptorPins : version === '4' ? {...descriptorPins, runs:'1cc1bc8bfdab75f2bc7f0cabc5216ff4c6151e9bae344047075264667eb46046', run_payloads:'9a1e6ba782e491dab7b7d43d601fbf1cc6b52a1452469aea4ded74d7efeffcf5'} : {...descriptorPins, runs:'93b3260b074b64657a4137f871a846ea78a709451d78e2bb050f454b44b99a56',run_payloads:'9a1e6ba782e491dab7b7d43d601fbf1cc6b52a1452469aea4ded74d7efeffcf5',run_work:'9ffb8ae5284d00a6a02507e7e251c6709a52288bf91168e1959c897482ab1c12'};
  for (const sql of version === 'legacy' ? LEGACY_OPERATIONAL_CORE_SQL : version === '4' ? VERSION4_OPERATIONAL_CORE_SQL : FORMAT5_OPERATIONAL_CORE_SQL) {
    const name=sql.split(' ')[2]!.split('(')[0]!, type=sql.startsWith('CREATE TABLE')?'table':'index';
    if (schema.find(row=>row.name===name&&row.type===type)?.sql!==sql) unsupported();
    if(type==='table'&&createHash('sha256').update(JSON.stringify(descriptor(db,name))).digest('hex')!==pins[name]) unsupported();
  }
  const coreNames=new Set((version==='legacy'?LEGACY_OPERATIONAL_CORE_SQL:version==='4'?VERSION4_OPERATIONAL_CORE_SQL:FORMAT5_OPERATIONAL_CORE_SQL).filter(sql=>sql.startsWith('CREATE TABLE')).map(sql=>sql.split(' ')[2]!.split('(')[0]!));
  const supportedCoreTriggers:Record<string,string>={gate_agent_run_delete:'4eb461cf148f03f56c54c45fbd5ac4ce2d4770cebd4261a468c0defd354422c1',gate_agent_run_insert:'06bdad5b9cb69326783b786bd1a7691a03a1b6589f739d56e9b26b97b77fddc1',gate_agent_run_update:'273bb33355405cd6078864167f17483fbcfe86ed3a827dc6ce216a8d4c278d4b'};
  for(const trigger of db.prepare("SELECT name,tbl_name,sql FROM sqlite_master WHERE type='trigger'").all())if(coreNames.has(String(trigger.tbl_name))){
    if(trigger.tbl_name!=='memberships'||typeof trigger.sql!=='string'||createHash('sha256').update(trigger.sql).digest('hex')!==supportedCoreTriggers[String(trigger.name)])unsupported();
  }
  // Let SQLite resolve view aliases/dependencies without reading a single data row.
  const corePages=new Set(db.prepare('SELECT rootpage,tbl_name FROM sqlite_master WHERE rootpage>0').all().filter(row=>coreNames.has(String(row.tbl_name))).map(row=>row.rootpage));
  for(const view of schema.filter(row=>row.type==='view')){
    try{const quoted='"'+String(view.name).replaceAll('"','""')+'"';if(db.prepare('EXPLAIN SELECT * FROM '+quoted).all().some(op=>op.opcode==='OpenRead'&&op.p3===0&&corePages.has(op.p2)))unsupported();}
    catch{unsupported();}
  }
  if(version==='4') assertPayloadInventory(db);
  if(version==='5') assertLedgerInventory(db);
}
function assertPayloadInventory(db: DatabaseSync) {
  if(db.prepare("SELECT 1 FROM run_payloads p LEFT JOIN runs r ON r.id=p.run_id WHERE r.id IS NULL OR p.kind NOT IN ('state','initial','pending') OR typeof(p.value)<>'text' LIMIT 1").get()) unsupported();
  if(db.prepare("SELECT 1 FROM runs r LEFT JOIN run_payloads p ON p.run_id=r.id GROUP BY r.id HAVING count(p.kind)<>3 OR count(DISTINCT p.kind)<>3 LIMIT 1").get()) unsupported();
}
// Re-evaluate declared generated expressions from canonical value at admission.
// Stored projections are never accepted merely because the current index agrees.
const generatedExpressions=[...LEDGER_WORK_SQL.matchAll(/(roundtrip_safe|fast_shape|work_id|status|time_basis|due_time|retry_at|work_order) (?:INTEGER|TEXT) GENERATED ALWAYS AS \(([\s\S]*?)\) STORED/g)].map(match=>({name:match[1]!,expression:match[2]!}));
const projectionAdmissionSQL=(()=>{
 let previous="SELECT rowid AS owned_rowid,run_id,ordinal,value FROM run_work";
 for(let index=0;index<generatedExpressions.length;index++){
  const field=generatedExpressions[index]!;previous=`SELECT owned_derived.*,(${field.expression}) AS ${field.name} FROM (${previous}) owned_derived`;
 }
 return `SELECT 1 FROM (${previous}) expected JOIN run_work actual ON actual.rowid=expected.owned_rowid WHERE ${generatedExpressions.map(field=>`actual.${field.name} IS NOT expected.${field.name}`).join(' OR ')} LIMIT 1`;
})();
function assertLedgerInventory(db: DatabaseSync) {
  if(generatedExpressions.length!==8||db.prepare(projectionAdmissionSQL).get())unsupported();
  if(db.prepare("SELECT 1 FROM run_payloads p LEFT JOIN runs r ON r.id=p.run_id WHERE r.id IS NULL OR p.kind NOT IN ('state','initial') OR typeof(p.value)<>'text' LIMIT 1").get())unsupported();
  if(db.prepare('SELECT 1 FROM runs r LEFT JOIN run_payloads p ON p.run_id=r.id GROUP BY r.id HAVING count(p.kind)<>2 OR count(DISTINCT p.kind)<>2 LIMIT 1').get())unsupported();
  if(db.prepare("SELECT 1 FROM run_work w LEFT JOIN runs r ON r.id=w.run_id WHERE r.id IS NULL OR typeof(w.ordinal)<>'integer' OR w.ordinal<0 OR typeof(w.value)<>'text' LIMIT 1").get())unsupported();
  for(const parent of db.prepare("SELECT id,work_count,typeof(work_count) AS count_type FROM runs").all()) {
    if(parent.count_type!=='integer'||typeof parent.work_count!=='number'||!Number.isSafeInteger(parent.work_count)||parent.work_count<0)unsupported();
    const rows=db.prepare('SELECT ordinal,value,roundtrip_safe FROM run_work WHERE run_id=? ORDER BY ordinal').all(parent.id);
    if(rows.length!==parent.work_count)unsupported();
    for(let ordinal=0;ordinal<rows.length;ordinal++) {
      const row=rows[ordinal]!;
      if(row.ordinal!==ordinal||typeof row.value!=='string')unsupported();
      // Native standalone syntax is authoritative even beyond SQLite JSON depth.
      if(row.roundtrip_safe!==independentWorkNumericAdmission(row.value))unsupported();
    }
  }
}
function assertVersion5Shape(db: DatabaseSync) { inspectShape(db,'5'); }
/** Complete physical inventories are checked for both format6 and format7. */
function assertCanonicalLedgerShape(db:DatabaseSync,coreSQL:readonly string[],valuesDescriptor:string) {
 const actual=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'").all();
 const coreObjects=new Set<string>(),expectedTriggers=new Map<string,{sql:string;table:string}>();
 for(const sql of coreSQL){
  const match=/^CREATE (TABLE|INDEX|VIEW|TRIGGER) ([a-z_]+)/.exec(sql)!;
  const type=match[1]!.toLowerCase(),name=match[2]!,table=type==='table'||type==='view'?name:/ ON ([a-z_]+)/.exec(sql)![1]!;
  if(type==='table'||type==='view')coreObjects.add(name);
  if(type==='trigger')expectedTriggers.set(name,{sql,table});
  const row=actual.find(row=>row.type===type&&row.name===name);if(row?.sql!==sql||row.tbl_name!==table)unsupported();
 }
 const pins:Record<string,string>={...descriptorPins,runs:'93b3260b074b64657a4137f871a846ea78a709451d78e2bb050f454b44b99a56',run_payloads:'9a1e6ba782e491dab7b7d43d601fbf1cc6b52a1452469aea4ded74d7efeffcf5',run_work_values:valuesDescriptor,run_work_order:'911a7d2ffa6e26d35b80b0a57f757ae54da7d44d1f684139831de5833cb6aab5'};
 for(const sql of coreSQL.filter(sql=>sql.startsWith('CREATE TABLE'))){const name=/^CREATE TABLE ([a-z_]+)/.exec(sql)![1]!;if(createHash('sha256').update(JSON.stringify(descriptor(db,name))).digest('hex')!==pins[name])unsupported();}
 const coreTables=new Set(coreSQL.filter(sql=>sql.startsWith('CREATE TABLE')).map(sql=>/^CREATE TABLE ([a-z_]+)/.exec(sql)![1]!));
 const supportedMembershipTriggers:Record<string,string>={gate_agent_run_delete:'4eb461cf148f03f56c54c45fbd5ac4ce2d4770cebd4261a468c0defd354422c1',gate_agent_run_insert:'06bdad5b9cb69326783b786bd1a7691a03a1b6589f739d56e9b26b97b77fddc1',gate_agent_run_update:'273bb33355405cd6078864167f17483fbcfe86ed3a827dc6ce216a8d4c278d4b'};
 for(const row of actual)if(row.type==='trigger'&&coreObjects.has(String(row.tbl_name))){
  const expected=expectedTriggers.get(String(row.name));
  if(expected&&row.sql===expected.sql&&row.tbl_name===expected.table)continue;
  if(row.tbl_name!=='memberships'||typeof row.sql!=='string'||createHash('sha256').update(row.sql).digest('hex')!==supportedMembershipTriggers[String(row.name)])unsupported();
 }
 const pages=new Set(db.prepare('SELECT rootpage,tbl_name FROM sqlite_master WHERE rootpage>0').all().filter(row=>coreTables.has(String(row.tbl_name))).map(row=>row.rootpage));
 for(const row of actual.filter(row=>row.type==='view'&&row.name!=='run_work_read')){
  const quoted='"'+String(row.name).replaceAll('"','""')+'"';
  try{if(db.prepare('EXPLAIN SELECT * FROM '+quoted).all().some(op=>op.opcode==='OpenRead'&&op.p3===0&&pages.has(op.p2)))unsupported();}catch{unsupported();}
 }
 if(actual.some(row=>row.name==='run_work'))unsupported();
 // Reuse only the expression definition; current records are independently recomputed.
 let expected='SELECT occurrence AS owned_rowid,run_id,value FROM run_work_values';
 for(const field of generatedExpressions)expected=`SELECT owned_derived.*,(${field.expression}) AS ${field.name} FROM (${expected}) owned_derived`;
 if(generatedExpressions.length!==8||db.prepare(`SELECT 1 FROM (${expected}) expected JOIN run_work_values actual ON actual.occurrence=expected.owned_rowid WHERE ${generatedExpressions.map(field=>`actual.${field.name} IS NOT expected.${field.name}`).join(' OR ')} LIMIT 1`).get())unsupported();
 if(db.prepare("SELECT 1 FROM run_payloads p LEFT JOIN runs r ON r.id=p.run_id WHERE r.id IS NULL OR p.kind NOT IN ('state','initial') OR typeof(p.value)<>'text' LIMIT 1").get())unsupported();
 if(db.prepare('SELECT 1 FROM runs r LEFT JOIN run_payloads p ON p.run_id=r.id GROUP BY r.id HAVING count(p.kind)<>2 OR count(DISTINCT p.kind)<>2 LIMIT 1').get())unsupported();
 if(db.prepare("SELECT 1 FROM run_work_values v LEFT JOIN runs r ON r.id=v.run_id LEFT JOIN run_work_order o ON o.occurrence=v.occurrence WHERE r.id IS NULL OR typeof(v.occurrence)<>'integer' OR v.occurrence<=0 OR typeof(v.run_id)<>'text' OR typeof(v.value)<>'text' OR o.occurrence IS NULL OR o.run_id IS NOT v.run_id LIMIT 1").get())unsupported();
 if(db.prepare("SELECT 1 FROM run_work_order o LEFT JOIN run_work_values v ON v.occurrence=o.occurrence AND v.run_id=o.run_id LEFT JOIN runs r ON r.id=o.run_id WHERE r.id IS NULL OR v.occurrence IS NULL OR typeof(o.ordinal)<>'integer' OR o.ordinal<0 OR typeof(o.occurrence)<>'integer' OR o.occurrence<=0 OR o.encoded_input IS NOT NULL LIMIT 1").get())unsupported();
 if(db.prepare('SELECT 1 FROM run_work_order GROUP BY occurrence HAVING count(*)<>1 LIMIT 1').get())unsupported();
 const allocation=db.prepare("SELECT seq FROM sqlite_sequence WHERE name='run_work_values'").all(),maximum=db.prepare('SELECT max(occurrence) AS n FROM run_work_values').get()!.n;
 if(allocation.length>1||maximum!==null&&allocation.length!==1)unsupported();for(const row of allocation)if(typeof row.seq!=='number'||!Number.isSafeInteger(row.seq)||row.seq<0||maximum!==null&&row.seq<Number(maximum))unsupported();
 for(const parent of db.prepare('SELECT id,work_count,typeof(work_count) AS count_type FROM runs').all()){
  if(parent.count_type!=='integer'||typeof parent.work_count!=='number'||!Number.isSafeInteger(parent.work_count)||parent.work_count<0)unsupported();
  const rows=db.prepare('SELECT o.ordinal,v.value,v.roundtrip_safe FROM run_work_order o JOIN run_work_values v ON v.run_id=o.run_id AND v.occurrence=o.occurrence WHERE o.run_id=? ORDER BY o.ordinal').all(parent.id);
  if(rows.length!==parent.work_count)unsupported();
  for(let i=0;i<rows.length;i++){const row=rows[i]!;if(row.ordinal!==i||typeof row.value!=='string'||row.roundtrip_safe!==independentWorkNumericAdmission(row.value))unsupported();}
 }
}
function assertVersion6Shape(db:DatabaseSync){assertCanonicalLedgerShape(db,OPERATIONAL_CORE_SQL,'b9b2639fbea8961594f67b87e90b96a19567d3e3bbc54f71d21a23e90f58effe');}
function assertVersion7Shape(db:DatabaseSync){assertCanonicalLedgerShape(db,FORMAT7_OPERATIONAL_CORE_SQL,'fee52a51c22b4c1d95b0f05834db3cccdc01c8c250fc28f37957ba06031efd9c');}
export function inspectOperationalSchema(db: DatabaseSync) {
 const schema=db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT GLOB 'sqlite_*'").all();
 if(!schema.length)return {empty:true,version:undefined};
 if(schema.find(row=>row.name==='metadata'&&row.type==='table')?.sql!==LEGACY_OPERATIONAL_CORE_SQL[0])unsupported();
 const versions=db.prepare("SELECT value FROM metadata WHERE key='schema'").all(),version=versions[0]?.value;
 if(versions.length!==1||(version!=='1'&&version!=='2'&&version!=='4'&&version!=='5'&&version!=='6'&&version!=='7'))unsupported();
 if(version==='7')assertVersion7Shape(db);else if(version==='6')assertVersion6Shape(db);else inspectShape(db,version==='5'?'5':version==='4'?'4':'legacy');
 return {empty:false,version};
}
/** Store-only atomic initialization/import. The lease precedes this bootstrap. */
export function initializeOperationalSchema(db:DatabaseSync){
 registerWorkLedgerScalar(db);
 const foreignKeys=db.prepare('PRAGMA foreign_keys').get()!.foreign_keys;
 db.exec('PRAGMA foreign_keys=OFF');
 try{
  db.exec('BEGIN IMMEDIATE');
  try{
   const locked=inspectOperationalSchema(db);
   if(locked.empty){
    db.exec(FORMAT7_OPERATIONAL_CORE_SQL.join(';'));
    assertVersion7Shape(db);db.prepare("INSERT INTO metadata VALUES('schema','7')").run();
   }else if(locked.version!=='6'&&locked.version!=='7'){
    db.exec([LEDGER_VALUE_SQL,LEDGER_ORDER_SQL,LEDGER_READ_SQL,...LEDGER_VALUE_INDEX_SQL,...LEDGER_GATEWAY_TRIGGER_SQL].join(';'));
    const insert=db.prepare('INSERT INTO run_work_order(run_id,ordinal,encoded_input) VALUES(?,?,?)');
    if(locked.version==='5'){
     for(const row of db.prepare('SELECT run_id,ordinal,value FROM run_work ORDER BY run_id,ordinal').all())insert.run(row.run_id,row.ordinal,row.value);
     db.exec('DROP TABLE run_work');
    }else{
     const pendingSQL=locked.version==='4'?"SELECT run_id AS id,value AS pending FROM run_payloads WHERE kind='pending'":"SELECT id,pending FROM runs";
     for(const row of db.prepare(pendingSQL).all()){
      if(typeof row.id!=='string'||typeof row.pending!=='string')unsupported();
      const values=splitWorkArray(row.pending);for(let ordinal=0;ordinal<values.length;ordinal++)insert.run(row.id,ordinal,values[ordinal]);
     }
     db.exec('CREATE TEMP TABLE owned_run_migration AS SELECT id,preset,kind,status,replacement,created,activity,retained_until,sequence,clock FROM runs');
     if(locked.version==='4')db.exec("CREATE TEMP TABLE owned_payload_migration AS SELECT run_id,kind,value FROM run_payloads WHERE kind IN ('state','initial');DROP TABLE run_payloads");
     else db.exec("CREATE TEMP TABLE owned_payload_migration AS SELECT id AS run_id,'state' AS kind,state AS value FROM runs UNION ALL SELECT id,'initial',initial_state FROM runs");
     db.exec('DROP TABLE runs');db.exec(LEDGER_RUN_SQL);
     db.exec('INSERT INTO runs SELECT m.*,(SELECT count(*) FROM run_work_order w WHERE w.run_id=m.id) FROM owned_run_migration m');
     db.exec(LEDGER_PAYLOAD_SQL);db.exec('INSERT INTO run_payloads SELECT * FROM owned_payload_migration');
     db.exec('DROP TABLE temp.owned_payload_migration;DROP TABLE temp.owned_run_migration');
    }
    assertVersion6Shape(db);db.prepare("UPDATE metadata SET value='6' WHERE key='schema'").run();
   }
   // Recognize and fully validate old6 BEFORE creating the index. The exact
   // new shape and marker publish in this same transaction; any error restores
   // the entire original schema, canonical rows and occurrence allocation.
   if(!locked.empty&&inspectOperationalSchema(db).version==='6'){
    db.exec(LEDGER_CENSUS_COVER_INDEX_SQL);
    assertVersion7Shape(db);db.prepare("UPDATE metadata SET value='7' WHERE key='schema'").run();
   }
   if(inspectOperationalSchema(db).version!=='7')unsupported();
   if(db.prepare('PRAGMA foreign_key_check').get())unsupported();db.exec('COMMIT');
  }catch(error){try{db.exec('ROLLBACK');}catch{}throw error;}
 }finally{db.exec(foreignKeys===1?'PRAGMA foreign_keys=ON':'PRAGMA foreign_keys=OFF');}
}
