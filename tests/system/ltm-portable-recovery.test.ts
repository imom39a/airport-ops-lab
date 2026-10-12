import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

function command(args: string[]) {
  return spawnSync(process.execPath, ["--import", "tsx", "scripts/verify-ltm-portable.ts", ...args], {
    encoding: "utf8", timeout: 30000, maxBuffer: 1024 * 1024,
  });
}

test("portable CLI documents the separate functional run and completed read-only verification", () => {
  const result = command(["--help"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--out <fresh-private-directory>/);
  assert.match(result.stdout, /--verify --result <completed-result.json>/);
});

test("read-only portable verification rejects failed runs and preserves their evidence", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ltm-portable-rejected-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "result.json");
  const bytes = JSON.stringify({ result: "failed", failure: { step: "stopped-restore" } });
  await writeFile(path, bytes, { mode: 0o600 });
  const result = command(["--verify", "--result", path]);
  assert.notEqual(result.status, 0);
  assert.equal(await readFile(path, "utf8"), bytes);
});

test("portable setup refuses an existing evidence directory before creating Docker resources", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ltm-portable-existing-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = join(directory, "preserved.txt"); await writeFile(marker, "preserved", { mode: 0o600 });
  const result = command(["--out", directory]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /EEXIST/);
  assert.equal(await readFile(marker, "utf8"), "preserved");
});


