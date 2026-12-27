import {Workspace, ProcessTemplate, TemplateInstanceReceipt, TemplateRecordIdentity, TemplateComparison, TemplateDifference, TemplateAdoptionBinding, TemplateReconciliationReceipt, ModelRecord, Model, Assignment, Source, Operation, MODEL_COLLECTIONS, TopologyError} from './types.js';
import {clone, canonical, equal, hashRecord, identity, jsonValue, plain} from './json.js';
import {assertWorkspace, allRecords, records} from './model.js';
import {validateTemplate} from './templates.js';
import {applyOperations, putOperation, removeOperation} from './changes.js';
import {scenarioRecordRefs} from './scenarios.js';

const TEMPLATES='nobodyworld.templates', INSTANCES='nobodyworld.template-instances', HISTORY='nobodyworld.template-reconciliations';
const sorted=(ids:string[])=>[...new Set(ids)].sort();
const same=(a:unknown,b:unknown)=>equal(a??null,b??null);
const fail=(message:string):never=>{throw new TopologyError('TEMPLATE_IDENTITY',message,4);};
const collections=[...MODEL_COLLECTIONS,'sources'] as const;

export function templateInstances(w:Workspace):TemplateInstanceReceipt[]{
  const value=w.extensions[INSTANCES];if(value===undefined)return [];
  if(!Array.isArray(value))return fail('Template instance receipts must be an array.');
  const ids=new Set<string>();
  for(const r of value){
    if(!plain(r)||typeof r.id!=='string'||!(/^[A-Za-z][A-Za-z0-9:._-]{0,70}$/).test(r.id)||typeof r.templateId!=='string'||!Number.isSafeInteger(r.revision)||(r.revision as number)<1||typeof r.digest!=='string'||!(/^[a-f0-9]{64}$/).test(r.digest)||ids.has(r.id))return fail('Missing, malformed or duplicate instance receipt; identity is ambiguous.');
    ids.add(r.id);
  }
  return clone(value) as unknown as TemplateInstanceReceipt[];
}

function remap<T>(value:T,map:Map<string,string>):T{
  function visit(v:unknown,key=''):unknown{
    if(Array.isArray(v))return v.map(x=>visit(x,key));
    if(plain(v))return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,visit(x,k)]));
    return typeof v==='string'&&(key==='id'||key.endsWith('Id')||key.endsWith('Ids')||key.endsWith('Refs'))?map.get(v)??v:v;
  }
  return visit(value) as T;
}
function normalizeAssignment(record:ModelRecord,base?:ModelRecord):ModelRecord{
  const r=clone(record);
  if('providerId'in r){
    const b=base as Assignment|undefined;
    if(r.readiness==='qualified-for-scope'||!b||r.providerId!==b.providerId||r.workItemId!==b.workItemId||r.scope!==b.scope){r.readiness='unknown';r.evidenceRefs=[];}
  }
  return r;
}
function instantiatedRecord(record:ModelRecord,map:Map<string,string>):ModelRecord{
  const r=remap(record,map);if('providerId'in r&&r.readiness==='qualified-for-scope'){r.readiness='unknown';r.evidenceRefs=[];}return r;
}
function checkMap(value:unknown):TemplateRecordIdentity[]{
  if(!Array.isArray(value))return fail('Receipt is missing its explicit record identity map.');
  const keys=new Set<string>(),ids=new Set<string>();
  for(const r of value){
    if(!plain(r)||!collections.includes(r.collection as keyof Model|'sources')||typeof r.templateRecordId!=='string'||typeof r.instanceRecordId!=='string'||!(/^[A-Za-z][A-Za-z0-9:._-]{0,159}$/).test(r.instanceRecordId)||keys.has(r.templateRecordId)||ids.has(r.instanceRecordId))return fail('Duplicate or malformed template-record identity; comparison stopped.');
    keys.add(r.templateRecordId);ids.add(r.instanceRecordId);
  }
  return clone(value) as TemplateRecordIdentity[];
}

/** Replay the original minting recipe against the digest-verified embedded snapshot only.
 * Candidate positions/labels never participate. New receipts also carry this map explicitly. */
