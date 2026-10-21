import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,realpathSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const ownerPath='../../scripts/verify-ui-platform-container.mjs',journalPath='../../scripts/lib/ltm-qualified-native-journal.mjs';
// Source-backed native spellings, emitted by an actual bounded Node child.
// This checks the real adapter/observer, not a Docker daemon or qualification.
for(const kind of ['image','container','volume'])test(`actual capture retains exact ${kind} absence LF and native status`,async()=>{
 const {qualifiedNativeCapture,runOwnedProcess}=await import(ownerPath),{createQualifiedNativeJournal,readQualifiedNativeJournal}=await import(journalPath);
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-absence-'))),id='cf00502f-3560-4a27-99fa-5169cf633345',prefix='owned';
 try{const target=kind==='image'?'owned:current':'owned-'+kind,argv=kind==='container'?['inspect',target]:[kind,'inspect',...(kind==='image'?['--format','{{.Id}}']:[]),target];
 const capture=qualifiedNativeCapture(argv,{}, {id,prefix,imageId:'sha256:'+'a'.repeat(64),qualifiedContainers:new Map(),qualifiedVolumes:new Set(),configurationPath:null});assert.ok(capture);
 const stderr=kind==='volume'?`Error response from daemon: get ${target}: no such volume\n`:`Error: No such object: ${target}\n`;
 const args=['-e',`process.stdout.write("\\n");process.stderr.write(${JSON.stringify(stderr)});process.exitCode=1;`],context={sourceFingerprint:'a'.repeat(64),requirementFingerprint:'a'.repeat(64),planDigest:'a'.repeat(64)},profile={};
 const journal=createQualifiedNativeJournal({directory:join(directory,'journal'),producerId:id,context,profile}),observation=journal.begin({executable:process.execPath,argv:args,stage:'mechanism-only',output:capture.output});
 const result=await runOwnedProcess(process.execPath,args,{timeout:2000},'reserved-supervisor',observation);observation.complete();assert.equal(result.code,1);const reference=journal.close({imageId:'sha256:'+'a'.repeat(64)});
 assert.equal(journal.failed,false);const rows=readQualifiedNativeJournal(reference,{producerId:id,context,profile,imageId:'sha256:'+'a'.repeat(64)});assert.deepEqual(rows.commands[0].output.stdout,Buffer.from('\n'));assert.deepEqual(rows.commands[0].output.stderr,Buffer.from(stderr));assert.equal(rows.commands[0].native.exitCode,1);
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('absence admission couples exact bytes to owned target and real nonzero status',async()=>{
 const {admitNativeInspectAbsence}=await import(journalPath),spec={resource:'volume',target:'owned-volume'},native={exitCode:1,closeCode:1,exitSignal:null,closeSignal:null};
 const stdout=Buffer.from('\n'),stderr=Buffer.from('Error response from daemon: get owned-volume: no such volume\n');
 assert.equal(admitNativeInspectAbsence(stdout,stderr,spec,native),true);
 for(const [out,err,state] of [
  [Buffer.from(' \n'),stderr,native],[Buffer.from('\n\n'),stderr,native],
  [stdout,Buffer.from('Error response from daemon: get unrelated: no such volume\n'),native],
  [stdout,Buffer.concat([stderr,Buffer.from('unrelated tail\n')]),native],
  [stdout,stderr,{...native,exitCode:0,closeCode:0}],[stdout,stderr,{...native,exitCode:125,closeCode:125}],
  [stdout,stderr,{...native,exitSignal:'SIGTERM'}],
 ] as const)assert.equal(admitNativeInspectAbsence(out,err,spec,state),false);
});

// Golden native Docker24.0.2 format/output from actual readonly C seq3. Native0,
// eachEOF, public fullprojection admission true. This is replay, not a new Docker run.
const capturedSafeContainerFormat = "[{\"Id\":{{json .Id}},\"Name\":{{json .Name}},\"Image\":{{json .Image}},\"Config\":{\"User\":{{json .Config.User}},\"WorkingDir\":{{json .Config.WorkingDir}},\"Labels\":{\"airline-ops-lab.qualification\":{{json (index .Config.Labels \"airline-ops-lab.qualification\")}}}},\"State\":{\"Status\":{{json .State.Status}},\"Running\":{{json .State.Running}},\"Paused\":{{json .State.Paused}},\"Restarting\":{{json .State.Restarting}},\"Dead\":{{json .State.Dead}},\"Pid\":{{json .State.Pid}},\"ExitCode\":{{json .State.ExitCode}},\"OOMKilled\":{{json .State.OOMKilled}},\"StartedAt\":{{json .State.StartedAt}},\"FinishedAt\":{{json .State.FinishedAt}}},\"HostConfig\":{\"Memory\":{{json .HostConfig.Memory}},\"MemorySwap\":{{json .HostConfig.MemorySwap}},\"NanoCpus\":{{json .HostConfig.NanoCpus}},\"ReadonlyRootfs\":{{json .HostConfig.ReadonlyRootfs}},\"AutoRemove\":{{json .HostConfig.AutoRemove}},\"NetworkMode\":{{json .HostConfig.NetworkMode}},\"SecurityOpt\":{{json .HostConfig.SecurityOpt}}},\"Mounts\":[{{range $i,$m := .Mounts}}{{if $i}},{{end}}{\"Source\":{{json $m.Source}},\"Destination\":{{json $m.Destination}},\"Type\":{{json $m.Type}},\"Name\":{{json (or (index $m \"Name\") \"\")}},\"Driver\":{{json (or (index $m \"Driver\") \"\")}},\"Mode\":{{json $m.Mode}},\"RW\":{{json $m.RW}},\"Propagation\":{{json $m.Propagation}}}{{end}}],\"NetworkSettings\":{\"Ports\":{{json .NetworkSettings.Ports}}}}]";
const capturedContainerProjection = "[{\"Id\":\"a7c112ddb46eb588e0ca4364aed0d38d2a27ff55bb5f687614544359b220c18e\",\"Name\":\"/airline-ui-platform-bbe4416b-f66e-4562-a481-c051f149a463-service\",\"Image\":\"sha256:43361665db4066ce4f7df9b127410b685c5042000a7c767b04a4b282e51a08cb\",\"Config\":{\"User\":\"node\",\"WorkingDir\":\"/app\",\"Labels\":{\"airline-ops-lab.qualification\":\"bbe4416b-f66e-4562-a481-c051f149a463\"}},\"State\":{\"Status\":\"running\",\"Running\":true,\"Paused\":false,\"Restarting\":false,\"Dead\":false,\"Pid\":90572,\"ExitCode\":0,\"OOMKilled\":false,\"StartedAt\":\"2026-10-18T06:21:23.864065763Z\",\"FinishedAt\":\"0001-01-01T00:00:00Z\"},\"HostConfig\":{\"Memory\":2147483648,\"MemorySwap\":4294967296,\"NanoCpus\":2000000000,\"ReadonlyRootfs\":false,\"AutoRemove\":false,\"NetworkMode\":\"bridge\",\"SecurityOpt\":null},\"Mounts\":[{\"Source\":\"/var/lib/docker/volumes/airline-ui-platform-bbe4416b-f66e-4562-a481-c051f149a463-data/_data\",\"Destination\":\"/data\",\"Type\":\"volume\",\"Name\":\"airline-ui-platform-bbe4416b-f66e-4562-a481-c051f149a463-data\",\"Driver\":\"local\",\"Mode\":\"z\",\"RW\":true,\"Propagation\":\"\"},{\"Source\":\"/var/folders/gt/qcjtsn_937df98x1cb6_jmwh0000gn/T/airline-ui-platform-bbe4416b-f66e-4562-a481-c051f149a463-Z1rKiT/configuration\",\"Destination\":\"/configuration\",\"Type\":\"bind\",\"Name\":\"\",\"Driver\":\"\",\"Mode\":\"\",\"RW\":false,\"Propagation\":\"rprivate\"}],\"NetworkSettings\":{\"Ports\":{\"4318/tcp\":[{\"HostIp\":\"127.0.0.1\",\"HostPort\":\"64248\"}]}}}]\n";
test('source-selected container projection keeps the actual native safe optional mount fields',async()=>{
 const {qualifiedNativeCapture}=await import(ownerPath),{admitQualifiedNativeOutput}=await import(journalPath);
 const target="a7c112ddb46eb588e0ca4364aed0d38d2a27ff55bb5f687614544359b220c18e",prefix="airline-ui-platform-bbe4416b-f66e-4562-a481-c051f149a463";
 const capture=qualifiedNativeCapture(['inspect',target],{}, {id:"bbe4416b-f66e-4562-a481-c051f149a463",prefix,imageId:"sha256:43361665db4066ce4f7df9b127410b685c5042000a7c767b04a4b282e51a08cb",qualifiedContainers:new Map([[prefix+'-service',{cid:target}]]),qualifiedVolumes:new Set(["airline-ui-platform-bbe4416b-f66e-4562-a481-c051f149a463-data"]),configurationPath:"/var/folders/gt/qcjtsn_937df98x1cb6_jmwh0000gn/T/airline-ui-platform-bbe4416b-f66e-4562-a481-c051f149a463-Z1rKiT/configuration/platform.json"});
 assert.ok(capture);assert.deepEqual(capture.argv,['inspect','--format',capturedSafeContainerFormat,target]);
 assert.equal(admitQualifiedNativeOutput(Buffer.from(capturedContainerProjection),capture.output.success),true);
 assert.equal(admitQualifiedNativeOutput(Buffer.from('template parsing error: map has no entry for key "Name"\n'),{kind:'empty'}),false);
});
