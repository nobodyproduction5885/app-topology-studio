import { PortfolioSnapshot, PortfolioResource, PortfolioImportSummary, Workspace, TopologyError } from './types.js';
import { plain, hashRecord, clone } from './json.js';

const FORMAT = 'nobodyworld.topology.portfolio-snapshot';
const lifecycle = ['active','planned','frozen','deprecated','unknown'];
const portKinds = ['file','data','artifact','cli','api','event','library','human','publication','unknown'];
const relationKinds = ['sequence','rework','depends-on','transfers','provides','consumes','implements','contains'];
function fail(message:string):never { throw new TopologyError('PORTFOLIO_SCHEMA',message); }
function object(value:unknown, required:string[], optional:string[]=[], label='record'):Record<string,unknown> {
  if(!plain(value))fail(`${label} must be an object.`);
  if(required.some(k=>!Object.prototype.hasOwnProperty.call(value,k)))fail(`${label} is missing a required field.`);
  const allowed=new Set([...required,...optional]);
  if(Object.keys(value).some(k=>!allowed.has(k)))fail(`${label} contains an unsupported field; executable and authority payloads are not accepted.`);
  return value;
}
function text(value:unknown,max:number,label:string):string {
  if(typeof value!=='string'||!value.trim()||[...value].length>max||/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(value))fail(`${label} must be nonempty bounded text (maximum ${max}).`);
  return value;
}
function id(value:unknown,label:string,max=240):string {
  const s=text(value,max,label);if(!/^[A-Za-z][A-Za-z0-9:._/-]*$/.test(s)||['constructor','prototype','__proto__'].includes(s))fail(`${label} must be a stable data identity.`);return s;
}
function list(value:unknown,max:number,label:string):unknown[] { if(!Array.isArray(value)||value.length>max)fail(`${label} must be an array with at most ${max} entries.`);return value; }
function choice(value:unknown,values:string[],label:string):void { if(typeof value!=='string'||!values.includes(value))fail(`Unsupported ${label}.`); }
function refs(value:unknown):void { for(const ref of list(value,100,'evidenceRefs'))text(ref,1000,'Evidence reference'); }
function unique(values:string[],label:string):void { if(new Set(values).size!==values.length)throw new TopologyError('DUPLICATE_ID',`Duplicate ${label}.`); }

