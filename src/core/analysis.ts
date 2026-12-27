import { Workspace, Condition, Assignment, Analysis, Finding, Relation, RelationKind, WORK_KINDS, TopologyError } from './types.js';
import { currentAssignment, inheritedBoundary } from './model.js';
import { stableId } from './json.js';
import { effectiveScenario } from './changes.js';
export type Truth = 'true' | 'false' | 'unknown';
export function evaluateCondition(w:Workspace,c?:Condition):Truth{
  if(!c)return'true';
  if('questionId'in c){const q=w.model.questions.find(q=>q.id===c.questionId);if(!q)return'unknown';if(c.equals===null)return q.answer===null?'true':'false';if(q.answer===null)return'unknown';return q.answer===c.equals?'true':'false';}
  const results=('all'in c?c.all:c.any).map(c=>evaluateCondition(w,c));
  return'all'in c?(results.includes('false')?'false':results.includes('unknown')?'unknown':'true'):(results.includes('true')?'true':results.includes('unknown')?'unknown':'false');
}
export function assignmentEligibility(w:Workspace,a:Assignment):Truth{
  if(a.readiness==='unavailable')return'false';
  const conditions=a.conditionQuestionIds.map(id=>w.model.questions.find(q=>q.id===id));
  if(conditions.some(q=>q?.answer===false))return'false';
  if(conditions.some(q=>!q||q.answer===null||q.valueType!=='boolean'))return'unknown';
  return a.readiness==='unknown'?'unknown':'true';
}
export function stronglyConnected(ids:string[],edges:{from:string;to:string}[]):string[][]{
  const out=new Map(ids.map(id=>[id,[] as string[]])),rev=new Map(ids.map(id=>[id,[] as string[]]));
  for(const e of edges){out.get(e.from)?.push(e.to);rev.get(e.to)?.push(e.from);}
  const visited=new Set<string>(),order:string[]=[];
  for(const root of ids){if(visited.has(root))continue;const stack:[string,boolean][]=[[root,false]];
    while(stack.length){const[id,done]=stack.pop()!;if(done){order.push(id);continue;}if(visited.has(id))continue;visited.add(id);stack.push([id,true]);for(const next of out.get(id)??[])if(!visited.has(next))stack.push([next,false]);}}
  visited.clear();const groups:string[][]=[];
  for(const root of order.reverse()){if(visited.has(root))continue;const group:string[]=[],stack=[root];visited.add(root);while(stack.length){const id=stack.pop()!;group.push(id);for(const next of rev.get(id)??[])if(!visited.has(next)){visited.add(next);stack.push(next);}}groups.push(group.sort());}
  return groups;
}
export function edgeEligibility(w:Workspace,r:Relation):Truth{
  const state=evaluateCondition(w,r.condition);const from=w.model.items.find(i=>i.id===r.from.itemId);
  if(from?.kind==='decision'&&from.decisionPolicy!=='inclusive'){
    const outgoing=w.model.relations.filter(e=>e.from.itemId===from.id&&e.kind==='sequence');
    if(outgoing.filter(e=>evaluateCondition(w,e.condition)==='true').length>1&&state!=='false')return'unknown';
  }
  return state;
}
export function flowCoverage(w:Workspace):Record<string,Truth>{
  const work=w.model.items.filter(i=>WORK_KINDS.has(i.kind));const edges=w.model.relations.filter(r=>r.kind==='sequence');
  const incoming=new Map(work.map(i=>[i.id,edges.filter(r=>r.to.itemId===i.id)]));const state:Record<string,Truth>={};
  for(const i of work){const a=currentAssignment(w,i.id);state[i.id]=incoming.get(i.id)!.length?'unknown':a?assignmentEligibility(w,a):'true';}
  // Finite fixed-point model, not scheduling or proof of execution. Rework edges are deliberately excluded.
  for(let n=0;n<work.length;n++){let changed=false;
    for(const i of work){const ins=incoming.get(i.id)!;if(!ins.length)continue;
      const choices=ins.map(r=>{const source=state[r.from.itemId]??'unknown',edge=edgeEligibility(w,r);return source==='false'||edge==='false'?'false':source==='unknown'||edge==='unknown'?'unknown':'true';});
      let next:Truth;
      if(i.kind==='join'&&i.joinPolicy==='any')next=choices.includes('true')?'true':choices.includes('unknown')?'unknown':'false';
      else if(i.kind!=='join'&&ins.length>1)next='unknown';
      else next=choices.includes('false')?'false':choices.includes('unknown')?'unknown':'true';
      const a=currentAssignment(w,i.id);if(a){const q=assignmentEligibility(w,a);if(q==='false')next='false';else if(q==='unknown'&&next!=='false')next='unknown';}
      if(next!==state[i.id]){state[i.id]=next;changed=true;}}
    if(!changed)break;
  }
  return state;
}
export function tracePaths(w:Workspace,start:string,maxPaths=32,maxDepth=40){
  if(!w.model.items.some(i=>i.id===start))throw new TopologyError('NOT_FOUND','Path start is not in the workspace.');
  const edges=w.model.relations.filter(r=>r.kind==='sequence'||r.kind==='transfers');const paths:{ids:string[];edgeIds:string[];eligibility:Truth;end:'terminal'|'cycle'|'limit'}[]=[];
  const stack:{id:string;ids:string[];edgeIds:string[];eligibility:Truth}[]=[{id:start,ids:[start],edgeIds:[],eligibility:'true'}];let limited=false,steps=0;
  while(stack.length&&paths.length<maxPaths&&++steps<20000){const p=stack.pop()!;const next=edges.filter(e=>e.from.itemId===p.id&&edgeEligibility(w,e)!=='false');
    if(!next.length||p.ids.length>=maxDepth){paths.push({...p,end:p.ids.length>=maxDepth?'limit':'terminal'});if(p.ids.length>=maxDepth)limited=true;continue;}
    for(const e of next){const id=e.to.itemId;const eligibility=p.eligibility==='unknown'||edgeEligibility(w,e)==='unknown'?'unknown':'true';if(p.ids.includes(id)){paths.push({ids:[...p.ids,id],edgeIds:[...p.edgeIds,e.id],eligibility,end:'cycle'});continue;}stack.push({id,ids:[...p.ids,id],edgeIds:[...p.edgeIds,e.id],eligibility});}}
  return{paths:paths.slice(0,maxPaths),limited:limited||stack.length>0,scope:'Bounded possible model paths, not executed work. Joins require the separate coverage assessment.'};
}
export async function analyze(w:Workspace,scenario='current',kinds?:RelationKind[]):Promise<Analysis>{
  const s=w.scenarios.find(s=>s.id===scenario||s.kind===scenario||s.label.toLowerCase()===scenario.toLowerCase());
  if(!s)throw new TopologyError('SCENARIO_MISSING','Unknown scenario.');
  const d=await effectiveScenario(w,s.id);return analyzeEffective(d,s.id,kinds);
}
export function analyzeEffective(d:Workspace,scenarioId='scenario:current',kinds?:RelationKind[]):Analysis{
  const edges=d.model.relations.filter(r=>!kinds||kinds.includes(r.kind));const items=d.model.items,byId=new Map(items.map(i=>[i.id,i]));const findings:Finding[]=[];
  const scope=`${scenarioId}; ${kinds?.join(', ')??'typed relationship families'}; recorded workspace only`;
  const add=(code:string,title:string,detail:string,ids:string[],severity:'info'|'warning'='info')=>{const clean=[...new Set(ids)].sort();findings.push({id:stableId('finding',code+clean.join('|')),code,severity,title,detail,itemIds:clean,sourceRefs:[...new Set(clean.flatMap(id=>byId.get(id)?.sourceRefs??[]))],scope});};
  const degrees:Analysis['degrees']=Object.fromEntries(items.map(i=>[i.id,{incoming:0,outgoing:0}]));
  for(const e of edges){if(e.kind==='contains')continue;degrees[e.from.itemId].outgoing++;degrees[e.to.itemId].incoming++;}
  const graph=new Map(items.map(i=>[i.id,[] as string[]]));for(const e of edges){graph.get(e.from.itemId)?.push(e.to.itemId);graph.get(e.to.itemId)?.push(e.from.itemId);}
  for(const a of d.model.assignments){graph.get(a.workItemId)?.push(a.providerId);graph.get(a.providerId)?.push(a.workItemId);}
  let components=0;const visited=new Set<string>();for(const i of items){if(visited.has(i.id))continue;components++;const stack=[i.id];while(stack.length){const id=stack.pop()!;if(visited.has(id))continue;visited.add(id);stack.push(...(graph.get(id)??[]).filter(x=>!visited.has(x)));}}
  if(components>1)add('DISCONNECTED','Separate modeled areas',`${components} components are disconnected in this workspace. This may be intentional or incomplete coverage.`,[]);
  for(const family of ['depends-on','sequence','rework'] as const){if(kinds&&!kinds.includes(family))continue;const selected=edges.filter(r=>r.kind===family);const groups=stronglyConnected(items.map(i=>i.id),selected.map(e=>({from:e.from.itemId,to:e.to.itemId})));
    for(const g of groups)if(g.length>1||selected.some(r=>r.from.itemId===g[0]&&r.to.itemId===g[0]))add(family==='rework'?'REWORK_LOOP':family==='sequence'?'PROCESS_CYCLE':'DEPENDENCY_CYCLE',family==='rework'?'Explicit rework loop':family==='sequence'?'Process sequence cycle':'Dependency cycle',family==='rework'?'An intentional rework relation is not automatically an invalid dependency.':'Review the cycle in this relation family; other edge kinds were not mixed into it.',g,family==='rework'?'info':'warning');}
  let crossings=0;
  for(const r of edges){if(r.kind==='contains')continue;const from=byId.get(r.from.itemId)!,to=byId.get(r.to.itemId)!;const a=inheritedBoundary(d,from),b=inheritedBoundary(d,to);
    const crossing=(['ownership','location','audience'] as const).filter(k=>a?.[k]&&b?.[k]&&a[k]!=='unknown'&&b[k]!=='unknown'&&a[k]!==b[k]);
    if(crossing.length){crossings++;add('BOUNDARY_CROSSING',r.label??'Boundary crossing',crossing.map(k=>`${k}: ${a![k]} → ${b![k]}`).join('; ')+'. Third-party ownership alone does not mean data left this computer.',[from.id,to.id]);}
    const fromPort=d.model.ports.find(p=>p.id===r.from.portId),toPort=d.model.ports.find(p=>p.id===r.to.portId);
    if(fromPort?.contractRef&&toPort?.contractRef&&fromPort.contractRef!==toPort.contractRef)add('CONTRACT_MISMATCH','Different handoff contracts',`Output references ${fromPort.contractRef}; input references ${toPort.contractRef}. Compatibility is not established by a connecting line.`,[from.id,to.id],'warning');
  }
  for(const i of items){const deg=degrees[i.id];
    if(deg.outgoing>=8)add('HIGH_FAN_OUT','Broad downstream reach',`${i.label} has ${deg.outgoing} outgoing relationships in the selected scope. Shared foundations may intentionally have high reach.`,[i.id]);
    if(deg.incoming>=8)add('HIGH_FAN_IN','Concentrated inbound relationships',`${i.label} has ${deg.incoming} incoming relationships. Degree alone is not measured workload or a bottleneck.`,[i.id]);
    if(i.kind==='job'&&!currentAssignment(d,i.id))add('UNASSIGNED_JOB','Job has no current provider','The required outcome is recorded, but no current assignment is selected.',[i.id],'warning');
    if(WORK_KINDS.has(i.kind)&&!i.terminal&&!edges.some(r=>r.from.itemId===i.id&&r.kind!=='rework'&&r.kind!=='contains')&&!items.some(x=>x.parentId===i.id))add('MISSING_CONSUMER','No next step modeled',`${i.label} has no modeled downstream handoff. Mark it terminal or record the intended consumer; this is not proof that real work is unused.`,[i.id]);
    if(i.kind==='decision'&&i.decisionPolicy!=='inclusive'){
      const outgoing=edges.filter(r=>r.from.itemId===i.id&&r.kind==='sequence');const matches=outgoing.filter(r=>evaluateCondition(d,r.condition)==='true');
      if(matches.length>1)add('AMBIGUOUS_DECISION','Several exclusive branches match','No route is selected automatically. Make conditions mutually exclusive or choose an inclusive decision.',[i.id],'warning');
      if(!outgoing.length)add('MISSING_BRANCH','Decision has no branches','Connect the supported outcomes, including unresolved cases.',[i.id],'warning');
    }
  }
  for(const p of d.model.ports)if(p.direction!=='in'&&!edges.some(r=>r.from.portId===p.id))add('UNUSED_OUTPUT','Named output has no consumer',`${p.label} is not explicitly connected in this workspace. An item-level relationship does not prove use of this named port.`,[p.itemId]);
  for(const q of d.model.questions)if(q.answer===null)add('UNRESOLVED_READINESS','Unresolved question',q.prompt,[q.workItemId],'warning');
  for(const a of d.model.assignments){
    if(a.roles.includes('current')&&assignmentEligibility(d,a)!=='true')add('UNCERTAIN_ASSIGNMENT','Current route is not established',`${byId.get(a.providerId)?.label}: ${a.readiness}; condition eligibility ${assignmentEligibility(d,a)}. A selected provider is not automatically qualified.`,[a.workItemId,a.providerId],'warning');
    if(a.temporary)add('TEMPORARY_ROUTE','Temporary route retained',`${a.temporary.reason} Review trigger: ${a.temporary.reviewTrigger} Replacement: ${a.temporary.replacementCondition} Nothing is disabled automatically.`,[a.workItemId,a.providerId]);
  }
  const providers=new Map<string,Set<string>>();for(const a of d.model.assignments.filter(a=>a.roles.includes('current'))){if(!providers.has(a.providerId))providers.set(a.providerId,new Set());providers.get(a.providerId)!.add(a.workItemId);}
  for(const[id,jobs]of providers)if(jobs.size>=3)add('PROVIDER_CONCENTRATION','Several jobs rely on one provider',`${byId.get(id)?.label} is current for ${jobs.size} jobs/tasks. This is structural concentration, not a proven throughput bottleneck.`,[id,...jobs]);
  const capabilities=new Map<string,string[]>();for(const i of items.filter(i=>i.kind==='resource'&&i.lifecycle!=='frozen'&&i.lifecycle!=='deprecated'))for(const c of i.capabilities??[]){if(!capabilities.has(c))capabilities.set(c,[]);capabilities.get(c)!.push(i.id);}
  const pairs=new Map<string,Set<string>>();let comparisons=0,overlapLimited=false;
  outer:for(const[c,list]of capabilities)for(let i=0;i<list.length;i++)for(let j=i+1;j<list.length;j++){if(++comparisons>20000){overlapLimited=true;break outer;}const key=[list[i],list[j]].sort().join('|');if(!pairs.has(key))pairs.set(key,new Set());pairs.get(key)!.add(c);}
  for(const[key,shared]of pairs){const[a,b]=key.split('|');const aa=d.model.assignments.filter(x=>x.providerId===a),bb=d.model.assignments.filter(x=>x.providerId===b);const intentional=aa.some(x=>bb.some(y=>x.workItemId===y.workItemId&&(x.temporary||y.temporary||x.roles.includes('alternative')||y.roles.includes('alternative'))));
    add(intentional?'INTENTIONAL_ALTERNATIVE':'CAPABILITY_OVERLAP',intentional?'Intentional alternative coverage':'Capability overlap to review',`Shared declared capabilities: ${[...shared].sort().join(', ')}. ${intentional?'An explicit alternative or temporary assignment explains this overlap.':'Compare actual scope, unique capabilities and consumers before considering consolidation.'}`,[a,b],intentional?'info':'warning');}
  const limits=['Findings describe the supplied model, not a live discovery of the organization.','Readiness and reported evidence are not independently authenticated.','Path eligibility is not execution, timing, capacity, or a release approval.'];if(overlapLimited)limits.push('Overlap comparison budget reached; narrow the scope for a complete comparison.');
  return{scenarioId,findings:findings.sort((a,b)=>a.severity===b.severity?a.id.localeCompare(b.id):a.severity==='warning'?-1:1),metrics:{items:items.length,relations:edges.length,jobs:items.filter(i=>i.kind==='job').length,resources:items.filter(i=>i.kind==='resource').length,unresolved:d.model.questions.filter(q=>q.answer===null).length,temporary:d.model.assignments.filter(a=>a.temporary).length,components,boundaryCrossings:crossings},degrees,scope,limitations:limits};
}
