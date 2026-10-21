import { types } from 'node:util';
import type { OperationalState } from '@airline/contracts';
import type { GraphInspection } from './invariants.ts';

// Explicit pinned-bootstrap contract: these captures precede supported application hooks.
const realmGlobal = globalThis;
const ownKeys = Reflect.ownKeys;
const descriptor = Object.getOwnPropertyDescriptor;
const sameValue = Object.is;
const prototype = Object.getPrototypeOf;
const apply = Reflect.apply;
const isProxy = types.isProxy;
const isArray = Array.isArray;
const arrayPush = Array.prototype.push;
const arrayPop = Array.prototype.pop;
const weakHas = WeakSet.prototype.has;
const weakAdd = WeakSet.prototype.add;
const Weak = WeakSet;
const objectPrototype = Object.prototype;
const arrayPrototype = Array.prototype;
const globals = ['globalThis', 'Object', 'Array', 'String', 'Number', 'Math', 'JSON', 'Map', 'Set', 'WeakSet', 'Error', 'RegExp', 'Symbol', 'Reflect'] as const;
const globalDescriptors = globals.map(name => descriptor(realmGlobal, name));
const arrayIterator = prototype([][Symbol.iterator]());
const surfaces: object[] = [Object, Object.prototype, Array, Array.prototype, String, String.prototype,
  Number, Number.prototype, Math, JSON, Map, Map.prototype, Set, Set.prototype, WeakSet, WeakSet.prototype,
  Error, Error.prototype, RegExp, RegExp.prototype, Symbol, Symbol.prototype, Reflect,
  arrayIterator, prototype(arrayIterator)];
const baselines = surfaces.map(target => ({ target, parent: prototype(target), keys: ownKeys(target),
  descriptors: ownKeys(target).map(key => descriptor(target, key)!) }));
const descriptorFields = ['value', 'writable', 'get', 'set', 'enumerable', 'configurable'] as const;
function sameDescriptor(a: PropertyDescriptor | undefined, b: PropertyDescriptor | undefined) {
  if (!a || !b) return a === b;
  for (let i = 0; i < descriptorFields.length; i++) {
    const field = descriptorFields[i]!;
    // Descriptor objects themselves inherit Object.prototype. Never consult missing fields.
    const av = descriptor(a, field), bv = descriptor(b, field);
    if (!!av !== !!bv || (av && bv && !sameValue(av.value, bv.value))) return false;
  }
  return true;
}
function nativesUnchanged() {
  for (let i = 0; i < globals.length; i++) if (!sameDescriptor(descriptor(realmGlobal, globals[i]!), globalDescriptors[i])) return false;
  for (let i = 0; i < baselines.length; i++) {
    const baseline = baselines[i]!;
    if (isProxy(baseline.target) || prototype(baseline.target) !== baseline.parent) return false;
    const keys = ownKeys(baseline.target);
    if (keys.length !== baseline.keys.length) return false;
    for (let j = 0; j < keys.length; j++) if (keys[j] !== baseline.keys[j] || !sameDescriptor(descriptor(baseline.target, keys[j]!), baseline.descriptors[j])) return false;
  }
  return true;
}

// A ceiling is an optimization fallback, never a new product graph limit.
const MAX_INSPECTED_PROPERTIES = 2_000_000;
function plainDataGraph(root: unknown) {
  const seen = new Weak();
  const stack: unknown[] = [root];
  let count = 0;
  while (stack.length) {
    const value: unknown = apply(arrayPop, stack, []);
    if (value === null || typeof value === 'string' || typeof value === 'boolean' || typeof value === 'number' || value === undefined) continue;
    if (typeof value !== 'object' || isProxy(value)) return false;
    if (apply(weakHas, seen, [value])) return false;
    apply(weakAdd, seen, [value]);
    const array = isArray(value);
    if (prototype(value) !== (array ? arrayPrototype : objectPrototype)) return false;
    const keys = ownKeys(value);
    count += keys.length;
    if (count > MAX_INSPECTED_PROPERTIES) return false;
    let indexed = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i]!;
      if (typeof key !== 'string') return false;
      const property = descriptor(value, key);
      if (!property || !descriptor(property, 'value')) return false;
      if (array && key !== 'length') {
        // Canonical own dense indices only. Avoid numeric coercion of arbitrary keys.
        if (key !== `${indexed}`) return false;
        indexed++;
      }
      apply(arrayPush, stack, [property.value]);
    }
    if (array && indexed !== descriptor(value, 'length')!.value) return false;
  }
  return true;
}
function indexedShapes(state: OperationalState) {
  const collections = ['layouts', 'flights', 'reservations', 'passengers', 'segments', 'coupons', 'passengerLegs', 'boardingDocuments', 'bags', 'devices', 'seats', 'printJobs', 'readiness', 'workstations', 'audit', 'stations'] as const;
  for (const name of collections) if (!isArray(state[name])) return false;
  for (const layout of state.layouts) {
    if (!layout || typeof layout !== 'object' || !isArray(layout.seats)) return false;
    for (const seat of layout.seats) if (!seat || typeof seat !== 'object' || typeof seat.label !== 'string') return false;
  }
  for (const flight of state.flights) if (!flight || typeof flight !== 'object' || typeof flight.id !== 'string' || typeof flight.layoutId !== 'string') return false;
  for (const seat of state.seats) if (!seat || typeof seat !== 'object' || typeof seat.flightLegId !== 'string' || typeof seat.label !== 'string' || !(seat.passengerLegId === null || typeof seat.passengerLegId === 'string')) return false;
  for (const p of state.passengerLegs) if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.flightLegId !== 'string' || !(p.seat === null || typeof p.seat === 'string')) return false;
  return true;
}

export const storedGraphInspection: GraphInspection = {
  inspect(state) {
    // No new errors or traps on fallback. Captured reflection is used only after isProxy.
    if (!nativesUnchanged()) return false;
    if (state === null || typeof state !== 'object' || isProxy(state) || isArray(state)) return false;
    if (!plainDataGraph(state)) return false;
    return indexedShapes(state);
  },
};
