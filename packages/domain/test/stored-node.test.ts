import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { commandEnvelopeSchema, type Fixture, type OperationalState } from '@airline/contracts';
import { createInitialState, prepareStoredTransition as linear, assertInvariants, type TransitionContext } from '../src/index.js';
import { storedGraphInspection } from '../src/stored-inspection-node.js';
import { generateAdultLeg, admitGeneratedLeg, LTM_TIMETABLE_V1 } from '../src/index.js';
import { prepareStoredTransition as stored } from '@airline/domain/stored-node';
const fixture: Fixture = JSON.parse(readFileSync(new URL('../../../docs/specifications/fixtures/domestic-departure-v1.json', import.meta.url), 'utf8'));
function setup() {
  const state = createInitialState(fixture, { runId: 'guarded-original', preset: 'normal' });
  state.workstations.push({ id: 'lobby', mode: 'lobby', station: 'JFK', deviceIds: ['lobby-pass-1', 'lobby-tag-1'] });
  for (const device of state.devices) if (device.type !== 'reader') device.workstationId = 'lobby';
  return state;
}
function context(state: OperationalState): TransitionContext { return { runId: state.runId, actorId: 'employee', role: 'facilitator', actorKind: 'employee', workstationId: 'lobby', simulationTime: '2026-10-04T17:15:00Z', wallTime: '2026-10-04T16:00:00Z' }; }
function command(state: OperationalState) { return commandEnvelopeSchema.parse({ command: 'failNextOutput', operationId: '00000000-0000-4000-8000-000000000017', workstationId: 'lobby', expected: {}, payload: { deviceId: state.devices.find(d => d.type !== 'reader')!.id } }); }
function result(run: () => unknown) {
  try { return { value: run() }; } catch (error) { if (!(error instanceof Error)) throw error; return { error: { name: error.name, message: error.message } }; }
}
function compare(state: OperationalState) {
  const raw = JSON.stringify(state), input = command(setup()), ctx = context(setup());
  assert.deepEqual(result(() => stored(raw).evaluate(input, ctx)), result(() => linear(raw).evaluate(input, ctx)));
}

test('Node stored command retains full ordered errors for malformed graphs and simultaneous faults', () => {
  const mutations: ((s: OperationalState) => void)[] = [
    s => { s.seed = -1; s.passengerLegs.push({ ...s.passengerLegs[0]! }); },
    s => { s.layouts[0]!.capacity++; s.seats[0]!.label = 'missing'; },
    s => { s.seats[0]!.label = 'missing'; s.passengerLegs[0]!.couponId = 'missing'; },
    s => { s.passengerLegs.push({ ...s.passengerLegs[0]! }); },
    s => { s.seats.push({ ...s.seats[0]! }); },
    s => { s.passengerLegs[0]!.seat = 'missing'; },
    s => { s.seats[0]!.passengerLegId = 'missing'; },
    s => { Reflect.deleteProperty(s, 'seats'); },
    s => { Reflect.deleteProperty(s, 'layouts'); },
    s => { Reflect.deleteProperty(s.passengerLegs[0]!, 'flightLegId'); },
    s => { Object.defineProperty(s.passengerLegs[0]!, 'seat', { value: {}, enumerable: true }); },
    s => { Object.defineProperty(s.seats[0]!, 'label', { value: 17, enumerable: true }); },
    s => { Object.defineProperty(s.flights[0]!, 'id', { value: null, enumerable: true }); },
    s => { Object.defineProperty(s, 'seats', { value: 'not an array', enumerable: true }); },
    s => { Reflect.deleteProperty(s.seats, '0'); },
  ];
  compare(setup());
  for (const mutate of mutations) { const state = setup(); mutate(state); compare(state); }
  for (const raw of ['null', '3', '"plain"', '{}', '{"seed":1,"layouts":null}']) {
    assert.deepEqual(result(() => stored(raw).evaluate(command(setup()), context(setup()))), result(() => linear(raw).evaluate(command(setup()), context(setup()))));
  }
});