/** This allowlisted input contract adds no new native workspace fields or authority. */
export function validatePortfolioSnapshot(raw:unknown):PortfolioSnapshot {
  const r=object(raw,['format','formatVersion','snapshot','resources','relations','manualContext'],[],'Portfolio snapshot');
  if(r.format!==FORMAT||r.formatVersion!==1)throw new TopologyError('FORMAT_VERSION','Portfolio snapshot supports only nobodyworld.topology.portfolio-snapshot formatVersion 1.');
  const header=object(r.snapshot,['id','sourceKey','observedAt','coverage'],[],'Snapshot identity');
  id(header.id,'Snapshot id');id(header.sourceKey,'Source key',160);
  const time=text(header.observedAt,40,'Observation timestamp');
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(time)||!Number.isFinite(Date.parse(time))||new Date(time).toISOString().replace('.000Z','Z')!==time.replace('.000Z','Z'))fail('observedAt must be a real UTC ISO timestamp.');
  choice(header.coverage,['partial','complete-observation'],'coverage');
  const resources=list(r.resources,5000,'resources');
  for(const value of resources){
    const resource=object(value,['stableId','label','resourceType','observedRevision','sourceUri','sourceClass','evidenceRefs','capabilities','ends'],['description','lifecycle'],'Resource');
    id(resource.stableId,'Stable resource identity');text(resource.label,240,'Resource label');choice(resource.resourceType,['repository','system','tool'],'resource type');
    choice(resource.sourceClass,['github','file','synthetic'],'source class');text(resource.observedRevision,240,'Observed revision');
    const uri=text(resource.sourceUri,1000,'Source URI');
    if(!/^(https?:\/\/|urn:)/.test(uri)||/[\r\n]/.test(uri))fail('Source URI must be an inert HTTP(S) or URN reference.');
    if(resource.sourceClass==='github'){
      if(!/^github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(resource.stableId as string)||!/^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(?:\/[^\s]*)?$/.test(uri))fail('GitHub observations require a stable github:owner/repository identity and GitHub source URI.');
      if(!/^[a-f0-9]{40}$/.test(resource.observedRevision as string))throw new TopologyError('PORTFOLIO_REVISION','GitHub observations require an exact lowercase 40-character commit SHA.');
    }
    if(resource.description!==undefined)text(resource.description,16000,'Description');
    if(resource.lifecycle!==undefined)choice(resource.lifecycle,lifecycle,'lifecycle');refs(resource.evidenceRefs);
    const capabilities=list(resource.capabilities,100,'capabilities');
    for(const capability of capabilities){const c=id(capability,'Capability',160);if(c.includes('/'))fail('Capability is a scalar native identity, not an executable payload.');}
    unique(capabilities as string[],'capability');
    const ends=list(resource.ends,100,'ends');
    for(const value of ends){const end=object(value,['id','label','direction','kind'],['contractRef'],'Named end');id(end.id,'Named end identity');text(end.label,240,'Named end label');choice(end.direction,['in','out','bidirectional'],'end direction');choice(end.kind,portKinds,'end kind');if(end.contractRef!==undefined)text(end.contractRef,1000,'Contract reference');}
    unique(ends.map(e=>(e as Record<string,unknown>).id as string),'named end identity');
  }
  unique(resources.map(r=>(r as Record<string,unknown>).stableId as string),'stable resource identity');
  const relations=list(r.relations,10000,'relations');
  for(const value of relations){
    const relation=object(value,['id','kind','from','to','evidenceRefs'],['label'],'Relation');id(relation.id,'Relation identity');choice(relation.kind,relationKinds,'relation kind');refs(relation.evidenceRefs);
    if(relation.label!==undefined)text(relation.label,240,'Relation label');
    for(const side of ['from','to']){const end=object(relation[side],['resourceId'],['endId'],'Relation endpoint');id(end.resourceId,'Endpoint resource identity');if(end.endId!==undefined)id(end.endId,'Endpoint named end identity');}
  }
  unique(relations.map(r=>(r as Record<string,unknown>).id as string),'relation identity');
  const contexts=list(r.manualContext,5000,'manualContext');
  for(const value of contexts){const context=object(value,['id','resourceId','notes','evidenceRefs'],['group','lifecycle'],'Manual context');id(context.id,'Manual context identity');id(context.resourceId,'Manual resource identity');text(context.notes,1000,'Manual notes');refs(context.evidenceRefs);if(context.group!==undefined)text(context.group,240,'Manual group');if(context.lifecycle!==undefined)choice(context.lifecycle,lifecycle,'manual lifecycle');}
  unique(contexts.map(c=>(c as Record<string,unknown>).id as string),'manual context identity');
  return raw as PortfolioSnapshot;
}