async function baseMap(w:Workspace,t:ProcessTemplate,receipt:TemplateInstanceReceipt):Promise<TemplateRecordIdentity[]>{
  const expected:TemplateRecordIdentity[]=MODEL_COLLECTIONS.flatMap(collection=>t.model[collection].map(r=>({collection,templateRecordId:r.id,instanceRecordId:''})));
  expected.forEach((r,n)=>r.instanceRecordId=`${receipt.id}:${n}`);
  if(receipt.recordMap){
    const supplied=checkMap(receipt.recordMap);
    if(supplied.length!==expected.length+t.sources.length)return fail('Receipt map does not cover the exact embedded base.');
    for(const e of expected)if(!supplied.some(s=>same(s,e)))return fail('Receipt identity differs from the embedded base minting recipe.');
    for(const s of t.sources){const m=supplied.find(m=>m.templateRecordId===s.id&&m.collection==='sources');if(!m||m.sourceSHA256!==await hashRecord(s))return fail('Receipt source identity does not match the embedded base.');}
    return supplied;
  }
  const map=new Map(expected.map(r=>[r.templateRecordId,r.instanceRecordId])),recordCount=expected.length;
  for(const [n,s] of t.sources.entries()){
    const candidates=[s.id,`${receipt.id}:source:${recordCount+n}`];
    const matching=candidates.filter(id=>{const local=w.sources.find(x=>x.id===id);return local&&(same(local,s)||same(local,remap(s,new Map([...map,[s.id,id]]))));});
    if(matching.length!==1)return fail(`Cannot reconstruct legacy source ${s.id} unambiguously from the embedded base and receipt.`);
    map.set(s.id,matching[0]);expected.push({collection:'sources',templateRecordId:s.id,instanceRecordId:matching[0],sourceSHA256:await hashRecord(s)});
  }
  return checkMap(expected);
}
function history(w:Workspace,instanceId:string):TemplateReconciliationReceipt[]{
  const value=w.extensions[HISTORY];if(value===undefined)return [];
  if(!Array.isArray(value)||value.some(r=>!plain(r)||typeof r.instanceId!=='string'))return fail('Malformed reconciliation history.');
  return clone(value.filter(r=>plain(r)&&r.instanceId===instanceId)) as unknown as TemplateReconciliationReceipt[];
}
async function uniqueId(prefix:string,key:unknown,used:Set<string>):Promise<string>{
  const stem=`${prefix}:r:${(await hashRecord(key)).slice(0,48)}`;let id=stem,n=0;
  while(used.has(id))id=`${stem}:${++n}`;used.add(id);return id;
}
function difference(collection:keyof Model|'sources',templateRecordId:string,instanceRecordId:string,base:ModelRecord|null,local:ModelRecord|null,incoming:ModelRecord|null,stripped=false):TemplateDifference|null{
  if(same(base,local)&&same(base,incoming))return null;
  let state:TemplateDifference['state'];
  if(same(local,incoming))state='already-matches-candidate';
  else if(same(base,incoming))state='local-override';
  else if(!same(local,base))state='conflict';
  else if(!base)state='incoming-addition';
  else if(!incoming)state='incoming-removal';
  else state='incoming-change';
  const rows=[base,local,incoming].filter((r):r is ModelRecord=>!!r);
  return{key:`${collection}/${templateRecordId}`,collection,templateRecordId,instanceRecordId,state,eligible:['incoming-change','incoming-addition','incoming-removal'].includes(state),base,local,incoming,affectedIds:sorted([instanceRecordId,...rows.flatMap(scenarioRecordRefs)]),sourceRefs:sorted(rows.flatMap(r=>'sourceRefs'in r?r.sourceRefs:[])),qualificationStripped:stripped};
}

