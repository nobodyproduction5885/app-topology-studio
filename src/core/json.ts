import { Json, TopologyError, MAX_BYTES, Workspace, ModelRecord } from './types.js';
const FORBIDDEN = new Set(['__proto__', 'prototype', 'constructor']);
/** Bounded JSON parser: duplicates, unsafe keys and non-finite/unsafe numbers fail closed. */
export function parseJSON(text: string, maxBytes = MAX_BYTES): unknown {
  if (new TextEncoder().encode(text).byteLength > maxBytes) throw new TopologyError('INPUT_LIMIT', 'Input exceeds the 4 MiB document limit.');
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  let i = 0; let nodes = 0;
  const error = (message: string): never => { throw new TopologyError('INVALID_JSON', `${message} at character ${i}.`); };
  const ws = () => { while (i < text.length && /[\x20\t\r\n]/.test(text[i])) i++; };
  function string(): string {
    const start = i++;
    while (i < text.length) {
      const c = text[i++];
      if (c === '\\') { i++; continue; }
      if (c === '"') {
        let value: string;
        try { value = JSON.parse(text.slice(start, i)) as string; } catch { return error('Invalid string escape'); }
        for (let n = 0; n < value.length; n++) {
          const c = value.charCodeAt(n);
          if (c >= 0xd800 && c <= 0xdbff) { const next = value.charCodeAt(++n); if (!(next >= 0xdc00 && next <= 0xdfff)) error('Unpaired Unicode surrogate'); }
          else if (c >= 0xdc00 && c <= 0xdfff) error('Unpaired Unicode surrogate');
        }
        return value;
      }
      if (c.charCodeAt(0) < 32) error('Control character in string');
    }
    return error('Unterminated string');
  }
  function value(depth: number): unknown {
    if (depth > 32 || ++nodes > 250000) throw new TopologyError('INPUT_LIMIT', 'JSON depth or value budget exceeded.');
    ws(); const c = text[i];
    if (c === '"') return string();
    if (c === '{') {
      i++; const result: Record<string, unknown> = {}; const keys = new Set<string>(); ws();
      if (text[i] === '}') { i++; return result; }
      while (i < text.length) {
        ws(); if (text[i] !== '"') error('Expected object key'); const key = string();
        if (FORBIDDEN.has(key)) throw new TopologyError('UNSAFE_KEY', `Reserved property ${key} is not accepted.`);
        if (keys.has(key)) throw new TopologyError('DUPLICATE_KEY', `Duplicate property ${key}.`);
        keys.add(key); ws(); if (text[i++] !== ':') error('Expected colon'); result[key] = value(depth + 1); ws();
        if (text[i] === '}') { i++; return result; } if (text[i++] !== ',') error('Expected comma');
      }
      return error('Unterminated object');
    }
    if (c === '[') {
      i++; const result: unknown[] = []; ws(); if (text[i] === ']') { i++; return result; }
      while (i < text.length) { result.push(value(depth + 1)); ws(); if (text[i] === ']') { i++; return result; } if (text[i++] !== ',') error('Expected comma'); }
      return error('Unterminated array');
    }
    for (const [literal, result] of [['true', true], ['false', false], ['null', null]] as const) {
      if (text.startsWith(literal, i)) { i += literal.length; return result; }
    }
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(text.slice(i));
    if (match) { i += match[0].length; const result = Number(match[0]); if (!Number.isFinite(result) || Math.abs(result) > Number.MAX_SAFE_INTEGER) error('Unsafe numeric value'); return result; }
    return error('Expected JSON value');
  }
  const result = value(0); ws(); if (i !== text.length) error('Unexpected trailing content'); return result;
}
export function decodeJSON(bytes: Uint8Array): unknown {
  if (bytes.byteLength > MAX_BYTES) throw new TopologyError('INPUT_LIMIT', 'Input exceeds 4 MiB.');
  let text: string; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new TopologyError('ENCODING', 'Expected valid UTF-8.'); }
  return parseJSON(text);
}
export function plain(value: unknown): value is Record<string, unknown> { return value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null); }
export function clone<T>(value: T): T { return structuredClone(value); }
export function canonical(value: unknown): string {
  let count = 0;
  function sorted(v: unknown, depth: number): unknown {
    if (++count > 300000 || depth > 40) throw new TopologyError('INPUT_LIMIT', 'Canonicalization budget exceeded.');
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return v;
    if (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= Number.MAX_SAFE_INTEGER) return Object.is(v, -0) ? 0 : v;
    if (Array.isArray(v)) return v.map(x => sorted(x, depth + 1));
    if (plain(v)) { const out: Record<string, unknown> = {}; for (const k of Object.keys(v).sort()) { if (FORBIDDEN.has(k)) throw new TopologyError('UNSAFE_KEY', `Reserved property ${k}.`); if (v[k] !== undefined) out[k] = sorted(v[k], depth + 1); } return out; }
    throw new TopologyError('INVALID_VALUE', 'Only finite JSON values are supported.');
  }
  return JSON.stringify(sorted(value, 0), null, 2) + '\n';
}
export async function sha256(value: string | Uint8Array): Promise<string> {
  const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value;
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}
export function equal(a: unknown, b: unknown): boolean { return canonical(a) === canonical(b); }
export async function hashRecord(record: unknown): Promise<string> { return sha256(canonical(record)); }
export function semanticPayload(w: Workspace): unknown {
  const d = clone(w); const out = d as unknown as Record<string, unknown>; delete out.views;
  delete (out.workspace as Record<string, unknown>).revision;
  for (const collection of Object.values(d.model)) collection.sort((a: ModelRecord, b: ModelRecord) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  d.sources.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  d.scenarios.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  return out;
}
export function semanticDigest(w: Workspace): Promise<string> { return hashRecord(semanticPayload(w)); }
export async function identity(w: Workspace) { return { workspaceId: w.workspace.id, revision: w.workspace.revision, semanticSHA256: await semanticDigest(w) }; }
export function jsonValue(v: unknown): Json { parseJSON(canonical(v)); return v as Json; }
export function stableId(prefix: string, key: string): string {
  // This short non-cryptographic value names a finding only; never used as an integrity/authentication digest.
  let h = 2166136261; for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return `${prefix}:${(h >>> 0).toString(16).padStart(8, '0')}`;
}
export function freshId(prefix: string): string { return `${prefix}:${crypto.randomUUID()}`; }
