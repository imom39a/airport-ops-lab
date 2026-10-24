import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { constants } from "node:fs";
import { delimiter, isAbsolute, join, relative, resolve } from "node:path";
import { parseEnv } from "node:util";

export interface MeasurementDockerInput {
  ownershipId: string;
  imageId: string;
  directory: string;
  envFile: string;
  configDirectory: string;
  configurationHash: string;
  port: number;
  nanoCpus: number;
  memoryBytes: number;
  sourceFingerprint: string;
  requirementFingerprint: string;
  planDigest: string;
  dockerExecutable?: string;
  dockerConfig?: string;
  dockerHost?: string;
  limits: { operationMs: number; stopGraceSeconds: number; maxOutputBytes: number };
}

export interface MeasurementTransportCompletion {
  commandDigest: string;
  processId: number;
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdoutDrained: boolean;
  stderrDrained: boolean;
  transportComplete: boolean;
  shutdownCompleteDigest: string;
}

const statsBoundaries = ['running-state','utf8','decoder'] as const;
const statsFields = ['input','line','json','shape','identity','pids','memory','memory-limit','block-io','net-io','cpu-percent','memory-percent'] as const;
type StatsFailure = Readonly<{boundary:typeof statsBoundaries[number];field?:typeof statsFields[number];rawBytes?:number;rawDigest?:string}>;
export class MeasurementDockerError extends Error {
  readonly statsFailure?: StatsFailure;
  constructor(readonly reason: "input" | "private-input" | "command" | "output-limit" | "deadline" | "ownership" | "not-prepared" | "terminal" | "transport" | "stats", statsFailure?: StatsFailure) {
    super("Measurement Docker operation refused");
    if(statsFailure){
      if(reason!=='stats'||!statsBoundaries.includes(statsFailure.boundary)
        ||(statsFailure.field!==undefined&&!statsFields.includes(statsFailure.field))
        ||(statsFailure.rawBytes!==undefined&&(!Number.isSafeInteger(statsFailure.rawBytes)||statsFailure.rawBytes<0||statsFailure.rawBytes>8192))
        ||(statsFailure.rawDigest!==undefined&&!/^[a-f0-9]{64}$/.test(statsFailure.rawDigest)))throw Error('Stats diagnostic refused');
      this.statsFailure=Object.freeze({boundary:statsFailure.boundary,...(statsFailure.field===undefined?{}:{field:statsFailure.field}),...(statsFailure.rawBytes===undefined?{}:{rawBytes:statsFailure.rawBytes}),...(statsFailure.rawDigest===undefined?{}:{rawDigest:statsFailure.rawDigest})});
    }
  }
}

/** Project diagnostics at the publication boundary. TypeScript readonly and
 * instanceof do not authorize arbitrary runtime properties or getters. */
export function measurementDockerStatsFailure(error: unknown): StatsFailure | undefined {
  if (!(error instanceof MeasurementDockerError)) return;
  const property=Object.getOwnPropertyDescriptor(error,'statsFailure');
  if(!property||!('value' in property)||!property.value||typeof property.value!=='object')return;
  const value=property.value, read=(key:string)=>{const own=Object.getOwnPropertyDescriptor(value,key);return own&&'value' in own?own.value:undefined;};
  const boundary=read('boundary'),field=read('field'),rawBytes=read('rawBytes'),rawDigest=read('rawDigest');
  if(!statsBoundaries.includes(boundary)||(field!==undefined&&!statsFields.includes(field))
    ||(rawBytes!==undefined&&(!Number.isSafeInteger(rawBytes)||rawBytes<0||rawBytes>8192))
    ||(rawDigest!==undefined&&(typeof rawDigest!=='string'||!/^[a-f0-9]{64}$/.test(rawDigest))))return;
  return Object.freeze({boundary,...(field===undefined?{}:{field}),...(rawBytes===undefined?{}:{rawBytes}),...(rawDigest===undefined?{}:{rawDigest})});
}

