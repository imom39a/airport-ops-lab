import { snapshotSchema, operatingContextSchema, operatingRunsSchema, operatingSearchSchema, operatingWorkstationsSchema, workstationReplySchema, runJoinSchema, receiptSchema, journalEventSchema, type Snapshot, type Preset, type CommandName, type EntityCollection, type Receipt } from "@airline/contracts";
import { OperationalContext, StaleContextError, RequestError, installSnapshot, mergeReceipt, applyTransaction, operationEnvelope, connectionFreshness, type ClientContext, type CommandFeedback, type ContextLease, type OperationalTransport, type NamingCapture, type RegisteredWorkstation } from "@airline/operational-client";
import type { HomeSearchDraft, HomeSearchResult, OperatingFrame, OperatingRuntimeController, OriginalRunOperation } from "./contracts";
import { OperatingSelection } from "./selection";
import { OriginalOperations, type OriginalStorage } from "./originals";
export type RuntimeOptions={scope:ClientContext;transport:OperationalTransport;originals:OriginalOperations;storage:OriginalStorage;captureNaming?:()=>Promise<NamingCapture|null>};
type Path=Parameters<OperationalTransport["url"]>[0];

/** One run projection/subscription owner. Feature resources derive leases from this owner. */
export class OperatingRuntime implements OperatingRuntimeController {
  readonly selection=new OperatingSelection();
  private state:OperatingFrame={phase:"idle",runs:[],view:null,context:null,workstation:null,connection:"Reconnecting",headSequence:0,message:null};
  private readonly scope:OperationalContext;
  private listeners=new Set<()=>void>();
  private source:EventSource|null=null;
  private reconnect:ReturnType<typeof setTimeout>|undefined;
  private presence:ReturnType<typeof setInterval>|undefined;
  private paused=false;
  private closed=false;
  private validatedHead=false;
  private registering=new Map<string,Promise<RegisteredWorkstation>>();
  private registrations=new Map<string,RegisteredWorkstation>();
  private resources=new Map<string,Set<()=>void>>();
  private moduleStates=new Map<import("@airline/contracts").ProductWorkspaceModuleId,Set<()=>void>>();
  private requestEpoch=0;
  private registrationIntent=0;
  private refreshing:Promise<boolean>|undefined;
  constructor(private readonly options:RuntimeOptions){this.scope=new OperationalContext({...options.scope,moduleId:null});}
  snapshot=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  private publish(patch:Partial<OperatingFrame>){if(this.closed)return;this.state={...this.state,...patch};for(const listener of this.listeners)listener();}
  private path(suffix:string,runId=this.scope.capture().context.runId):Path {if(!runId)throw Error("Select an authorized run before continuing.");return `/runs/${encodeURIComponent(runId)}${suffix}`;}
  private get<T>(path:Path,decode:(input:unknown)=>T,context=this.scope.capture()){return this.options.transport.request({method:"GET",path,context,decode});}
  private post<T>(path:Path,body:unknown,decode:(input:unknown)=>T,context=this.scope.capture(),naming:NamingCapture|null=null,allowOutcome=false){return this.options.transport.request({method:"POST",path,body,context,naming,decode,allowOutcome});}
  private isCurrent(lease:ContextLease){return !this.closed&&lease.isCurrent();}
  private fail(error:unknown){
    if(error instanceof StaleContextError||this.closed)return;
    this.stopDelivery();
    const withdrawn=error instanceof RequestError&&[401,403,404,409,410].includes(error.status);
    if(withdrawn){
      this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);
      this.scope.replace({...this.scope.capture().context,runId:null,sourceGeneration:null,visibilityVersion:null});
      this.registrations.clear();this.registering.clear();this.selection.clearContext();
    }
    this.publish({phase:"blocked",connection:"Reconnecting",...(withdrawn?{view:null,context:null,workstation:null,runs:[],headSequence:0}:{}),message:error instanceof Error?error.message:"The current operating scope could not be confirmed."});
  }
  async refreshRuns(){
    const workspaceId=this.options.scope.workspaceId;if(!workspaceId)throw Error("Select an explicit workspace.");
    const lease=this.scope.capture();
    try{const result=await this.get(`/runs?workspaceId=${encodeURIComponent(workspaceId)}`,operatingRunsSchema.parse,lease);if(this.isCurrent(lease))this.publish({runs:result.runs});}catch(failure){if(this.isCurrent(lease))this.fail(failure);throw failure;}
  }
  async attach(runId:string){
    this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);
    const epoch=++this.requestEpoch;this.stopDelivery();this.refreshing=undefined;this.registrations.clear();this.registering.clear();
    this.scope.replace({...this.options.scope,runId,sourceGeneration:null,moduleId:null});
    const admission=this.scope.capture();this.publish({phase:"loading",view:null,context:null,workstation:null,connection:"Reconnecting",headSequence:0,message:null});
    try{
      const context=await this.get(this.path("/context",runId),operatingContextSchema.parse,admission);
      if(!this.isCurrent(admission)||epoch!==this.requestEpoch)return;
      if(context.workspaceId!==this.options.scope.workspaceId||context.tenantId!==this.options.scope.tenantId)throw Error("This run belongs to another workspace. Select your current scope.");
      this.scope.replace({...this.options.scope,runId,sourceGeneration:context.sourceGeneration,visibilityVersion:context.visibilityVersion,moduleId:null});
      this.publish({context});const lease=this.scope.capture();
      const snapshot=await this.get(this.path("/snapshot"),snapshotSchema.parse,lease);
      if(!this.isCurrent(lease)||epoch!==this.requestEpoch)return;
      this.install(snapshot);this.options.storage.setItem(this.runKey(),runId);
      const station=snapshot.state.flights[0]?.departureStation;
      if(context.runRole!=="observer"&&station&&snapshot.run.status==="active")await this.register("lobby",station);
      if(this.isCurrent(lease)){this.publish({phase:"ready"});this.connect();this.startPresence();}
    }catch(failure){if(epoch===this.requestEpoch)this.fail(failure);throw failure;}
  }
  private runKey(){return "airline-runtime-run-v1:"+this.options.scope.realm+":"+this.options.scope.actorId+":"+this.options.scope.workspaceId;}
  rememberedRun(){return this.options.storage.getItem(this.runKey());}
  private install(snapshot:Snapshot){
    if(snapshot.runId!==this.scope.capture().context.runId)throw Error("The snapshot belongs to another run.");
    const old=this.state.view;
    if(old&&old.snapshot.runId===snapshot.runId){
      const floor=Math.max(old.appliedSequence,old.clockSequence,old.runSequence,...Object.values(old.entitySequences));
      if(snapshot.cursor.sequence<floor)return false;
      for(const [collection,list] of Object.entries(snapshot.state)){
        if(!Array.isArray(list)||!(collection in old.snapshot.state))continue;
        const prior=old.snapshot.state[collection as EntityCollection];
        if(!Array.isArray(prior))continue;
        for(const entity of list){if(!entity||typeof entity!=="object"||!("id" in entity)||!("revision" in entity))continue;const previous=prior.find(value=>value.id===entity.id);if(previous&&"revision" in previous&&typeof previous.revision==="number"&&typeof entity.revision==="number"&&entity.revision<previous.revision)return false;}
      }
    }
    const view=installSnapshot(snapshot);this.selection.reconcile(view.snapshot);this.publish({view,phase:"ready",headSequence:Math.max(this.state.headSequence,view.appliedSequence)});return true;
  }
  async create(preset:Preset,importRecordId?:string){
    const lease=this.scope.capture(),workspaceId=this.options.scope.workspaceId;if(!workspaceId)throw Error("Select an explicit workspace.");
    const result=await this.post("/runs",{preset,kind:"staff",workspaceId,...(importRecordId?{importRecordId}:{})},snapshotSchema.parse,lease);
    if(!this.isCurrent(lease))return;await this.attach(result.runId);await this.refreshRuns();
  }
  async rejoin(){const lease=this.scope.capture();const result=await this.post(this.path("/rejoin"),{},runJoinSchema.parse,lease);if(!this.isCurrent(lease))return;await this.attach(result.runId);await this.refreshRuns();}
  async refresh():Promise<boolean>{
    if(this.refreshing)return this.refreshing;
    const lease=this.scope.capture();if(!lease.context.runId)return false;
    const request:Promise<boolean>=Promise.resolve().then(async()=>{try{
      const context=await this.get(this.path("/context"),operatingContextSchema.parse,lease);
      if(!this.isCurrent(lease))return false;
      if(context.sourceGeneration!==lease.context.sourceGeneration||context.visibilityVersion!==lease.context.visibilityVersion||context.workspaceId!==lease.context.workspaceId||context.runRole!==this.state.context?.runRole){this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);this.scope.replace({...lease.context,runId:null,sourceGeneration:null,visibilityVersion:null});this.registrations.clear();this.registering.clear();this.selection.clearContext();this.publish({phase:"blocked",view:null,context:null,workstation:null,runs:[],headSequence:0,connection:"Reconnecting",message:"The original run scope changed. Select and reload its current context."});this.stopDelivery();return false;}
      const snapshot=await this.get(this.path("/snapshot"),snapshotSchema.parse,lease);if(!this.isCurrent(lease))return false;
      this.publish({context});return this.install(snapshot);
    }catch(failure){if(this.isCurrent(lease))this.fail(failure);return false;}finally{if(this.refreshing===request)this.refreshing=undefined;}});this.refreshing=request;return request;
  }
  async register(mode:"lobby"|"gate",station:string):Promise<RegisteredWorkstation>{
    const lease=this.scope.capture(),runId=lease.context.runId;if(!runId||this.state.context?.runRole==="observer")throw Error("Observers read the run without registering devices.");
    const intent=++this.registrationIntent;
    const promote=(registration:RegisteredWorkstation)=>{if(!this.isCurrent(lease))throw new StaleContextError();if(intent===this.registrationIntent){const previous=this.state.workstation;this.publish({workstation:registration});if(previous&&previous.workstationId!==registration.workstationId)this.connect();}return registration;};
    const key=runId+":"+mode+":"+station,cached=this.registrations.get(key);if(cached)return promote(cached);
    const pending=this.registering.get(key);if(pending)return pending.then(promote);
    const storageKey="airline-runtime-workstation-v1:"+this.options.scope.realm+":"+this.options.scope.actorId+":"+this.options.scope.workspaceId+":"+key;
    const request:Promise<RegisteredWorkstation>=(async()=>{
      const saved=this.options.storage.getItem(storageKey);
      if(saved){
        const reply=await this.get(this.path("/workstations"),operatingWorkstationsSchema.parse,lease),owned=reply.workstations.find(value=>value.workstationId===saved&&value.mode===mode),ws=this.state.view?.snapshot.state.workstations.find(value=>value.id===owned?.workstationId&&value.mode===mode&&value.station===station);
        if(ws&&owned&&this.isCurrent(lease)){const registration={workstationId:ws.id,readerId:owned.readerId??undefined,mode,station};this.registrations.set(key,registration);return registration;}
      }
      const result=await this.post(this.path("/workstations"),{mode,station},workstationReplySchema.parse,lease);
      if(!this.isCurrent(lease))throw new StaleContextError();
      const registration={workstationId:result.workstationId,readerId:result.readerId,mode,station:result.workstation.station};
      this.registrations.set(key,registration);this.options.storage.setItem(storageKey,registration.workstationId);this.install(result.snapshot);return registration;
    })().finally(()=>{if(this.registering.get(key)===request)this.registering.delete(key);});this.registering.set(key,request);return request.then(promote);
  }
  async search(input:HomeSearchDraft):Promise<HomeSearchResult>{
    const lease=this.scope.capture();
    try{return await this.get(this.path("/search?"+new URLSearchParams({q:input.q,station:input.station,date:input.date,type:input.kind})),operatingSearchSchema.parse,lease);}
    catch(failure){if(this.isCurrent(lease))this.fail(failure);throw failure;}
  }
  async command(command:CommandName,payload:Record<string,unknown>={},expected:Record<string,number>={},feedback:CommandFeedback={},naming?:NamingCapture|null,preparation?:ContextLease):Promise<Receipt|null>{
    const lease=this.scope.capture(),context=this.state.context,workstation=this.state.workstation;
    const canPrepare=()=>this.isCurrent(lease)&&(!preparation||preparation.isCurrent());
    if(!canPrepare())return null;
    if(!lease.context.runId||!context||!workstation)throw Error("Register your current operating workstation before acting.");
    if(this.options.originals.snapshot().some(row=>row.runId===lease.context.runId&&row.workspaceId===context.workspaceId&&row.state!=="terminal")){const message="Resolve the original request before another action in this run.";this.publish({message});feedback.failed?.(message);return null;}
    const envelope=structuredClone(operationEnvelope(command,workstation.workstationId,payload,expected));
    let original:OriginalRunOperation;
    try{
      const captured=naming===undefined?await this.options.captureNaming?.()??null:naming;
      if(!canPrepare())throw new StaleContextError();
      if(this.options.originals.snapshot().some(row=>row.runId===lease.context.runId&&row.workspaceId===context.workspaceId&&row.state!=="terminal"))throw Error("Resolve the original request before another action in this run.");
      original=this.options.originals.retain({kind:"run-command",realm:lease.context.realm,actorId:lease.context.actorId!,tenantId:context.tenantId,workspaceId:context.workspaceId,runId:lease.context.runId,sourceGeneration:context.sourceGeneration,envelope,naming:captured});
    }
    catch(failure){if(canPrepare()&&!(failure instanceof StaleContextError)){const message=failure instanceof Error?failure.message:"The original could not be retained. Keep existing originals before starting another operation.";this.publish({message});feedback.failed?.(message);}return null;}
    feedback.started?.(original.envelope);
    try{
      const receipt=await this.post(this.path("/commands"),original.envelope,receiptSchema.parse,lease,original.naming,true);
      this.options.originals.settle(original,receipt,lease);
      if(this.isCurrent(lease)&&this.state.view){const view=mergeReceipt(this.state.view,receipt),headSequence=Math.max(this.state.headSequence,receipt.committedCursor.sequence);this.selection.reconcile(view.snapshot);this.publish({view,headSequence,connection:connectionFreshness(this.validatedHead,view.appliedSequence,headSequence),message:receipt.outcome.message});}
      if(receipt.outcome.status==="pending"){feedback.unconfirmed?.();return null;}
      if(receipt.outcome.status==="rejected")feedback.failed?.(receipt.outcome.message);
      return receipt;
    }catch(failure){this.options.originals.noteUncertain(original,failure instanceof Error?failure.message:"Result not confirmed. Resolve the exact original.");if(this.isCurrent(lease)){feedback.unconfirmed?.();this.publish({message:failure instanceof Error?failure.message:"Result not confirmed. Resolve the exact original."});}return null;}
  }
  resource(moduleId:string){
    const lease=this.scope.capture(),controller=new AbortController(),owned=new Set<()=>void>();
    const context=Object.freeze({...lease.context,moduleId});
    const signal=AbortSignal.any([lease.signal,controller.signal]);
    const dispose=()=>{
      if(controller.signal.aborted)return;
      controller.abort();lease.signal.removeEventListener("abort",dispose);
      this.resources.get(moduleId)?.delete(dispose);
      for(const close of owned)close();owned.clear();
    };
    const resources=this.resources.get(moduleId)??new Set<()=>void>();
    resources.add(dispose);this.resources.set(moduleId,resources);
    lease.signal.addEventListener("abort",dispose,{once:true});
    if(lease.signal.aborted)dispose();
    return {capture:():ContextLease=>({context,signal,isCurrent:()=>this.isCurrent(lease)&&!controller.signal.aborted}),dispose,own:(close:()=>void)=>{if(controller.signal.aborted){close();return ()=>{};}owned.add(close);return ()=>{owned.delete(close);};}};
  }
  retireResources(moduleId:string){for(const dispose of [...(this.resources.get(moduleId)??[])])dispose();this.resources.delete(moduleId);}
  ownModuleState(moduleId:import("@airline/contracts").ProductWorkspaceModuleId,close:()=>void){
    const lease=this.scope.capture(),owners=this.moduleStates.get(moduleId)??new Set<()=>void>();let retired=false;
    const release=()=>{lease.signal.removeEventListener("abort",dispose);owners.delete(dispose);};
    const dispose=()=>{if(retired)return;retired=true;release();close();};
    owners.add(dispose);this.moduleStates.set(moduleId,owners);lease.signal.addEventListener("abort",dispose,{once:true});
    if(lease.signal.aborted)dispose();
    return release;
  }
  withdrawModule(moduleId:import("@airline/contracts").ProductWorkspaceModuleId){this.retireResources(moduleId);for(const close of [...(this.moduleStates.get(moduleId)??[])])close();this.moduleStates.delete(moduleId);}
  private stopDelivery(){this.source?.close();this.source=null;this.validatedHead=false;if(this.reconnect)clearTimeout(this.reconnect);this.reconnect=undefined;if(this.presence)clearInterval(this.presence);this.presence=undefined;}
  private connect(){
    if(this.closed||this.paused||!this.state.view||this.state.view.snapshot.run.status!=="active")return;
    this.source?.close();if(this.reconnect)clearTimeout(this.reconnect);this.reconnect=undefined;const lease=this.scope.capture(),runId=lease.context.runId!,view=this.state.view;
    this.validatedHead=false;this.publish({connection:"Reconnecting"});
    const path=this.path("/events?after="+view.appliedSequence+(this.state.workstation?"&workstationId="+encodeURIComponent(this.state.workstation.workstationId):""));
    const source=new EventSource(this.options.transport.url(path),{withCredentials:true});this.source=source;
    const current=()=>this.isCurrent(lease)&&this.source===source&&!this.paused;
    const recover=()=>{if(!current())return;source.close();this.source=null;this.validatedHead=false;this.publish({connection:"Reconnecting"});this.reconnect=setTimeout(()=>{void this.refresh().then(success=>{if(success)this.connect();});},500);};
    source.onopen=()=>{if(current())this.publish({connection:"Reconnecting"});};
    source.addEventListener("transaction",raw=>{if(!current()||!this.state.view)return;try{const event=journalEventSchema.parse(JSON.parse((raw as MessageEvent<string>).data)),result=applyTransaction(this.state.view,event);if(result.resync){recover();return;}this.selection.reconcile(result.view.snapshot);this.publish({view:result.view,connection:connectionFreshness(this.validatedHead,result.view.appliedSequence,this.state.headSequence)});if(event.type==="run.replaced"){this.stopDelivery();for(const moduleId of [...this.resources.keys()])this.retireResources(moduleId);for(const moduleId of [...this.moduleStates.keys()])this.withdrawModule(moduleId);this.publish({connection:"Reconnecting",message:"Run replaced. Join its replacement explicitly."});}}catch{recover();}});
    source.addEventListener("delivery.status",raw=>{if(!current()||!this.state.view)return;try{const notice:unknown=JSON.parse((raw as MessageEvent<string>).data);if(!notice||typeof notice!=="object"||!("schemaVersion" in notice)||notice.schemaVersion!==1||!("runId" in notice)||notice.runId!==runId||!("headSequence" in notice)||typeof notice.headSequence!=="number"||!Number.isSafeInteger(notice.headSequence)||notice.headSequence<this.state.view.appliedSequence||!("delayMs" in notice)||(notice.delayMs!==0&&notice.delayMs!==5000)){recover();return;}this.validatedHead=true;const headSequence=Math.max(this.state.headSequence,notice.headSequence);this.publish({headSequence,connection:connectionFreshness(true,this.state.view.appliedSequence,headSequence)});}catch{recover();}});
    source.addEventListener("resync.required",recover);source.onerror=recover;
  }
  private startPresence(){if(this.paused||this.closed||this.presence||this.state.view?.snapshot.run.status!=="active")return;this.presence=setInterval(()=>{if(typeof document!=="undefined"&&document.visibilityState==="visible")void this.post(this.path("/presence"),{},()=>undefined).catch(failure=>this.fail(failure));},30000);}
  pauseSubscription(paused:boolean){this.paused=paused;if(paused){this.stopDelivery();this.publish({connection:"Reconnecting"});}else{this.connect();this.startPresence();}}
  dispose(){
    if(this.closed)return;
    this.closed=true;++this.requestEpoch;this.stopDelivery();this.scope.close();
    this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);
    this.refreshing=undefined;this.registrations.clear();this.registering.clear();this.resources.clear();this.moduleStates.clear();this.selection.clearContext();
    this.state={phase:"idle",runs:[],view:null,context:null,workstation:null,connection:"Reconnecting",headSequence:0,message:null};
    for(const listener of this.listeners)listener();this.listeners.clear();
  }
}
