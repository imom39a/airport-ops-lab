import {canonicalSoakClaim,qualifySoakInterval,qualifySoakQuietInterval,type SoakIntervalInput} from './ltm-soak-result.ts';
import {decodeDarwinHost,type DarwinHostObservation} from './ltm-soak-host.ts';
export interface SoakCoveragePolicy {maxSamples:number;maxGapMs:number;maxDriftMs:number}
export interface SoakCoverageObservation {
 sample:SoakIntervalInput['previous'] & {hadTraffic:boolean};
 source:Record<string,unknown>;host:DarwinHostObservation;progress:Record<string,unknown>;observedTraffic:boolean;
}
const refuse=():never=>{throw Error('Coverage observation refused');};
function integer(value:unknown,maximum=Number.MAX_SAFE_INTEGER){if(typeof value!=='number'||!Number.isSafeInteger(value)||value<0||value>maximum)return refuse();return value;}
function row(value:unknown){if(!value||typeof value!=='object'||Array.isArray(value))return refuse();return value as Record<string,unknown>;}
function snapshot(value:Record<string,unknown>){const bytes=canonicalSoakClaim(value);if(Buffer.byteLength(bytes)>8192)return refuse();return JSON.parse(bytes) as Record<string,unknown>;}
function admitted(input:SoakCoverageObservation,maxGapMs:number):SoakCoverageObservation {
 const sample={emittedAtMs:integer(input.sample.emittedAtMs),hostMonotonicNs:input.sample.hostMonotonicNs,vmMonotonicNs:input.sample.vmMonotonicNs,processInstanceId:input.sample.processInstanceId,hostBootId:input.sample.hostBootId,vmBootId:input.sample.vmBootId,hadTraffic:input.sample.hadTraffic};
 for(const key of ['hostMonotonicNs','vmMonotonicNs'] as const)if(typeof sample[key]!=='string'||!/^(0|[1-9][0-9]{0,31})$/.test(sample[key]))return refuse();
 for(const key of ['processInstanceId','hostBootId','vmBootId'] as const)if(typeof sample[key]!=='string'||!sample[key]||sample[key].length>128)return refuse();
 if(typeof sample.hadTraffic!=='boolean'||typeof input.observedTraffic!=='boolean')return refuse();
 const source=snapshot(row(input.source)),progress=snapshot(row(input.progress)),host=decodeDarwinHost(Buffer.from(JSON.stringify(input.host)+'\n'));
 if(host.bootRef!==sample.hostBootId||host.continuousBeforeNs!==sample.hostMonotonicNs||source.kind!=='native-save'||source.processInstanceId!==sample.processInstanceId||source.monotonicNs!==sample.vmMonotonicNs||Date.parse(String(source.emittedAt))!==sample.emittedAtMs||progress.kind!=='runtime-progress'||progress.processInstanceId!==sample.processInstanceId||!Number.isFinite(Date.parse(String(progress.emittedAt)))||Math.abs(Date.parse(String(progress.emittedAt))-sample.emittedAtMs)>maxGapMs)return refuse();
 const body=row(source.body);row(body.runRef);if(!Number.isFinite(Date.parse(String(body.simulationTime))))return refuse();integer(body.journalCursor);row(progress.body);row(progress.connections);
 return {sample,source,host,progress,observedTraffic:input.observedTraffic};
}
/** Online structural accounting only. Upstream admission and the final verifier
 * retain provenance, source terminal, effects and readiness authority. Only one
 * prior bounded observation and scalar counts/spans survive each append. */
export function createSoakCoverageAccumulator(input:SoakCoveragePolicy){
 const policy={...input};if(!integer(policy.maxSamples,200000)||!integer(policy.maxGapMs,5000))return refuse();integer(policy.maxDriftMs,500);
 let previous:SoakCoverageObservation|undefined,samples=0,coveredMs=0,currentQuietMs=0,longestQuietMs=0,lastSampleAtMs=-1;
 return {
 append(inputObservation:SoakCoverageObservation){
  let current:SoakCoverageObservation;
  try{if(samples>=policy.maxSamples)return refuse();current=admitted(inputObservation,policy.maxGapMs);if(current.sample.emittedAtMs<=lastSampleAtMs)return refuse();}
  catch(error){previous=undefined;currentQuietMs=0;throw error;}
  let qualified=false;
  if(previous){qualified=qualifySoakInterval({previous:previous.sample,current:current.sample,previousSource:previous.source,currentSource:current.source,previousHost:previous.host,currentHost:current.host,maxGapMs:policy.maxGapMs,maxDriftMs:policy.maxDriftMs});
   if(qualified){const elapsed=current.sample.emittedAtMs-previous.sample.emittedAtMs;coveredMs=integer(coveredMs+elapsed);
    if(qualifySoakQuietInterval({previous:previous.sample,current:current.sample,previousProgress:previous.progress,currentProgress:current.progress,observedTraffic:current.observedTraffic})){currentQuietMs=integer(currentQuietMs+elapsed);longestQuietMs=Math.max(longestQuietMs,currentQuietMs);}else currentQuietMs=0;
   }
  }
  if(!qualified)currentQuietMs=0;
  previous=current;lastSampleAtMs=current.sample.emittedAtMs;samples++;
 },
 summary(){return {samples,coveredMs,longestQuietMs,currentQuietMs,targetsReached:coveredMs>=72*3600000&&longestQuietMs>=48*3600000,productionCoverageMs:0 as const};}
 };
}
