import type {Meta, StoryObj} from "@storybook/react-vite";
import {EnvironmentHealth} from "./EnvironmentHealth";
import {EnvironmentHealthHost} from "./EnvironmentHealthHost";
import {catalogHealth} from "./catalog-health";
import {sharedEnvironment} from "./catalog-environments";
import {CatalogEnvironment} from "../catalog/runtime";
import {useModuleContext} from "../platform/module-context";
const meta = {title:"App/Runtime/Environment health",component:EnvironmentHealth,tags:["autodocs"],args:{health:catalogHealth,pending:false,problem:null,onRefresh:()=>{}},parameters:{docs:{description:{component:"Owned read-only health presentation used by Home and Lab. Exact execution, committed simulation basis and wall offset remain visible. Fixed synthetic states; operational current-authority and delayed-reply proofs belong to the mounted browser suite."}}}} satisfies Meta<typeof EnvironmentHealth>;
export default meta;
type Story=StoryObj<typeof meta>;
export const Running:Story={};
export const Paused:Story={args:{health:{...catalogHealth,clock:{...catalogHealth.clock,desiredState:"paused",effectiveState:"paused",reason:"Paused by a facilitator."}}}};
export const Maintenance:Story={args:{health:{...catalogHealth,maintenance:{active:true,restoreId:"synthetic-restore",verificationId:null},clock:{...catalogHealth.clock,effectiveState:"paused",reason:"Restore maintenance."}}}};
export const SchedulerFault:Story={args:{health:{...catalogHealth,scheduler:{faulted:true},work:{pending:92,due:8,blocked:7,rejected:3}}}};
export const Pending:Story={args:{health:null,pending:true}};
export const Unavailable:Story={args:{health:null,problem:"Current participation is unavailable. Refresh access before reading this execution."}};
function ScopedHealth() {const {runtime}=useModuleContext();return <EnvironmentHealthHost runtime={runtime} moduleId="home"/>;}
export const ScopedRead:Story={render:()=> <CatalogEnvironment options={{environments:[sharedEnvironment],reads:{"/environments/catalog-operations/health":catalogHealth}}}><ScopedHealth/></CatalogEnvironment>};

const rollingHealth = {...catalogHealth,generation:{availability:"available" as const,reason:null,lastSuccess:"2026-10-10T17:15:00.000Z",cursor:23,continuousHorizonUntil:"2026-10-06T17:15:00.000Z",status:"ready" as const,policy:{version:1 as const,policy:"ltm-operations-v1" as const,residentLegLimit:48,pendingWorkLimit:12000,snapshotByteLimit:16777216},manifest:{version:1 as const,profile:"ltm-domestic-adults-v1" as const,generator:"ltm-rolling-v1" as const,timeInterpretation:"unambiguous-origin-local-slots" as const,horizonElapsedHours:48 as const,legsPerLocalDay:12 as const}}};
export const RollingReady:Story={args:{health:rollingHealth}};
export const RollingInitializing:Story={args:{health:{...rollingHealth,generation:{...rollingHealth.generation,status:"initializing",cursor:0,lastSuccess:null,continuousHorizonUntil:null,manifest:null}}}};
export const RollingBackpressure:Story={args:{health:{...rollingHealth,generation:{...rollingHealth.generation,status:"degraded",reason:"RESIDENT_LEG_LIMIT",continuousHorizonUntil:"2026-10-06T16:30:00.000Z"}}}};