const hash = (bytes: string | Uint8Array) => createHash("sha256").update(bytes).digest("hex");
function refuse(reason: MeasurementDockerError["reason"]): never { throw new MeasurementDockerError(reason); }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const fingerprints = ["configurationHash", "sourceFingerprint", "requirementFingerprint", "planDigest"] as const;

  function roundedBytes(display: string, precision: 3 | 4) {
    const match = /^(0|[1-9][0-9]{0,11})(?:\.([0-9]{1,5}))?(?:e([+-][0-9]{2}))?(B|kB|MB|GB|TB|KiB|MiB|GiB|TiB)$/.exec(display);
    if (!match) refuse("stats");
    const units: Record<string, bigint> = { B: 1n, kB: 1000n, MB: 1000000n, GB: 1000000000n, TB: 1000000000000n,
      KiB: 1024n, MiB: 1048576n, GiB: 1073741824n, TiB: 1099511627776n };
    const fraction = match[2] ?? "";
    const exponent = Number(match[3] ?? 0);
    if (Math.abs(exponent) > 12 || (match[3] && match[1] === "0")) refuse("stats");
    const value = BigInt(match[1] + fraction);
    const scale = exponent - fraction.length;
    const valueNumerator = value * 10n ** BigInt(Math.max(0, scale));
    const valueDenominator = 10n ** BigInt(Math.max(0, -scale));
    // Go %g removes trailing zeroes. For scientific notation use the pinned
    // formatter's significant-digit precision, conservatively including the
    // larger quantum at a power-of-ten rounding boundary. Decimal receipts
    // retain their existing, wider last-displayed-digit interval.
    const quantumScale = match[3] ? exponent + match[1].length - precision : -fraction.length;
    const quantumNumerator = 10n ** BigInt(Math.max(0, quantumScale));
    const quantumDenominator = 10n ** BigInt(Math.max(0, -quantumScale));
    const denominator = 2n * valueDenominator * quantumDenominator;
    const center = 2n * valueNumerator * quantumDenominator;
    const radius = quantumNumerator * valueDenominator;
    const unit = units[match[4]]!;
    const lower = (center > radius ? (center - radius) * unit : 0n) / denominator;
    const upper = ((center + radius) * unit + denominator - 1n) / denominator;
    if (upper > BigInt(Number.MAX_SAFE_INTEGER)) refuse("stats");
    return Object.freeze({ display, lowerBytes: Number(lower), upperBytes: Number(upper) });
  }

const stoppedStats = new WeakMap<Error, Readonly<Record<string, unknown>>>();
/** Private owner provenance only; a stopped observation is never a resource. */
export function measurementStoppedStats(error:unknown):Readonly<Record<string,unknown>>|undefined {
 return error instanceof Error ? stoppedStats.get(error) : undefined;
}
function stoppedStatsError(terminal:Readonly<Record<string,unknown>>,raw?:string):Error {
 const error=new Error('Owned statistics ended after container stop');
 stoppedStats.set(error,Object.freeze({...terminal,...(raw===undefined?{}:{statsRawDigest:hash(raw),statsRawBytes:Buffer.byteLength(raw)})}));return error;
}
function exactStoppedStats(raw:string,containerId:string,name:string):boolean {
 if(Buffer.byteLength(raw)>8192||!raw.endsWith('\n')||raw.indexOf('\n')!==raw.length-1)return false;
 try{const actual=JSON.parse(raw),expected={BlockIO:'0B / 0B',CPUPerc:'0.00%',Container:containerId,ID:containerId,MemPerc:'0.00%',MemUsage:'0B / 0B',Name:name,NetIO:'0B / 0B',PIDs:'0'};
 return JSON.stringify(actual)+'\n'===raw&&actual!==null&&typeof actual==='object'&&same(Object.keys(actual).sort(),Object.keys(expected).sort())&&Object.entries(expected).every(([key,value])=>actual[key]===value);
 }catch{return false;}
}

/** One strict original-byte parser for live and read-only resource joins.
 * Rounded Linux CLI memory remains an explicitly qualified approximation. */
