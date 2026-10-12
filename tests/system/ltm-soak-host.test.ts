import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeDarwinHost, awakeInterval } from '../../scripts/lib/ltm-soak-host.js';
const observation = (continuous: bigint, awake: bigint) => decodeDarwinHost(Buffer.from(JSON.stringify({version:1,kind:'darwin-host',bootRef:`sha256:${'a'.repeat(64)}`,continuousBeforeNs:String(continuous),awakeNs:String(awake),realtimeNs:String(continuous+1000000000000000n),continuousAfterNs:String(continuous+1000n)})+'\n'));
test('passive awake interval accepts actual paired progression; fixtures earn zero coverage', () => {
 assert.equal(awakeInterval(observation(10000000000n,9000000000n),observation(12000000000n,11000000000n),3000),2000);
});
test('suspend difference, boot changes, malformed raw bytes and bracket skew refuse coverage', () => {
 assert.throws(()=>awakeInterval(observation(10000000000n,9000000000n),observation(14000000000n,11000000000n),5000));
 assert.throws(()=>decodeDarwinHost(Buffer.from('secret\n')));
 const changed=observation(12000000000n,11000000000n); changed.bootRef=`sha256:${'b'.repeat(64)}`;
 assert.throws(()=>awakeInterval(observation(10000000000n,9000000000n),changed,3000));
 const skewed={...observation(10000000000n,9000000000n),continuousAfterNs:'10100000000'};
 assert.throws(()=>decodeDarwinHost(Buffer.from(JSON.stringify(skewed)+'\n')));
 assert.throws(()=>awakeInterval(observation(10000000000n,9000000000n),observation(12000000000n,11000000000n),1000));
});
test('owned actual Darwin helper compiles privately and samples strict output with immutable pins', async () => {
 if (process.platform !== 'darwin') return;
 const { mkdtempSync, realpathSync, chmodSync, statSync, appendFileSync } = await import('node:fs');
 const { tmpdir } = await import('node:os');
 const { join } = await import('node:path');
 const { prepareDarwinHostProbe, sampleDarwinHostProbe } = await import('../../scripts/lib/ltm-soak-host-owner.js');
 const directory=realpathSync(mkdtempSync(join(tmpdir(),'ltm-passive-host-'))); chmodSync(directory,0o700);
 const pins=await prepareDarwinHostProbe(directory);
 const actual=sampleDarwinHostProbe(pins);
 assert.equal(actual.observation.kind,'darwin-host');
 assert.equal(statSync(pins.binaryPath).mode&0o777,0o700);
 assert.match(pins.binarySha256,/^[a-f0-9]{64}$/);
 assert.equal(actual.rawSha256.length,64);
 assert.equal(actual.productionCoverageMs,0);
 await assert.rejects(prepareDarwinHostProbe(directory));
 appendFileSync(pins.binaryPath,Buffer.from([0]));
 assert.throws(()=>sampleDarwinHostProbe(pins),/HOST_PROBE_UNAVAILABLE/);
});
