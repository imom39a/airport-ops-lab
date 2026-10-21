import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { randomUUID, createHash } from "node:crypto";
import { writeFile, mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { productSecret } from "./product-identity.js";
import { testOrigin } from "../api/helpers.js";
export async function retained03Service(directory: string) {
  const target = join(directory, "accepted-03");
  await mkdir(target);
  const commit = "7558cbcd929c5f9564e26315136f4606002b2d61",
    tree = "822a43db3624be2c69d38ba8415c3c2405a8fc84";
  const pinned = spawnSync("scripts/agent-env.sh", ["git", "rev-parse", `${commit}^{tree}`], {
    encoding: "utf8"
  });
  if (pinned.status !== 0 || pinned.stdout.trim() !== tree) throw Error("The accepted03 historical runtime tree is unavailable.");
  const archive = spawnSync("scripts/agent-env.sh", ["git", "archive", commit], {
    maxBuffer: 64 * 1024 * 1024
  });
  if (archive.status !== 0) throw Error(String(archive.stderr));
  const unpacked = spawnSync("tar", ["-x", "-C", target], {
    input: archive.stdout
  });
  if (unpacked.status !== 0) throw Error(String(unpacked.stderr));
  process.stdout.write(JSON.stringify({
    classification: "genuine accepted03 runtime fixture",
    commit,
    tree,
    archiveSha256: createHash("sha256").update(archive.stdout).digest("hex"),
    dependencies: "pinned current compatible workspace dependencies",
    node: process.version
  }) + "\n");
  await symlink(new URL("../../node_modules", import.meta.url).pathname, join(target, "node_modules"), "dir");
  await symlink(new URL("../../apps/service/node_modules", import.meta.url).pathname, join(target, "apps/service/node_modules"), "dir");
  for (const name of ["contracts", "domain", "operational-client", "ui"]) await symlink(new URL(`../../packages/${name}/node_modules`, import.meta.url).pathname, join(target, `packages/${name}/node_modules`), "dir");
  return new URL("file://" + join(target, "apps/service/src/service.ts")).href;
}

/** Actual service process; only Date is controlled. Timers and workers remain real. */
export async function recoveryProcess(directory: string, databasePath: string, wall?: number, serviceUrl?: string, options: {
  stopAfterBeats?: number;
  stopAfterGeneration?: number;
  stoppedBeforeReady?: boolean;
  startupTimeoutMs?: number;
  stopOperationId?: string;
  stopRunId?: string;
  model?: {
    endpoint: string;
    apiKey: string;
    model: string;
  };
  gate?: boolean;
  /** Observe a real timer turn before checking public maintenance facts. */
  schedulerBarrier?: boolean;
  flagReadBarrier?: { key: string; actorId: string };
  scannerPhase?: {
    phase: string;
    path: string;
  };
} = {}) {
  const entry = join(directory, "recovery-child.mjs"), flagReadBarrier = options.flagReadBarrier ? { ...options.flagReadBarrier, id: randomUUID() } : undefined;
  await writeFile(entry, `import { mock } from "node:test";
import { once } from "node:events";
const controlled = process.env.LTM_CONTROLLED_WALL;
if (controlled) mock.timers.enable({apis:["Date"],now:Number(controlled)});
const { createService } = await import(${JSON.stringify(serviceUrl ?? new URL("../../apps/service/src/service.js", import.meta.url).href)});
const { labRolloutProvider } = await import(${JSON.stringify(new URL("./product-desk-fixture.js", import.meta.url).href)});
const flagReadBarrier=process.env.LTM_FLAG_READ_BARRIER?JSON.parse(process.env.LTM_FLAG_READ_BARRIER):undefined;let flagBlocked=false,releaseFlagRead;
const {RuntimeTelemetry}=await import(${JSON.stringify(new URL("../../apps/service/src/runtime-telemetry.js", import.meta.url).href)});
let schedulerObserved=false;const runtimeTelemetry=process.env.LTM_SCHEDULER_BARRIER?new RuntimeTelemetry({write(bytes){const row=JSON.parse(Buffer.from(bytes).toString("utf8"));if(row.kind==="runtime-progress"&&!schedulerObserved){schedulerObserved=true;setImmediate(()=>{if(process.connected)process.send({kind:"scheduler-observed",cycleSequence:row.body.cycleSequence});});}return true;}}):undefined;
let service,beats=0;const log=entry=>{if(entry.generationCursor&&process.env.LTM_STOP_GENERATION&&entry.generationCursor===Number(process.env.LTM_STOP_GENERATION)){process.send({kind:"postcommit-stop",entry});process.kill(process.pid,"SIGSTOP");}if(entry.workId&&entry.status&&(!process.env.LTM_STOP_RUN_ID||entry.runId===process.env.LTM_STOP_RUN_ID)&&process.env.LTM_STOP_AFTER_BEATS&&(!process.env.LTM_STOP_OPERATION||service?.store.get("SELECT operation_id FROM intents WHERE operation_id=? AND run_id=?",process.env.LTM_STOP_OPERATION,entry.runId))&&++beats===Number(process.env.LTM_STOP_AFTER_BEATS)){process.send({kind:"postcommit-stop",entry,beats});process.kill(process.pid,"SIGSTOP");}};
service = await createService({databasePath:process.env.OPS_DATABASE_PATH,origin:process.env.OPS_ORIGIN,productIdentity:{secret:process.env.OPS_AUTH_SECRET},productPlatform:{configurationPath:process.env.LTM_CONFIGURATION,rolloutProvider:{...labRolloutProvider,async resolveBooleanEvaluation(key,value,context){if(flagReadBarrier&&!flagBlocked&&key===flagReadBarrier.key&&context?.targetingKey===flagReadBarrier.actorId){flagBlocked=true;await new Promise(resolve=>{releaseFlagRead=resolve;process.send({kind:"flag-read-started",id:flagReadBarrier.id,key,actorId:context.targetingKey});});}return{value:key.startsWith("ui.")?true:value,reason:"STATIC"}}}},now:()=>Date.now(),log,runtimeTelemetry,...(process.env.LTM_ADMIN_MODEL?{administrationAgentModel:JSON.parse(process.env.LTM_ADMIN_MODEL)}:{}),...(process.env.LTM_GATE_RUNTIME?{agentRuntime:{}}:{})});
process.on("message", message => {
  if(message?.kind==="release-flag-read"){if(!flagReadBarrier||message.id!==flagReadBarrier.id)throw Error("Invalid owned flag-read release");releaseFlagRead?.();return;}
  if (!controlled || message?.kind!=="set-wall" || !Number.isSafeInteger(message.wall) || message.wall<Date.now()) throw Error("Invalid owned monotonic clock message.");
  mock.timers.setTime(message.wall);
  process.send({kind:"wall",nonce:message.nonce,wall:Date.now(),date:new Date().getTime()});
});
process.on("SIGTERM",async()=>{await service.close();process.exit(0);});
service.server.listen(0,"127.0.0.1");await once(service.server,"listening");
process.send({kind:"ready",base:"http://127.0.0.1:"+service.server.address().port,pid:process.pid,wall:Date.now(),mode:controlled?"controlled-Date-real-timers":"real-wall"});
`);
  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", entry], {
    stdio: ["ignore", "pipe", "pipe", "ipc"],
    env: {
      ...process.env,
      OPS_DATABASE_PATH: databasePath,
      OPS_ORIGIN: testOrigin,
      OPS_AUTH_SECRET: productSecret,
      LTM_CONFIGURATION: join(directory, "platform.json"),
      ...(options.schedulerBarrier ? {LTM_SCHEDULER_BARRIER:"1"} : {}),
      ...(wall === undefined ? {} : {
        LTM_CONTROLLED_WALL: String(wall)
      }),
      ...(options.stopAfterGeneration ? {LTM_STOP_GENERATION:String(options.stopAfterGeneration)} : {}),
      ...(options.stopAfterBeats ? {
        LTM_STOP_AFTER_BEATS: String(options.stopAfterBeats)
      } : {}),
    ...(options.stopRunId ? { LTM_STOP_RUN_ID: options.stopRunId } : {}),
    ...(options.stopOperationId ? {
        LTM_STOP_OPERATION: options.stopOperationId
      } : {}),
      ...(options.model ? {
        LTM_ADMIN_MODEL: JSON.stringify(options.model)
      } : {}),
      ...(options.gate ? {
        LTM_GATE_RUNTIME: "1"
      } : {}),
      ...(flagReadBarrier ? { LTM_FLAG_READ_BARRIER: JSON.stringify(flagReadBarrier) } : {}),
      ...(options.scannerPhase ? {
        NODE_ENV: "test",
        OPS_SCANNER_TEST_BARRIERS: "1",
        OPS_SCANNER_TEST_PHASE: options.scannerPhase.phase,
        OPS_SCANNER_TEST_BARRIER_FILE: options.scannerPhase.path
      } : {})
    }
  });
  let output = "";
  child.stdout!.on("data", chunk => {
    output = (output + String(chunk)).slice(-16000);
  });
  child.stderr!.on("data", chunk => {
    output = (output + String(chunk)).slice(-16000);
  });
  const messages: any[] = [];
  child.on("message", message => messages.push(message));
  async function message(predicate: (value: any) => boolean, timeoutMs = 20000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const index = messages.findIndex(predicate);
      if (index >= 0) return messages.splice(index, 1)[0];
      if (child.exitCode !== null || child.signalCode !== null) throw Error(output);
      await delay(10);
    }
    throw Error("Actual recovery process timed out: " + output);
  }
  const ready = await message(value => value.kind === "ready" || (!!options.stoppedBeforeReady && value.kind === "postcommit-stop"), options.startupTimeoutMs ?? 20000);
  if(ready.kind==="postcommit-stop")messages.push(ready);
  return {
    child,
    base: ready.base as string,
    ready,
    stopped: () => message(value => value.kind === "postcommit-stop"),
    schedulerObserved: () => message(value => value.kind === "scheduler-observed"),
    flagReadStarted: () => message(value => value.kind === "flag-read-started" && value.id === flagReadBarrier?.id),
    releaseFlagRead() { if (!flagReadBarrier) throw Error("No owned flag-read barrier"); if (child.connected) child.send({ kind: "release-flag-read", id: flagReadBarrier.id }); },
    async wall(value: number) {
      const nonce = randomUUID();
      child.send({
        kind: "set-wall",
        wall: value,
        nonce
      });
      const proof = await message(item => item.kind === "wall" && item.nonce === nonce);
      if (proof.wall !== value || proof.date !== value) throw Error("Coherent Date acknowledgement failed");
      return proof;
    },
    async stop(signal: "SIGKILL" | "SIGTERM" = "SIGTERM") {
      if (child.exitCode !== null || child.signalCode !== null) return;
      if (flagReadBarrier && child.connected) child.send({ kind: "release-flag-read", id: flagReadBarrier.id });
      const exited = once(child, "exit");
      child.kill(signal);
      await exited;
    },
    output: () => output
  };
}