export async function compareTemplate(w:Workspace,instanceId:string,value:unknown):Promise<TemplateComparison>{
  await assertWorkspace(w);
  const receipt=templateInstances(w).find(r=>r.id===instanceId);if(!receipt)return fail(`Missing exact instance receipt ${instanceId}.`);
  const store=w.extensions[TEMPLATES];if(!plain(store))return fail('Missing embedded template history.');
  const base=await validateTemplate(store[`${receipt.templateId}@${receipt.revision}`]);
  if(base.id!==receipt.templateId||base.revision!==receipt.revision||base.digest!==receipt.digest)return fail('Embedded base revision/digest does not match the instance receipt.');
  const candidate=await validateTemplate(value);
  if(candidate.id!==base.id)throw new TopologyError('TEMPLATE_ID','Candidate must have the same template ID.');
  const embedded=store[`${candidate.id}@${candidate.revision}`];
  if(embedded&&!same(embedded,candidate))throw new TopologyError('TEMPLATE_REVISION_CONFLICT','The candidate revision already has different embedded bytes.',4);
  if(candidate.revision<=base.revision)throw new TopologyError('TEMPLATE_REVISION','Candidate revision must be strictly later than the embedded base.');
  const initial=await baseMap(w,base,receipt),mapping=clone(initial),audits=history(w,instanceId);
  for(const h of audits){
    if(h.templateId!==base.id||h.baseRevision!==base.revision||h.baseDigest!==base.digest||h.status!=='partial-adoption'||h.alignment!=='not-claimed')return fail('Reconciliation history disagrees with the immutable instance base.');
    const reviewed=await validateTemplate(store[`${h.templateId}@${h.candidateRevision}`]);
    if(reviewed.digest!==h.candidateDigest||!Array.isArray(h.selectedDifferenceKeys))return fail('Reconciliation history is missing its exact reviewed candidate.');
    for(const m of checkMap(h.recordMap)){
      const original=m.collection==='sources'?reviewed.sources.find(s=>s.id===m.templateRecordId):reviewed.model[m.collection].find(r=>r.id===m.templateRecordId);
      if(!original||!h.selectedDifferenceKeys.includes(`${m.collection}/${m.templateRecordId}`))return fail('Historical identity is not part of the selected candidate records.');
      if(m.collection==='sources'&&m.sourceSHA256!==await hashRecord(original))return fail('Historical source identity does not match the reviewed candidate.');
      if(m.collection==='sources')continue;
      const prior=mapping.find(x=>x.templateRecordId===m.templateRecordId);
      if(prior&&!same(prior,m))return fail('A template record has conflicting historical instance identities.');
      if(!prior){if(mapping.some(x=>x.instanceRecordId===m.instanceRecordId))return fail('A historical instance identity is ambiguous.');mapping.push(m);}
    }
  }
  const used=new Set([...allRecords(w).map(r=>r.id),...w.views.map(v=>v.id),w.workspace.id,...mapping.map(m=>m.instanceRecordId)]);
  const baseIds=new Map(initial.map(m=>[m.templateRecordId,m.instanceRecordId]));
  for(const collection of MODEL_COLLECTIONS)for(const r of [...candidate.model[collection]].sort((a,b)=>a.id<b.id?-1:1)){
    const prior=mapping.find(m=>m.templateRecordId===r.id);
    if(prior&&prior.collection!==collection)return fail(`Stable record ${r.id} changed collection; continuity is ambiguous.`);
    if(!prior)mapping.push({collection,templateRecordId:r.id,instanceRecordId:await uniqueId(instanceId,{templateId:base.id,collection,recordId:r.id},used)});
  }
  // New/changed source bytes are explicit proposed provenance, never transplanted proof.
  const sourceDifferences:TemplateDifference[]=[],incomingIds=new Map(mapping.map(m=>[m.templateRecordId,m.instanceRecordId]));
  for(const s of [...candidate.sources].sort((a,b)=>a.id<b.id?-1:1)){
    const old=base.sources.find(x=>x.id===s.id);if(old&&same(old,s))continue;
    const digest=await hashRecord(s),priorMaps=audits.flatMap(h=>h.recordMap).filter(m=>m.collection==='sources'&&m.templateRecordId===s.id&&m.sourceSHA256===digest),prior=priorMaps[0];
    if(priorMaps.some(m=>!same(m,prior)))return fail('A source snapshot has conflicting historical instance identities.');
    const id=prior?.instanceRecordId??await uniqueId(instanceId,{sourceId:s.id,sourceSHA256:digest},used);
    const m:TemplateRecordIdentity={collection:'sources',templateRecordId:s.id,instanceRecordId:id,sourceSHA256:digest};
    const previous=mapping.findIndex(m=>m.collection==='sources'&&m.templateRecordId===s.id);if(previous>=0)mapping[previous]=m;else mapping.push(m);incomingIds.set(s.id,id);
    const proposed:Source={id,kind:'manual',status:'proposed',title:s.title,scope:`Proposed template source ${s.id}; original SHA-256 ${digest}. Original source retained in the immutable template snapshot. No qualification or authority transferred.`,sourceRecordId:s.id,recordSHA256:digest};
    const d=difference('sources',s.id,id,null,w.sources.find(x=>x.id===id)??null,proposed);if(d)sourceDifferences.push(d);
  }
  const groups=collections.map(id=>({id,label:id==='items'?'Work and providers':id==='sources'?'Proposed source references':id[0].toUpperCase()+id.slice(1),differences:[] as TemplateDifference[]}));
  groups.find(g=>g.id==='sources')!.differences=sourceDifferences;
  for(const collection of MODEL_COLLECTIONS){
    const ids=sorted([...base.model[collection].map(r=>r.id),...candidate.model[collection].map(r=>r.id),...mapping.filter(m=>m.collection===collection).map(m=>m.templateRecordId)]);
    for(const id of ids){
      const m=mapping.find(m=>m.templateRecordId===id&&m.collection===collection)!;
      if(allRecords(w).some(r=>r.id===m.instanceRecordId)&&!records(w,collection).some(r=>r.id===m.instanceRecordId))return fail(`Instance record ${m.instanceRecordId} moved collection.`);
      const b=base.model[collection].find(r=>r.id===id),c=candidate.model[collection].find(r=>r.id===id);
      const before=b?instantiatedRecord(b,baseIds):null,raw=c?remap(c,incomingIds):null;
      const incoming=raw?normalizeAssignment(raw,before??undefined):null;
      const d=difference(collection,id,m.instanceRecordId,before,records(w,collection).find(r=>r.id===m.instanceRecordId)??null,incoming,!same(raw,incoming));
      if(d)groups.find(g=>g.id===collection)!.differences.push(d);
    }
  }
  const owned=new Set(mapping.filter(m=>m.collection!=='sources').map(m=>m.instanceRecordId));
  for(const collection of MODEL_COLLECTIONS)for(const r of w.model[collection])if(!owned.has(r.id)&&scenarioRecordRefs(r).some(id=>owned.has(id))){
    groups.find(g=>g.id===collection)!.differences.push({key:`local:${collection}/${r.id}`,collection,templateRecordId:r.id,instanceRecordId:r.id,state:'local-override',eligible:false,base:null,local:clone(r),incoming:null,affectedIds:sorted([r.id,...scenarioRecordRefs(r)]),sourceRefs:r.sourceRefs,qualificationStripped:false});
  }
  for(const g of groups)g.differences.sort((a,b)=>a.key<b.key?-1:1);
  const differences=groups.flatMap(g=>g.differences);
  return clone({instanceId,templateId:base.id,baseRevision:base.revision,baseDigest:base.digest,candidateRevision:candidate.revision,candidateDigest:candidate.digest,baseline:await identity(w),baselineSHA256:await hashRecord(w),receiptSHA256:await hashRecord(receipt),mapping:mapping.sort((a,b)=>a.templateRecordId<b.templateRecordId?-1:1),groups,localOverrides:differences.filter(d=>d.state==='local-override').map(d=>d.key),conflicts:differences.filter(d=>d.state==='conflict').map(d=>d.key),affectedIds:sorted(differences.flatMap(d=>d.affectedIds)),sources:w.sources.filter(s=>differences.some(d=>d.sourceRefs.includes(s.id)||d.affectedIds.includes(s.id))),candidateSources:candidate.sources,limitations:['Template IDs establish continuity; labels and candidate order do not. Legacy identities replay only the exact digest-verified embedded minting recipe.','Candidate data is proposed structure, not authorship, policy acceptance, provider qualification or execution authority.','Records are selected explicitly. Overrides/conflicts are retained; dependencies are never added automatically.','Assignment qualification is not inherited. New/replaced assignments start unknown with no inherited evidence.','The instance base stays immutable. Adoption records partial review; full candidate alignment is never claimed.','Layout and scenarios are excluded. A removal requiring layout cleanup must be handled explicitly before reconciliation.']});
}

