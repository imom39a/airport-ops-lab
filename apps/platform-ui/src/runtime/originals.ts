import { commandEnvelopeSchema, receiptSchema, originalRunResultSchema, retainedRunIndexSchema, type Receipt } from "@airline/contracts";
import type { ContextLease, OperationalTransport } from "@airline/operational-client";
import type { OriginalRunOperation } from "./contracts";

function freeze<T>(value:T):T {
  if(value&&typeof value==="object"){for(const child of Object.values(value))freeze(child);Object.freeze(value);}
  return value;
}

export type OriginalStorage = Pick<Storage,"getItem"|"setItem">;
export type RetainedRunInput = Omit<OriginalRunOperation,"state"|"message">;
export class OriginalOperations {
  private rows: readonly OriginalRunOperation[]=Object.freeze([]);
  private listeners=new Set<()=>void>();
  private readonly storageKey: string;
  private readIssue:string|null=null;
  constructor(private readonly options:{realm:"named"|"demo";actorId:string;transport:OperationalTransport;capture:()=>ContextLease;storage:OriginalStorage}){
    this.storageKey="airline-original-runs-v1:"+options.realm+":"+options.actorId;
    try{
      const raw=options.storage.getItem(this.storageKey);
      if(raw){const values=retainedRunIndexSchema.parse(JSON.parse(raw));if(values.some(value=>value.realm!==options.realm||value.actorId!==options.actorId))throw Error("This index belongs to another owner.");this.rows=freeze(values);}
    }catch{this.readIssue="The stored original index cannot be read. Keep it for recovery before starting another operation.";}
  }
  snapshot=()=>this.rows;
  problem=()=>this.readIssue;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  private publish(){if(this.readIssue)throw Error(this.readIssue);this.rows=freeze(this.rows);this.options.storage.setItem(this.storageKey,JSON.stringify(this.rows));for(const listener of this.listeners)listener();}
  retain(input:RetainedRunInput){
    if(this.readIssue)throw Error(this.readIssue);
    if(input.realm!==this.options.realm||input.actorId!==this.options.actorId)throw Error("The original belongs to another actor or credential realm.");
    const envelope=commandEnvelopeSchema.parse(input.envelope),record=structuredClone({...input,envelope,state:"uncertain" as const,message:"Result not confirmed. Resolve this exact original before another action."});
    if(this.rows.some(row=>row.runId===record.runId&&row.envelope.operationId===record.envelope.operationId))throw Error("This original is already retained.");
    this.rows=[...this.rows,record];this.publish();return record;
  }
  settle(record:OriginalRunOperation, input:unknown) {
    const receipt=receiptSchema.parse(input);
    if(receipt.runId!==record.runId||receipt.operationId!==record.envelope.operationId||receipt.command!==record.envelope.command)throw Error("This result does not match the immutable original.");
    this.rows=this.rows.map(row=>row===record||row.runId===record.runId&&row.envelope.operationId===record.envelope.operationId?{...row,state:receipt.outcome.status==="pending"?"pending":"terminal",receipt,message:receipt.outcome.message}:row);
    this.publish();return receipt;
  }
  noteUncertain(record:OriginalRunOperation,message:string) {
    this.rows=this.rows.map(row=>row.runId===record.runId&&row.envelope.operationId===record.envelope.operationId&&row.state!=="terminal"?{...row,state:"uncertain",message}:row);this.publish();
  }
  async resolve(record:OriginalRunOperation):Promise<Receipt|null>{
    if(record.actorId!==this.options.actorId||record.realm!==this.options.realm)throw Error("Use the original actor and credential realm.");
    const context=this.options.capture();
    try {
      if(context.context.actorId!==record.actorId||context.context.realm!==record.realm)throw Error("Use the original actor and credential realm.");
      if(record.realm!=="named")throw Error("The explicit demo owner supplies its developed original lookup adapter.");
      const result=await this.options.transport.request({method:"GET",path:`/originals/runs/${encodeURIComponent(record.runId)}/operations/${encodeURIComponent(record.envelope.operationId)}`,context,decode:originalRunResultSchema.parse});
      if(result.actorId!==record.actorId||result.workspaceId!==record.workspaceId||result.runId!==record.runId||JSON.stringify(result.envelope)!==JSON.stringify(commandEnvelopeSchema.parse(record.envelope)))throw Error("This result does not match the immutable original actor, scope or body.");
      return this.settle(record,result.receipt);
    } catch(failure) {
      this.noteUncertain(record,failure instanceof Error?failure.message:"The original result cannot be confirmed. Keep the original for recovery.");
      throw failure;
    }
  }
}
