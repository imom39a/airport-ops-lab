import {DatabaseSync} from 'node:sqlite';
import {LEGACY_OPERATIONAL_CORE_SQL,VERSION4_OPERATIONAL_CORE_SQL,FORMAT5_OPERATIONAL_CORE_SQL,OPERATIONAL_CORE_SQL} from '../../apps/service/src/operational-schema.js';
import {registerWorkLedgerScalar} from '../../apps/service/src/work-ledger-json.js';
/** Build a NEW owned historical database from public fixture facts. Never downgrade a source. */
export function materializeLegacyOperationalFixture(sourcePath:string,newPath:string,version:'1'|'2'|'4'|'5') {
 const source=new DatabaseSync(sourcePath,{readOnly:true}),target=new DatabaseSync(newPath);
 try {
  registerWorkLedgerScalar(source);registerWorkLedgerScalar(target);
  const schema=source.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid").all();
  const targetCore=version==='5'?FORMAT5_OPERATIONAL_CORE_SQL:version==='4'?VERSION4_OPERATIONAL_CORE_SQL:LEGACY_OPERATIONAL_CORE_SQL;
  const core=new Set(targetCore.map(sql=>sql.split(' ')[2]!.split('(')[0]!));
  const format=source.prepare("SELECT value FROM metadata WHERE key='schema'").get()!.value;
  const workTable=(format==='6'||format==='7')?'run_work_read':'run_work';
  const physical=new Set(['run_payloads','run_work','run_work_values','run_work_order']);
  target.exec(targetCore.join(';'));
  for(const row of schema)if(row.type==='table'&&!physical.has(String(row.name))&&row.name!=='sqlite_sequence'&&!core.has(String(row.name)))target.exec(String(row.sql));
  target.exec('BEGIN');
  for(const row of schema)if(row.type==='table'&&!physical.has(String(row.name))){
   const name=String(row.name);if(!/^[a-z_]+$/.test(name))throw Error('Owned fixture table name refused');
   const records=name==='runs'?source.prepare("SELECT r.id,r.preset,r.kind,r.status,r.replacement,r.created,r.activity,r.retained_until,r.sequence,s.value AS state,i.value AS initial_state,r.clock,p.value AS pending FROM runs r JOIN run_payloads s ON s.run_id=r.id AND s.kind='state' JOIN run_payloads i ON i.run_id=r.id AND i.kind='initial' LEFT JOIN run_payloads p ON p.run_id=r.id AND p.kind='pending'").all():source.prepare(`SELECT * FROM "${name}"`).all();
   if(name==='sqlite_sequence'){
    if(!target.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='sqlite_sequence'").get()){if(records.some(record=>!physical.has(String(record.name))))throw Error('Owned historical sequence fixture changed');continue;}
    target.exec('DELETE FROM sqlite_sequence');
   }
   for(const record of records){
    if(name==='sqlite_sequence'&&physical.has(String(record.name)))continue;
    const raw=name==='runs'&&(format==='5'||(format==='6'||format==='7'))?source.prepare('SELECT value FROM '+workTable+' WHERE run_id=? ORDER BY ordinal').all(record.id!).map(row=>String(row.value)):undefined;
    if(raw)record.pending='['+raw.join(',')+']';
    const payloads=name==='runs'&&(version==='4'||version==='5')?[['state',record.state],['initial',record.initial_state],...(version==='4'?[['pending',record.pending]]:[])]:[];
    if(name==='runs'&&(version==='4'||version==='5')){delete record.state;delete record.initial_state;delete record.pending;}
    if(name==='runs'&&version==='5')record.work_count=raw!.length;
    const keys=Object.keys(record);target.prepare(`INSERT INTO "${name}" (${keys.map(k=>'"'+k+'"').join(',')}) VALUES(${keys.map(()=>'?').join(',')})`).run(...keys.map(k=>record[k]!));
    for(const [kind,value]of payloads)target.prepare('INSERT INTO run_payloads VALUES(?,?,?)').run(record.id!,kind!,value!);
    if(name==='runs'&&version==='5')raw!.forEach((value,ordinal)=>target.prepare('INSERT INTO run_work(run_id,ordinal,value) VALUES(?,?,?)').run(record.id!,ordinal,value));
   }
  }
  target.prepare("UPDATE metadata SET value=? WHERE key='schema'").run(version);
  target.exec('COMMIT');
  for(const row of schema)if((row.type==='index'||row.type==='trigger'||row.type==='view')&&!core.has(String(row.name))&&!String(row.name).startsWith('run_work_'))target.exec(String(row.sql));
 }finally{source.close();target.close();}
}

/** New historical6 fixture, not an in-place downgrade or a fresh7 relabel. */
export function materializeFormat6OperationalFixture(sourcePath:string,newPath:string) {
 const source=new DatabaseSync(sourcePath,{readOnly:true}),target=new DatabaseSync(newPath);
 try {
  registerWorkLedgerScalar(source);registerWorkLedgerScalar(target);
  const version=source.prepare("SELECT value FROM metadata WHERE key='schema'").get()?.value;
  if(version!=='6'&&version!=='7')throw Error('Owned historical6 source refused');
  const schema=source.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid").all();
  const core=new Set(OPERATIONAL_CORE_SQL.map(sql=>sql.split(' ')[2]!.split('(')[0]!));
  target.exec(OPERATIONAL_CORE_SQL.join(';'));target.exec('BEGIN');
  const quote=(name:string)=>'"'+name.replaceAll('"','""')+'"';
  for(const row of schema)if(row.type==='table'&&row.name!=='sqlite_sequence'&&!core.has(String(row.name)))target.exec(String(row.sql));
  for(const row of schema)if(row.type==='table'&&row.name!=='sqlite_sequence'){
   const name=String(row.name);if(!/^[a-z_]+$/.test(name))throw Error('Owned historical6 table refused');
   const columns=source.prepare('PRAGMA table_xinfo('+quote(name)+')').all().filter(column=>column.hidden===0).map(column=>String(column.name));
   const records=source.prepare('SELECT rowid AS owned_fixture_rowid,'+columns.map(quote).join(',')+' FROM '+quote(name)+' ORDER BY rowid').all();
   const insert=target.prepare('INSERT INTO '+quote(name)+' (rowid,'+columns.map(quote).join(',')+') VALUES('+['?',...columns.map(()=>'?')].join(',')+')');
   for(const record of records)insert.run(record.owned_fixture_rowid!,...columns.map(key=>record[key]!));
  }
  target.exec('DELETE FROM sqlite_sequence');
  for(const sequence of source.prepare('SELECT name,seq FROM sqlite_sequence').all())target.prepare('INSERT INTO sqlite_sequence(name,seq) VALUES(?,?)').run(sequence.name!,sequence.seq!);
  target.prepare("UPDATE metadata SET value='6' WHERE key='schema'").run();
  for(const row of schema)if((row.type==='index'||row.type==='trigger'||row.type==='view')&&!core.has(String(row.name))&&!String(row.name).startsWith('run_work_'))target.exec(String(row.sql));
  if(target.prepare('PRAGMA foreign_key_check').get())throw Error('Owned historical6 foreign key refused');
  target.exec('COMMIT');
 }catch(error){try{target.exec('ROLLBACK');}catch{}throw error;}finally{source.close();target.close();}
}
