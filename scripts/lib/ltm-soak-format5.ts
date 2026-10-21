// Historical expected5 remains a strict independent catalogue boundary.
import {openWorkAuditCatalogue,type WorkAuditLimits,type WorkAuditPolicy} from './ltm-soak-work-audit-catalogue.js';
export {Format5AuditRefusal} from './ltm-soak-work-audit-catalogue.js';
export type {AuditDatabase} from './ltm-soak-work-audit-catalogue.js';
export function openFormat5Audit(path:string,limits:WorkAuditLimits,policy:WorkAuditPolicy,nativeLimits:Readonly<{sqlLength:number;column:number;compoundSelect?:number}>){return openWorkAuditCatalogue(path,limits,policy,nativeLimits,5);}
