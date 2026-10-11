import { syntheticEnvironmentsSchema, environmentSelectionSchema, snapshotSchema, operatingContextSchema, operatingRunsSchema, operatingSearchSchema, operatingWorkstationsSchema, workstationReplySchema, runJoinSchema, runInvitationReplySchema, operatingMembersSchema, runMembershipRevokedSchema, receiptSchema, journalEventSchema, type Snapshot, type Preset, type CommandName, type EntityCollection, type Receipt, type Role, type RunInvitationRole, type RunInvitationReply, type OperatingMembers } from "@airline/contracts";
import { OperationalContext, StaleContextError, RequestError, installSnapshot, mergeReceipt, applyTransaction, operationEnvelope, connectionFreshness, type ClientContext, type CommandFeedback, type ContextLease, type OperationalTransport, type NamingCapture, type RegisteredWorkstation } from "@airline/operational-client";
import type { HomeSearchDraft, HomeSearchResult, OperatingFrame, OperatingRuntimeController, OriginalRunOperation, RunCreationPreparation } from "./contracts";
import { OperatingSelection } from "./selection";
import { OriginalOperations, type OriginalStorage } from "./originals";
import type { OriginalTrainingApply } from "./training-original";
export type RuntimeOptions={scope:ClientContext;transport:OperationalTransport;originals:OriginalOperations;storage:OriginalStorage;creationKind?:"visitor"|"staff";captureNaming?:()=>Promise<NamingCapture|null>};
export const operatingRunStorageKey=(scope:Pick<ClientContext,"realm"|"actorId"|"workspaceId">)=>"airline-runtime-run-v1:"+scope.realm+":"+scope.actorId+":"+scope.workspaceId;
type Path=Parameters<OperationalTransport["url"]>[0];
type FacilitatorLabScope={lease:ContextLease;runId:string;workspaceId:string;isCurrent():boolean};

