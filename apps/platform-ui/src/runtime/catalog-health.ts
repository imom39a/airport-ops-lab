import {environmentHealthSchema} from "@airline/contracts";
export const catalogHealth = environmentHealthSchema.parse({
  environmentId: "catalog-operations", workspaceId: "catalog-workspace", runId: "catalog-run", bindingGeneration: 1, cursor: {runId:"catalog-run", sequence:42},
  clock:{basis:"committed-simulation",referenceTime:"2026-10-04T12:00:00.000Z",simulationTime:"2026-10-04T17:15:00.000Z",observedWallTime:"2026-10-10T17:15:00.000Z",simulationMinusWallMs:-518400000,desiredState:"running",effectiveState:"running",speed:1,reason:null},
  maintenance:{active:false,restoreId:null,verificationId:null},generation:{availability:"unavailable",reason:"rolling-generation-not-implemented",lastSuccess:null,cursor:null,continuousHorizonUntil:null},
  observedFlights:{latestDeparture:"2026-10-04T20:00:00.000Z",futureLegs:3},work:{pending:84,due:2,blocked:1,rejected:0},scheduler:{faulted:false},
});
