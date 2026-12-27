import { Workspace, Scenario, ScenarioComparison, ScenarioDifference, ModelRecord, Operation, Collection, TopologyError, WORK_KINDS, ScenarioAdoptionBinding } from './types.js';
import { clone, hashRecord, identity, freshId } from './json.js';
import { assertWorkspace, referencesForCondition, allRecords } from './model.js';
import { effectiveScenario, applyOperations, putOperation, removeOperation, operationIds } from './changes.js';
import { diffWorkspaces } from './diff.js';

const sorted=(ids:string[])=>[...new Set(ids)].sort();
export function findScenario(w:Workspace,id:string):Scenario {
  const exact=w.scenarios.find(s=>s.id===id);
  const candidates=exact?[exact]:w.scenarios.filter(s=>s.kind===id||s.label.toLowerCase()===id.toLowerCase());
  if(candidates.length!==1)throw new TopologyError('SCENARIO_MISSING',`Choose an exact scenario ID; ${id} is missing or ambiguous.`);
  return candidates[0];
}
/** Recorded references, not inferred dependencies or automatic selection. */
export function scenarioRecordRefs(r:ModelRecord):string[] {
  const ids:string[]=[];
  if('sourceRefs'in r)ids.push(...r.sourceRefs);
  if('parentId'in r&&r.parentId)ids.push(r.parentId);
  if('itemId'in r)ids.push(r.itemId);
  if('workItemId'in r)ids.push(r.workItemId);
  if('providerId'in r)ids.push(r.providerId,...r.conditionQuestionIds,...r.evidenceRefs);
  if('from'in r)ids.push(r.from.itemId,r.to.itemId,...[r.from.portId,r.to.portId].filter((id):id is string=>!!id),...referencesForCondition(r.condition));
  if('itemIds'in r)ids.push(...r.itemIds,...r.relationIds,...r.requirementIds);
  return sorted(ids);
}
const GROUPS=[['work','Work: items, jobs, tasks, decisions and joins'],['providers','Providers and capabilities'],['assignments','Provider assignments'],['ports','Named ports and interfaces'],['relations','Relations and routes'],['requirements','Requirements'],['questions','Readiness questions'],['other','Other model records']];
/** Structured provider-route authoring. Existing readiness and evidence are retained. */
export async function createProviderScenario(w:Workspace,options:{label:string;kind:'target'|'what-if';assumption:string;workItemId:string;providerId:string;role:'current'|'preferred';id?:string}):Promise<Scenario>{
  await assertWorkspace(w);
  const {label,kind,assumption,workItemId,providerId,role}=options;
  if(!label.trim()||!assumption.trim()||!['target','what-if'].includes(kind)||!['current','preferred'].includes(role))throw new TopologyError('SCENARIO_INPUT','A name, explicit assumption, projection kind and provider role are required.');
  if(!w.model.items.some(i=>i.id===workItemId&&WORK_KINDS.has(i.kind))||!w.model.items.some(i=>i.id===providerId&&i.kind==='resource'))throw new TopologyError('SCENARIO_INPUT','Select an existing work item and resource provider.');
  const operations:Operation[]=[],assignments=w.model.assignments.filter(a=>a.workItemId===workItemId),selected=assignments.find(a=>a.providerId===providerId);
  for(const a of assignments){const roles=a===selected?[...new Set([...a.roles,role])]:a.roles.filter(r=>r!==role);if(!roles.length)roles.push('alternative');if(JSON.stringify(roles)!==JSON.stringify(a.roles))operations.push({type:'assignment.roles',assignmentId:a.id,expected:clone(a.roles),roles});}
  if(!selected)operations.push({type:'record.put',collection:'assignments',expectedSHA256:'absent',record:{id:freshId('assignment'),workItemId,providerId,roles:[role],readiness:'unknown',scope:assumption,conditionQuestionIds:[],evidenceRefs:[],sourceRefs:[]}});
  const s:Scenario={id:options.id??freshId('scenario'),label:label.trim(),kind,assumptions:[assumption.trim()],operations,sourceRefs:[]};
  await applyOperations(w,[await putOperation(w,'scenarios',s)],{increment:false});
  return s;
}
export async function compareScenario(w:Workspace,scenarioId='current'):Promise<ScenarioComparison> {
  await assertWorkspace(w);
  const s=findScenario(w,scenarioId),baseline=await identity(w);
  const result:ScenarioComparison={scenario:clone(s),scenarioSHA256:await hashRecord(s),baseline,baselineSHA256:await hashRecord(w),projectedIdentity:null,status:s.kind==='current'?'current':'ready',statement:s.kind==='current'?'Current is the operating baseline.':'Scenario projection, not current facts. Assumptions are not readiness or qualification evidence.',groups:GROUPS.map(([id,label])=>({id,label,differences:[]})),affectedIds:[],sourceRefs:sorted(s.sourceRefs),sources:[],diagnostics:[],limitations:['Model comparison and adoption do not execute represented work or contact external services.','Provider preference, assignment, readiness answers and qualified-for-scope evidence are independent. No qualification is created by comparison or preference changes.','Hashes identify records, not authorship, policy acceptance or provider qualification.','Layout is excluded from adoption selections. Scenario operations are never silently rewritten or rebased.']};
  try {
    const projected=await effectiveScenario(w,s.id);result.projectedIdentity=await identity(projected);
    for(const d of diffWorkspaces(w,projected)) {
      const rows=[d.before,d.after].filter((r):r is ModelRecord=>!!r) as ModelRecord[];
      const record=(d.after??d.before) as ModelRecord;
      const group=d.collection==='items'?('kind'in record&&record.kind==='resource'?'providers':'kind'in record&&['job','task','decision','join'].includes(record.kind)?'work':'other'):GROUPS.some(([id])=>id===d.collection)?d.collection:'other';
      const difference:ScenarioDifference={...clone(d),key:`${d.collection}/${d.id}`,affectedIds:sorted([d.id,...rows.flatMap(scenarioRecordRefs)]),sourceRefs:sorted(rows.flatMap(r=>'sourceRefs'in r?r.sourceRefs:[]))};
      result.groups.find(g=>g.id===group)!.differences.push(difference);
    }
    result.affectedIds=sorted(result.groups.flatMap(g=>g.differences.flatMap(d=>d.affectedIds)));
    result.sourceRefs=sorted([...result.sourceRefs,...result.groups.flatMap(g=>g.differences.flatMap(d=>d.sourceRefs)),...result.affectedIds.filter(id=>w.sources.some(s=>s.id===id))]);
  } catch(e) {
    if(!(e instanceof TopologyError))throw e;
    result.status='stale';
    result.affectedIds=sorted(s.operations.flatMap(operationIds));
    const touched=allRecords(w).filter(r=>result.affectedIds.includes(r.id));
    result.affectedIds=sorted([...result.affectedIds,...touched.flatMap(scenarioRecordRefs)]);
    result.sourceRefs=sorted([...result.sourceRefs,...touched.flatMap(r=>'sourceRefs'in r?r.sourceRefs:[]),...result.affectedIds.filter(id=>w.sources.some(s=>s.id===id))]);
    const path=e.issues.find(i=>/^operations\/\d+$/.test(i.path))?.path;
    const index=path?Number(path.split('/')[1]):undefined;
    result.diagnostics=[{code:e.code,message:e.message,issues:clone(e.issues),...(index!==undefined?{operationIndex:index,operation:clone(s.operations[index])}:{})}];
  }
  result.sources=clone(w.sources.filter(s=>result.sourceRefs.includes(s.id)).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0));
  return result;
}
/** Build a candidate subset with exact Current record preconditions. Validation never adds operations. */
export async function scenarioAdoptionSelection(w:Workspace,comparison:ScenarioComparison,keys:string[]):Promise<{operations:Operation[];binding:ScenarioAdoptionBinding;scopeIds:string[]}> {
  if(await hashRecord(w)!==comparison.baselineSHA256||await hashRecord(findScenario(w,comparison.scenario.id))!==comparison.scenarioSHA256)throw new TopologyError('STALE_TARGET','The compared baseline or scenario changed. Compare again.',4);
  if(comparison.status==='stale')throw new TopologyError('SCENARIO_STALE','Scenario replay failed. Review its original operations; adoption is disabled.',4,comparison.diagnostics.flatMap(d=>d.issues));
  if(comparison.scenario.kind==='current'||!keys.length||new Set(keys).size!==keys.length)throw new TopologyError('SCENARIO_SELECTION','Select one or more distinct projected record differences.');
  const differences=comparison.groups.flatMap(g=>g.differences),selected=sorted(keys).map(key=>{const d=differences.find(d=>d.key===key);if(!d)throw new TopologyError('SCENARIO_SELECTION',`Unknown difference ${key}.`);return d;});
  const operations:Operation[]=[];
  for(const d of [...selected.filter(d=>d.change==='removed'),...selected.filter(d=>d.change!=='removed')])operations.push(d.change==='removed'?await removeOperation(w,d.collection as Collection,d.id):await putOperation(w,d.collection as Collection,d.after as ModelRecord));
  try{await applyOperations(w,operations);}catch(e){if(!(e instanceof TopologyError))throw e;const ids=sorted(e.issues.flatMap(i=>i.ids??[]));const dependent=differences.filter(d=>!keys.includes(d.key)&&d.affectedIds.some(id=>ids.includes(id))).map(d=>d.key);throw new TopologyError('SCENARIO_DEPENDENCY',`Selected records are not a valid standalone change: ${e.message} Review and explicitly select dependent differences${dependent.length?': '+dependent.join(', '):' or revise the selection'}. No scope was added.`,3,e.issues);}
  const affectedIds=sorted(selected.flatMap(d=>d.affectedIds));
  return{operations,binding:{scenarioId:comparison.scenario.id,scenarioSHA256:comparison.scenarioSHA256,baselineSHA256:comparison.baselineSHA256,selectedDifferenceKeys:sorted(keys),affectedIds},scopeIds:sorted([...affectedIds,comparison.scenario.id])};
}
