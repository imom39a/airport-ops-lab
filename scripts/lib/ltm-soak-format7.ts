import {openWorkAuditCatalogue,type WorkAuditLimits,type WorkAuditPolicy} from './ltm-soak-work-audit-catalogue.js';
import {format6AuditPolicy} from './ltm-soak-format6.js';
// Independent literal authority. No production schema/scalar imports.
const censusCoverSHA='82770e1483f2390e5df3b2a259010ba058ef22488447852f3a0fa791cf3aab9d';
export function format7AuditPolicy(base:WorkAuditPolicy):WorkAuditPolicy {
 const prior=format6AuditPolicy(base);
 return {...prior,structural:{...prior.structural,'index:run_work_values_census_cover':censusCoverSHA},associations:{...prior.associations,'index:run_work_values_census_cover':'run_work_values'}};
}
/** Explicit expected7 only. No retry after expected5/6 refusal. */
export function openFormat7Audit(path:string,limits:WorkAuditLimits,policy:WorkAuditPolicy,nativeLimits:Readonly<{sqlLength:number;column:number;compoundSelect?:number}>){return openWorkAuditCatalogue(path,limits,policy,nativeLimits,7);}
