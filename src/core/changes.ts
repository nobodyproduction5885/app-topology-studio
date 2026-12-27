import { Workspace, Operation, Proposal, ChangePlan, ModelRecord, Collection, TopologyError, Source } from './types.js';
import { clone, hashRecord, semanticDigest, identity, equal, freshId, parseJSON, canonical } from './json.js';
import { assertWorkspace, allRecords, records } from './model.js';
import { validateShape, validateSchema, SCHEMAS } from './schema.js';
import { diffWorkspaces } from './diff.js';
import { compareScenario, findScenario, scenarioAdoptionSelection } from './scenarios.js';
import { compareTemplate, templateAdoptionSelection, recordTemplateAdoption } from './template-reconciliation.js';
import { TemplateComparison } from './types.js';
/** Restore saved content under a new revision so older plans stay stale; storage generation is separate. */
export function historySnapshot(rows:Workspace[],current:Workspace):Workspace {
  if(!rows.length)throw new TopologyError('HISTORY_EMPTY','No saved workspace snapshot.');
  const next=clone(rows[rows.length-1]);next.workspace.revision=current.workspace.revision+1;return next;
}
function expect(actual:unknown,expected:unknown,id:string):void{if(!equal(actual,expected))throw new TopologyError('STALE_TARGET',`The expected value for ${id} changed.`,4);}
function target<T extends {id:string}>(rows:T[],id:string):T{const r=rows.find(r=>r.id===id);if(!r)throw new TopologyError('TARGET_MISSING',`Missing target ${id}.`,4);return r;}
export function operationIds(op:Operation):string[]{
  if(op.type==='question.answer')return[op.questionId];if(op.type==='assignment.roles')return[op.assignmentId];
  if(op.type==='item.add')return[op.item.id,...(op.item.parentId?[op.item.parentId]:[])];
  if(op.type==='relation.add')return[op.relation.id,op.relation.from.itemId,op.relation.to.itemId,...(op.relation.from.portId?[op.relation.from.portId]:[]),...(op.relation.to.portId?[op.relation.to.portId]:[])];
  if(op.type==='item.rename'||op.type==='item.remove')return[op.itemId];if(op.type==='relation.remove')return[op.relationId];
  if(op.type==='layout.position')return[op.itemId,op.viewId];if(op.type==='record.remove')return[op.id];
  const r=op.record;const ids=[r.id];if('workItemId'in r)ids.push(r.workItemId);if('providerId'in r)ids.push(r.providerId);if('itemId'in r)ids.push(r.itemId);if('parentId'in r&&r.parentId)ids.push(r.parentId);if('from'in r)ids.push(r.from.itemId,r.to.itemId);return ids;
}
export async function applyOperations(input:Workspace,operations:Operation[],options:{increment?:boolean;allowSourceRefresh?:boolean}={}):Promise<Workspace>{
  const w=clone(input);
  for(const [index,op] of operations.entries()){
    const shape=validateSchema({$ref:'core.schema.json#/$defs/operation'},op,{trusted:true,registry:SCHEMAS});
    if(shape.length)throw new TopologyError('INVALID_OPERATION',shape[0].message,2,shape);
    try {
    switch(op.type){
      case'question.answer':{const q=target(w.model.questions,op.questionId);expect(q.answer,op.expected,q.id);q.answer=op.answer;break;}
      case'assignment.roles':{const a=target(w.model.assignments,op.assignmentId);expect(a.roles,op.expected,a.id);a.roles=clone(op.roles);break;}
      case'item.rename':{const i=target(w.model.items,op.itemId);expect(i.label,op.expected,i.id);i.label=op.label;break;}
      case'item.add':{if(allRecords(w).some(x=>x.id===op.item.id))throw new TopologyError('DUPLICATE_ID','Item ID already exists.');w.model.items.push(clone(op.item));break;}
      case'relation.add':{if(allRecords(w).some(x=>x.id===op.relation.id))throw new TopologyError('DUPLICATE_ID','Relation ID already exists.');w.model.relations.push(clone(op.relation));break;}
      case'item.remove':case'relation.remove':{const rows=op.type==='item.remove'?w.model.items:w.model.relations;const id=op.type==='item.remove'?op.itemId:op.relationId;const r=target(rows as ModelRecord[],id);expect(await hashRecord(r),op.expectedSHA256,id);rows.splice(rows.findIndex(x=>x.id===id),1);for(const v of w.views){v.positions=v.positions.filter(p=>p.itemId!==id);v.collapsedIds=v.collapsedIds.filter(x=>x!==id);}break;}
      case'layout.position':{target(w.model.items,op.itemId);const v=target(w.views,op.viewId);const p=v.positions.find(p=>p.itemId===op.itemId);if(p){p.x=op.x;p.y=op.y;p.pinned=true;}else v.positions.push({itemId:op.itemId,x:op.x,y:op.y,pinned:true});break;}
      case'record.put':{
        const rows=records(w,op.collection);const prior=rows.find(r=>r.id===op.record.id);
        if(op.expectedSHA256==='absent'){if(prior||allRecords(w).some(x=>x.id===op.record.id))throw new TopologyError('TARGET_EXISTS',`Record ${op.record.id} already exists.`,4);}
        else{if(!prior)throw new TopologyError('TARGET_MISSING','Expected record is absent.',4);expect(await hashRecord(prior),op.expectedSHA256,prior.id);}
        if(op.collection==='sources'&&!options.allowSourceRefresh){const s=op.record as Source;if((prior&&(prior as Source).kind!=='manual')||s.kind!=='manual'||(s.status&&s.status!=='unknown'&&s.status!=='proposed'))throw new TopologyError('SOURCE_AUTHORITY','Change proposals cannot rewrite imported sources or grant accepted status.',3);}
        if(prior)rows[rows.indexOf(prior)]=clone(op.record);else rows.push(clone(op.record));break;
      }
      case'record.remove':{const rows=records(w,op.collection);const r=target(rows,op.id);expect(await hashRecord(r),op.expectedSHA256,r.id);if(op.collection==='sources'&&(r as Source).kind!=='manual')throw new TopologyError('SOURCE_AUTHORITY','Imported source retirement requires a reviewed import, not a generic proposal.',3);rows.splice(rows.indexOf(r),1);if(op.collection==='items')for(const v of w.views){v.positions=v.positions.filter(p=>p.itemId!==op.id);v.collapsedIds=v.collapsedIds.filter(x=>x!==op.id);}break;}
    }
    }catch(e){if(e instanceof TopologyError)throw new TopologyError(e.code,e.message,e.exitCode,[...e.issues,{code:e.code,path:`operations/${index}`,message:e.message,ids:operationIds(op)}]);throw e;}
  }
  if(options.increment!==false)w.workspace.revision++;
  return assertWorkspace(w);
}
export async function effectiveScenario(w:Workspace,scenarioId='current'):Promise<Workspace>{
  const s=findScenario(w,scenarioId);
  return s.kind==='current'?clone(w):applyOperations(w,s.operations,{increment:false});
}
export async function draftProposal(w:Workspace,operations:Operation[],scopeIds:string[],rationale:string,id=freshId('proposal')):Promise<Proposal>{
  return{format:'nobodyworld.topology.changes',formatVersion:1,id,base:await identity(w),scopeIds:[...new Set(scopeIds)].sort(),rationale,operations:clone(operations),recommendations:[]};
}
export async function reviewChanges(w:Workspace,proposal:unknown):Promise<ChangePlan>{
  await assertWorkspace(w);parseJSON(canonical(proposal));const errors=validateShape('changes',proposal);if(errors.length)throw new TopologyError('INVALID_PROPOSAL',errors[0].message,2,errors);
  const p=proposal as Proposal;expect(await identity(w),p.base,'workspace baseline');
  if(p.scenarioAdoption&&p.templateAdoption)throw new TopologyError('INVALID_PROPOSAL','A proposal cannot combine scenario and template adoption.');
  let templateComparison:TemplateComparison|undefined;
  if(p.templateAdoption){
    const b=p.templateAdoption;expect(await hashRecord(w),b.baselineSHA256,'exact template adoption baseline including layout');
    const selected=await templateAdoptionSelection(w,b.instanceId,b.candidate,b.selectedDifferenceKeys);
    expect(selected.binding,b,'template selection binding');expect(selected.operations,p.operations,'selected template operations');expect(selected.scopeIds,p.scopeIds,'selected template scope');templateComparison=selected.comparison;
  }
  if(p.scenarioAdoption){
    const b=p.scenarioAdoption;
    expect(await hashRecord(w),b.baselineSHA256,'exact scenario adoption baseline including layout');
    expect(await hashRecord(findScenario(w,b.scenarioId)),b.scenarioSHA256,'scenario record');
    const selected=await scenarioAdoptionSelection(w,await compareScenario(w,b.scenarioId),b.selectedDifferenceKeys);
    expect(selected.binding,b,'scenario selection binding');expect(selected.operations,p.operations,'selected scenario operations');expect(selected.scopeIds,p.scopeIds,'selected scenario scope');
  }
  const scope=new Set(p.scopeIds);
  for(const op of p.operations)for(const id of operationIds(op))if(!scope.has(id))throw new TopologyError('SCOPE_EXPANSION',`Operation target/reference ${id} is outside the reviewed scope.`,3);
  let result=await applyOperations(w,p.operations);
  if(p.templateAdoption&&templateComparison)result=await assertWorkspace(recordTemplateAdoption(result,p.templateAdoption,templateComparison));
  const plan:ChangePlan={format:'nobodyworld.topology.plan',formatVersion:1,base:await identity(w),baselineSHA256:await hashRecord(w),proposal:clone(p),proposalSHA256:await hashRecord(p),resultSemanticSHA256:await semanticDigest(result),changes:diffWorkspaces(w,result,true),planSHA256:''};
  plan.planSHA256=await hashRecord(plan);return plan;
}
export async function draftScenarioAdoption(w:Workspace,scenarioId:string,keys:string[],rationale='Reviewed adoption of selected projection records into Current; model change only.',id?:string):Promise<Proposal>{
  const selected=await scenarioAdoptionSelection(w,await compareScenario(w,scenarioId),keys);
  const proposal=await draftProposal(w,selected.operations,selected.scopeIds,rationale,id);
  proposal.scenarioAdoption=selected.binding;await reviewChanges(w,proposal);return proposal;
}
export async function draftTemplateAdoption(w:Workspace,instanceId:string,candidate:unknown,keys:string[],rationale='Reviewed adoption of selected template records into Current. Local overrides and conflicts remain; qualification is not transferred.',id?:string):Promise<Proposal>{
  const selected=await templateAdoptionSelection(w,instanceId,candidate,keys);
  const proposal=await draftProposal(w,selected.operations,selected.scopeIds,rationale,id);
  proposal.templateAdoption=selected.binding;await reviewChanges(w,proposal);return proposal;
}
export async function applyPlan(w:Workspace,value:unknown,expectedPlanSHA256:string):Promise<Workspace>{
  if(!/^[a-f0-9]{64}$/.test(expectedPlanSHA256))throw new TopologyError('PLAN_DIGEST','An explicit reviewed plan SHA-256 is required.');
  if(!value||typeof value!=='object'||Array.isArray(value))throw new TopologyError('INVALID_PLAN','Expected plan object.');
  parseJSON(canonical(value));const plan=value as ChangePlan;
  const allowed=['format','formatVersion','base','baselineSHA256','proposal','proposalSHA256','resultSemanticSHA256','changes','planSHA256'];
  if(Object.keys(plan).some(k=>!allowed.includes(k))||allowed.some(k=>!Object.prototype.hasOwnProperty.call(plan,k))||plan.format!=='nobodyworld.topology.plan'||plan.formatVersion!==1)throw new TopologyError('INVALID_PLAN','Unsupported or malformed plan.');
  const check=clone(plan);check.planSHA256='';const digest=await hashRecord(check);
  expect(digest,expectedPlanSHA256,'reviewed plan');expect(plan.planSHA256,digest,'plan digest');
  expect(await hashRecord(w),plan.baselineSHA256,'exact baseline including layout');
  const fresh=await reviewChanges(w,plan.proposal);expect(fresh,plan,'regenerated plan');
  const result=await applyOperations(w,plan.proposal.operations),b=plan.proposal.templateAdoption;
  return b?assertWorkspace(recordTemplateAdoption(result,b,await compareTemplate(w,b.instanceId,b.candidate))):result;
}
export async function putOperation(w:Workspace,collection:Collection,record:ModelRecord):Promise<Operation>{const prior=records(w,collection).find(r=>r.id===record.id);return{type:'record.put',collection,record:clone(record),expectedSHA256:prior?await hashRecord(prior):'absent'};}
export async function removeOperation(w:Workspace,collection:Collection,id:string):Promise<Operation>{return{type:'record.remove',collection,id,expectedSHA256:await hashRecord(target(records(w,collection),id))};}
export async function removalOperations(w:Workspace,itemIds:string[]):Promise<Operation[]>{
  const ids=new Set(itemIds);let changed=true;while(changed){changed=false;for(const i of w.model.items)if(i.parentId&&ids.has(i.parentId)&&!ids.has(i.id)){ids.add(i.id);changed=true;}}
  const ops:Operation[]=[];const questions=new Set(w.model.questions.filter(q=>ids.has(q.workItemId)).map(q=>q.id));const ports=new Set(w.model.ports.filter(p=>ids.has(p.itemId)).map(p=>p.id));
  const relationIds=new Set(w.model.relations.filter(r=>ids.has(r.from.itemId)||ids.has(r.to.itemId)||Boolean(r.from.portId&&ports.has(r.from.portId))||Boolean(r.to.portId&&ports.has(r.to.portId))).map(r=>r.id));
  for(const r of w.model.relations)if(r.condition){const text=canonical(r.condition);if([...questions].some(q=>text.includes(JSON.stringify(q))))relationIds.add(r.id);}
  for(const id of relationIds)ops.push(await removeOperation(w,'relations',id));
  for(const a of w.model.assignments)if(ids.has(a.workItemId)||ids.has(a.providerId)||a.conditionQuestionIds.some(q=>questions.has(q)))ops.push(await removeOperation(w,'assignments',a.id));
  for(const [collection,rows] of [['requirements',w.model.requirements],['questions',w.model.questions],['ports',w.model.ports]] as const)for(const r of rows)if('workItemId'in r?ids.has(r.workItemId):ids.has(r.itemId))ops.push(await removeOperation(w,collection,r.id));
  for(const t of w.model.templates)if(t.itemIds.some(id=>ids.has(id)))ops.push(await removeOperation(w,'templates',t.id));
  for(const id of ids)ops.push(await removeOperation(w,'items',id));
  // Scenarios remain visible and may become stale; they are not silently rewritten or deleted.
  return ops;
}