export interface PortfolioProjection {
  records: PortfolioImportSummary['records']; metadata: Record<string,PortfolioResource>;
  /** Source baseline only: identities omitted by a later observation remain available for reconciliation. */
  known: Record<string,PortfolioResource>;
}
export async function projectPortfolio(snapshot:PortfolioSnapshot,out:Workspace,mappedId:(id:string,prefix?:string)=>Promise<string>,known:Record<string,PortfolioResource>={}):Promise<PortfolioProjection>{
  const resources=new Map(Object.values(known).map(r=>[r.stableId,r]));for(const r of snapshot.resources)resources.set(r.stableId,r);
  const records:PortfolioImportSummary['records']=[],metadata:Record<string,PortfolioResource>={};
  for(const resource of snapshot.resources){
    const resourceId=await mappedId(resource.stableId),recordSHA256=await hashRecord(resource),sourceRecordId=await mappedId(resource.stableId,'record');
    const sid=await mappedId(`${resource.stableId}:${recordSHA256}`,'source');
    out.sources.push({id:sid,kind:resource.sourceClass,title:resource.label,scope:'Read-only portfolio resource observation. Hashes identify records; no authentication, approval or provider qualification.',sourceRecordId,recordSHA256,uri:resource.sourceUri,...(resource.sourceClass==='github'?{commitSHA:resource.observedRevision}:{})});
    out.model.items.push({id:resourceId,kind:'resource',resourceType:resource.resourceType,label:resource.label,sourceRefs:[sid],capabilities:clone(resource.capabilities),...(resource.description!==undefined?{notes:resource.description}:{}),...(resource.lifecycle!==undefined?{lifecycle:resource.lifecycle}:{})});
    for(const end of resource.ends)out.model.ports.push({id:await mappedId(`${resource.stableId}/${end.id}`,'port'),itemId:resourceId,label:end.label,direction:end.direction,kind:end.kind,sourceRefs:[sid],...(end.contractRef!==undefined?{contractRef:end.contractRef}:{})});
    metadata[resourceId]=clone(resource);records.push({stableId:resource.stableId,resourceId,observedRevision:resource.observedRevision,recordSHA256,sourceRecordId});
  }
  for(const relation of snapshot.relations){
    const projected:{itemId:string;portId?:string}[]=[];
    for(const [endpoint,direction] of [[relation.from,'out'],[relation.to,'in']] as const){
      const resource=resources.get(endpoint.resourceId);if(!resource)throw new TopologyError('PORTFOLIO_ENDPOINT',`Missing explicit endpoint ${endpoint.resourceId}.`);
      const end=endpoint.endId===undefined?undefined:resource.ends.find(e=>e.id===endpoint.endId);
      if(endpoint.endId!==undefined&&!end)throw new TopologyError('PORTFOLIO_ENDPOINT',`Missing named end ${endpoint.endId}.`);
      if(end&&end.direction!=='bidirectional'&&end.direction!==direction)throw new TopologyError('PORTFOLIO_ENDPOINT','Named end direction does not match the explicit relation.');
      projected.push({itemId:await mappedId(endpoint.resourceId),...(end?{portId:await mappedId(`${endpoint.resourceId}/${end.id}`,'port')}:{})});
    }
    const sid=await mappedId(`relation:${relation.id}:${await hashRecord(relation)}`,'source');
    out.sources.push({id:sid,kind:'file',title:relation.label??relation.id,scope:'Explicit source-supplied relationship assertion; no inferred dependency or execution authority.',sourceRecordId:await mappedId(relation.id,'relation-record'),recordSHA256:await hashRecord(relation)});
    out.model.relations.push({id:await mappedId(relation.id,'edge'),kind:relation.kind,from:projected[0],to:projected[1],sourceRefs:[sid],...(relation.label!==undefined?{label:relation.label}:{})});
  }
  const manualLifecycle=new Map<string,string>();
  for(const context of snapshot.manualContext){
    if(!resources.has(context.resourceId))throw new TopologyError('PORTFOLIO_ENDPOINT',`Manual context references missing resource ${context.resourceId}.`);
    const sid=await mappedId(`manual:${context.id}:${await hashRecord(context)}`,'source');
    out.sources.push({id:sid,kind:'manual',title:context.group??context.id,scope:context.notes,sourceRecordId:await mappedId(context.id,'manual-record'),recordSHA256:await hashRecord(context)});
    const item=out.model.items.find(i=>i.id===records.find(r=>r.stableId===context.resourceId)?.resourceId);
    if(item){item.sourceRefs.push(sid);if(context.lifecycle!==undefined){if((item.lifecycle!==undefined&&item.lifecycle!==context.lifecycle)||(manualLifecycle.has(item.id)&&manualLifecycle.get(item.id)!==context.lifecycle))fail('Conflicting observed/manual lifecycle assertions must remain separate rather than silently choosing one.');item.lifecycle=context.lifecycle;manualLifecycle.set(item.id,context.lifecycle);}}
  }
  return {records,metadata,known:Object.fromEntries([...resources].map(([id,r])=>[id,clone(r)]))};
}
