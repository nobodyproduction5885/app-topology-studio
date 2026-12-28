import { Workspace, Model, ModelRecord, Issue, Item, Condition, Assignment, Source, TopologyError, WORK_KINDS, MODEL_COLLECTIONS, Collection } from './types.js';
import { validateShape } from './schema.js';
import { hashRecord, clone, canonical, plain, parseJSON, freshId } from './json.js';
export function emptyModel(): Model { return { items: [], ports: [], relations: [], assignments: [], requirements: [], questions: [], templates: [] }; }
export function newWorkspace(name = 'Untitled workspace', id = freshId('workspace')): Workspace {
  return { format: 'nobodyworld.topology', formatVersion: 1, workspace: { id, name, revision: 0, purpose: 'Local process and connection map.' }, model: emptyModel(),
    sources: [{ id: 'source:manual', kind: 'manual', title: 'Workspace author', scope: 'User-authored model; no automatic runtime or policy qualification.' }],
    scenarios: [{ id: 'scenario:current', label: 'Current', kind: 'current', assumptions: [], operations: [], sourceRefs: ['source:manual'] }],
    views: [{ id: 'view:process', label: 'Process', mode: 'process', positions: [], collapsedIds: [] }, { id: 'view:connections', label: 'Connections', mode: 'connections', positions: [], collapsedIds: [] }], extensions: {} };
}
export function records(w: Workspace, collection: Collection): ModelRecord[] { return collection === 'sources' ? w.sources : collection === 'scenarios' ? w.scenarios : w.model[collection]; }
export function allRecords(w: Workspace): ModelRecord[] { return [...MODEL_COLLECTIONS.flatMap(k => w.model[k] as ModelRecord[]), ...w.sources, ...w.scenarios]; }
export function referencesForCondition(condition?: Condition): string[] {
  if (!condition) return []; if ('questionId' in condition) return [condition.questionId];
  return ('all' in condition ? condition.all : condition.any).flatMap(referencesForCondition);
}
export function requirementsFor(w: Workspace, workItemId: string) { return w.model.requirements.filter(r => r.workItemId === workItemId).sort((a,b) => a.id < b.id ? -1 : 1); }
export function requirementsDigest(w: Workspace, workItemId: string) { return hashRecord(requirementsFor(w, workItemId)); }
export async function validateWorkspace(value: unknown): Promise<Issue[]> {
  // Also validate an object supplied directly by code, rather than only parsed file input.
  try { parseJSON(canonical(value)); } catch (e) { return [{ code: (e as TopologyError).code ?? 'JSON', path: '', message: (e as Error).message }]; }
  const shape = validateShape('workspace', value); if (shape.length) return shape;
  const w = value as Workspace; const issues: Issue[] = [];
  const add = (code: string, message: string, ids: string[] = [], path = '') => { if (issues.length < 100) issues.push({ code, message, ids, path }); };
  const items = new Map(w.model.items.map(x => [x.id, x])); const sources = new Map(w.sources.map(x => [x.id, x]));
  const ports = new Map(w.model.ports.map(x => [x.id, x])); const questions = new Map(w.model.questions.map(x => [x.id, x]));
  const ids = new Set<string>([w.workspace.id]);
  for (const r of [...allRecords(w), ...w.views]) { if (ids.has(r.id)) add('DUPLICATE_ID', `Duplicate identity ${r.id}.`, [r.id]); ids.add(r.id); }
  for (const r of allRecords(w)) if ('sourceRefs' in r) for (const id of r.sourceRefs) if (!sources.has(id)) add('SOURCE_REFERENCE', `Missing source ${id}.`, [r.id,id]);
  const itemRef = (id: string, owner: string, kind?: 'work' | 'resource') => {
    const item = items.get(id); if (!item) add('ITEM_REFERENCE', `Missing item ${id}.`, [owner,id]);
    else if (kind === 'work' && !WORK_KINDS.has(item.kind)) add('WORK_KIND', `${owner} requires a work item.`, [owner,id]);
    else if (kind === 'resource' && item.kind !== 'resource') add('PROVIDER_KIND', `${owner} requires a resource provider.`, [owner,id]);
    return item;
  };
  const parent = new Map<string, string>();
  for (const item of w.model.items) {
    if (item.label.trim().length === 0 || (item.kind === 'job' && !item.outcome?.trim())) add('EMPTY_MEANING', 'A label and job outcome must not be blank.', [item.id]);
    if (item.parentId) { const p = itemRef(item.parentId, item.id); if (p && !['group','job','task'].includes(p.kind) && p.resourceType !== 'system') add('PARENT_KIND', 'Parent must be a group, work container, or explicitly modeled system.', [item.id,p.id]); parent.set(item.id,item.parentId); }
    if (item.kind !== 'decision' && item.decisionPolicy) add('DECISION_KIND', 'Only decisions have a branch policy.', [item.id]);
  }
  for (const p of w.model.ports) itemRef(p.itemId, p.id);
  for (const r of w.model.relations) {
    const from = itemRef(r.from.itemId,r.id), to = itemRef(r.to.itemId,r.id);
    for (const [end, direction] of [[r.from,'out'],[r.to,'in']] as const) if (end.portId) {
      const p = ports.get(end.portId); if (!p || p.itemId !== end.itemId) add('PORT_OWNERSHIP', 'Port does not belong to this endpoint.',[r.id,end.portId]);
      else if (p.direction !== 'bidirectional' && p.direction !== direction) add('PORT_DIRECTION', `Expected an ${direction} port.`,[r.id,p.id]);
    }
    if (r.kind === 'contains') { const existing = parent.get(r.to.itemId); if (existing && existing !== r.from.itemId) add('MULTIPLE_PARENTS', 'Containment conflicts with the existing parent.',[r.id]); parent.set(r.to.itemId,r.from.itemId); if (from && !['group','job','task'].includes(from.kind) && from.resourceType !== 'system') add('PARENT_KIND','Containment needs a container.',[r.id]); }
    if (['sequence','rework'].includes(r.kind) && from && to && (!WORK_KINDS.has(from.kind) || !WORK_KINDS.has(to.kind))) add('FLOW_ENDPOINT','Process sequence/rework connects work; use transfers/provides for resources.',[r.id]);
    for (const id of referencesForCondition(r.condition)) if (!questions.has(id)) add('QUESTION_REFERENCE',`Missing condition question ${id}.`,[r.id,id]);
    function cond(c?: Condition): void { if (!c) return; if ('questionId' in c) { const q = questions.get(c.questionId); if (q && c.equals !== null && (q.valueType === 'boolean' ? typeof c.equals !== 'boolean' : typeof c.equals !== 'string' || !q.options?.includes(c.equals))) add('CONDITION_VALUE','Condition value does not belong to its question.',[r.id,q.id]); } else ('all' in c ? c.all : c.any).forEach(cond); }
    cond(r.condition);
  }
  for (const id of parent.keys()) { let current: string | undefined = id; const visited = new Set<string>(); while (current && parent.has(current)) { if (visited.has(current)) { add('CONTAINMENT_CYCLE','Containment must be acyclic.',[id,current]); break; } visited.add(current); current=parent.get(current); if (visited.size > 32) { add('HIERARCHY_DEPTH','Hierarchy exceeds 32 levels.',[id]); break; } } }
  const roleOwners = new Map<string,string>();
  for (const a of w.model.assignments) {
    itemRef(a.workItemId,a.id,'work'); itemRef(a.providerId,a.id,'resource');
    for (const role of a.roles.filter(x => x !== 'alternative')) { const key = a.workItemId+':'+role; if (roleOwners.has(key)) add('ASSIGNMENT_CONFLICT', `More than one ${role} provider for the same work.`, [a.id, roleOwners.get(key)!]); roleOwners.set(key,a.id); }
    for (const q of a.conditionQuestionIds) if (!questions.has(q)) add('QUESTION_REFERENCE','Assignment references a missing question.',[a.id,q]);
    for (const e of a.evidenceRefs) if (!sources.has(e)) add('EVIDENCE_REFERENCE','Assignment references missing evidence.',[a.id,e]);
    if (a.readiness === 'qualified-for-scope') {
      const expected = await requirementsDigest(w,a.workItemId);
      const matching = a.evidenceRefs.map(id=>sources.get(id)).filter((s):s is Source=>Boolean(s)).some(s => s.evidenceFor?.providerId === a.providerId && s.evidenceFor.workItemId === a.workItemId && s.evidenceFor.scope === a.scope && s.evidenceFor.requirementsSHA256 === expected && s.evidenceFor.result === 'PASS');
      if (!matching) add('EVIDENCE_SCOPE','Qualified status requires evidence bound to this provider, work, scope and current requirements. It does not authenticate execution.',[a.id]);
    }
  }
  for (const q of w.model.questions) { itemRef(q.workItemId,q.id,'work'); if (q.valueType === 'enum' && q.answer !== null && !q.options?.includes(q.answer as string)) add('ANSWER_MEMBERSHIP','Answer is not one of the declared options.',[q.id]); }
  for (const r of w.model.requirements) itemRef(r.workItemId,r.id,'work');
  for (const t of w.model.templates) {
    for (const id of t.itemIds) itemRef(id,t.id);
    for (const id of t.relationIds) { const r=w.model.relations.find(r=>r.id===id); if (!r || !t.itemIds.includes(r.from.itemId) || !t.itemIds.includes(r.to.itemId)) add('TEMPLATE_CLOSURE','Template relations must stay within its included items.',[t.id,id]); }
    for (const id of t.requirementIds) { const r=w.model.requirements.find(r=>r.id===id); if (!r || !t.itemIds.includes(r.workItemId)) add('TEMPLATE_CLOSURE','Template requirement is missing or outside its scope.',[t.id,id]); }
  }
  if (w.scenarios.filter(s=>s.kind==='current').length !== 1) add('CURRENT_SCENARIO','Exactly one current scenario is required.');
  for (const s of w.scenarios) {
    if (s.kind==='current' && s.operations.length) add('CURRENT_OVERRIDE','Current is the baseline and cannot contain scenario overrides.',[s.id]);
    for (const op of s.operations) if ((op.type==='record.put'||op.type==='record.remove') && (op.collection==='scenarios'||op.collection==='sources')) add('SCENARIO_AUTHORITY','Scenarios cannot rewrite other scenarios or source authority.',[s.id]);
  }
  for (const v of w.views) {
    const pos = new Set<string>(); for (const p of v.positions) { itemRef(p.itemId,v.id); if (pos.has(p.itemId)) add('POSITION_DUPLICATE','Duplicate layout entry.',[v.id,p.itemId]); pos.add(p.itemId); }
    for (const id of v.collapsedIds) itemRef(id,v.id);
  }
  return issues;
}
export async function assertWorkspace(value: unknown): Promise<Workspace> {
  const errors = await validateWorkspace(value); if (errors.length) throw new TopologyError('INVALID_WORKSPACE',errors[0].message,errors.some(e=>e.code==='SCHEMA')?2:3,errors); return value as Workspace;
}
export function currentAssignment(w: Workspace, itemId: string, role: 'current'|'preferred' = 'current'): Assignment | undefined { return w.model.assignments.find(a=>a.workItemId===itemId&&a.roles.includes(role)); }
export function jobCard(w: Workspace, itemId: string) {
  const item = w.model.items.find(i=>i.id===itemId); if (!item) throw new TopologyError('NOT_FOUND','Job not found.');
  const provider = (role: 'current' | 'preferred') => {
    const assignment = currentAssignment(w, itemId, role);
    if (!assignment) return null;
    return w.model.items.find(i => i.id === assignment.providerId)?.label ?? null;
  };
  const unresolved = w.model.questions.filter(q=>q.workItemId===itemId&&q.answer===null).length;
  const sourceKinds = item.sourceRefs.map(id=>w.sources.find(s=>s.id===id)?.kind);
  return { jobId:itemId,title:item.label,currentProvider:provider('current'),preferredProvider:provider('preferred'),unresolvedQuestions:unresolved,
    readinessText:unresolved===1?'One unresolved readiness question':unresolved===0?'No unresolved readiness questions':`${unresolved} unresolved readiness questions`,
    provenance: sourceKinds.every(k=>k==='synthetic')&&sourceKinds.length?'synthetic':sourceKinds.every(k=>k==='manual')?'manual':'source-derived' };
}
export function inheritedBoundary(w: Workspace, item: Item): Item['boundary'] {
  let current: Item | undefined = item; let depth = 0;
  while (current && depth++ < 33) {
    if (current.boundary) return current.boundary;
    const parentId: string | undefined = current.parentId ?? undefined;
    if (parentId === undefined) break;
    current = w.model.items.find(i => i.id === parentId);
  }
  return undefined;
}
export function manualSource(w: Workspace): Workspace {
  const next=clone(w);if (!next.sources.some(s=>s.id==='source:manual'))next.sources.push({id:'source:manual',kind:'manual',title:'Workspace author',scope:'User-authored model; no external execution or policy authority.'});return next;
}
