import {ledgerNativesUnchanged} from './work-ledger-bootstrap.js';
import type {DatabaseSync} from 'node:sqlite';

// Captured during the owned service bootstrap, before application configuration.
const parse = JSON.parse, keys = Object.keys, descriptor = Object.getOwnPropertyDescriptor;
const finite = Number.isFinite, same = Object.is, apply = Reflect.apply;
const push = Array.prototype.push, pop = Array.prototype.pop, setPrototype = Object.setPrototypeOf;
const array = Array.isArray, syntaxPrototype = SyntaxError.prototype, prototype = Object.getPrototypeOf;
const slice = String.prototype.slice;

/** Mechanical optimization eligibility only; never a Work business validator. */
export function workRoundtripSafe(raw: unknown): number {
  if (typeof raw !== 'string') return 0;
  let root: unknown;
  try { root = parse(raw); } catch (error) { if (error !== null && typeof error === 'object' && prototype(error) === syntaxPrototype) return 0; throw error; }
  const remaining: unknown[] = [];
  setPrototype(remaining, null);
  apply(push, remaining, [root]);
  let visited = 0;
  while (remaining.length) {
    if (++visited > 1_000_000) return 0;
    const value = apply(pop, remaining, []);
    if (typeof value === 'number' && (!finite(value) || same(value, -0))) return 0;
    if (value !== null && typeof value === 'object') {
      const names = keys(value);
      for (let i = 0; i < names.length; i++) {
        const slot = descriptor(value, names[i]!);
        if (!slot || !descriptor(slot, 'value')) return 0;
        apply(push, remaining, [slot.value]);
      }
    }
  }
  return 1;
}

export function registerWorkLedgerScalar(db: DatabaseSync): void {
  db.function('ltm_work_roundtrip_safe', {deterministic: true}, workRoundtripSafe);
}

function unsupported(): never { throw new Error('Unsupported WorkLedger record.'); }
function whitespace(c: string | undefined): boolean { return c === ' ' || c === '\t' || c === '\r' || c === '\n'; }

/** Split only AFTER native whole-array validation. Keep original number/string tokens. */
export function splitWorkArray(raw: string): string[] {
  const decoded: unknown = parse(raw);
  if (!array(decoded)) unsupported();
  const tokens = tokenizeWorkArray(raw, (token, ordinal) => {
    // Arbitrary raw imports keep both native validation stages at this point.
    const value: unknown = parse(token);
    if (!sameJson(value, decoded[ordinal])) unsupported();
  });
  if (tokens.length !== decoded.length) unsupported();
  return tokens;
}

function tokenizeWorkArray(raw: string, checkToken: (token: string, ordinal: number) => void): string[] {
  const tokens: string[] = [];
  setPrototype(tokens, null);
  let at = 0;
  while (whitespace(raw[at])) at++;
  if (raw[at++] !== '[') unsupported();
  while (whitespace(raw[at])) at++;
  if (raw[at] === ']') return tokens;
  while (at < raw.length) {
    const start = at;
    let depth = 0, quoted = false, escaped = false;
    for (; at < raw.length; at++) {
      const c = raw[at];
      if (quoted) { if (escaped) escaped = false; else if (c === '\\') escaped = true; else if (c === '"') quoted = false; continue; }
      if (c === '"') quoted = true;
      else if (c === '[' || c === '{') depth++;
      else if (c === '}' || (c === ']' && depth > 0)) depth--;
      else if (depth === 0 && (c === ',' || c === ']')) break;
    }
    if (quoted || depth !== 0 || at >= raw.length) unsupported();
    let end = at;
    while (end > start && whitespace(raw[end - 1])) end--;
    const token = apply(slice, raw, [start, end]);
    checkToken(token, tokens.length);
    apply(push, tokens, [token]);
    if (raw[at++] === ']') break;
    while (whitespace(raw[at])) at++;
  }
  return tokens;
}

/** Full native encoding remains at the caller's original pending getter stage.
 * The deferred splitter proves bytes only; it grants no storage/clock authority. */
export function withSerializedWorkArray<T>(
  change: {readonly pending: unknown},
  use: (encoded: string | undefined, split: () => string[]) => T,
): T {
  const nativeBefore = ledgerNativesUnchanged();
  const encoded = JSON.stringify(change.pending);
  const nativeAfter = nativeBefore && ledgerNativesUnchanged();
  let open = true;
  const split = () => {
    if (!open) throw new Error('Work array encoding scope closed.');
    // Native output is syntactically valid JSON. A non-array root still takes
    // the original native parse/refusal adapter at its publication stage.
    if (!nativeAfter || typeof encoded !== 'string' || encoded[0] !== '[')
      return splitWorkArray(encoded!);
    return tokenizeWorkArray(encoded, () => {});
  };
  try { return use(encoded, split); } finally { open = false; }
}

function sameJson(left: unknown, right: unknown): boolean {
  const todo: Array<[unknown, unknown]> = [];
  setPrototype(todo, null);
  apply(push, todo, [[left, right]]);
  while (todo.length) {
    const pair: [unknown, unknown] = apply(pop, todo, []);
    if (same(pair[0], pair[1])) continue;
    if (pair[0] === null || pair[1] === null || typeof pair[0] !== 'object' || typeof pair[1] !== 'object' || array(pair[0]) !== array(pair[1])) return false;
    const a = keys(pair[0]), b = keys(pair[1]);
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) return false;
      apply(push, todo, [[descriptor(pair[0], a[i]!)!.value, descriptor(pair[1], b[i]!)!.value]]);
    }
  }
  return true;
}