test('post-bootstrap Array species getter falls back without extra invocations', () => {
  const state = setup(), raw = JSON.stringify(state), input = command(state), ctx = context(state);
  const original = Object.getOwnPropertyDescriptor(Array, Symbol.species)!;
  let count = 0;
  Object.defineProperty(Array, Symbol.species, { configurable: true, get() { count++; return Array; } });
  try {
    const expected = linear(raw).evaluate(input, ctx), baseline = count; count = 0;
    const actual = stored(raw).evaluate(input, ctx), observed = count;
    Object.defineProperty(Array, Symbol.species, original);
    assert.deepEqual(actual, expected); assert.equal(observed, baseline); assert.ok(baseline > 0);
  } finally { Object.defineProperty(Array, Symbol.species, original); }
});

test('stored inherited getters, proxies and unknown serializers retain exact linear observations', () => {
  for (const kind of ['getter', 'proxy', 'toJSON', 'coercion'] as const) {
    const state = setup(); Object.defineProperty(state.versions, 'residentPolicy', { value: {}, enumerable: true });
    const raw = JSON.stringify(state), input = command(state), ctx = context(state);
    function run(factory: typeof linear) {
      const prepared = factory(raw), policy = prepared.residentPolicy(), trace: string[] = [];
      if (typeof policy !== 'object' || policy === null) throw new Error('fixture policy missing');
      if (kind === 'getter') Object.defineProperty(policy, 'unknown', { enumerable: true, get() { trace.push('getter'); return 7; } });
      if (kind === 'proxy') Object.assign(policy, { unknown: new Proxy({}, { get(target, key, receiver) { trace.push(`get:${String(key)}`); return Reflect.get(target, key, receiver); }, ownKeys(target) { trace.push('keys'); return Reflect.ownKeys(target); } }) });
      if (kind === 'toJSON') Object.assign(policy, { toJSON() { trace.push('toJSON'); return { ordinary: true }; } });
      if (kind === 'coercion') Object.assign(policy, { unknown: { toString() { trace.push('coercion'); return 'ordinary'; } } });
      const outcome = JSON.stringify(result(() => prepared.evaluate(input, ctx)));
      return { outcome, trace: [...trace] };
    }
    assert.deepEqual(run(stored), run(linear));
  }
});

test('public invariant getter and first-error behavior remains linear', () => {
  const state = setup(), trace: string[] = [];
  state.seed = -1;
  Object.defineProperty(state, 'passengerLegs', { get() { trace.push('passengers'); throw new Error('later'); } });
  assert.throws(() => assertInvariants(state), /^Error: Invalid fixture seed$/); assert.deepEqual(trace, []);
});

test('Node stored accepted and rejected results keep mutable entity and attempted-context aliases', () => {
  const state = setup(), raw = JSON.stringify(state), ctx = context(state), input = command(state);
  const actual = stored(raw).evaluate(input, ctx), expected = linear(raw).evaluate(input, ctx);
  assert.deepEqual(actual, expected);
  const update = actual.changes.updates.find(u => u.collection === 'devices')!;
  assert.equal(update.entity, actual.state.devices.find(d => d.id === update.entity.id));
  assert.equal(Object.isFrozen(update.entity), false);
  const observer = stored(raw).evaluate(input, { ...ctx, role: 'observer' });
  assert.deepEqual(observer, linear(raw).evaluate(input, { ...ctx, role: 'observer' }));
});

