/** Strict passive Darwin witness. A fixture interval never establishes production provenance. */
export interface DarwinHostObservation {
  version: 1; kind: 'darwin-host'; bootRef: string;
  continuousBeforeNs: string; awakeNs: string; realtimeNs: string; continuousAfterNs: string;
}
const fail = (): never => { throw new Error('HOST_WITNESS_UNAVAILABLE'); };
export function decodeDarwinHost(bytes: Uint8Array): DarwinHostObservation {
  if (bytes.byteLength > 512 || bytes.byteLength < 1) return fail();
  const text = Buffer.from(bytes).toString('utf8');
  if (!text.endsWith('\n') || text.slice(0,-1).includes('\n') || !Buffer.from(text).equals(Buffer.from(bytes))) return fail();
  let value: unknown;
  try { value = JSON.parse(text); } catch { return fail(); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const row = value as Record<string,unknown>;
  const keys = ['version','kind','bootRef','continuousBeforeNs','awakeNs','realtimeNs','continuousAfterNs'];
  if (Object.keys(row).length !== keys.length || keys.some(k=>!Object.hasOwn(row,k)) || row.version !== 1 || row.kind !== 'darwin-host' || typeof row.bootRef !== 'string' || !/^sha256:[a-f0-9]{64}$/.test(row.bootRef)) return fail();
  for (const key of keys.slice(3)) if (typeof row[key] !== 'string' || !/^(0|[1-9][0-9]{0,19})$/.test(row[key] as string) || BigInt(row[key] as string)>18446744073709551615n) return fail();
  if (JSON.stringify(Object.fromEntries(keys.map(key=>[key,row[key]])))+'\n' !== text) return fail();
  const result = row as unknown as DarwinHostObservation;
  const before=BigInt(result.continuousBeforeNs), after=BigInt(result.continuousAfterNs);
  if (after<before || after-before>10000000n || BigInt(result.awakeNs)>after) return fail();
  return result;
}
export function awakeInterval(previous: DarwinHostObservation,current: DarwinHostObservation,maxGapMs:number): number {
  if (!Number.isSafeInteger(maxGapMs) || maxGapMs<1 || maxGapMs>5000 || current.bootRef!==previous.bootRef) return fail();
  const continuous=BigInt(current.continuousBeforeNs)-BigInt(previous.continuousBeforeNs);
  const awake=BigInt(current.awakeNs)-BigInt(previous.awakeNs);
  const wall=BigInt(current.realtimeNs)-BigInt(previous.realtimeNs);
  const skew=(BigInt(previous.continuousAfterNs)-BigInt(previous.continuousBeforeNs))+(BigInt(current.continuousAfterNs)-BigInt(current.continuousBeforeNs))+1000000n;
  if (continuous<=0n || awake<=0n || continuous>BigInt(maxGapMs)*1000000n || continuous-awake>skew || awake-continuous>skew || wall-continuous>500000000n || continuous-wall>500000000n) return fail();
  return Number(awake/1000000n);
}
