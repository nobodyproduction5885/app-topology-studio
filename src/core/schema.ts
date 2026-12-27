import core from '../../contracts/core.schema.json';
import workspace from '../../contracts/workspace.schema.json';
import changes from '../../contracts/changes.schema.json';
import context from '../../contracts/context.schema.json';
import { Issue, TopologyError } from './types.js';
import { plain, canonical } from './json.js';
type Schema = Record<string, unknown> | boolean;
export const SCHEMAS: Record<string, unknown> = { 'core.schema.json': core, 'workspace.schema.json': workspace, 'changes.schema.json': changes, 'context.schema.json': context };
const SUPPORTED = new Set(['$schema','$id','$comment','$ref','$defs','definitions','title','description','default','examples','type','properties','required','additionalProperties','items','minItems','maxItems','uniqueItems','minLength','maxLength','minimum','maximum','exclusiveMinimum','exclusiveMaximum','multipleOf','enum','const','allOf','anyOf','oneOf','not','if','then','else','pattern','maxProperties','minProperties','propertyNames']);
export function validateSchema(schema: unknown, data: unknown, options: { trusted?: boolean; registry?: Record<string, unknown>; maxSteps?: number } = {}): Issue[] {
  const registry = options.registry ?? SCHEMAS; let steps = 0; const limit = options.maxSteps ?? 300000;
  const issue = (code: string, path: string, message: string): Issue => ({ code, path, message });
  function resolve(ref: string, currentRoot: unknown): { schema: unknown; root: unknown } {
    const [file, fragment = ''] = ref.split('#');
    if (file && !options.trusted) throw new TopologyError('SCHEMA_REF', 'External schema references are disabled.');
    const root = file ? registry[file] : currentRoot;
    if (!root) throw new TopologyError('SCHEMA_REF', `Unknown bundled schema ${file}.`);
    if (fragment && !fragment.startsWith('/')) throw new TopologyError('SCHEMA_REF', 'Only JSON Pointer references are supported.');
    let target: unknown = root;
    for (const key of fragment.split('/').slice(1)) { const k = key.replace(/~1/g, '/').replace(/~0/g, '~'); if (!plain(target) || !Object.prototype.hasOwnProperty.call(target, k)) throw new TopologyError('SCHEMA_REF', `Unresolved schema reference ${ref}.`); target = target[k]; }
    return { schema: target, root };
  }
  function check(s: unknown, d: unknown, path: string, root: unknown, depth: number): Issue[] {
    if (++steps > limit || depth > 96) throw new TopologyError('SCHEMA_LIMIT', 'Schema validation resource budget exceeded.');
    if (s === true) return []; if (s === false) return [issue('SCHEMA', path, 'Value is not allowed.')];
    if (!plain(s)) throw new TopologyError('INVALID_SCHEMA', 'Schema must be an object or Boolean.');
    for (const k of Object.keys(s)) if (!SUPPORTED.has(k) || (k === 'pattern' && !options.trusted)) throw new TopologyError('SCHEMA_KEYWORD', `Unsupported schema keyword ${k}.`);
    let errors: Issue[] = [];
    const add = (m: string) => { if (errors.length < 100) errors.push(issue('SCHEMA', path, m)); };
    if (s.$ref !== undefined) { if (typeof s.$ref !== 'string') throw new TopologyError('INVALID_SCHEMA', '$ref must be a string.'); const r = resolve(s.$ref, root); errors.push(...check(r.schema, d, path, r.root, depth + 1)); }
    for (const k of ['allOf','anyOf','oneOf']) if (s[k] !== undefined) {
      if (!Array.isArray(s[k]) || !(s[k] as unknown[]).length) throw new TopologyError('INVALID_SCHEMA', `${k} requires a nonempty array.`);
      const sets = (s[k] as unknown[]).map(sub => check(sub, d, path, root, depth + 1)); const passes = sets.filter(x => x.length === 0).length;
      if (k === 'allOf') errors.push(...sets.flat());
      else if (k === 'anyOf' ? passes === 0 : passes !== 1) add(`Value must match ${k === 'anyOf' ? 'at least one' : 'exactly one'} allowed shape.`);
    }
    if (s.not !== undefined && check(s.not, d, path, root, depth + 1).length === 0) add('Disallowed combination of properties.');
    if (s.if !== undefined) { const cond = check(s.if, d, path, root, depth + 1).length === 0; const sub = cond ? s.then : s.else; if (sub !== undefined) errors.push(...check(sub, d, path, root, depth + 1)); }
    if (Object.prototype.hasOwnProperty.call(s, 'const') && canonical(s.const) !== canonical(d)) add(`Expected ${JSON.stringify(s.const)}.`);
    if (s.enum !== undefined) { if (!Array.isArray(s.enum)) throw new TopologyError('INVALID_SCHEMA', 'enum must be an array.'); if (!s.enum.some(x => canonical(x) === canonical(d))) add('Value is outside the allowed enumeration.'); }
    if (s.type !== undefined) {
      const types = Array.isArray(s.type) ? s.type : [s.type];
      const matches = (t: unknown) => t === 'null' ? d === null : t === 'array' ? Array.isArray(d) : t === 'object' ? plain(d) : t === 'integer' ? typeof d === 'number' && Number.isSafeInteger(d) : t === 'number' ? typeof d === 'number' && Number.isFinite(d) : (t === 'boolean' || t === 'string') ? typeof d === t : false;
      if (!types.every(t => ['null','array','object','integer','number','boolean','string'].includes(t as string))) throw new TopologyError('INVALID_SCHEMA', 'Unknown schema type.');
      if (!types.some(matches)) { add(`Expected ${types.join(' or ')}.`); return errors.slice(0, 100); }
    }
    if (typeof d === 'string') {
      const length = [...d].length;
      if (typeof s.minLength === 'number' && length < s.minLength) add(`Minimum length is ${s.minLength}.`);
      if (typeof s.maxLength === 'number' && length > s.maxLength) add(`Maximum length is ${s.maxLength}.`);
      if (s.pattern !== undefined) { if (typeof s.pattern !== 'string') throw new TopologyError('INVALID_SCHEMA', 'pattern must be a string.'); if (!new RegExp(s.pattern, 'u').test(d)) add('String does not match the required format.'); }
    }
    if (typeof d === 'number') {
      if (typeof s.minimum === 'number' && d < s.minimum) add(`Minimum is ${s.minimum}.`);
      if (typeof s.maximum === 'number' && d > s.maximum) add(`Maximum is ${s.maximum}.`);
      if (typeof s.exclusiveMinimum === 'number' && d <= s.exclusiveMinimum) add('Number is too small.');
      if (typeof s.exclusiveMaximum === 'number' && d >= s.exclusiveMaximum) add('Number is too large.');
      if (typeof s.multipleOf === 'number' && Math.abs(d / s.multipleOf - Math.round(d / s.multipleOf)) > 1e-10) add('Number is not an allowed multiple.');
    }
    if (Array.isArray(d)) {
      if (typeof s.minItems === 'number' && d.length < s.minItems) add(`At least ${s.minItems} entries required.`);
      if (typeof s.maxItems === 'number' && d.length > s.maxItems) add(`At most ${s.maxItems} entries allowed.`);
      if (s.uniqueItems === true && new Set(d.map(canonical)).size !== d.length) add('Duplicate entries are not allowed.');
      if (s.items !== undefined) d.forEach((x, i) => { if (errors.length < 100) errors.push(...check(s.items, x, `${path}/${i}`, root, depth + 1)); });
    }
    if (plain(d)) {
      if (typeof s.minProperties === 'number' && Object.keys(d).length < s.minProperties) add(`At least ${s.minProperties} properties required.`);
      if (typeof s.maxProperties === 'number' && Object.keys(d).length > s.maxProperties) add(`At most ${s.maxProperties} properties allowed.`);
      if (s.propertyNames !== undefined) for (const key of Object.keys(d)) errors.push(...check(s.propertyNames, key, `${path}/${key}`, root, depth+1));
      if (s.required !== undefined && (!Array.isArray(s.required) || !s.required.every(x => typeof x === 'string'))) throw new TopologyError('INVALID_SCHEMA', 'required must be a string array.');
      for (const k of (s.required as string[] | undefined) ?? []) if (!Object.prototype.hasOwnProperty.call(d, k)) add(`Missing required property ${k}.`);
      if (s.properties !== undefined && !plain(s.properties)) throw new TopologyError('INVALID_SCHEMA', 'properties must be an object.');
      const props = (s.properties ?? {}) as Record<string, unknown>;
      for (const [k,v] of Object.entries(d)) {
        if (Object.prototype.hasOwnProperty.call(props, k)) errors.push(...check(props[k], v, `${path}/${k}`, root, depth + 1));
        else if (s.additionalProperties === false) errors.push(issue('SCHEMA', `${path}/${k}`, `Unknown property ${k}.`));
        else if (plain(s.additionalProperties)) errors.push(...check(s.additionalProperties, v, `${path}/${k}`, root, depth + 1));
      }
    }
    return errors.slice(0, 100);
  }
  return check(schema, data, '', schema, 0);
}
export function validateShape(name: string, value: unknown): Issue[] {
  const schema = SCHEMAS[`${name}.schema.json`]; if (!schema) throw new TopologyError('UNKNOWN_SCHEMA', `Unknown document schema ${name}.`);
  return validateSchema(schema, value, { trusted: true });
}
/** Inspect every node, including unused definitions, before accepting a user schema. */
export function inspectUserSchema(schema: unknown): void {
  let n = 0;
  function visit(v: unknown, depth: number): void {
    if (++n > 10000 || depth > 32) throw new TopologyError('SCHEMA_LIMIT', 'Schema too large or deep.');
    if (typeof v === 'boolean') return;
    if (!plain(v)) throw new TopologyError('INVALID_SCHEMA', 'Expected schema object.');
    for (const [k, x] of Object.entries(v)) {
      if (!SUPPORTED.has(k) || k === 'pattern') throw new TopologyError('SCHEMA_KEYWORD', `Unsupported user-schema keyword ${k}.`);
      if (k === '$ref' && (typeof x !== 'string' || !x.startsWith('#/'))) throw new TopologyError('SCHEMA_REF', 'User schemas may reference only their own document.');
      if (['properties','$defs','definitions'].includes(k)) { if (!plain(x)) throw new TopologyError('INVALID_SCHEMA', `${k} must be an object.`); Object.values(x).forEach(s => visit(s, depth + 1)); }
      if (['items','additionalProperties','propertyNames','not','if','then','else'].includes(k)) visit(x, depth + 1);
      if (['allOf','anyOf','oneOf'].includes(k)) { if (!Array.isArray(x) || !x.length) throw new TopologyError('INVALID_SCHEMA', `${k} must be a nonempty array.`); x.forEach(s => visit(s, depth + 1)); }
      if (['minItems','maxItems','minLength','maxLength','minProperties','maxProperties'].includes(k) && !(typeof x === 'number' && Number.isInteger(x) && x >= 0)) throw new TopologyError('INVALID_SCHEMA', `${k} must be a nonnegative integer.`);
      if (['minimum','maximum','exclusiveMinimum','exclusiveMaximum','multipleOf'].includes(k) && !(typeof x === 'number' && Number.isFinite(x) && (k !== 'multipleOf' || x > 0))) throw new TopologyError('INVALID_SCHEMA', `Invalid numeric bound ${k}.`);
      if (k === 'uniqueItems' && typeof x !== 'boolean') throw new TopologyError('INVALID_SCHEMA', 'uniqueItems must be Boolean.');
      if (k === 'required' && (!Array.isArray(x) || !x.every(y => typeof y === 'string') || new Set(x).size !== x.length)) throw new TopologyError('INVALID_SCHEMA', 'required must contain unique strings.');
      if (k === 'type') { const a = Array.isArray(x) ? x : [x]; if (!a.length || !a.every(y => typeof y === 'string' && ['object','array','string','number','integer','boolean','null'].includes(y))) throw new TopologyError('INVALID_SCHEMA', 'Invalid type.'); }
      if (k === 'enum' && (!Array.isArray(x) || !x.length)) throw new TopologyError('INVALID_SCHEMA', 'enum must be nonempty.');
    }
  }
  visit(schema, 0);
}