test('post-bootstrap native and global changes preserve the linear call trace', () => {
  const state = setup(), raw = JSON.stringify(state), input = command(state), ctx = context(state);
  const iteratorPrototype = Object.getPrototypeOf([][Symbol.iterator]());
  const targets: [object, PropertyKey][] = [[JSON, 'stringify'], [Number, 'isSafeInteger'], [Math, 'min'],
    [Array.prototype, 'map'], [Array.prototype, 'filter'], [Array.prototype, 'find'], [Array.prototype, 'some'], [Array.prototype, 'includes'],
    [Map.prototype, 'get'], [Map.prototype, 'set'], [Map.prototype, 'has'], [Set.prototype, 'add'], [Set.prototype, 'has'],
    [RegExp.prototype, 'exec'], [String.prototype, 'toUpperCase'], [String.prototype, 'startsWith'], [iteratorPrototype, 'next']];
  for (const [target, key] of targets) {
    const original = Object.getOwnPropertyDescriptor(target, key)!;
    let count = 0;
    const replacement = function(this: unknown, ...args: unknown[]) { count++; return Reflect.apply(original.value, this, args); };
    Object.defineProperty(target, key, { ...original, value: replacement });
    let expected, actual, before = 0, after = 0;
    try {
      expected = result(() => linear(raw).evaluate(input, ctx)); before = count; count = 0;
      actual = result(() => stored(raw).evaluate(input, ctx)); after = count;
    } finally { Object.defineProperty(target, key, original); }
    assert.deepEqual(actual, expected, String(key)); assert.equal(after, before, String(key));
  }
});

test('inherited missing-field and tuple serializer getters are not observed by the guard', () => {
  const state = setup(), raw = JSON.stringify(state), input = command(state), ctx = context(state);
  for (const key of ['toJSON', 'operatingCarrier']) {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, key);
    let count = 0;
    Object.defineProperty(Object.prototype, key, { configurable: true, get() { count++; return key === 'operatingCarrier' ? 'LAB' : undefined; } });
    let expected, actual, before = 0, after = 0;
    try { expected = result(() => linear(raw).evaluate(input, ctx)); before = count; count = 0; actual = result(() => stored(raw).evaluate(input, ctx)); after = count; }
    finally { if (previous) Object.defineProperty(Object.prototype, key, previous); else Reflect.deleteProperty(Object.prototype, key); }
    assert.deepEqual(actual, expected); assert.equal(after, before);
  }
});

test('Node full-validator differential covers every relationship family without changing first errors', () => {
  const mutations: ((s: OperationalState) => void)[] = [
    s => { s.stations.push({ ...s.stations[0]! }); },
    s => { s.layouts[0]!.seats.push({ ...s.layouts[0]!.seats[0]! }); },
    s => { s.flights[0]!.operatingCarrier = 'bad!'; },
    s => { s.flights[0]!.departureStation = 'missing'; },
    s => { s.seats.pop(); },
    s => { s.reservations[0]!.passengerIds.push('missing'); },
    s => { s.passengers[0]!.reservationId = 'missing'; },
    s => { s.segments[0]!.passengerId = 'missing'; },
    s => { s.coupons[0]!.segmentId = 'missing'; },
    s => { s.passengerLegs[0]!.segmentId = 'missing'; },
    s => { s.passengerLegs[0]!.boardingDocumentId = 'missing'; },
    s => { const p = s.passengerLegs.find(p => p.accepted)!; p.seat = 'missing'; },
    s => { s.boardingDocuments[0]!.passengerLegId = 'missing'; },
    s => { s.boardingDocuments[0]!.token = 'missing'; },
    s => { const p = s.passengerLegs.find(p => !p.accepted)!; p.boarded = true; },
    s => { s.passengerLegs[0]!.couponId = 'missing'; },
    s => { s.bags[0]!.passengerLegId = 'missing'; },
    s => { const b = s.bags[0]!; const p = s.passengerLegs.find(p => p.id === b.passengerLegId)!; b.accepted = true; b.loaded = true; p.boarded = false; },
    s => { s.workstations[0]!.station = 'missing'; },
    s => { s.workstations[0]!.deviceIds.push('missing'); },
    s => { s.devices.find(d => d.type === 'reader')!.flightLegId = 'missing'; },
    s => { s.devices.find(d => d.type === 'reader')!.workstationId = 'missing'; },
    s => { const d = s.boardingDocuments[0]!, device = s.devices.find(d => d.type === 'passPrinter')!; s.printJobs.push({ id: 'bad-print', documentId: d.id, documentKind: 'pass', documentRevision: d.revision + 1, deviceId: device.id, workstationId: 'lobby', revision: 1, state: 'pending', requestedAt: '2026-10-04T17:15:00Z', failurePlanned: false }); },
    s => { const f = s.flights[0]!; s.readiness.push({ id: 'bad-readiness', flightLegId: f.id, workstationId: 'lobby', revision: 1, gate: f.gate, aircraftId: f.aircraftId, readerId: 'missing', readerBindingRevision: 1, gatePrepared: true, aircraftAcknowledged: true, readerAcknowledged: true }); },
    s => { if (s.reservations.length > 1) s.reservations[1]!.locator = s.reservations[0]!.locator.toLowerCase(); },
    s => { if (s.bags.length > 1) s.bags[1]!.licensePlate = s.bags[0]!.licensePlate; },
  ];
  for (const mutate of mutations) { const state = setup(); mutate(state); compare(state); }
});


