import { Workspace, TopologyError, MODEL_COLLECTIONS, ModelRecord, ProcessTemplate, TemplateRecordIdentity } from './types.js';
import { clone, freshId, hashRecord, jsonValue, plain, canonical } from './json.js';
import { assertWorkspace } from './model.js';
import { putOperation, applyOperations } from './changes.js';
import { exportContext } from './context.js';
/** Immutable, embedded snapshots keep a process useful without its originating workspace. */
export type { ProcessTemplate } from './types.js';
export async function captureTemplate(w:Workspace,ids:string[],label:string,id=freshId('template'),revision=1):Promise<ProcessTemplate>{
  const c=await exportContext(w,{selectedIds:ids,mode:'selection',privacy:false});
  const included=new Set(c.model.items.map(i=>i.id));
  c.model.relations=c.model.relations.filter(r=>included.has(r.from.itemId)&&included.has(r.to.itemId));
  c.model.assignments=c.model.assignments.filter(a=>included.has(a.workItemId)&&included.has(a.providerId));
  c.model.questions=c.model.questions.filter(q=>included.has(q.workItemId));
  c.model.items=c.model.items.map(i=>({...i,parentId:i.parentId&&included.has(i.parentId)?i.parentId:null}));c.model.templates=[];
  const t:ProcessTemplate={format:'nobodyworld.topology.template',formatVersion:1,id,revision,label,model:c.model,sources:c.sources,sourceWorkspaceId:w.workspace.id,digest:''};
  t.digest=await hashRecord(t);return t;
}
export async function validateTemplate(value:unknown):Promise<ProcessTemplate>{
  if(!plain(value)||value.format!=='nobodyworld.topology.template'||value.formatVersion!==1||typeof value.id!=='string'||typeof value.label!=='string'||!Number.isSafeInteger(value.revision)||(value.revision as number)<1||!Array.isArray(value.sources)||!plain(value.model)||typeof value.digest!=='string'||typeof value.sourceWorkspaceId!=='string'||Object.keys(value).some(k=>!['format','formatVersion','id','revision','label','model','sources','sourceWorkspaceId','digest'].includes(k)))throw new TopologyError('TEMPLATE','Invalid template envelope.');
  const t=value as unknown as ProcessTemplate;if(!/^[A-Za-z][A-Za-z0-9:._-]{0,159}$/.test(t.id))throw new TopologyError('TEMPLATE','Invalid template identity.');if(await hashRecord({...t,digest:''})!==t.digest)throw new TopologyError('TEMPLATE_DIGEST','Template bytes differ from the embedded digest.',4);
  const doc:Workspace={format:'nobodyworld.topology',formatVersion:1,workspace:{id:'workspace:template-validation',revision:0,name:t.label,purpose:'Template validation'},model:t.model,sources:t.sources,scenarios:[{id:'scenario:template-validation',label:'Current',kind:'current',assumptions:[],operations:[],sourceRefs:[]}],views:[],extensions:{}};
  await assertWorkspace(doc);return t;
}
export async function instantiateTemplate(w:Workspace,value:unknown,prefix=freshId('instance')):Promise<Workspace>{
  const t=await validateTemplate(value);if(!/^[A-Za-z][A-Za-z0-9:._-]{0,70}$/.test(prefix))throw new TopologyError('INSTANCE_ID','Use a bounded stable instance ID.');
  if(Array.isArray(w.extensions['nobodyworld.template-instances'])&&w.extensions['nobodyworld.template-instances'].some(r=>plain(r)&&r.id===prefix))throw new TopologyError('INSTANCE_EXISTS','This instance receipt already exists.',4);
  const map=new Map<string,string>();for(const key of MODEL_COLLECTIONS)for(const r of t.model[key])map.set(r.id,`${prefix}:${map.size}`);
  // Source IDs remain references when identical; conflicting snapshots get distinct identities.
  for(const s of t.sources){const old=w.sources.find(x=>x.id===s.id);map.set(s.id,old&&await hashRecord(old)!==await hashRecord(s)?`${prefix}:source:${map.size}`:s.id);}
  function remap(x:unknown,key=''):unknown{if(Array.isArray(x))return x.map(v=>remap(v,key));if(plain(x))return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,remap(v,k)]));if(typeof x==='string'&&(key==='id'||key.endsWith('Id')||key.endsWith('Ids')||key.endsWith('Refs')))return map.get(x)??x;return x;}
  const next=clone(w);for(const s of t.sources){const copied=remap(s) as Workspace['sources'][number];if(!next.sources.some(x=>x.id===copied.id))next.sources.push(copied);}
  for(const key of MODEL_COLLECTIONS)for(const r of t.model[key]){const copied=remap(r) as ModelRecord;if((next.model[key] as ModelRecord[]).some(x=>x.id===copied.id))throw new TopologyError('INSTANCE_EXISTS','This instance ID already exists.',4);(next.model[key] as ModelRecord[]).push(copied);}
  // Qualification is identity-bound; cloning a task never inherits a provider's old proof.
  for(const a of next.model.assignments)if(a.id.startsWith(prefix+':')&&a.readiness==='qualified-for-scope'){a.readiness='unknown';a.evidenceRefs=[];}
  const store=plain(next.extensions['nobodyworld.templates'])?next.extensions['nobodyworld.templates']:{};
  const oldTemplate=store[`${t.id}@${t.revision}`];if(oldTemplate&&(!plain(oldTemplate)||oldTemplate.digest!==t.digest))throw new TopologyError('TEMPLATE_REVISION_CONFLICT','An existing template revision has different bytes; provide a new revision.',4);
  next.extensions['nobodyworld.templates']=jsonValue({...store,[`${t.id}@${t.revision}`]:clone(t)});
  const instances=Array.isArray(next.extensions['nobodyworld.template-instances'])?next.extensions['nobodyworld.template-instances']:[];
  const recordMap:TemplateRecordIdentity[]=MODEL_COLLECTIONS.flatMap(collection=>t.model[collection].map(r=>({collection,templateRecordId:r.id,instanceRecordId:map.get(r.id)!})));
  for(const s of t.sources)recordMap.push({collection:'sources',templateRecordId:s.id,instanceRecordId:map.get(s.id)!,sourceSHA256:await hashRecord(s)});
  next.extensions['nobodyworld.template-instances']=jsonValue([...instances,{id:prefix,templateId:t.id,revision:t.revision,digest:t.digest,recordMap}]);
  next.workspace.revision++;return assertWorkspace(next);
}
