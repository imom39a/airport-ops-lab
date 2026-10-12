import { spawnSync } from "node:child_process";
import { employee, identityCommand, productSecret } from "./product-identity.js";
import { gateTaskPermissions, gateTaskConstraints } from "./agent-gate-fixture.js";

/** Offline provisioning completes before the browser service starts. Each desk is a durable account. */
export function prepareLtmBrowser(databasePath: string, origin: string, options: { secondDesk?: boolean; rolling?: boolean; gate?: boolean; residentLegLimit?: number } = {}) {
  const accounts = [
    {name:"administrator",role:"administrator",tenantRole:"tenant-admin"},
    {name:"facilitator",role:"facilitator",participation:"facilitator",tenantRole:"member"},
    {name:"desk",role:"airport-agent",participation:"airport-agent",tenantRole:"member"},
    {name:"observer",role:"observer",participation:"observer",tenantRole:"member"},
    {name:"member",role:"airport-agent",tenantRole:"member"},
    ...(options.secondDesk ? [{name:"desk2",role:"airport-agent",participation:"airport-agent",tenantRole:"member"}] : []),
  ].map(account => {
    const username=`ltm.${account.name}`, result=identityCommand(databasePath,"create",{...employee,username,email:`${account.name}@example.invalid`},username,{OPS_ORIGIN:origin});
    if(result.status!==0) throw Error(result.stderr);
    return {...account,username,actorId:JSON.parse(result.stdout).actorId as string};
  });
  const manifest={...(options.rolling?{rollingTimetable:{version:1,policy:"ltm-operations-v1",residentLegLimit:options.residentLegLimit ?? 48,pendingWorkLimit:12000,snapshotByteLimit:16777216}}:{}),version:1,key:"ltm-browser",carrier:"LTM",profile:"ltm-domestic-adults-v1",seed:42,referenceTime:"2026-10-04T12:00:00.000Z",employees:accounts.map(account=>({username:account.username,actorId:account.actorId,expectedRevision:1,tenantRole:account.tenantRole,workspaces:["operations","scenarios"].map(environment=>({environment,role:account.role,airlines:["LTM"],stations:options.secondDesk && account.name === "observer" ? ["BOS"] : ["JFK","BOS","ORD","ATL"],...(account.participation?{participation:account.participation}:{})}))}))};
  const provision=(action:string,digest?:string)=>spawnSync(process.execPath,["--import","tsx","scripts/provision-ltm.ts",action,...(digest?["--digest",digest]:[])],{encoding:"utf8",input:JSON.stringify(manifest),env:{...process.env,OPS_DATABASE_PATH:databasePath,OPS_ORIGIN:origin,OPS_PRODUCT_AUTH_ENABLED:"true",OPS_AUTH_SECRET:productSecret}});
  const planned=provision("plan"); if(planned.status!==0) throw Error(planned.stderr);
  const applied=provision("apply",JSON.parse(planned.stdout).digest); if(applied.status!==0) throw Error(applied.stderr);
  const resources=JSON.parse(applied.stdout);
  if(options.gate) {
    const target={kind:"workspace",tenantId:resources.tenantId,workspaceId:resources.workspaces.operations.workspaceId};
    const granted=spawnSync(process.execPath,["--import","tsx","scripts/agent-authorization.ts","grant","--username","ltm.administrator"],{encoding:"utf8",input:JSON.stringify({authorityTarget:target,profileIds:["gate-operations.v1"],delegablePermissions:gateTaskPermissions,domainConstraints:gateTaskConstraints,expectedRevision:0}),env:{...process.env,OPS_DATABASE_PATH:databasePath,OPS_ORIGIN:origin,OPS_PRODUCT_AUTH_ENABLED:"true",OPS_AUTH_SECRET:productSecret}});
    if(granted.status!==0)throw Error(granted.stderr);
  }
  return {accounts,resources};
}