test('isolated pinned Node import preserves post-bootstrap accessor fallback without authenticating pre-import hooks', () => {
  const root = new URL('../src/index.ts', import.meta.url).href;
  const node = new URL('../src/stored-node.ts', import.meta.url).href;
  const fixtureUrl = new URL('../../../docs/specifications/fixtures/domestic-departure-v1.json', import.meta.url).href;
  const script = `
    import {readFileSync} from 'node:fs';
    import {createHash} from 'node:crypto';
    const {createInitialState,prepareStoredTransition:linear}=await import(${JSON.stringify(root)});
    const {prepareStoredTransition:stored}=await import(${JSON.stringify(node)});
    const fixture=JSON.parse(readFileSync(new URL(${JSON.stringify(fixtureUrl)}),'utf8'));
    const state=createInitialState(fixture,{runId:'isolated-bootstrap',preset:'normal'});
    state.workstations.push({id:'lobby',mode:'lobby',station:'JFK',deviceIds:['lobby-pass-1','lobby-tag-1']});
    for(const device of state.devices)if(device.type!=='reader')device.workstationId='lobby';
    const raw=JSON.stringify(state), input={command:'failNextOutput',operationId:'00000000-0000-4000-8000-000000000018',workstationId:'lobby',expected:{},payload:{deviceId:state.devices.find(d=>d.type!=='reader').id}};
    const ctx={runId:state.runId,actorId:'employee',role:'facilitator',actorKind:'employee',workstationId:'lobby',simulationTime:'2026-10-04T17:15:00Z',wallTime:'2026-10-04T16:00:00Z'};
    const original=Object.getOwnPropertyDescriptor(JSON,'stringify');let reads=0;
    Object.defineProperty(JSON,'stringify',{configurable:true,get(){reads++;return original.value;}});
    let actual,count;
    try{actual=(process.argv[1]==='stored'?stored:linear)(raw).evaluate(input,ctx);count=reads;}
    finally{Object.defineProperty(JSON,'stringify',original);}
    process.stdout.write(JSON.stringify({digest:createHash('sha256').update(JSON.stringify(actual)).digest('hex'),count,status:actual.outcome.status}));
  `;
  const run = (mode: string) => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', script, mode], { timeout: 10000, maxBuffer: 65536, encoding: 'utf8' }));
  // Separate cold children prevent one parser's lazy initialization from biasing the other trace.
  const expected = run('linear'), actual = run('stored');
  assert.deepEqual(actual, expected); assert.equal(actual.status, 'committed'); assert.ok(actual.count > 0);
});