export async function templateAdoptionSelection(w:Workspace,instanceId:string,candidate:unknown,keys:string[]):Promise<{operations:Operation[];binding:TemplateAdoptionBinding;scopeIds:string[];comparison:TemplateComparison}>{
  if(!keys.length||keys.length>2000||new Set(keys).size!==keys.length)throw new TopologyError('TEMPLATE_SELECTION','Select distinct eligible difference keys.');
  const comparison=await compareTemplate(w,instanceId,candidate),differences=comparison.groups.flatMap(g=>g.differences);
  const selected=sorted(keys).map(key=>{const d=differences.find(d=>d.key===key);if(!d||!d.eligible)throw new TopologyError('TEMPLATE_SELECTION',`Difference ${key} is missing or not eligible. Overrides, conflicts and already matching records are preserved.`);return d;});
  const operations:Operation[]=[];
  for(const d of selected)operations.push(d.incoming?await putOperation(w,d.collection,d.incoming):await removeOperation(w,d.collection,d.instanceRecordId));
  try{
    const next=await applyOperations(w,operations);
    if(!equal(next.views,w.views))throw new TopologyError('TEMPLATE_LAYOUT','Removal would change saved layout. Explicitly remove its layout references before reconciliation.',3);
  }catch(e){
    if(!(e instanceof TopologyError))throw e;
    const ids=sorted(e.issues.flatMap(i=>i.ids??[])),dependent=differences.filter(d=>!keys.includes(d.key)&&d.eligible&&d.affectedIds.some(id=>ids.includes(id))).map(d=>d.key);
    throw new TopologyError('TEMPLATE_DEPENDENCY',`Selected records are not a valid standalone change: ${e.message} Explicitly include dependent differences${dependent.length?': '+dependent.join(', '):' or revise the local references/selection'}. No scope was added.`,3,e.issues);
  }
  const affectedIds=sorted(selected.flatMap(d=>d.affectedIds));
  return{operations,binding:{instanceId,templateId:comparison.templateId,baseRevision:comparison.baseRevision,baseDigest:comparison.baseDigest,candidate:clone(candidate) as ProcessTemplate,baselineSHA256:comparison.baselineSHA256,receiptSHA256:comparison.receiptSHA256,selectedDifferenceKeys:sorted(keys),affectedIds},scopeIds:affectedIds,comparison};
}