export function decodeMeasurementDockerStats(raw:string,containerId:string,name:string,configuredMemoryBytes:number){
      let field:typeof statsFields[number]='input';
      try {
        if(typeof raw!=="string"||Buffer.byteLength(raw)>8192||!/^([a-f0-9]{64})$/.test(containerId)||typeof name!=="string"||!Number.isSafeInteger(configuredMemoryBytes)||configuredMemoryBytes<1)refuse("stats");
        field='line';
        if (raw.length > 8192 || !raw.endsWith("\n") || raw.indexOf("\n") !== raw.length - 1) refuse("stats");
        field='json';const actual = JSON.parse(raw);
        if (JSON.stringify(actual) + "\n" !== raw) refuse("stats");
        field='shape';const keys = ["BlockIO", "CPUPerc", "Container", "ID", "MemPerc", "MemUsage", "Name", "NetIO", "PIDs"];
        if (!actual || typeof actual !== "object" || !same(Object.keys(actual).sort(), keys.sort())
          || keys.some(key => typeof actual[key] !== "string" || actual[key].length > 256)
) refuse("stats");
        field='identity';if(actual.ID!==containerId||actual.Container!==containerId||actual.Name!==name)refuse('stats');
        field='pids';if(!/^(0|[1-9][0-9]{0,5})$/.test(actual.PIDs)||Number(actual.PIDs)<1)refuse('stats');
        const percentage = (value: string, max: number) => {
          if (!/^(0|[1-9][0-9]{0,3})(?:\.[0-9]{1,5})?%$/.test(value)) refuse("stats");
          const number = Number(value.slice(0, -1)); if (number > max) refuse("stats"); return number;
        };
        const pair = (value: string, precision: 3 | 4) => {
          const parts = value.split(" / "); if (parts.length !== 2) refuse("stats");
          return [roundedBytes(parts[0]!, precision), roundedBytes(parts[1]!, precision)] as const;
        };
        field='memory';const [memory,memoryLimit]=pair(actual.MemUsage,4);field='block-io';const blockIO=pair(actual.BlockIO,3);field='net-io';const netIO=pair(actual.NetIO,3);field='memory-limit';
        if (memoryLimit.lowerBytes > configuredMemoryBytes || memoryLimit.upperBytes < configuredMemoryBytes || memory.lowerBytes > configuredMemoryBytes) refuse("stats");
        field='cpu-percent';const cpuPercent=percentage(actual.CPUPerc,6400);field='memory-percent';const memoryPercent=percentage(actual.MemPerc,100);
        return Object.freeze({ version: 1 as const, containerId, containerName: name,
          raw, rawDigest: hash(raw),
          memory: Object.freeze({ ...memory, basis: "docker-cli-cache-subtracted-rounded" as const }), memoryLimit,
          configuredMemoryBytes: configuredMemoryBytes, cpuPercent, memoryPercent,
          processAndThreadCount: Number(actual.PIDs), blockIO, netIO, productionCoverageMs: 0 });
      } catch { throw new MeasurementDockerError('stats',{boundary:'decoder',field,...(typeof raw==='string'&&Buffer.byteLength(raw)<=8192?{rawBytes:Buffer.byteLength(raw),rawDigest:hash(raw)}:{})}); }
}

/** Docker inspection Mounts is an unordered set. Preserve every entry field;
 * only canonicalize its proven nondeterministic order by unique destination. */
function measurementDockerMounts(value:unknown){
 if(!value||typeof value!=='object'||Array.isArray(value))refuse('ownership');const actual=value as Record<string,unknown>;
 if(!Array.isArray(actual.Mounts)||actual.Mounts.length>8)refuse('ownership');const seen=new Set<string>();
 const mounts=actual.Mounts.map(value=>{if(!value||typeof value!=='object'||Array.isArray(value))refuse('ownership');const mount=value as Record<string,unknown>;if(typeof mount.Destination!=='string'||!mount.Destination.startsWith('/')||seen.has(mount.Destination))refuse('ownership');seen.add(mount.Destination);return mount;}).sort((a,b)=>String(a.Destination)<String(b.Destination)?-1:String(a.Destination)>String(b.Destination)?1:0);
 return mounts;
}

export function measurementDockerTerminalDigest(value:unknown){
 const actual=value as Record<string,unknown>,mounts=measurementDockerMounts(value);
 const canonical=(input:unknown):string=>{if(Array.isArray(input))return "["+input.map(canonical).join(",")+"]";if(input&&typeof input==="object")return "{"+Object.keys(input).sort().map(key=>JSON.stringify(key)+":"+canonical((input as Record<string,unknown>)[key])).join(",")+"}";const encoded=JSON.stringify(input);if(encoded===undefined)refuse("ownership");return encoded;};
 return hash(canonical({...actual,Mounts:mounts}));
}

export function measurementDockerImmutableDigest(value:unknown){
 const mounts=measurementDockerMounts(value),actual=value as Record<string,unknown>;
 const host=actual.HostConfig;if(!host||typeof host!=='object'||Array.isArray(host))refuse('ownership');const configuration=host as Record<string,unknown>;if(configuration.OomKillDisable===true)refuse('ownership');const normalized=configuration.OomKillDisable===null||configuration.OomKillDisable===false?{...configuration,OomKillDisable:false}:configuration;
 return hash(JSON.stringify([actual.Id,actual.Name,actual.Image,actual.Config,normalized,mounts]));
}

/** Docker is an external authority. Its configured CLI output is evidence, not
 * elapsed coverage. Only the separately verified collector can count time. */