/** One run projection/subscription owner. Feature resources derive leases from this owner. */
export class OperatingRuntime implements OperatingRuntimeController {
  readonly selection=new OperatingSelection();
  private state:OperatingFrame={phase:"idle",runs:[],environments:[],view:null,context:null,workstation:null,connection:"Reconnecting",headSequence:0,message:null};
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
  private attachingEpoch:number|null=null;
  private registrationIntent=0;
  private refreshing:Promise<boolean>|undefined;
  private purpose:"operating"|"lab"="operating";
  private readController=new AbortController();
  private readEpoch=0;
  private lab:OperatingRuntimeController|undefined;
  private environmentIntent = 0;
  private admittedRole:Role|null=null;
  constructor(private readonly options:RuntimeOptions){this.scope=new OperationalContext({...options.scope,moduleId:null});}
  snapshot=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  private publish(patch:Partial<OperatingFrame>){if(this.closed)return;this.state={...this.state,...patch};for(const listener of this.listeners)listener();}
  capture():ContextLease{const domain=this.scope.capture(),epoch=this.readEpoch;return {context:domain.context,signal:AbortSignal.any([domain.signal,this.readController.signal]),isCurrent:()=>domain.isCurrent()&&epoch===this.readEpoch};}
  private runsPath():Path{return this.purpose==="lab"?"/lab/runs":"/runs";}
  private path(suffix:string,runId=this.scope.capture().context.runId):Path {if(!runId)throw Error("Select an authorized run before continuing.");return `${this.runsPath()}/${encodeURIComponent(runId)}${suffix}`;}
  private get<T>(path:Path,decode:(input:unknown)=>T,context=this.capture()){return this.options.transport.request({method:"GET",path,context,decode});}
  private post<T>(path:Path,body:unknown,decode:(input:unknown)=>T,context=this.capture(),naming:NamingCapture|null=null,allowOutcome=false){return this.options.transport.request({method:"POST",path,body,context,naming,decode,allowOutcome});}
  private selectPurpose(purpose:"operating"|"lab"){
    if(this.closed)throw new StaleContextError();
    if(this.purpose===purpose)return;
    this.purpose=purpose;this.retireReadPurpose();
  }
  private retireReadPurpose(){
    this.cancelEnvironmentSelection();
    ++this.readEpoch;++this.requestEpoch;this.readController.abort();this.readController=new AbortController();
    this.stopDelivery();this.refreshing=undefined;this.registering.clear();
    // Feature intent belongs to the admitted run. Protected observations belong to the current read purpose.
    this.publish({phase:"idle",runs:[],environments:[],view:null,context:null,workstation:null,connection:"Reconnecting",headSequence:0,message:null});
  }
  forPurpose(purpose:"lab"):OperatingRuntimeController{
    if(this.lab)return this.lab;
    const enter=()=>this.selectPurpose(purpose);
    this.lab={selection:this.selection,snapshot:this.snapshot,subscribe:this.subscribe,forPurpose:()=>this.forPurpose(purpose),
      capture:()=>this.capture(),isCurrent:lease=>this.isCurrent(lease),
      refreshEnvironments:()=>{enter();return this.refreshEnvironments();},selectEnvironment:(...args)=>{enter();return this.selectEnvironment(...args);},cancelEnvironmentSelection:()=>this.cancelEnvironmentSelection(),
      refreshRuns:()=>{enter();return this.refreshRuns();},rememberedRun:()=>this.rememberedRun(),
      attach:id=>{enter();return this.attach(id);},create:(...args)=>{enter();return this.create(...args);},
      redeemRunInvitation:(token,preparation)=>this.redeemRunInvitation(token,preparation),
      createRunInvitation:(...args)=>{enter();return this.createRunInvitation(...args);},
      readRunMembers:(...args)=>{enter();return this.readRunMembers(...args);},
      revokeRunMember:(...args)=>{enter();return this.revokeRunMember(...args);},
      readRunExperiment:(...args)=>{enter();return this.readRunExperiment(...args);},
      applyTraining:(...args)=>{enter();return this.applyTraining(...args);},
      resolveTraining:(...args)=>{enter();return this.resolveTraining(...args);},
      refreshTraining:preparation=>{enter();return this.refreshTraining(preparation);},
      forgetTrainingComparison:owner=>this.forgetTrainingComparison(owner),
      rejoin:()=>{enter();return this.rejoin();},refresh:()=>{enter();return this.refresh();},
      register:(mode,station)=>{enter();return this.register(mode,station);},search:input=>{enter();return this.search(input);},
      command:(...args)=>{enter();return this.command(...args);},resource:moduleId=>{enter();return this.resource(moduleId);},
      retireResources:moduleId=>this.retireResources(moduleId),ownModuleState:(moduleId,close)=>this.ownModuleState(moduleId,close),
      withdrawModule:moduleId=>this.withdrawModule(moduleId),pauseSubscription:paused=>this.pauseSubscription(paused)};
    return this.lab;
  }
  isCurrent(lease:ContextLease):boolean{return !this.closed&&lease.isCurrent();}
  private fail(error:unknown){
    if(error instanceof StaleContextError||this.closed)return;
    this.stopDelivery();
    const withdrawn=error instanceof RequestError&&[401,403,404,409,410].includes(error.status);
    if(withdrawn){
      this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);
      this.scope.replace({...this.scope.capture().context,runId:null,sourceGeneration:null,visibilityVersion:null});
      this.registrations.clear();this.registering.clear();this.selection.clearContext();
    }
    this.publish({phase:"blocked",connection:"Reconnecting",...(withdrawn?{view:null,context:null,workstation:null,runs:[],environments:[],headSequence:0}:{}),message:error instanceof Error?error.message:"The current operating scope could not be confirmed."});
    // Retry only retained, same-lease reads after transient service loss. The
    // current context is revalidated before install; no reader or write starts.
    if(!withdrawn&&!this.paused&&this.state.view&&this.state.context&&(error instanceof TypeError||error instanceof RequestError&&error.status>=500)){
      const lease=this.capture();
      this.reconnect=setTimeout(()=>{
        this.reconnect=undefined;
        if(!this.isCurrent(lease)||this.paused)return;
        void this.refresh().then(confirmed=>{if(confirmed&&this.isCurrent(lease)&&!this.paused){this.connect();this.startPresence();}});
      },500);
    }
  }
  async refreshEnvironments() {
    if(this.options.scope.realm!=="named")return;
    const lease=this.capture(),workspaceId=this.options.scope.workspaceId;
    try {
      const result=await this.get(`/environments?workspaceId=${encodeURIComponent(workspaceId??"")}`,syntheticEnvironmentsSchema.parse,lease);
      if(this.isCurrent(lease))this.publish({environments:result.environments});
    } catch(failure) { if(this.isCurrent(lease)) {this.publish({environments:[]});this.fail(failure);} throw failure; }
  }
  async selectEnvironment(environmentId:string,runId?:string):Promise<string|null> {
    const lease=this.capture(),attempt=++this.environmentIntent;
    try {
    const selected=await this.post(`/environments/${encodeURIComponent(environmentId)}/select`,runId?{runId}:{},environmentSelectionSchema.parse,lease);
    if(!this.isCurrent(lease)||attempt!==this.environmentIntent)return null;
    if(selected.environmentId!==environmentId||selected.workspaceId!==this.options.scope.workspaceId||runId&&selected.runId!==runId)throw Error("Environment selection returned another exact destination.");
    await this.attach(selected.runId,()=>attempt===this.environmentIntent);
    const actual=this.state.context?.environment;
    if(attempt!==this.environmentIntent||this.state.phase!=="ready"||this.state.view?.snapshot.runId!==selected.runId)return null;
    if(actual?.id!==environmentId||actual.bindingGeneration!==selected.bindingGeneration||actual.participationVersion!==selected.participationVersion){this.fail(new RequestError("Environment authority changed during selection. Open its current context.",409,{}));return null;}
    await this.refreshRuns();
    return attempt===this.environmentIntent&&this.state.phase==="ready"&&this.state.view?.snapshot.runId===selected.runId ? selected.runId : null;
    } catch (failure) {
      if(attempt!==this.environmentIntent||failure instanceof StaleContextError)return null;
      throw failure;
    }
  }
  cancelEnvironmentSelection(){++this.environmentIntent;}
  async refreshRuns(){
    const workspaceId=this.options.scope.workspaceId;if(!workspaceId)throw Error("Select an explicit workspace.");
    const lease=this.capture();
    try{const result=await this.get(`${this.runsPath()}?workspaceId=${encodeURIComponent(workspaceId)}`,operatingRunsSchema.parse,lease);if(this.isCurrent(lease))this.publish({runs:result.runs});}catch(failure){if(this.isCurrent(lease))this.fail(failure);throw failure;}
  }
  async attach(runId:string,continuing?:()=>boolean){
    if(continuing&&!continuing())return;
    if(!continuing)this.cancelEnvironmentSelection();
    this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);
    const epoch=++this.requestEpoch;this.attachingEpoch=epoch;this.stopDelivery();this.refreshing=undefined;this.registrations.clear();this.registering.clear();
    // Prepared creation and environment selection retain their captured intent.
    const currentIntent=()=>{if(!continuing)return true;if(epoch!==this.requestEpoch)return false;if(continuing())return true;this.retireReadPurpose();return false;};
    const previous=this.scope.capture().context,previousEnvironment=this.state.context?.environment,sameRun=previous.runId===runId;
    if(!sameRun)this.scope.replace({...this.options.scope,runId,sourceGeneration:null,moduleId:null});
    const admission=this.capture();this.publish({phase:"loading",view:null,context:null,workstation:null,connection:"Reconnecting",headSequence:0,message:null});
    try{
      const context=await this.get(this.path("/context",runId),operatingContextSchema.parse,admission);
      if(!this.isCurrent(admission)||epoch!==this.requestEpoch||!currentIntent())return;
      if(context.workspaceId!==this.options.scope.workspaceId||context.tenantId!==this.options.scope.tenantId)throw Error("This run belongs to another workspace. Select your current scope.");
      if(sameRun&&this.admittedRole!==null&&(context.runRole!==this.admittedRole||JSON.stringify(context.environment)!==JSON.stringify(previousEnvironment))){this.scope.replace({...previous,runId:null});this.selection.clearContext();}
      this.scope.replace({...this.options.scope,runId,sourceGeneration:context.sourceGeneration,visibilityVersion:context.visibilityVersion,environmentId:context.environment?.id??null,environmentBindingGeneration:context.environment?.bindingGeneration??null,environmentParticipationVersion:context.environment?.participationVersion??null,moduleId:null});
      this.admittedRole=context.runRole;this.publish({context});const lease=this.capture();
      const snapshot=await this.get(this.path("/snapshot"),snapshotSchema.parse,lease);
      if(!this.isCurrent(lease)||epoch!==this.requestEpoch||!currentIntent())return;
      this.install(snapshot);this.options.storage.setItem(this.runKey(),runId);
      const station=snapshot.state.flights[0]?.departureStation;
      if(context.runRole!=="observer"&&station&&snapshot.run.status==="active")await this.register("lobby",station);
      if(this.isCurrent(lease)&&epoch===this.requestEpoch&&currentIntent()){this.publish({phase:"ready"});this.connect();this.startPresence();}
    }catch(failure){if(epoch===this.requestEpoch&&currentIntent())this.fail(failure);throw failure;}
    finally{if(this.attachingEpoch===epoch)this.attachingEpoch=null;}
  }
  private runKey(){return operatingRunStorageKey(this.options.scope);}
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
  async create(preset:Preset,importRecordId?:string,preparation?:RunCreationPreparation):Promise<string|null>{
    const lease=this.capture(),workspaceId=this.options.scope.workspaceId,purpose=this.purpose;if(!workspaceId)throw Error("Select an explicit workspace.");
    const current=()=>this.isCurrent(lease)&&(!preparation||preparation.lease.isCurrent()&&preparation.isCurrent());
    if(!current())return null;
    const admission:ContextLease=preparation?{context:lease.context,signal:AbortSignal.any([lease.signal,preparation.lease.signal]),isCurrent:current}:lease;
    const result=await this.post(this.runsPath(),{preset,kind:preparation?.kind??this.options.creationKind??"staff",workspaceId,...(importRecordId?{importRecordId}:{})},snapshotSchema.parse,admission);
    if(!current())return null;
    // The captured reply supplies the target. Attach still revalidates its exact current context and snapshot.
    const continuing=()=>!this.closed&&this.purpose===purpose&&(!preparation||preparation.isCurrent());
    await this.attach(result.runId,continuing);
    const attachedLease=this.capture();
    const attached=()=>continuing()&&this.isCurrent(attachedLease)&&this.state.phase==="ready"&&this.state.view?.snapshot.runId===result.runId&&this.state.context?.workspaceId===workspaceId&&this.state.context?.tenantId===this.options.scope.tenantId;
    if(!attached())return null;
    await this.refreshRuns();
    return attached()?result.runId:null;
  }
  async rejoin(){const lease=this.capture();const result=await this.post(this.path("/rejoin"),{},runJoinSchema.parse,lease);if(!this.isCurrent(lease))return;await this.attach(result.runId);await this.refreshRuns();}
  async redeemRunInvitation(token:string,preparation:ContextLease):Promise<string|null>{
    this.selectPurpose("operating");
    const lease=this.capture(),current=()=>this.isCurrent(lease)&&preparation.isCurrent();
    if(!current())return null;
    const result=await this.post("/invitations/redeem",{token},runJoinSchema.parse,lease);
    if(!current())return null;
    // The reply is a target reference. Re-admit it through this same scoped owner.
    await this.attach(result.runId);
    const attached=()=>!this.closed&&this.state.phase==="ready"&&this.state.view?.snapshot.runId===result.runId&&this.state.context?.workspaceId===this.options.scope.workspaceId;
    if(!attached())return null;
    await this.refreshRuns();
    return attached()?result.runId:null;
  }
  async createRunInvitation(role:RunInvitationRole,preparation:ContextLease):Promise<RunInvitationReply|null>{
    this.selectPurpose("lab");
    const lease=this.capture(),runId=lease.context.runId;
    const current=()=>this.isCurrent(lease)&&preparation.isCurrent()&&preparation.context.actorId===lease.context.actorId&&preparation.context.tenantId===lease.context.tenantId&&preparation.context.workspaceId===lease.context.workspaceId&&preparation.context.runId===runId;
    if(!current())return null;
    const snapshot=this.state.view?.snapshot;
    if(!runId||this.state.phase!=="ready"||!snapshot||snapshot.runId!==runId||snapshot.run.status!=="active"||this.state.context?.runRole!=="facilitator")throw Error("Select an active run as its current facilitator before issuing an invitation.");
    const invitation=await this.post(this.path("/invitations",runId),{role},runInvitationReplySchema.parse,lease);
    if(!current())return null;
    if(invitation.runId!==runId||invitation.role!==role)throw Error("The invitation does not match the captured run and role.");
    return invitation;
  }
  private facilitatorScope(preparation:ContextLease):FacilitatorLabScope|null{
    this.selectPurpose("lab");
    const lease=this.capture(),runId=lease.context.runId,workspaceId=lease.context.workspaceId;
    const sameContext=()=>this.isCurrent(lease)&&preparation.isCurrent()&&preparation.context.moduleId==="lab"&&preparation.context.realm===lease.context.realm&&preparation.context.actorId===lease.context.actorId&&preparation.context.credentialReference===lease.context.credentialReference&&preparation.context.tenantId===lease.context.tenantId&&preparation.context.workspaceId===workspaceId&&preparation.context.runId===runId&&preparation.context.installationId===lease.context.installationId&&preparation.context.sourceGeneration===lease.context.sourceGeneration&&preparation.context.visibilityVersion===lease.context.visibilityVersion;
    if(!sameContext())return null;
    if(!runId||!workspaceId||!lease.context.actorId)throw Error("Select an exact current run before using facilitator controls.");
    const authorized=()=>this.state.phase==="ready"&&this.state.view?.snapshot.runId===runId&&this.state.view.snapshot.run.status==="active"&&this.state.context?.workspaceId===workspaceId&&this.state.context.runRole==="facilitator"&&this.state.connection==="Current";
    if(!authorized())throw Error("Only the current facilitator of an active run can use Lab facilitator controls.");
    return {lease,runId,workspaceId,isCurrent:()=>sameContext()&&authorized()};
  }
  private async readMemberRows(scope:FacilitatorLabScope):Promise<OperatingMembers|null>{
    if(!scope.isCurrent())return null;
    const reply=await this.get(this.path("/memberships",scope.runId),operatingMembersSchema.parse,scope.lease);
    if(!scope.isCurrent())return null;
    if(reply.runId!==scope.runId||reply.workspaceId!==scope.workspaceId)throw Error("The member list does not match the captured run and workspace.");
    return reply;
  }
  async readRunMembers(preparation:ContextLease):Promise<OperatingMembers|null>{
    const scope=this.facilitatorScope(preparation);return scope?this.readMemberRows(scope):null;
  }
  async revokeRunMember(actorId:string,preparation:ContextLease):Promise<OperatingMembers|null>{
    const scope=this.facilitatorScope(preparation);if(!scope)return null;
    if(actorId===scope.lease.context.actorId)throw Error("Your own run membership cannot be revoked.");
    if(!scope.isCurrent())return null;
    await this.options.transport.request({method:"DELETE",path:this.path("/memberships/"+encodeURIComponent(actorId),scope.runId),naming:null,context:scope.lease,decode:runMembershipRevokedSchema.parse});
    if(!scope.isCurrent())return null;
    let members:OperatingMembers|null;
    try{members=await this.readMemberRows(scope);}catch(failure){
      if(!scope.isCurrent())return null;
      throw new Error("The revocation was accepted, but the current member list could not be confirmed. Refresh run members before acting again.",{cause:failure});
    }
    if(!members||!scope.isCurrent())return null;
    if(!members.members.some(member=>member.actorId===actorId&&member.revoked))throw Error("The current member list does not confirm that exact revocation. Refresh run members before acting again.");
    return members;
  }
  async readRunExperiment(preparation:ContextLease):Promise<string|null>{
    const scope=this.facilitatorScope(preparation);if(!scope)return null;
    const lease={...scope.lease,signal:AbortSignal.any([scope.lease.signal,preparation.signal]),isCurrent:scope.isCurrent};
    const json=await this.get(this.path("/export",scope.runId),input=>{
      if(!input||typeof input!=="object"||!("schemaVersion" in input)||input.schemaVersion!==1||!("runId" in input)||input.runId!==scope.runId||!("finalSnapshot" in input)||snapshotSchema.parse(input.finalSnapshot).runId!==scope.runId)
        throw Error("The experiment does not match the captured run.");
      // Preserve the complete server export, including immutable attribution and its redaction policy.
      return JSON.stringify(input,null,2)+"\n";
    },lease);
    return scope.isCurrent()?json:null;
  }
  async refresh():Promise<boolean>{
    if(this.refreshing)return this.refreshing;
    const lease=this.capture();if(!lease.context.runId)return false;
    const request:Promise<boolean>=Promise.resolve().then(async()=>{try{
      const context=await this.get(this.path("/context"),operatingContextSchema.parse,lease);
      if(!this.isCurrent(lease))return false;
      if(context.sourceGeneration!==lease.context.sourceGeneration||context.visibilityVersion!==lease.context.visibilityVersion||context.workspaceId!==lease.context.workspaceId||context.runRole!==this.state.context?.runRole||JSON.stringify(context.environment)!==JSON.stringify(this.state.context?.environment)){this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);this.scope.replace({...lease.context,runId:null,sourceGeneration:null,visibilityVersion:null});this.registrations.clear();this.registering.clear();this.selection.clearContext();this.publish({phase:"blocked",view:null,context:null,workstation:null,runs:[],environments:[],headSequence:0,connection:"Reconnecting",message:"The original run scope changed. Select and reload its current context."});this.stopDelivery();return false;}
      const snapshot=await this.get(this.path("/snapshot"),snapshotSchema.parse,lease);if(!this.isCurrent(lease))return false;
      this.publish({context});return this.install(snapshot);
    }catch(failure){if(this.isCurrent(lease))this.fail(failure);return false;}finally{if(this.refreshing===request)this.refreshing=undefined;}});this.refreshing=request;return request;
  }
  forgetTrainingComparison(owner:ContextLease){
    const context=this.state.context,training=context?.training;
    if(!this.isCurrent(owner)||!training||this.scope.capture().context.runId!==owner.context.runId)return;
    if(!training.currentExternalFlight&&!training.overlayReady&&!training.comparison?.current)return;
    this.publish({context:{...context,training:{...training,currentExternalFlight:null,overlayReady:false,...(training.comparison?{comparison:{...training.comparison,current:null}}:{})}}});
  }
  async refreshTraining(preparation:ContextLease):Promise<boolean>{
    const owner=this.capture(),runId=owner.context.runId;
    const current=()=>this.isCurrent(owner)&&preparation.isCurrent()&&preparation.context.runId===runId&&preparation.context.workspaceId===owner.context.workspaceId;
    if(!runId||!this.state.context?.training||!current())return false;
    const lease:ContextLease={context:owner.context,signal:AbortSignal.any([owner.signal,preparation.signal]),isCurrent:current};
    try{
      const context=await this.get(this.path("/context",runId),operatingContextSchema.parse,lease);
      if(!current())return false;
      if(context.tenantId!==owner.context.tenantId||context.workspaceId!==owner.context.workspaceId||context.sourceGeneration!==owner.context.sourceGeneration||context.visibilityVersion!==owner.context.visibilityVersion||context.runRole!==this.state.context?.runRole)throw new RequestError("The original run scope changed. Select and reload its current context.",409,{});
      this.publish({context});return true;
    }catch(failure){if(current())this.fail(failure);return false;}
  }
  async applyTraining(preparation:ContextLease):Promise<Receipt|null>{
    const scope=this.facilitatorScope(preparation);if(!scope)return null;
    const context=this.state.context,training=context?.training,workstation=this.state.workstation;
    const flight=this.state.view?.snapshot.state.flights.find(row=>row.id===training?.syntheticFlightId);
    if(!context||!training?.overlayReady||!workstation||!flight)throw Error("Confirm the current imported comparison and synthetic workstation before applying a change.");
    if(this.options.originals.hasUnresolvedRun(scope.workspaceId,scope.runId)||this.options.originals.trainingSnapshot().some(row=>row.runId===scope.runId&&row.workspaceId===scope.workspaceId))throw Error("Resolve and acknowledge the original imported change before applying another.");
    const naming=await this.options.captureNaming?.()??null;
    if(!scope.isCurrent())return null;
    if(this.options.originals.hasUnresolvedRun(scope.workspaceId,scope.runId)||this.options.originals.trainingSnapshot().some(row=>row.runId===scope.runId&&row.workspaceId===scope.workspaceId))throw Error("Resolve the original request before another action in this run.");
    const original=this.options.originals.retainTraining({kind:"training-apply",realm:scope.lease.context.realm,actorId:scope.lease.context.actorId!,tenantId:context.tenantId,workspaceId:scope.workspaceId,runId:scope.runId,sourceGeneration:context.sourceGeneration,importedRecordId:training.importedFlight.id,syntheticFlightId:flight.id,request:{operationId:crypto.randomUUID(),workstationId:workstation.workstationId,expected:{flightRevision:flight.revision}},naming});
    return this.sendTraining(original,scope,preparation);
  }
  async resolveTraining(original:OriginalTrainingApply,preparation:ContextLease):Promise<Receipt|null>{
    const scope=this.facilitatorScope(preparation);if(!scope)return null;
    const lease={...scope.lease,signal:AbortSignal.any([scope.lease.signal,preparation.signal]),isCurrent:scope.isCurrent};
    const receipt=await this.options.originals.resolveTraining(original,lease);
    if(receipt)return receipt;
    if(!scope.isCurrent())return null;
    const training=this.state.context?.training,flight=this.state.view?.snapshot.state.flights.find(row=>row.id===original.syntheticFlightId);
    if(original.state==="terminal"||original.workspaceId!==scope.workspaceId||original.runId!==scope.runId||original.sourceGeneration!==scope.lease.context.sourceGeneration
      ||training?.importedFlight.id!==original.importedRecordId||training.syntheticFlightId!==original.syntheticFlightId||!training.overlayReady
      ||this.state.workstation?.workstationId!==original.request.workstationId||flight?.revision!==original.request.expected.flightRevision)
      throw Error("The original is currently absent. Its captured run, workstation and import must still match before exact resend.");
    return this.sendTraining(original,scope,preparation);
  }
  private async sendTraining(original:OriginalTrainingApply,scope:FacilitatorLabScope,preparation:ContextLease):Promise<Receipt|null>{
    const lease={...scope.lease,signal:AbortSignal.any([scope.lease.signal,preparation.signal]),isCurrent:()=>scope.isCurrent()&&preparation.isCurrent()};
    try{
      const receipt=await this.post(this.path("/imported-flight/apply",original.runId),original.request,receiptSchema.parse,lease,original.naming,true);
      this.options.originals.settleTraining(original,receipt,lease);
      if(lease.isCurrent()&&this.state.view){const view=mergeReceipt(this.state.view,receipt);this.selection.reconcile(view.snapshot);this.publish({view,headSequence:Math.max(this.state.headSequence,receipt.committedCursor.sequence),message:receipt.outcome.message});}
      if(lease.isCurrent())await this.refresh();
      return receipt;
    }catch(failure){
      if(!lease.isCurrent()||!this.options.originals.rejectTraining(original,failure,lease))this.options.originals.noteTrainingUncertain(original);
      throw failure;
    }
  }
  async register(mode:"lobby"|"gate",station:string):Promise<RegisteredWorkstation>{
    const resource=mode==="gate"?this.resource("gate"):undefined;
    const captured=resource?.capture()??this.capture(),epoch=this.requestEpoch;
    const lease:ContextLease={...captured,isCurrent:()=>captured.isCurrent()&&epoch===this.requestEpoch},runId=lease.context.runId;
    try{
      if(!runId||this.state.context?.runRole==="observer")throw Error("Observers read the run without registering devices.");
      const intent=++this.registrationIntent;
      const promote=(registration:RegisteredWorkstation)=>{
        if(!this.isCurrent(lease))throw new StaleContextError();
        if(intent===this.registrationIntent){const previous=this.state.workstation;this.publish({workstation:registration});if(this.attachingEpoch===null&&previous?.workstationId!==registration.workstationId)this.connect();}
        return registration;
      };
      const key=runId+":"+mode+":"+station,cached=this.registrations.get(key);
      if(cached)return promote(cached);
      const pending=this.registering.get(key);
      if(pending)return await pending.then(promote);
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
      })().finally(()=>{if(this.registering.get(key)===request)this.registering.delete(key);});
      this.registering.set(key,request);
      resource?.own(()=>{if(this.registering.get(key)===request)this.registering.delete(key);});
      return await request.then(promote);
    }finally{resource?.dispose();}
  }
  async search(input:HomeSearchDraft):Promise<HomeSearchResult>{
    const lease=this.capture();
    try{return await this.get(this.path("/search?"+new URLSearchParams({q:input.q,station:input.station,date:input.date,type:input.kind})),operatingSearchSchema.parse,lease);}
    catch(failure){if(this.isCurrent(lease))this.fail(failure);throw failure;}
  }
  async command(command:CommandName,payload:Record<string,unknown>={},expected:Record<string,number>={},feedback:CommandFeedback={},naming?:NamingCapture|null,preparation?:ContextLease):Promise<Receipt|null>{
    const lease=this.capture(),context=this.state.context,workstation=this.state.workstation;
    const canPrepare=()=>this.isCurrent(lease)&&(!preparation||preparation.isCurrent());
    if(!canPrepare())return null;
    if(!lease.context.runId||!context||!workstation)throw Error("Register your current operating workstation before acting.");
    if(this.options.originals.hasUnresolvedRun(context.workspaceId,lease.context.runId)){const message="Resolve the original request before another action in this run.";this.publish({message});feedback.failed?.(message);return null;}
    const envelope=structuredClone(operationEnvelope(command,workstation.workstationId,payload,expected));
    let original:OriginalRunOperation;
    try{
      const captured=naming===undefined?await this.options.captureNaming?.()??null:naming;
      if(!canPrepare())throw new StaleContextError();
      if(this.options.originals.hasUnresolvedRun(context.workspaceId,lease.context.runId))throw Error("Resolve the original request before another action in this run.");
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
    if(moduleId==="home"||moduleId==="passenger-desk"||moduleId==="gate")this.selectPurpose("operating");
    if(moduleId==="lab")this.selectPurpose("lab");
    const lease=this.capture(),controller=new AbortController(),owned=new Set<()=>void>();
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
  private retireModuleStates(moduleId:import("@airline/contracts").ProductWorkspaceModuleId){for(const close of [...(this.moduleStates.get(moduleId)??[])])close();this.moduleStates.delete(moduleId);}
  withdrawModule(moduleId:import("@airline/contracts").ProductWorkspaceModuleId){this.retireResources(moduleId);this.retireModuleStates(moduleId);if(moduleId==="lab"&&this.purpose==="lab")this.retireReadPurpose();}
  private stopDelivery(){this.source?.close();this.source=null;this.validatedHead=false;if(this.reconnect)clearTimeout(this.reconnect);this.reconnect=undefined;if(this.presence)clearInterval(this.presence);this.presence=undefined;}
  private connect(){
    if(this.closed||this.paused||!this.state.view||this.state.view.snapshot.run.status!=="active")return;
    this.source?.close();if(this.reconnect)clearTimeout(this.reconnect);this.reconnect=undefined;const lease=this.capture(),runId=lease.context.runId!,view=this.state.view;
    this.validatedHead=false;this.publish({connection:"Reconnecting"});
    const path=this.path("/events?after="+view.appliedSequence+(this.state.workstation?"&workstationId="+encodeURIComponent(this.state.workstation.workstationId):""));
    const source=new EventSource(this.options.transport.url(path),{withCredentials:true});this.source=source;
    const current=()=>this.isCurrent(lease)&&this.source===source&&!this.paused;
    const recover=()=>{if(!current())return;source.close();this.source=null;this.validatedHead=false;this.publish({connection:"Reconnecting"});this.reconnect=setTimeout(()=>{void this.refresh().then(success=>{if(success)this.connect();});},500);};
    source.onopen=()=>{if(current())this.publish({connection:"Reconnecting"});};
    source.addEventListener("transaction",raw=>{if(!current()||!this.state.view)return;try{const event=journalEventSchema.parse(JSON.parse((raw as MessageEvent<string>).data)),result=applyTransaction(this.state.view,event);if(result.resync){recover();return;}this.selection.reconcile(result.view.snapshot);this.publish({view:result.view,connection:connectionFreshness(this.validatedHead,result.view.appliedSequence,this.state.headSequence)});if(event.type==="run.replaced"){
      // Retire mounted input and registrations. The exact replaced projection stays unavailable for actions until explicit rejoin; the submitted Original can still settle.
      this.stopDelivery();++this.registrationIntent;this.registrations.clear();this.registering.clear();this.selection.retireReplacedRun();
      for(const moduleId of [...this.resources.keys()])this.retireResources(moduleId);
      for(const moduleId of [...this.moduleStates.keys()])this.retireModuleStates(moduleId);
      this.publish({workstation:null,connection:"Reconnecting",message:"Run replaced. Join its replacement explicitly."});
    }}catch{recover();}});
    source.addEventListener("delivery.status",raw=>{if(!current()||!this.state.view)return;try{const notice:unknown=JSON.parse((raw as MessageEvent<string>).data);if(!notice||typeof notice!=="object"||!("schemaVersion" in notice)||notice.schemaVersion!==1||!("runId" in notice)||notice.runId!==runId||!("headSequence" in notice)||typeof notice.headSequence!=="number"||!Number.isSafeInteger(notice.headSequence)||notice.headSequence<this.state.view.appliedSequence||!("delayMs" in notice)||(notice.delayMs!==0&&notice.delayMs!==5000)){recover();return;}this.validatedHead=true;const headSequence=Math.max(this.state.headSequence,notice.headSequence);this.publish({headSequence,connection:connectionFreshness(true,this.state.view.appliedSequence,headSequence)});}catch{recover();}});
    source.addEventListener("resync.required",recover);source.onerror=recover;
  }
  private startPresence(){if(this.paused||this.closed||this.presence||this.state.view?.snapshot.run.status!=="active")return;this.presence=setInterval(()=>{if(typeof document!=="undefined"&&document.visibilityState==="visible")void this.post(this.path("/presence"),{},()=>undefined).catch(failure=>this.fail(failure));},30000);}
  pauseSubscription(paused:boolean){this.paused=paused;if(paused){this.stopDelivery();this.publish({connection:"Reconnecting"});}else{this.connect();this.startPresence();}}
  dispose(){
    if(this.closed)return;
    this.closed=true;++this.requestEpoch;this.readController.abort();this.stopDelivery();this.scope.close();
    this.options.originals.forgetReceipts(this.options.scope.workspaceId ?? undefined);
    this.refreshing=undefined;this.registrations.clear();this.registering.clear();this.resources.clear();this.moduleStates.clear();this.selection.clearContext();
    this.state={phase:"idle",runs:[],environments:[],view:null,context:null,workstation:null,connection:"Reconnecting",headSequence:0,message:null};
    for(const listener of this.listeners)listener();this.listeners.clear();
  }
}
