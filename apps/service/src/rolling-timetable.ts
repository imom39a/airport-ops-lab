import { randomUUID } from "node:crypto";
import { admitGeneratedLeg, generateAdultLeg, localDate, localTimeToInstant, LTM_TIMETABLE_V1, scheduleKey } from "@airline/domain";
import { generationPlanSchema, generationManifestSchema, rollingTimetableSchema, type RollingTimetable, type JournalEvent } from "@airline/contracts";
import type { Authority, Work } from "./authority.js";
import type { Store } from "./store.js";
import { HttpError } from "./auth.js";
import type { Tenancy } from "./tenancy.js";

interface Environment { id:string; workspaceId:string; seed:number; referenceTime:string; lifecycle:string; currentRunId:string|null; maintenance:boolean }
interface Progress { manifest:string; next_namespace:number; cursor:number; horizon:string|null; last_success:string|null; error:string|null; next_due:string|null }
const hour = 3600000;

/** One authority-owned atomic append. Admitted manifests never rebuild live facts. */
export class RollingTimetablePlanner {
  constructor(private readonly store:Store, private readonly tenancy:Tenancy, private readonly now:()=>number) {
    store.db.exec(`CREATE TABLE IF NOT EXISTS generation_work_execution(run_id TEXT NOT NULL REFERENCES runs(id),work_id TEXT NOT NULL,interpretation TEXT NOT NULL,PRIMARY KEY(run_id,work_id));
      CREATE TABLE IF NOT EXISTS environment_timetables(environment_id TEXT PRIMARY KEY REFERENCES synthetic_environments(id),configuration TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS generation_progress(run_id TEXT PRIMARY KEY REFERENCES runs(id),manifest TEXT NOT NULL,next_namespace INTEGER NOT NULL,cursor INTEGER NOT NULL,horizon TEXT,last_success TEXT,error TEXT,next_due TEXT);
      CREATE TABLE IF NOT EXISTS generation_legs(run_id TEXT NOT NULL REFERENCES runs(id),schedule_key TEXT NOT NULL,flight_id TEXT NOT NULL,namespace INTEGER,admission TEXT NOT NULL,PRIMARY KEY(run_id,schedule_key),UNIQUE(run_id,namespace));
      CREATE TABLE IF NOT EXISTS generation_locators(run_id TEXT NOT NULL REFERENCES runs(id),locator TEXT NOT NULL,reservation_id TEXT NOT NULL,PRIMARY KEY(run_id,locator));
      CREATE TABLE IF NOT EXISTS generation_baggage(run_id TEXT NOT NULL REFERENCES runs(id),passenger_leg_id TEXT NOT NULL,license_plate TEXT NOT NULL,choice TEXT NOT NULL,PRIMARY KEY(run_id,passenger_leg_id),UNIQUE(run_id,license_plate));`);
  }
  configure(environmentId:string,configuration:RollingTimetable) {
    this.store.run("INSERT INTO environment_timetables VALUES(?,?)",environmentId,JSON.stringify(configuration));
  }
  configuration(environmentId:string):RollingTimetable|undefined {
    const row=this.store.get("SELECT configuration FROM environment_timetables WHERE environment_id=?",environmentId);
    return row ? JSON.parse(row.configuration) : undefined;
  }
  health(environmentId:string,runId:string) {
    if(!this.configuration(environmentId)) return {availability:"unavailable" as const,reason:"rolling-generation-not-configured" as const,lastSuccess:null,cursor:null,continuousHorizonUntil:null};
    const row=this.store.get<Progress>("SELECT * FROM generation_progress WHERE run_id=?",runId);
    const clock=JSON.parse(this.store.get("SELECT clock FROM runs WHERE id=?",runId)!.clock), simulation=Date.parse(clock.simulationTime);
    const missingBoundary=row?.next_due?Date.parse(row.next_due):undefined;
    const backlog=!!row&&!row.error&&missingBoundary!==undefined&&simulation>=missingBoundary;
    const reason=row?.error??(backlog?"HORIZON_REPLENISHING":null);
    const horizon=row&&!row.error&&missingBoundary!==undefined?new Date(Math.min(simulation+48*hour,missingBoundary+48*hour-1)).toISOString():row?.horizon??null;
    return {availability:"available" as const,reason,lastSuccess:row?.last_success??null,cursor:row?.cursor??0,continuousHorizonUntil:horizon,
      status:!row ? "initializing" as const : reason ? "degraded" as const : "ready" as const, policy:this.configuration(environmentId)!, manifest:row ? (({version,profile,generator,timeInterpretation,horizonElapsedHours,legsPerLocalDay})=>({version,profile,generator,timeInterpretation,horizonElapsedHours,legsPerLocalDay}))(JSON.parse(row.manifest)) : null};
  }
  plan(environmentId: string, runId: string, afterNamespace?: number, access?: {
    airlines: string[];
    stations: string[];
  }) {
    const progress = this.store.get<Progress>("SELECT * FROM generation_progress WHERE run_id=?", runId);
    const scope = " AND (? OR json_extract(schedule_key,'$[0]') IN (SELECT value FROM json_each(?))) AND (? OR json_extract(schedule_key,'$[3]') IN (SELECT value FROM json_each(?)))";
    const parameters = [!access || access.airlines.includes("*") ? 1 : 0, JSON.stringify(access?.airlines ?? []), !access || access.stations.includes("*") ? 1 : 0, JSON.stringify(access?.stations ?? [])];
    const rows = this.store.all("SELECT schedule_key,flight_id,namespace,admission FROM generation_legs WHERE run_id=? AND (? IS NULL OR namespace>?)" + scope + " ORDER BY namespace,flight_id LIMIT 49", runId, afterNamespace ?? null, afterNamespace ?? null, ...parameters);
    const manifest = progress ? JSON.parse(progress.manifest) : null;
    if (manifest && access) manifest.adopted = manifest.adopted.filter((leg: {
      key: string;
    }) => {
      const key = JSON.parse(leg.key);
      return (access.airlines.includes("*") || access.airlines.includes(key[0])) && (access.stations.includes("*") || access.stations.includes(key[3]));
    });
    const page = rows.slice(0, 48);
    return generationPlanSchema.parse({
      configuration: this.configuration(environmentId) ?? null,
      manifest,
      cursor: progress?.cursor ?? null,
      totalAdmissions: this.store.get("SELECT COUNT(*) AS count FROM generation_legs WHERE run_id=?" + scope, runId, ...parameters)!.count,
      nextAfterNamespace: rows.length > 48 ? page.at(-1)!.namespace : null,
      admissions: page.map(row => ({
        scheduleKey: row.schedule_key,
        flightLegId: row.flight_id,
        namespace: row.namespace,
        ...(({
          records,
          work,
          ...value
        }) => value)(JSON.parse(row.admission))
      }))
    });
  }
  replenish(environment:Environment,runId:string,authority:Authority) {
    const configuration=this.configuration(environment.id);
    if(!configuration||environment.lifecycle!=="autonomous"||environment.currentRunId!==runId||environment.maintenance||!authority.effectsAllowed(runId)||authority.metadata(runId).status!=="active")return;
    let progress=this.store.get<Progress>("SELECT * FROM generation_progress WHERE run_id=?",runId);
    if(!progress) {
      const initial=authority.snapshot(runId),manifest={version:1,datasetId:environment.id,referenceTime:environment.referenceTime,seed:environment.seed,
        profile:"ltm-domestic-adults-v1",generator:"ltm-rolling-v1",fixture:initial.state.versions.fixtureId,policy:"ltm-operations-v1",
        timetable:LTM_TIMETABLE_V1,timeZones:initial.state.stations.map(s=>({station:s.code,timeZone:s.timeZone})),timeInterpretation:"unambiguous-origin-local-slots",horizonElapsedHours:48,legsPerLocalDay:12,
        adopted:initial.state.flights.map(f=>({key:scheduleKey(f),id:f.id,scheduledDeparture:f.scheduledDeparture,departureLocalDate:f.departureLocalDate}))};
      this.store.transaction(()=>{
        authority.assertEffect(runId);
        this.store.run("INSERT INTO generation_progress VALUES(?,?,1,0,NULL,NULL,NULL,NULL)",runId,JSON.stringify(generationManifestSchema.parse(manifest)));
        for(const f of initial.state.flights) this.store.run("INSERT INTO generation_legs VALUES(?,?,?,NULL,?)",runId,scheduleKey(f),f.id,JSON.stringify({source:"canonical",key:scheduleKey(f)}));
        for(const [index,passenger] of initial.state.passengerLegs.entries()){
          const plate=initial.state.bags.find(b=>b.passengerLegId===passenger.id)?.licensePlate??String(9000000000+index+1);
          this.store.run("INSERT INTO generation_baggage VALUES(?,?,?,?)",runId,passenger.id,plate,JSON.stringify({source:"canonical",licensePlate:plate}));
        }
        for(const reservation of initial.state.reservations)this.store.run("INSERT INTO generation_locators VALUES(?,?,?)",runId,reservation.locator,reservation.id);
      });
      progress=this.store.get<Progress>("SELECT * FROM generation_progress WHERE run_id=?",runId)!;
    }
    const currentSimulation=Date.parse(authority.clock(runId).simulationTime);
    if(!progress.error&&progress.next_due&&currentSimulation<Date.parse(progress.next_due))return;
    const snapshot=authority.snapshot(runId), simulation=Date.parse(snapshot.clock.simulationTime), target=simulation+48*hour;
    const manifest=JSON.parse(progress.manifest),reference=Date.parse(environment.referenceTime);
    // Origin dates can differ across IANA zones. Iterate a bounded UTC date window,
    // then resolve each slot in its own retained origin zone.
    const first=new Date(reference-24*hour).toISOString().slice(0,10),last=new Date(target+24*hour).toISOString().slice(0,10);
    const candidates:{slot:(typeof LTM_TIMETABLE_V1)[number];date:string;instant:string;key:string}[]=[];
    let nextDue=Infinity;
    const earliest = progress.horizon ? Date.parse(progress.horizon)-48*hour : reference;
    const start=new Date(Math.max(Date.parse(first),earliest-24*hour)).toISOString().slice(0,10);
    for(let day=Date.parse(start);day<=Date.parse(last);day+=24*hour) {
      const date=new Date(day).toISOString().slice(0,10);
      const adopted=manifest.adopted.filter((item:{departureLocalDate:string})=>item.departureLocalDate===date).length;
      for(const [index,slot] of LTM_TIMETABLE_V1.entries()) {
        if(index<adopted)continue;
        const station=snapshot.state.stations.find(s=>s.code===slot.departureStation);
        if(!station) {this.fail(runId,"GENERATION_SCOPE_INVALID",authority);return;}
        let instant:string;
        try {instant=localTimeToInstant(date,slot.departureLocalTime,station.timeZone);}catch{this.fail(runId,"GENERATION_DATE_INVALID",authority);return;}
        if(Date.parse(instant)<reference)continue;
        if(Date.parse(instant)>=target){nextDue=Math.min(nextDue,Date.parse(instant)-48*hour+1);continue;}
        const key=JSON.stringify(["LTM",slot.flightNumber,date,slot.departureStation]);
        if(!this.store.get("SELECT 1 FROM generation_legs WHERE run_id=? AND schedule_key=?",runId,key))candidates.push({slot,date,instant,key});
      }
    }
    candidates.sort((a,b)=>Date.parse(a.instant)-Date.parse(b.instant)||a.key.localeCompare(b.key));
    for(const candidate of candidates) {
      try {
        this.store.transaction(()=>{
          authority.assertEffect(runId);
          const current=authority.snapshot(runId),existing=this.store.get<Progress>("SELECT * FROM generation_progress WHERE run_id=?",runId)!;
          if(current.state.flights.length+1>configuration.residentLegLimit)throw Error("RESIDENT_LEG_LIMIT");
          const generated=generateAdultLeg(current.state,{slot:candidate.slot,date:candidate.date,namespace:existing.next_namespace,seed:environment.seed,datasetId:environment.id});
          const state=admitGeneratedLeg(current.state,generated,current.clock.simulationTime);
          const workspace=this.tenancy.workspace(environment.workspaceId);
          this.tenancy.assertRunStateScope({id:workspace.id,airlines:JSON.parse(workspace.airlines),stations:JSON.parse(workspace.stations)},state);
          if(state.flights.length>configuration.residentLegLimit)throw Error("RESIDENT_LEG_LIMIT");
          for(const reservation of generated.records.reservations)if(this.store.get("SELECT 1 FROM generation_locators WHERE run_id=? AND locator=?",runId,reservation.locator))throw Error("GENERATION_LOCATOR_COLLISION");
          const pending=authority.pending(runId),order=pending.length?Math.max(...pending.map(w=>w.order))+1:0;
          const additions:Work[]=generated.arrivals.map((arrival,index)=>({id:randomUUID(),operationId:randomUUID(),kind:"check-in" as const,dueTime:arrival.dueTime,timeBasis:"simulation" as const,order:order+index,status:"pending" as const,attempt:0,payload:{passengerLegId:arrival.passengerLegId},workstationId:"simulator"}));
          const flight=generated.records.flights[0]!;
          for(const arrival of generated.arrivals)additions.push({id:randomUUID(),operationId:randomUUID(),kind:"pass-output",dueTime:new Date(Date.parse(arrival.dueTime)+1000).toISOString(),timeBasis:"simulation",order:order+additions.length,status:"pending",attempt:0,payload:{passengerLegId:arrival.passengerLegId,deviceId:`synthetic-servicing:${environment.id}:${flight.departureStation}:pass-printer`},workstationId:`synthetic-servicing:${environment.id}:${flight.departureStation}`});
          for(const choice of generated.baggage)additions.push({id:randomUUID(),operationId:randomUUID(),kind:"bag-accept",dueTime:choice.dueTime,timeBasis:"simulation",order:order+additions.length,status:"pending",attempt:0,payload:{passengerLegId:choice.passengerLegId,weightKg:choice.weightKg,deviceId:`synthetic-servicing:${environment.id}:${flight.departureStation}:bag-printer`},workstationId:`synthetic-servicing:${environment.id}:${flight.departureStation}`});
          additions.push({id:randomUUID(),operationId:randomUUID(),kind:"boarding",dueTime:new Date(Date.parse(flight.estimatedDeparture)-25*60000).toISOString(),timeBasis:"simulation",order:order+additions.length,status:"pending",attempt:0,payload:{flightLegId:flight.id},workstationId:"simulator"});
          const work=[...pending,...additions];
          if(work.filter(w=>w.status!=="done"&&w.status!=="cancelled"&&w.status!=="failed").length+4>configuration.pendingWorkLimit)throw Error("PENDING_WORK_LIMIT");
          if(Buffer.byteLength(JSON.stringify({...current,cursor:{...current.cursor,sequence:current.cursor.sequence+1},state}))>configuration.snapshotByteLimit)throw Error("SNAPSHOT_BYTE_LIMIT");
          const changes:JournalEvent["changes"]={updates:[],tombstones:[]};
          for(const collection of Object.keys(generated.records) as (keyof typeof generated.records)[])for(const entity of generated.records[collection])changes.updates.push({collection,entity} as JournalEvent["changes"]["updates"][number]);
          authority.save(runId,state,current.clock,work,"operation.committed",randomUUID(),changes,{status:"committed",code:"GENERATION_ADMITTED",message:"The complete dated synthetic leg was admitted."});
          this.store.run("INSERT INTO generation_legs VALUES(?,?,?,?,?)",runId,candidate.key,flight.id,existing.next_namespace,JSON.stringify({source:"profile",choices:generated.choices,arrivals:generated.arrivals,baggage:generated.baggage,bagAllocations:generated.bagAllocations,records:generated.records,work:additions}));
          for(const item of additions)this.store.run("INSERT INTO generation_work_execution VALUES(?,?,?)",runId,item.id,JSON.stringify({operationId:item.operationId,workstationId:item.workstationId,attempt:item.attempt}));
          for(const allocation of generated.bagAllocations)this.store.run("INSERT INTO generation_baggage VALUES(?,?,?,?)",runId,allocation.passengerLegId,allocation.licensePlate,JSON.stringify(generated.baggage.find(choice=>choice.passengerLegId===allocation.passengerLegId)??allocation));
          for(const reservation of generated.records.reservations)this.store.run("INSERT INTO generation_locators VALUES(?,?,?)",runId,reservation.locator,reservation.id);
          this.store.run("UPDATE generation_progress SET cursor=cursor+1,next_namespace=next_namespace+1,last_success=?,error=NULL WHERE run_id=?",new Date(this.now()).toISOString(),runId);
          this.store.afterCommit(()=>{authority.log({runId,generationCursor:existing.cursor+1,flightLegId:flight.id,scheduleKey:candidate.key,namespace:existing.next_namespace});authority.onCommit(runId);});
        });
      }catch(error){authority.log({runId,generationRejected:error instanceof Error?error.message.slice(0,300):"GENERATION_FAILED"});this.fail(runId,error instanceof Error?error.message:"GENERATION_FAILED",authority);return;}
    }
    this.store.run("UPDATE generation_progress SET horizon=?,error=NULL,next_due=? WHERE run_id=?",new Date(target).toISOString(),Number.isFinite(nextDue)?new Date(nextDue).toISOString():null,runId);
  }
  retained(environmentId:string,runId:string) {
    return {configuration:this.configuration(environmentId)??null,progress:this.store.get("SELECT * FROM generation_progress WHERE run_id=?",runId)??null,
      legs:this.store.all("SELECT * FROM generation_legs WHERE run_id=? ORDER BY schedule_key",runId),locators:this.store.all("SELECT * FROM generation_locators WHERE run_id=? ORDER BY locator",runId),workExecution:this.store.all("SELECT * FROM generation_work_execution WHERE run_id=? ORDER BY work_id",runId),baggage:this.store.all("SELECT * FROM generation_baggage WHERE run_id=? ORDER BY passenger_leg_id",runId)};
  }
  verify(environment:Environment,runId:string,authority:Authority) {
    const retained=this.retained(environment.id,runId);
    if(!retained.configuration) {if(retained.progress||retained.legs.length||retained.locators.length||retained.baggage.length||retained.workExecution.length)throw new HttpError(409,"RESTORE_DATA_INVALID","Generation data requires its reviewed configuration.");return;}
    try {
      rollingTimetableSchema.parse(retained.configuration);
      generationPlanSchema.parse(this.plan(environment.id,runId));
      if(!retained.progress)throw Error("Missing generation progress");
      const progress=retained.progress,manifest=generationManifestSchema.parse(JSON.parse(progress.manifest));
      if(manifest.datasetId!==environment.id||manifest.seed!==environment.seed||manifest.referenceTime!==environment.referenceTime||manifest.generator!=="ltm-rolling-v1"||manifest.policy!=="ltm-operations-v1"||manifest.horizonElapsedHours!==48||manifest.legsPerLocalDay!==12||JSON.stringify(manifest.timetable)!==JSON.stringify(LTM_TIMETABLE_V1))throw Error("Generation manifest changed");
      const admitted=retained.legs.filter(row=>row.namespace!==null).sort((a,b)=>a.namespace-b.namespace);
      if(!Number.isSafeInteger(progress.cursor)||!Number.isSafeInteger(progress.next_namespace)||(progress.horizon!==null&&(!Number.isFinite(Date.parse(progress.horizon))||Date.parse(progress.horizon)>Date.parse(authority.clock(runId).simulationTime)+48*hour))||(progress.next_due!==null&&!Number.isFinite(Date.parse(progress.next_due)))||(progress.last_success!==null&&!Number.isFinite(Date.parse(progress.last_success))))throw Error("Generation checkpoint changed");
      if(progress.cursor!==admitted.length||progress.next_namespace!==admitted.length+1||admitted.some((row,index)=>row.namespace!==index+1))throw Error("Generation cursor changed");
      let reconstructed=JSON.parse(authority.record(runId).initial_state);
      const expectedReservations=[...reconstructed.reservations];
      const baseline=structuredClone(reconstructed);for(const collection of ["flights","reservations","passengers","segments","coupons","passengerLegs","boardingDocuments","bags","seats","printJobs","readiness"])baseline[collection]=[];for(const device of baseline.devices)delete device.flightLegId;
      if(manifest.fixture!==reconstructed.versions.fixtureId)throw Error("Generation canonical fixture changed");
      const canonicalFlights=reconstructed.flights.map((f: Parameters<typeof scheduleKey>[0] & {id:string;scheduledDeparture:string})=>({key:scheduleKey(f),id:f.id,scheduledDeparture:f.scheduledDeparture,departureLocalDate:f.departureLocalDate}));
      if(JSON.stringify(manifest.adopted)!==JSON.stringify(canonicalFlights)||JSON.stringify(manifest.timeZones)!==JSON.stringify(reconstructed.stations.map((s: {code:string;timeZone:string})=>({station:s.code,timeZone:s.timeZone}))))throw Error("Canonical interpretation changed");
      const canonical=retained.legs.filter(row=>row.namespace===null);
      if(canonical.length!==canonicalFlights.length||canonical.some(row=>!canonicalFlights.some((f:{id:string;key:string})=>f.id===row.flight_id&&f.key===row.schedule_key)||row.admission!==JSON.stringify({source:"canonical",key:row.schedule_key})))throw Error("Canonical adoption changed");
      // A completed horizon is a statement about every expected key, not the
      // maximum retained departure. Validate the exact next missing boundary too.
      if(progress.horizon===null) {
        if(progress.next_due!==null||progress.error===null)throw Error("Incomplete generation horizon changed");
      }else {
        const reference=Date.parse(manifest.referenceTime),horizon=Date.parse(progress.horizon);
        if(horizon<reference+48*hour)throw Error("Generation horizon precedes initial completion");
        let next=Infinity;
        const first=Date.parse(new Date(reference-24*hour).toISOString().slice(0,10)),last=Date.parse(new Date(horizon+24*hour).toISOString().slice(0,10));
        for(let day=first;day<=last;day+=24*hour){
          const date=new Date(day).toISOString().slice(0,10),adopted=manifest.adopted.filter(f=>f.departureLocalDate===date).length;
          for(const [index,slot] of manifest.timetable.entries()){
            if(index<adopted)continue;
            const zone=manifest.timeZones.find(s=>s.station===slot.departureStation)?.timeZone;if(!zone)throw Error("Generation origin zone missing");
            const instant=Date.parse(localTimeToInstant(date,slot.departureLocalTime,zone));if(instant<reference)continue;
            if(instant<horizon){const key=JSON.stringify(["LTM",slot.flightNumber,date,slot.departureStation]);if(!retained.legs.some(row=>row.schedule_key===key))throw Error("Completed generation horizon has a gap");}
            else next=Math.min(next,instant-48*hour+1);
          }
        }
        if(!Number.isFinite(next)||progress.next_due!==new Date(next).toISOString())throw Error("Generation next-slot boundary changed");
      }
      const expectedBagAllocations: {passengerLegId:string;licensePlate:string;choice:string}[]=reconstructed.passengerLegs.map((p:{id:string},index:number)=>{const plate=reconstructed.bags.find((b:{passengerLegId:string})=>b.passengerLegId===p.id)?.licensePlate??String(9000000000+index+1);return {passengerLegId:p.id,licensePlate:plate,choice:JSON.stringify({source:"canonical",licensePlate:plate})};});
      const frozenWorkIds:string[]=[],retainedWork=authority.archives.allWork(authority,runId);
      for(const row of admitted) {
        const admission=JSON.parse(row.admission);
        if(admission.source!=="profile"||admission.records.flights.length!==1||admission.records.flights[0].id!==row.flight_id||scheduleKey(admission.records.flights[0])!==row.schedule_key)throw Error("Generation identity changed");
        const flight=admission.records.flights[0],slot=manifest.timetable.find(s=>s.flightNumber===flight.flightNumber&&s.departureStation===flight.departureStation),zone=manifest.timeZones.find(s=>s.station===flight.departureStation)?.timeZone;
        if(!slot||!zone||Date.parse(flight.scheduledDeparture)<Date.parse(manifest.referenceTime)||manifest.timetable.indexOf(slot)<manifest.adopted.filter(f=>f.departureLocalDate===flight.departureLocalDate).length||flight.scheduledDeparture!==localTimeToInstant(flight.departureLocalDate,slot.departureLocalTime,zone)||flight.scheduledArrival!==new Date(Date.parse(flight.scheduledDeparture)+slot.durationMinutes*60000).toISOString()||flight.arrivalStation!==slot.arrivalStation)throw Error("Generation schedule interpretation changed");
        admitGeneratedLeg(baseline,admission,manifest.referenceTime);
        expectedReservations.push(...admission.records.reservations);
        if(admission.choices.booked!==admission.records.passengerLegs.length||admission.choices.bags!==admission.baggage.length||admission.arrivals.length!==admission.records.passengerLegs.length||admission.bagAllocations.length!==admission.records.passengerLegs.length||admission.choices.premium!==admission.records.coupons.filter((c:{cabin:string})=>c.cabin==="Premium").length||admission.choices.unusable!==admission.records.coupons.filter((c:{status:string})=>c.status!=="usable").length||admission.choices.holds!==admission.records.passengerLegs.filter((p:{hold:unknown})=>p.hold).length||JSON.stringify(admission.choices.partySizes)!==JSON.stringify(admission.records.reservations.map((r:{passengerIds:string[]})=>r.passengerIds.length)))throw Error("Generation choices changed");
        for(const passenger of admission.records.passengerLegs){if(passenger.accepted||passenger.boarded||admission.arrivals.filter((a:{passengerLegId:string})=>a.passengerLegId===passenger.id).length!==1||admission.bagAllocations.filter((a:{passengerLegId:string})=>a.passengerLegId===passenger.id).length!==1)throw Error("Generation passenger intent changed");}
        const work=retainedWork;
        for(const intent of admission.work) {
          const current=work.find(w=>w.id===intent.id);
          frozenWorkIds.push(intent.id);
          const evolution=retained.workExecution.find(row=>row.work_id===intent.id);
          if(!current||!evolution||current.kind!==intent.kind||current.dueTime!==intent.dueTime||current.timeBasis!==intent.timeBasis||current.order!==intent.order||JSON.stringify(current.payload)!==JSON.stringify(intent.payload)||evolution.interpretation!==JSON.stringify({operationId:current.operationId,workstationId:current.workstationId,attempt:current.attempt}))throw Error("Generation work changed");
          if(current.attempt===0&&current.operationId!==intent.operationId)throw Error("Generation operation changed");
          if(current.kind!=="boarding"&&current.workstationId!==intent.workstationId)throw Error("Generation workstation changed");
        }
        for(const bag of admission.bagAllocations) {
          const choice=admission.baggage.find((choice:{passengerLegId:string})=>choice.passengerLegId===bag.passengerLegId)??bag;
          const row=retained.baggage.find(row=>row.passenger_leg_id===bag.passengerLegId);
          if(!row||row.license_plate!==bag.licensePlate||row.choice!==JSON.stringify(choice))throw Error("Generation baggage allocation changed");
          expectedBagAllocations.push({passengerLegId:bag.passengerLegId,licensePlate:bag.licensePlate,choice:JSON.stringify(choice)});
        }
      }
      if(retained.workExecution.length!==frozenWorkIds.length||retained.workExecution.some(row=>!frozenWorkIds.includes(row.work_id)))throw Error("Generation execution ledger changed");
      if(retained.baggage.length!==expectedBagAllocations.length||retained.baggage.some(row=>!expectedBagAllocations.some(b=>b.passengerLegId===row.passenger_leg_id&&b.licensePlate===row.license_plate&&b.choice===row.choice)))throw Error("Generation baggage ledger changed");
      if(retained.locators.length!==expectedReservations.length)throw Error("Generation locator count changed");
      const current=authority.snapshot(runId).state;
      authority.archives.verify(authority,runId);
      const archived=authority.archives.retained(runId).archives;
      if(retained.legs.length!==current.flights.length+archived.length||retained.legs.some(row=>{const flight=current.flights.find(f=>f.id===row.flight_id)??JSON.parse(archived.find(a=>a.flight_id===row.flight_id)?.graph??"null")?.flights[0];return !flight||scheduleKey(flight)!==row.schedule_key;}))throw Error("Generation dated ledger changed");
      for(const reservation of expectedReservations)if(!retained.locators.some(row=>row.locator===reservation.locator&&row.reservation_id===reservation.id))throw Error("Generation locator ledger changed");
      if(new Set(retained.locators.map(row=>row.reservation_id)).size!==retained.locators.length)throw Error("Duplicate generation reservation");
    }catch {throw new HttpError(409,"RESTORE_DATA_INVALID","Retained generation manifest, identities, choices and progress must agree before resume.");}
  }
  private fail(runId:string,error:string,authority:Authority) {
    const known=["RESIDENT_LEG_LIMIT","PENDING_WORK_LIMIT","SNAPSHOT_BYTE_LIMIT","GENERATION_SCOPE_INVALID","GENERATION_DATE_INVALID","GENERATION_LOCATOR_COLLISION"];
    const code=known.includes(error)?error:"GENERATION_ADMISSION_INVALID";
    // Observe the actual mutation before notification can throw. Nested witnesses
    // remain deferred until the real outer COMMIT; rollback never emits persistence.
    let committed=false;
    try {
      this.store.transaction(()=>{
        const result=this.store.run("UPDATE generation_progress SET error=? WHERE run_id=?",code,runId);
        this.store.afterCommit(()=>{committed=true;authority.log({runId,...(result.changes===1?{generationErrorPersisted:code}:{generationPersistenceUnavailable:code})});});
      });
    } catch(error) {
      if(!committed)try {authority.log({runId,generationPersistenceUnavailable:code});}catch{}
      throw error;
    }
  }
}