export function createMeasurementDockerOwner(input: MeasurementDockerInput, processOwnership: "isolated" | "reserved-supervisor" = "isolated") {
  if (processOwnership !== "isolated" && processOwnership !== "reserved-supervisor" || processOwnership === "reserved-supervisor" && process.platform === "win32") refuse("input");
  const isolated = process.platform !== "win32" && processOwnership === "isolated";
  const i = Object.freeze({ ...input, limits: Object.freeze({ ...input.limits }) });
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(i.ownershipId)
    || !/^sha256:[a-f0-9]{64}$/.test(i.imageId)
    || fingerprints.some(key => !/^[a-f0-9]{64}$/.test(i[key]))
    || !Number.isSafeInteger(i.port) || i.port < 1024 || i.port > 65535 || i.port === 4318
    || !Number.isSafeInteger(i.nanoCpus) || i.nanoCpus < 1_000_000_000 || i.nanoCpus > 8_000_000_000
    || !Number.isSafeInteger(i.memoryBytes) || i.memoryBytes < 536_870_912 || i.memoryBytes > 8_589_934_592
    || !Number.isSafeInteger(i.limits.operationMs) || i.limits.operationMs < 100 || i.limits.operationMs > 60_000
    || !Number.isSafeInteger(i.limits.stopGraceSeconds) || i.limits.stopGraceSeconds < 1 || i.limits.stopGraceSeconds > 30
    || !Number.isSafeInteger(i.limits.maxOutputBytes) || i.limits.maxOutputBytes < 1024 || i.limits.maxOutputBytes > 1_048_576) refuse("input");
  for (const path of [i.directory, i.envFile, i.configDirectory, ...(i.dockerConfig ? [i.dockerConfig] : [])]) {
    if (!isAbsolute(path) || path !== resolve(path) || /[\0\r\n,]/.test(path)) refuse("input");
  }
  if (i.dockerHost && !/^unix:\/\/\/[a-zA-Z0-9_./ -]+$/.test(i.dockerHost)) refuse("input");
  const name = `airline-ltm-soak-${i.ownershipId}-service`;
  const volume = `airline-ltm-soak-${i.ownershipId}-data`;
  const label = "airline-ops-lab.measurement";
  let command = i.dockerExecutable ?? "docker";
  let cliPin: Readonly<{ path: string; sha256: string; size: number; device: number; inode: number; mtimeMs: number; ctimeMs: number }> | undefined;
  const environment = { ...process.env };
  // Explicit task-local configuration never modifies the user's Docker login.
  if (i.dockerConfig) environment.DOCKER_CONFIG = i.dockerConfig;
  if (i.dockerHost) { environment.DOCKER_HOST = i.dockerHost; delete environment.DOCKER_CONTEXT; }
  let containerId: string | undefined;
  let prepared: ReturnType<typeof receipt> | undefined;
  let immutableInspectionDigest: string | undefined;
  let volumeInspectionDigest: string | undefined;

  function receipt(environmentDigest: string, inspectedDigest: string) {
    return Object.freeze({ version: 1 as const, ownershipId: i.ownershipId, containerId: containerId!, containerName: name,
      volumeName: volume, imageId: i.imageId, sourceFingerprint: i.sourceFingerprint,
      requirementFingerprint: i.requirementFingerprint, planDigest: i.planDigest,
      configurationHash: i.configurationHash, environmentDigest, inspectedDigest, immutableInspectionDigest: immutableInspectionDigest!, volumeInspectionDigest: volumeInspectionDigest!,
      logging: "none" as const, healthcheck: "disabled" as const,
      memoryBytes: i.memoryBytes, nanoCpus: i.nanoCpus, port: i.port, dockerCLI: cliPin!,
      dockerEndpoint: Object.freeze({ host: i.dockerHost ?? null, configDirectory: i.dockerConfig ?? null, contextDisabled: !!i.dockerHost }), productionCoverageMs: 0 });
  }

  async function pinCommand() {
    try {
      if (cliPin) {
        const current = await lstat(command);
        if (!current.isFile() || current.dev !== cliPin.device || current.ino !== cliPin.inode
          || current.size !== cliPin.size || current.mtimeMs !== cliPin.mtimeMs || current.ctimeMs !== cliPin.ctimeMs) refuse("command");
        return;
      }
      const candidates = isAbsolute(command) ? [command] : (environment.PATH ?? "").split(delimiter).slice(0, 128)
        .filter(path => isAbsolute(path)).map(path => join(path, command));
      let selected: string | undefined;
      for (const candidate of candidates) { try { selected = await realpath(candidate); break; } catch {} }
      if (!selected) refuse("command");
      const fd = await open(selected, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const before = await fd.stat();
        if (!before.isFile() || ![0, process.getuid?.()].includes(before.uid) || (before.mode & 0o022) !== 0
          || (before.mode & 0o111) === 0 || before.size > 67_108_864 || before.size === 0) refuse("command");
        const digest = createHash("sha256"), buffer = Buffer.alloc(65536); let offset = 0;
        while (offset <= before.size) {
          const bytes = await fd.read(buffer, 0, Math.min(buffer.length, before.size + 1 - offset), offset);
          if (!bytes.bytesRead) break; offset += bytes.bytesRead; digest.update(buffer.subarray(0, bytes.bytesRead));
        }
        const after = await fd.stat();
        if (offset !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) refuse("command");
        command = selected;
        cliPin = Object.freeze({ path: selected, sha256: digest.digest("hex"), size: before.size, device: before.dev,
          inode: before.ino, mtimeMs: before.mtimeMs, ctimeMs: before.ctimeMs });
      } finally { await fd.close(); }
    } catch (error) { if (error instanceof MeasurementDockerError) throw error; refuse("command"); }
  }

  async function execute(args: string[]) {
    await pinCommand();
    return new Promise<Buffer>((accept, reject) => {
      const child = spawn(command, args, { cwd: i.directory, env: environment, detached: isolated, stdio: ["ignore", "pipe", "pipe"] });
      const output: Buffer[] = [];
      let size = 0, outputBytes = 0, reason: MeasurementDockerError["reason"] | undefined, finished = false;
      let killTimer: ReturnType<typeof setTimeout> | undefined, drainTimer: ReturnType<typeof setTimeout> | undefined;
      const kill = (signal: NodeJS.Signals) => {
        try { if (isolated && child.pid) process.kill(-child.pid, signal); else child.kill(signal); } catch {}
      };
      const end = (error?: MeasurementDockerError) => {
        if (finished) return; finished = true; clearTimeout(deadline); clearTimeout(killTimer); clearTimeout(drainTimer);
        if (error) reject(error); else accept(Buffer.concat(output, size));
      };
      const stop = (failure: MeasurementDockerError["reason"]) => {
        if (reason) return; reason = failure; kill("SIGTERM");
        killTimer = setTimeout(() => kill("SIGKILL"), 100);
        drainTimer = setTimeout(() => { kill("SIGKILL"); child.stdout.destroy(); child.stderr.destroy(); end(new MeasurementDockerError(failure)); }, 1000);
      };
      const deadline = setTimeout(() => stop("deadline"), i.limits.operationMs);
      child.stdout.on("data", (bytes: Buffer) => {
        if (reason) return;
        outputBytes += bytes.length;
        if (outputBytes > i.limits.maxOutputBytes) { stop("output-limit"); return; }
        output.push(bytes); size += bytes.length;
      });
      child.stderr.on("data", (bytes: Buffer) => { outputBytes += bytes.length; if (outputBytes > i.limits.maxOutputBytes) stop("output-limit"); });
      child.stdout.on("error", () => stop("command"));
      child.stderr.on("error", () => stop("command"));
      child.on("error", () => { stop("command"); });
      child.on("close", (code, signal) => end(reason || code !== 0 || signal ? new MeasurementDockerError(reason ?? "command") : undefined));
    });
  }

  async function privateInputs() {
    const directory = await lstat(i.directory);
    if (!directory.isDirectory() || directory.uid !== process.getuid?.() || (directory.mode & 0o777) !== 0o700 || await realpath(i.directory) !== i.directory) refuse("private-input");
    async function file(path: string, modes: number[]) {
      const rel = relative(i.directory, path);
      if (!rel || rel.startsWith("..") || await realpath(path) !== path) refuse("private-input");
      const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const before = await fd.stat();
        if (!before.isFile() || before.nlink !== 1 || before.uid !== process.getuid?.() || !modes.includes(before.mode & 0o777) || before.size > 65536) refuse("private-input");
        const buffer = Buffer.alloc(before.size + 1); let offset = 0;
        while (offset < buffer.length) {
          const read = await fd.read(buffer, offset, buffer.length - offset, offset);
          if (!read.bytesRead) break; offset += read.bytesRead;
        }
        const bytes = buffer.subarray(0, offset); const after = await fd.stat();
        if (bytes.length !== before.size || before.size !== after.size || before.mtimeMs !== after.mtimeMs || before.ctimeMs !== after.ctimeMs) refuse("private-input");
        return bytes;
      } finally { await fd.close(); }
    }
    const env = parseEnv((await file(i.envFile, [0o600])).toString("utf8"));
    const config = await file(join(i.configDirectory, "platform.json"), [0o600, 0o644]);
    if (hash(config) !== i.configurationHash || env.OPS_RUNTIME_TELEMETRY !== "1") refuse("private-input");
    const entries = await opendir(i.configDirectory); let count = 0;
    for await (const entry of entries) if (++count > 1 || entry.name !== "platform.json" || !entry.isFile()) refuse("private-input");
    return env;
  }

  async function inspect() {
    if (!containerId) refuse("not-prepared");
    let values: any;
    try { values = JSON.parse((await execute(["inspect", containerId])).toString("utf8")); } catch (error) { if (error instanceof MeasurementDockerError) throw error; refuse("ownership"); }
    if (!Array.isArray(values) || values.length !== 1 || !values[0] || typeof values[0] !== "object" || Array.isArray(values[0])) refuse("ownership");
    return values[0];
  }

  function environmentRows(image: any, env: ReturnType<typeof parseEnv>) {
    const expected = new Map<string, string>();
    if (!Array.isArray(image?.Config?.Env)) refuse("ownership");
    for (const entry of image.Config.Env) {
      if (typeof entry !== "string" || entry.indexOf("=") < 1) refuse("ownership");
      const offset = entry.indexOf("="); expected.set(entry.slice(0, offset), entry.slice(offset + 1));
    }
    for (const [key, value] of Object.entries(env)) { if (typeof value !== "string") refuse("private-input"); expected.set(key, value); }
    return [...expected].map(([key, value]) => `${key}=${value}`).sort();
  }

  function immutableInspection(actual: any) {
    return measurementDockerImmutableDigest(actual);
  }

  async function terminal() {
    if (!prepared || !containerId) refuse("not-prepared");
    const observationStartedAt = new Date().toISOString(), observationStartMonotonicNs = process.hrtime.bigint().toString();
    const actual = await inspect();
    const observedAt = new Date().toISOString(), observationEndMonotonicNs = process.hrtime.bigint().toString();
    if (immutableInspection(actual) !== immutableInspectionDigest) refuse("ownership");
    const state = actual.State;
    if (state?.Status !== "exited" || state.Running !== false || state.Pid !== 0
      || !Number.isSafeInteger(state.ExitCode) || state.ExitCode < 0 || state.ExitCode > 255
      || typeof state.OOMKilled !== "boolean" || state.Error !== ""
      || typeof state.StartedAt !== "string" || typeof state.FinishedAt !== "string"
      || !Number.isFinite(Date.parse(state.StartedAt)) || !Number.isFinite(Date.parse(state.FinishedAt))
      || Date.parse(state.StartedAt) <= 0 || Date.parse(state.FinishedAt) < Date.parse(state.StartedAt)) refuse("terminal");
    return Object.freeze({ ...prepared, state: "exited" as const, containerExitCode: state.ExitCode as number,
      oomKilled: state.OOMKilled as boolean, startedAt: state.StartedAt as string, finishedAt: state.FinishedAt as string,
      terminalInspectionDigest: measurementDockerTerminalDigest(actual), observationStartedAt, observedAt, observationStartMonotonicNs, observationEndMonotonicNs,
      resourceNamespace: "docker-vm" as const, hostWriterAssessment: "caller-owned" as const });
  }


  return {
    /** Prequiet external executors must reuse this exact CLI/private-input pin
     * before and after each operation. This does not start a source or grant time. */
    async assertPreparedInputs(){
      if(!prepared||!containerId)refuse("not-prepared");
      await pinCommand();const env=await privateInputs();
      let images;try{images=JSON.parse((await execute(["image","inspect",i.imageId])).toString("utf8"));}catch{refuse("private-input");}
      if(!Array.isArray(images)||images.length!==1||images[0]?.Id!==i.imageId||hash(JSON.stringify(environmentRows(images[0],env)))!==prepared.environmentDigest)refuse("private-input");
      const actual=await inspect();if(immutableInspection(actual)!==immutableInspectionDigest)refuse("ownership");
      return Object.freeze({version:1,ownershipId:i.ownershipId,containerId,environmentDigest:prepared.environmentDigest,configurationHash:i.configurationHash,dockerCLI:cliPin!,productionCoverageMs:0});
    },
    async prepare() {
      try {
      if (prepared || containerId) refuse("ownership");
      const env = await privateInputs();
      const images = JSON.parse((await execute(["image", "inspect", i.imageId])).toString("utf8"));
      if (!Array.isArray(images) || images.length !== 1 || images[0]?.Id !== i.imageId
        || !same(images[0]?.Config?.Cmd, ["node", "--import", "tsx", "apps/service/src/main.ts"])
        || !same(images[0]?.Config?.Entrypoint, ["docker-entrypoint.sh"])) refuse("ownership");
      if ((await execute(["ps", "--all", "--filter", `name=^/${name}$`, "--format", "{{.ID}}"])).toString().trim()
        || (await execute(["volume", "ls", "--filter", `name=^${volume}$`, "--format", "{{.Name}}"])).toString().trim()) refuse("ownership");
      const createdVolume = (await execute(["volume", "create", "--label", `${label}=${i.ownershipId}`, volume])).toString().trim();
      if (createdVolume !== volume) refuse("ownership");
      const volumes = JSON.parse((await execute(["volume", "inspect", volume])).toString("utf8"));
      if (!Array.isArray(volumes) || volumes.length !== 1 || volumes[0]?.Name !== volume || volumes[0]?.Driver !== "local"
        || volumes[0]?.Scope !== "local" || volumes[0]?.Labels?.[label] !== i.ownershipId
        || (volumes[0]?.Options !== null && !same(volumes[0]?.Options, {}))
        || typeof volumes[0]?.Mountpoint !== "string" || !isAbsolute(volumes[0].Mountpoint)) refuse("ownership");
      volumeInspectionDigest = hash(JSON.stringify(volumes[0]));
      const id = (await execute(["create", "--name", name, "--label", `${label}=${i.ownershipId}`, "--log-driver", "none", "--no-healthcheck", "--restart", "no",
        "--cpus", String(i.nanoCpus / 1_000_000_000), "--memory", String(i.memoryBytes), "--memory-swap", String(i.memoryBytes), "--attach", "stdout", "--attach", "stderr", "--env-file", i.envFile,
        "--publish", `127.0.0.1:${i.port}:4318`, "--volume", `${volume}:/data`,
        "--mount", `type=bind,source=${i.configDirectory},target=/configuration,readonly`, i.imageId])).toString().trim();
      if (!/^[a-f0-9]{64}$/.test(id)) refuse("ownership");
      containerId = id;
      const actual = await inspect();
      const expectedRows = environmentRows(images[0], env);
      if (actual.Id !== containerId || actual.Name !== `/${name}` || actual.Image !== i.imageId || actual.Config?.Labels?.[label] !== i.ownershipId
        || actual.State?.Status !== "created" || actual.State?.Running !== false
        || !same(actual.Config?.Cmd, images[0].Config.Cmd) || !same(actual.Config?.Entrypoint, images[0].Config.Entrypoint)
        || actual.HostConfig?.LogConfig?.Type !== "none" || !same(actual.Config?.Healthcheck?.Test, ["NONE"])
        || actual.HostConfig?.RestartPolicy?.Name !== "no" || actual.HostConfig?.NanoCpus !== i.nanoCpus || actual.HostConfig?.Memory !== i.memoryBytes
        || !same(actual.HostConfig?.PortBindings?.["4318/tcp"], [{ HostIp: "127.0.0.1", HostPort: String(i.port) }])
        || !Array.isArray(actual.Config?.Env) || !same([...actual.Config.Env].sort(), expectedRows)
        || !Array.isArray(actual.Mounts) || actual.Mounts.length !== 2
        || !actual.Mounts.some((m: any) => m.Type === "volume" && m.Name === volume && m.Source === volumes[0].Mountpoint && m.Destination === "/data" && m.RW === true)
        || !actual.Mounts.some((m: any) => m.Type === "bind" && m.Source === i.configDirectory && m.Destination === "/configuration" && m.RW === false)) refuse("ownership");
      immutableInspectionDigest = immutableInspection(actual);
      prepared = receipt(hash(JSON.stringify(expectedRows)), hash(JSON.stringify(actual)));
      return prepared;
      } catch (error) {
        if (error instanceof MeasurementDockerError) throw error;
        refuse("ownership");
      }
    },
    /** The caller must first validate the old receipt against its anchored ledger.
     * This only reopens exact resource authority; it never reclaims a writer lock. */
    async recover(previous: ReturnType<typeof receipt>) {
      try {
        if (prepared || containerId || !previous || !/^[a-f0-9]{64}$/.test(previous.containerId)
          || !/^[a-f0-9]{64}$/.test(previous.immutableInspectionDigest) || !/^[a-f0-9]{64}$/.test(previous.volumeInspectionDigest)
          || !/^[a-f0-9]{64}$/.test(previous.inspectedDigest) || !/^[a-f0-9]{64}$/.test(previous.environmentDigest)) refuse("ownership");
        const env = await privateInputs(); await pinCommand();
        containerId = previous.containerId;
        immutableInspectionDigest = previous.immutableInspectionDigest;
        volumeInspectionDigest = previous.volumeInspectionDigest;
        const expected = receipt(previous.environmentDigest, previous.inspectedDigest);
        const orderedEntries = (record: object) => Object.entries(record).sort(([left], [right]) => left.localeCompare(right));
        if (!previous.dockerCLI || !same(orderedEntries(previous.dockerCLI), orderedEntries(expected.dockerCLI))
          || !previous.dockerEndpoint || !same(orderedEntries(previous.dockerEndpoint), orderedEntries(expected.dockerEndpoint))
          || !same(orderedEntries({ ...previous, dockerCLI: null, dockerEndpoint: null }), orderedEntries({ ...expected, dockerCLI: null, dockerEndpoint: null }))) refuse("ownership");
        const image = JSON.parse((await execute(["image", "inspect", i.imageId])).toString("utf8"));
        if (!Array.isArray(image) || image.length !== 1 || image[0]?.Id !== i.imageId) refuse("ownership");
        const expectedRows = environmentRows(image[0], env);
        const actual = await inspect();
        const volumes = JSON.parse((await execute(["volume", "inspect", volume])).toString("utf8"));
        if (hash(JSON.stringify(expectedRows)) !== previous.environmentDigest || immutableInspection(actual) !== immutableInspectionDigest
          || !Array.isArray(volumes) || volumes.length !== 1 || hash(JSON.stringify(volumes[0])) !== volumeInspectionDigest
          || !same([...actual.Config.Env].sort(), expectedRows)) refuse("ownership");
        prepared = receipt(previous.environmentDigest, previous.inspectedDigest);
        return prepared;
      } catch (error) {
        containerId = undefined; immutableInspectionDigest = undefined; volumeInspectionDigest = undefined;
        if (error instanceof MeasurementDockerError) throw error; refuse("ownership");
      }
    },
    async observeStats() {
      if (!prepared || !containerId) refuse("not-prepared");
      const before = await inspect();
      if (immutableInspection(before) !== immutableInspectionDigest) refuse("ownership");
      if (before.State?.Status !== "running" || before.State.Running !== true) {
        if(before.State?.Status==='exited'&&before.State.Running===false){const end=await terminal();if(end.containerExitCode!==0||end.oomKilled)refuse('terminal');throw stoppedStatsError(end);}
        throw new MeasurementDockerError('stats',{boundary:'running-state'});
      }
      const startedAt = new Date().toISOString(), startMonotonicNs = process.hrtime.bigint().toString();
      const bytes = await execute(["stats", "--no-stream", "--no-trunc", "--format", "{{json .}}", containerId]);
      const receivedAt = new Date().toISOString(), receivedMonotonicNs = process.hrtime.bigint().toString();
      let raw:string;try{raw=new TextDecoder("utf-8", { fatal: true }).decode(bytes);}catch{throw new MeasurementDockerError('stats',{boundary:'utf8'});}
      if(exactStoppedStats(raw,containerId,name)){
        const end=await terminal();if(end.containerExitCode!==0||end.oomKilled)refuse('terminal');throw stoppedStatsError(end,raw);
      }
      const facts=decodeMeasurementDockerStats(raw,containerId,name,i.memoryBytes);
      return Object.freeze({...facts,ownershipId:i.ownershipId,startedAt,receivedAt,startMonotonicNs,receivedMonotonicNs});
    },
    async stop() {
      if (!prepared || !containerId) refuse("not-prepared");
      const before = await inspect();
      if (immutableInspection(before) !== immutableInspectionDigest) refuse("ownership");
      if (before.State?.Status !== "exited") {
        if (before.State?.Status !== "running" || before.State.Running !== true) refuse("terminal");
        const stopped = (await execute(["stop", "--time", String(i.limits.stopGraceSeconds), containerId])).toString().trim();
        if (stopped !== containerId) refuse("ownership");
      }
      return terminal();
    },
    terminalReceipt: terminal,
    async finish(transport: MeasurementTransportCompletion) {
      if (!prepared || !containerId) refuse("not-prepared");
      if (transport.commandDigest !== hash(JSON.stringify([command, "start", "--attach", containerId]))
        || !Number.isSafeInteger(transport.processId) || transport.processId <= 0
        || transport.exitCode !== 0 || transport.signal !== null || transport.stdoutDrained !== true
        || transport.stderrDrained !== true || transport.transportComplete !== true
        || !/^[a-f0-9]{64}$/.test(transport.shutdownCompleteDigest)) refuse("transport");
      const end = await terminal();
      if (end.containerExitCode !== 0 || end.oomKilled) refuse("terminal");
      return Object.freeze({ ...end, transportProcessId: transport.processId, commandDigest: transport.commandDigest,
        shutdownCompleteDigest: transport.shutdownCompleteDigest, transportComplete: true as const });
    },
    attachCommand() {
      if (!prepared || !containerId) refuse("not-prepared");
      return Object.freeze({ command, args: ["start", "--attach", containerId],
        environmentOverrides: Object.freeze({ ...(i.dockerConfig ? { DOCKER_CONFIG: i.dockerConfig } : {}),
          ...(i.dockerHost ? { DOCKER_HOST: i.dockerHost, DOCKER_CONTEXT: "" } : {}) }) });
    },
  };
}

export type MeasurementDockerReceipt = Awaited<ReturnType<ReturnType<typeof createMeasurementDockerOwner>["prepare"]>>;