/** Bookkeeping for the existing reviewed proposal path. Does not increment a revision. */
export function recordTemplateAdoption(result:Workspace,b:TemplateAdoptionBinding,c:TemplateComparison):Workspace{
  const next=clone(result),selected=new Set(b.selectedDifferenceKeys),differences=c.groups.flatMap(g=>g.differences);
  const receipt:TemplateReconciliationReceipt={instanceId:c.instanceId,templateId:c.templateId,baseRevision:c.baseRevision,baseDigest:c.baseDigest,candidateRevision:c.candidateRevision,candidateDigest:c.candidateDigest,baselineSHA256:c.baselineSHA256,receiptSHA256:c.receiptSHA256,appliedRevision:result.workspace.revision,selectedDifferenceKeys:b.selectedDifferenceKeys,affectedIds:b.affectedIds,status:'partial-adoption',alignment:'not-claimed',recordMap:c.mapping.filter(m=>differences.some(d=>selected.has(d.key)&&d.state==='incoming-addition'&&d.instanceRecordId===m.instanceRecordId)),localOverrides:differences.filter(d=>d.state==='local-override'),conflicts:differences.filter(d=>d.state==='conflict'),remainingDifferenceKeys:differences.filter(d=>!selected.has(d.key)&&d.state!=='already-matches-candidate').map(d=>d.key),sourceRefs:sorted(differences.flatMap(d=>d.sourceRefs))};
  next.extensions[TEMPLATES]=jsonValue({...next.extensions[TEMPLATES] as object,[`${b.candidate.id}@${b.candidate.revision}`]:clone(b.candidate)});
  next.extensions[HISTORY]=jsonValue(clone([...(Array.isArray(next.extensions[HISTORY])?next.extensions[HISTORY]:[]),receipt]));
  return next;
}