test("portable CLI accepts an explicit whole plan while preserving an existing output directory", async t => {
  const directory = await mkdtemp(join(tmpdir(), "ltm-portable-plan-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const marker = join(directory, "preserved.txt"); await writeFile(marker, "preserved", { mode: 0o600 });
  const result = command(["--out", directory, "--plan", "docs/agents/acceptance/ltm-airlines.json"]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /EEXIST/);
  assert.equal(await readFile(marker, "utf8"), "preserved");
});


test("read-only portable verification rejects a symbolic-link result before following its target", async t => {
  const directory = await realpath(await mkdtemp(join(tmpdir(), "ltm-portable-link-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const target = join(directory, "original.json"), link = join(directory, "result.json");
  await writeFile(target, JSON.stringify({ result: "failed" }), { mode: 0o600 });
  await symlink(target, link);
  const result = command(["--verify", "--result", link]);
  assert.notEqual(result.status, 0); assert.match(result.stderr, /symbolic link/);
  assert.equal(await readFile(target, "utf8"), JSON.stringify({ result: "failed" }));
});


test("owned packaging command timeout drains an inherited child process without leaving it alive", async () => {
  const modulePath = "../../scripts/verify-ui-platform-container.mjs";
  const { runOwnedProcess } = await import(modulePath);
  const result = await runOwnedProcess(process.execPath, ["-e", `
    const { spawn } = require("node:child_process");
    process.on("SIGTERM", () => {});
    const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { stdio: "inherit" });
    console.log(child.pid);
    setInterval(()=>{},1000);
  `], { timeout: 250, killGraceMs: 100 });
  assert.equal(result.timedOut, true);
  assert.equal(result.signal, "SIGKILL");
  const childPid = Number(result.stdout); assert.ok(Number.isInteger(childPid) && childPid > 0);
  assert.throws(() => process.kill(childPid, 0), { code: "ESRCH" });
});

test("owned packaging normal close waits for a helper whose pipes are closed", async () => {
  const modulePath="../../scripts/verify-ui-platform-container.mjs";
  const { runOwnedProcess } = await import(modulePath);
  const result=await runOwnedProcess(process.execPath,["-e",`
    const {spawn}=require('node:child_process');
    const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});
    console.log(child.pid);child.unref();
  `],{timeout:2000,killGraceMs:100});
  assert.equal(result.code,0);assert.equal(result.timedOut,false);
  const helperPid=Number(result.stdout);assert.ok(Number.isSafeInteger(helperPid)&&helperPid>0);
  assert.throws(()=>process.kill(helperPid,0),{code:"ESRCH"});
});

test("owned packaging accepts an exited group permission response only after real close and empty group evidence", () => {
  // Explicit OS-fault fixture: actual child/EOF/group disappearance remain real.
  const moduleUrl=new URL("../../scripts/verify-ui-platform-container.mjs",import.meta.url).href;
  const fixture=spawnSync(process.execPath,["--import","tsx","--input-type=module","-e",`
    import {spawnSync} from 'node:child_process';
    const actualKill=process.kill.bind(process);let injected=false;
    process.kill=(pid,signal)=>{
      if(pid<0&&signal==='SIGKILL'){
        const evidence=spawnSync('/bin/ps',['-o','pid=,ppid=,pgid=','-g',String(-pid)],{encoding:'utf8',timeout:1000,maxBuffer:65536});
        if(evidence.status===1&&evidence.stdout.trim()===''){
          injected=true;throw Object.assign(Error('Controlled exited-group permission response'),{code:'EPERM'});
        }
      }
      return actualKill(pid,signal);
    };
    const {runOwnedProcess}=await import(${JSON.stringify(moduleUrl)});
    const result=await runOwnedProcess(process.execPath,['-e','console.log("closed")'],{timeout:2000});
    if(!injected||result.code!==0||result.stdout!=='closed')process.exitCode=1;
  `],{encoding:"utf8",timeout:5000,maxBuffer:65536});
  assert.equal(fixture.status,0,"The real exited process must settle without an uncaught cleanup error.");
});

test("owned packaging refuses a denied signal while a closed-pipe helper remains live", () => {
  const moduleUrl=new URL("../../scripts/verify-ui-platform-container.mjs",import.meta.url).href;
  const fixture=spawnSync(process.execPath,["--import","tsx","--input-type=module","-e",`
    import {spawnSync} from 'node:child_process';
    import {setTimeout as delay} from 'node:timers/promises';
    const actualKill=process.kill.bind(process);let group,rejected=false;
    process.kill=(pid,signal)=>{
      if(pid<0&&signal==='SIGKILL'){
        group=-pid;throw Object.assign(Error('Controlled live-group permission response'),{code:'EPERM'});
      }
      return actualKill(pid,signal);
    };
    const {runOwnedProcess}=await import(${JSON.stringify(moduleUrl)});
    try{await runOwnedProcess(process.execPath,['-e',
      "const {spawn}=require('node:child_process');const c=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});c.unref()"
    ],{timeout:2000,killGraceMs:10});}catch{rejected=true;}
    finally{
      if(!group)process.exitCode=1;
      else{
        const before=spawnSync('/bin/ps',['-o','pid=,ppid=,pgid=','-g',String(group)],{encoding:'utf8',timeout:1000,maxBuffer:65536});
        if(!rejected||before.status!==0||!before.stdout.trim())process.exitCode=1;
        actualKill(-group,'SIGKILL');
        const deadline=performance.now()+1000;
        while(performance.now()<deadline){const after=spawnSync('/bin/ps',['-o','pid=,ppid=,pgid=','-g',String(group)],{encoding:'utf8',timeout:1000,maxBuffer:65536});if(after.status===1&&!after.stdout.trim())break;await delay(10);}
        const final=spawnSync('/bin/ps',['-o','pid=,ppid=,pgid=','-g',String(group)],{encoding:'utf8',timeout:1000,maxBuffer:65536});
        if(final.status!==1||final.stdout.trim())process.exitCode=1;
      }
    }
  `],{encoding:"utf8",timeout:7000,maxBuffer:65536});
  assert.equal(fixture.status,0,"A live denied group must reject and the fixture must independently drain its exact group.");
});

test("owned packaging output cap waits for terminal group drain", async () => {
  const modulePath="../../scripts/verify-ui-platform-container.mjs";
  const {runOwnedProcess}=await import(modulePath);
  const result=await runOwnedProcess(process.execPath,["-e","process.stdout.write('x'.repeat(4096));setInterval(()=>{},1000)"],{maxOutputBytes:128,timeout:2000,killGraceMs:50});
  assert.equal(result.code,-1);assert.equal(result.outputExceeded,true);assert.equal(result.timedOut,false);
});