test('isolated replaced realm-global proxy receives no extra inspection traps', () => {
  const root = new URL('../src/index.ts', import.meta.url).href, node = new URL('../src/stored-node.ts', import.meta.url).href;
  const fixtureUrl = new URL('../../../docs/specifications/fixtures/domestic-departure-v1.json', import.meta.url).href;
  const script = `
    import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
    const {createInitialState,prepareStoredTransition:linear}=await import(${JSON.stringify(root)});
    const {prepareStoredTransition:stored}=await import(${JSON.stringify(node)});
    const state=createInitialState(JSON.parse(readFileSync(new URL(${JSON.stringify(fixtureUrl)}),'utf8')),{runId:'realm-original',preset:'normal'});
    state.workstations.push({id:'lobby',mode:'lobby',station:'JFK',deviceIds:['lobby-pass-1','lobby-tag-1']});for(const d of state.devices)if(d.type!=='reader')d.workstationId='lobby';
    const raw=JSON.stringify(state),input={command:'failNextOutput',operationId:'00000000-0000-4000-8000-000000000019',workstationId:'lobby',expected:{},payload:{deviceId:state.devices.find(d=>d.type!=='reader').id}},ctx={runId:state.runId,actorId:'employee',role:'facilitator',actorKind:'employee',workstationId:'lobby',simulationTime:'2026-10-04T17:15:00Z',wallTime:'2026-10-04T16:00:00Z'};
    const realm=globalThis,prior=Object.getOwnPropertyDescriptor(realm,'globalThis'),traps=[];
    const replacement=new Proxy(realm,{getOwnPropertyDescriptor(target,key){traps.push(String(key));return Reflect.getOwnPropertyDescriptor(target,key);}});
    Object.defineProperty(realm,'globalThis',{...prior,value:replacement});let actual;
    try{actual=(process.argv[1]==='stored'?stored:linear)(raw).evaluate(input,ctx);}finally{Object.defineProperty(realm,'globalThis',prior);}
    process.stdout.write(JSON.stringify({digest:createHash('sha256').update(JSON.stringify(actual)).digest('hex'),status:actual.outcome.status,traps}));
  `;
  const run = (mode: string) => JSON.parse(execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', script, mode], { timeout: 10000, maxBuffer: 65536, encoding: 'utf8' }));
  const expected = run('linear'), actual = run('stored');
  assert.deepEqual(expected.traps, []); assert.equal(expected.status, 'committed'); assert.deepEqual(actual, expected);
});


test('ordinary three-flight and fully admitted48-flight graphs activate the complete guarded path', () => {
  let state = setup();
  const verify = (source: OperationalState) => {
    const raw = JSON.stringify(source), parsed: OperationalState = JSON.parse(raw);
    assert.equal(storedGraphInspection.inspect(parsed), true, 'ordinary original graph must activate');
    const input = command(source), ctx = context(source);
    const expected = linear(raw).evaluate(input, ctx), actual = stored(raw).evaluate(input, ctx);
    assert.equal(actual.outcome.status, 'committed'); assert.deepEqual(actual, expected);
    assert.equal(JSON.stringify(actual), JSON.stringify(expected), 'complete result serialization retains exact order and bytes');
    assert.equal(storedGraphInspection.inspect(actual.state), true, 'completed original graph must remain safe');
    const update = actual.changes.updates.find(u => u.collection === 'devices')!;
    assert.equal(update.entity, actual.state.devices.find(d => d.id === update.entity.id));
    assert.equal(Object.isFrozen(update.entity), false);
  };
  assert.equal(state.flights.length, 3); verify(state);
  for (let i = 0; i < 45; i++) {
    const date = new Date(Date.UTC(2026, 9, 5 + Math.floor(i / 12))).toISOString().slice(0, 10);
    state = admitGeneratedLeg(state, generateAdultLeg(state, { slot: LTM_TIMETABLE_V1[i % 12]!, date, namespace: 100 + i, seed: 42, datasetId: 'guarded-positive48' }), '2026-10-04T17:15:00Z');
  }
  assert.equal(state.flights.length, 48); assertInvariants(state); verify(state);
});

test('active five-lookup path preserves exact first errors and full tuple serialization semantics', () => {
  const cases: [string, (s: OperationalState) => void, string][] = [
    ['layout first-match validation', s => { s.layouts[0]!.seats[1]!.label = s.layouts[0]!.seats[0]!.label; }, 'Duplicate layout seat identity'],
    ['layout lookup', s => { s.seats.find(x => !x.passengerLegId)!.label = 'not-in-layout'; }, 'Seat layout identity mismatch'],
    ['manifest count', s => { const p = s.passengerLegs[0]!; for (let i = 0; i < 201; i++) s.passengerLegs.push({ ...p, id: `excess-${i}` }); }, 'Manifest exceeds layout capacity'],
    ['inventory count', s => { s.seats.splice(s.seats.findIndex(x => !x.passengerLegId), 1); }, 'Flight seat inventory incomplete'],
    ['assigned passenger seat', s => { const p = s.passengerLegs.find(p => p.seat)!; s.seats.find(x => x.flightLegId === p.flightLegId && x.label === p.seat)!.passengerLegId = null; }, 'Seat assignment mismatch'],
    ['occupied seat passenger', s => { s.seats.find(x => !x.passengerLegId)!.passengerLegId = 'missing-passenger'; }, 'Seat occupant mismatch'],
    ['simultaneous earlier layout failure', s => { s.layouts[0]!.capacity++; s.seats.find(x => !x.passengerLegId)!.passengerLegId = 'missing-passenger'; }, 'Layout capacity differs from seat inventory'],
  ];
  for (const [name, mutate, message] of cases) {
    const state = setup(); mutate(state); const raw = JSON.stringify(state), parsed: OperationalState = JSON.parse(raw);
    assert.equal(storedGraphInspection.inspect(parsed), true, name);
    const input = command(setup()), ctx = context(setup());
    const actual = result(() => stored(raw).evaluate(input, ctx)), expected = result(() => linear(raw).evaluate(input, ctx));
    assert.deepEqual(actual, expected, name); assert.deepEqual(actual, { error: { name: 'Error', message } }, name);
  }
});

test('SameValue descriptor fence distinguishes signed zero and never invokes a replacement Object.is getter', () => {
  const state = setup(), raw = JSON.stringify(state), parsed: OperationalState = JSON.parse(raw), input = command(state), ctx = context(state);
  assert.equal(storedGraphInspection.inspect(parsed), true);
  const length = Object.getOwnPropertyDescriptor(Map, 'length')!;
  Object.defineProperty(Map, 'length', { ...length, value: -0 });
  try { assert.equal(storedGraphInspection.inspect(parsed), false); compare(state); }
  finally { Object.defineProperty(Map, 'length', length); }
  assert.equal(storedGraphInspection.inspect(parsed), true);
  const prior = Object.getOwnPropertyDescriptor(Object, 'is')!; let reads = 0;
  let actual, expected, active;
  Object.defineProperty(Object, 'is', { configurable: true, get() { reads++; throw new Error('must not invoke replacement Object.is'); } });
  try { active = storedGraphInspection.inspect(parsed); expected = linear(raw).evaluate(input, ctx); actual = stored(raw).evaluate(input, ctx); }
  finally { Object.defineProperty(Object, 'is', prior); }
  assert.equal(active, false); assert.equal(reads, 0); assert.deepEqual(actual, expected);
});

test('active seat indexes cannot merge distinct flight and label tuples containing colons', () => {
  const state = setup(), passenger = state.passengerLegs.find(p => p.seat)!;
  const first = state.flights.find(f => f.id === passenger.flightLegId)!, second = state.flights.find(f => f.id !== first.id)!;
  const oldFirst = first.id, oldSecond = second.id;
  const layout = structuredClone(state.layouts.find(l => l.id === second.layoutId)!);
  layout.id = 'collision-layout'; for (const seat of layout.seats) seat.label = `a:${seat.label}`;
  state.layouts.push(layout); second.layoutId = layout.id;
  first.id = 'flight:a'; second.id = 'flight';
  for (const collection of ['segments', 'passengerLegs', 'seats', 'devices', 'readiness'] as const) {
    for (const entity of state[collection]) {
      if (entity.flightLegId === oldFirst) entity.flightLegId = first.id;
      else if (entity.flightLegId === oldSecond) entity.flightLegId = second.id;
    }
  }
  for (const seat of state.seats) if (seat.flightLegId === second.id) { seat.label = `a:${seat.label}`; seat.passengerLegId = null; }
  const secondPassengers = new Set<string>();
  for (const p of state.passengerLegs) if (p.flightLegId === second.id) { secondPassengers.add(p.id); p.seat = null; p.accepted = false; p.boarded = false; p.boardingDocumentId = null; }
  for (const bag of state.bags) if (secondPassengers.has(bag.passengerLegId)) { bag.accepted = false; bag.loaded = false; }
  const otherSeat = state.seats.find(s => s.flightLegId === second.id && s.label === `a:${passenger.seat}`)!;
  assert.ok(otherSeat); otherSeat.passengerLegId = passenger.id;
  // Both concatenate to flight:a:<label>; the exact tuple interpretations differ.
  const raw = JSON.stringify(state), parsed: OperationalState = JSON.parse(raw);
  assert.equal(storedGraphInspection.inspect(parsed), true);
  const input = command(setup()), ctx = context(state);
  const actual = result(() => stored(raw).evaluate(input, ctx)), expected = result(() => linear(raw).evaluate(input, ctx));
  assert.deepEqual(actual, expected); assert.deepEqual(actual, { error: { name: 'Error', message: 'Seat occupant mismatch' } });
});

test('stored mixed primitive extensions preserve linear serialization and fallback failures', () => {
  const state = setup(); Object.defineProperty(state.versions, 'residentPolicy', { value: {}, enumerable: true });
  const raw = JSON.stringify(state), input = command(state), ctx = context(state);
  for (const kind of ['plain', 'bigint', 'symbol', 'function', 'getter'] as const) {
    function run(factory: typeof linear) {
      const prepared = factory(raw), policy = prepared.residentPolicy(), trace: string[] = [];
      assert.ok(typeof policy === 'object' && policy !== null);
      Object.assign(policy, { nil: null, text: 'leaf', flag: true, number: -0, missing: undefined,
        nested: [0, false, '', null, undefined, { finite: 7, notFinite: NaN }] });
      if (kind === 'bigint') Object.assign(policy, { unsupported: 1n });
      if (kind === 'symbol') Object.assign(policy, { unsupported: Symbol('owned-leaf') });
      if (kind === 'function') Object.assign(policy, { unsupported() { trace.push('function'); } });
      if (kind === 'getter') {
        Object.defineProperty(policy, 'first', { enumerable: true, get() { trace.push('first'); throw new Error('owned leaf refused'); } });
        Object.defineProperty(policy, 'later', { enumerable: true, get() { trace.push('later'); return 7; } });
      }
      const outcome = result(() => JSON.stringify(prepared.evaluate(input, ctx)));
      return { outcome, trace };
    }
    const expected = run(linear), actual = run(stored);
    assert.deepEqual(actual, expected, kind);
    if (kind === 'plain' || kind === 'symbol' || kind === 'function') {
      assert.ok('value' in actual.outcome); assert.deepEqual(actual.trace, []);
    } else if (kind === 'bigint') assert.equal(actual.outcome.error?.name, 'TypeError');
    else { assert.deepEqual(actual.outcome.error, { name: 'Error', message: 'owned leaf refused' }); assert.deepEqual(actual.trace, ['first']); }
  }
});
