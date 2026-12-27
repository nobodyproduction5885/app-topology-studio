import { Workspace, OverlapReview, OverlapClassification, OverlapPair, OverlapConsumer, TopologyError, Port } from './types.js';
import { clone } from './json.js';
import { projectPortfolioLens } from './portfolio-lenses.js';

export const MAX_OVERLAP_PROVIDERS=32;
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0;
const sorted=(values:Iterable<string>):string[]=>[...new Set(values)].sort();
const byId=<T extends {id:string}>(records:T[]):T[]=>[...records].sort((a,b)=>compare(a.id,b.id));
const same=(a:string[],b:string[])=>a.filter(id=>b.includes(id));
const historical=(lifecycle:string)=>lifecycle==='frozen'||lifecycle==='deprecated';

/** A bounded review of recorded facts. Labels never participate in evidence matching. */
export function projectOverlapReview(w:Workspace,options:{selectedIds:string[]}):OverlapReview {
  const ids=options.selectedIds;
  if(!Array.isArray(ids)||ids.length<2||ids.length>MAX_OVERLAP_PROVIDERS||new Set(ids).size!==ids.length)throw new TopologyError('OVERLAP_SELECTION',`Select 2 to ${MAX_OVERLAP_PROVIDERS} distinct providers.`);
  const providerIds=sorted(ids),selected=new Set(providerIds),items=providerIds.map(id=>{
    const item=w.model.items.find(i=>i.id===id);if(!item)throw new TopologyError('SELECTION_MISSING',`Unknown selected item ${id}.`);
    if(item.kind!=='resource')throw new TopologyError('OVERLAP_PROVIDER',`Selected item ${id} is not a resource provider.`);return item;
  });
  const lens=projectPortfolioLens(w,{lens:'all-connections',selectedIds:providerIds});
  const providers=items.map(i=>({id:i.id,label:i.label,lifecycle:i.lifecycle??'unknown' as const,capabilities:sorted(i.capabilities??[]),sourceRefs:sorted(i.sourceRefs),
    manualContext:byId(w.sources.filter(s=>i.sourceRefs.includes(s.id)&&s.kind==='manual')).map(s=>({sourceId:s.id,kind:'manual' as const,scope:s.scope})),
    lifecycleDetail:'Lifecycle is recorded portfolio context. Linked manual sources remain distinct from repository observations; frozen/deprecated is not GitHub archive-state evidence or proof of safe deletion. Native source references describe the record, not authenticated field authorship.'}));
  const capabilityOwners=new Map<string,string[]>();for(const p of providers)for(const id of p.capabilities)capabilityOwners.set(id,[...(capabilityOwners.get(id)??[]),p.id]);
  const sharedCapabilities=[...capabilityOwners].filter(([,owners])=>owners.length>1).sort(([a],[b])=>compare(a,b)).map(([capabilityId,owners])=>({capabilityId,providerIds:owners}));
  const uniqueCapabilities=providers.map(p=>({providerId:p.id,capabilityIds:p.capabilities.filter(id=>capabilityOwners.get(id)!.length===1)}));
  const interfaces=byId(lens.ports),assignments=byId(w.model.assignments.filter(a=>selected.has(a.providerId))),consumers:OverlapConsumer[]=[];
  const interfaceRoles=new Map(providerIds.map(id=>[id,new Map<string,Port[]>()]));
  for(const p of interfaces)if(p.contractRef){const roles=interfaceRoles.get(p.itemId)!,key=JSON.stringify([p.contractRef,p.kind,p.direction]);roles.set(key,[...(roles.get(key)??[]),p]);}
  // Only typed explicit relations identify consumers. Containment, similarity and adjacency do not.
  for(const r of byId(w.model.relations)){
    if((r.kind==='provides'||r.kind==='transfers')&&selected.has(r.from.itemId))consumers.push({providerId:r.from.itemId,consumerId:r.to.itemId,relationId:r.id,kind:r.kind,sourceRefs:sorted(r.sourceRefs),...(r.condition?{condition:r.condition}:{})});
    if((r.kind==='consumes'||r.kind==='depends-on')&&selected.has(r.to.itemId))consumers.push({providerId:r.to.itemId,consumerId:r.from.itemId,relationId:r.id,kind:r.kind,sourceRefs:sorted(r.sourceRefs),...(r.condition?{condition:r.condition}:{})});
  }
  const gaps=(id:string):string[]=>{
    const result:string[]=[],p=providers.find(p=>p.id===id)!,coverage=lens.coverage.filter(c=>c.itemIds.includes(id));
    if(!coverage.length||coverage.some(c=>c.coverage!=='complete-observation'))result.push(`${id}: source coverage is partial or unknown.`);
    if(!p.sourceRefs.length||p.sourceRefs.some(id=>!w.sources.some(s=>s.id===id)))result.push(`${id}: source evidence is missing.`);
    if(p.lifecycle==='unknown'||p.lifecycle==='planned')result.push(`${id}: active or historical lifecycle is not established.`);
    if(lens.provenance.some(p=>p.itemId===id&&p.notRefreshed))result.push(`${id}: observation was not refreshed.`);
    if(lens.conflicts.some(c=>c.itemIds.includes(id)))result.push(`${id}: unresolved source/local conflict is retained.`);
    return result;
  };
  const pairs:OverlapPair[]=[];
  for(let a=0;a<providers.length;a++)for(let b=a+1;b<providers.length;b++){
    const left=providers[a],right=providers[b],shared=same(left.capabilities,right.capabilities),aa=assignments.filter(x=>x.providerId===left.id),bb=assignments.filter(x=>x.providerId===right.id);
    const sameWorkIds=sorted(aa.filter(x=>bb.some(y=>y.workItemId===x.workItemId)).map(x=>x.workItemId));
    const intentional=aa.some(x=>bb.some(y=>x.workItemId===y.workItemId&&(x.roles.includes('alternative')||y.roles.includes('alternative')||(x.roles.includes('current')&&y.roles.includes('preferred'))||(x.roles.includes('preferred')&&y.roles.includes('current')))));
    const sameConsumerIds=same(sorted(consumers.filter(c=>c.providerId===left.id).map(c=>c.consumerId)),sorted(consumers.filter(c=>c.providerId===right.id).map(c=>c.consumerId)));
    const producedRoleIds=sameConsumerIds.filter(id=>{
      const target=w.model.items.find(i=>i.id===id);return target?.kind==='resource'&&(target.resourceType==='artifact'||target.resourceType==='dataset')&&[left.id,right.id].every(providerId=>consumers.some(c=>c.providerId===providerId&&c.consumerId===id&&(c.kind==='provides'||c.kind==='transfers')));
    });
    // An input/output handoff is complementary; only equal declared interface roles overlap.
    // Index roles once rather than comparing every named port with every other port.
    const sharedInterfaces=[...interfaceRoles.get(left.id)!].filter(([key])=>interfaceRoles.get(right.id)!.has(key)).sort(([a],[b])=>compare(a,b)).map(([key,ports])=>({contractRef:ports[0].contractRef!,kind:ports[0].kind,direction:ports[0].direction,portIds:sorted([...ports,...interfaceRoles.get(right.id)!.get(key)!].map(p=>p.id))}));
    const strong=sameWorkIds.length>0||sameConsumerIds.length>0||sharedInterfaces.length>0||producedRoleIds.length>0;
    let evidenceClassification:OverlapClassification='unknown/incomplete',reason='No shared capability identity or explicit alternative assignment is recorded; labels are not overlap evidence.';
    if(intentional){evidenceClassification='intentional-alternative';reason='Explicit current/preferred or alternative assignment roles name the same work. Temporary details are retained separately. This records intentional alternatives, not provider qualification.';}
    else if(shared.length&&(historical(left.lifecycle)||historical(right.lifecycle))){evidenceClassification='historical/frozen-overlap';reason='Shared capability identities coexist with recorded frozen/deprecated lifecycle. Historical context is not proof of safe deletion.';}
    else if(shared.length&&strong&&left.lifecycle==='active'&&right.lifecycle==='active'){evidenceClassification='active-overlap';reason='Active providers share capability identities and an explicit consumer, work assignment or declared interface role. This is a review signal, not a consolidation verdict.';}
    else if(shared.length&&!strong){evidenceClassification='capability-only-similarity';reason='Only shared capability identities overlap. No shared consumer, assignment or declared interface role is recorded; this is weak evidence.';}
    else if(shared.length){reason='Shared capabilities and stronger structural evidence exist, but active or historical lifecycle is not established.';}
    const limitations=[...gaps(left.id),...gaps(right.id)];
    const classification:OverlapClassification=limitations.length?'unknown/incomplete':evidenceClassification;
    if(!interfaces.some(p=>p.itemId===left.id)||!interfaces.some(p=>p.itemId===right.id))limitations.push('Named interfaces are absent for at least one provider; absence is not proof that real interfaces do not exist.');
    if(!sameConsumerIds.length)limitations.push('No shared consumer is modeled; consumer coverage is not proof of real-world absence.');
    pairs.push({providerIds:[left.id,right.id],sharedCapabilities:shared,sharedInterfaces,sameWorkIds,sameConsumerIds,producedRoleIds,classification,evidenceClassification,
      explanation:classification!==evidenceClassification?`${reason} Incomplete or conflicted evidence reduces the final classification to unknown/incomplete.`:reason,limitations});
  }
  const classifications=sorted(pairs.map(p=>p.classification)),classification:OverlapClassification=classifications.length===1?pairs[0].classification:'unknown/incomplete';
  const outside=new Map(lens.references.map(r=>[r.id,r]));for(const a of assignments)if(!selected.has(a.workItemId))outside.set(a.workItemId,{id:a.workItemId,label:w.model.items.find(i=>i.id===a.workItemId)?.label??a.workItemId,reason:'outside-excerpt'});
  const limitations=['Only exact capability IDs, declared interface roles and explicit relations/assignments are compared. Names, groups and languages never create overlap evidence.','A complete observation is a collector assertion within its source scope, not proof of complete organization coverage.','Unique capabilities are retained before review. Counts describe evidence; no numeric duplication or health score is computed.','Conditional relations and assignment roles are recorded design evidence, not proof of present execution or readiness.','Manual lifecycle context is separate from GitHub archive state. Frozen/deprecated never means safe deletion.','Hashes identify records and bytes; they do not authenticate, approve policy or qualify providers.'];
  return clone({readOnly:true,decision:'not-made',decisionBoundary:'Decision not made. This read-only review does not select providers or authorize repository archive, delete, merge, execution, publication or policy acceptance.',providerIds,providers,sharedCapabilities,uniqueCapabilities,interfaces,assignments,consumers,
    provenance:lens.provenance.sort((a,b)=>compare(a.itemId,b.itemId)),coverage:lens.coverage.sort((a,b)=>compare(a.sourceKey,b.sourceKey)),conflicts:lens.conflicts.sort((a,b)=>compare([a.collection,a.id,a.field].join(':'),[b.collection,b.id,b.field].join(':'))),pairs,classification,
    explanation:classifications.length===1?`All ${pairs.length} selected provider pairs are ${classification}. Review each pair's evidence and preserve unique capabilities; no consolidation decision is made.`:'Selected provider pairs have different evidence classifications. The group remains unknown/incomplete; inspect pair evidence without promoting one pair to a group verdict.',limitations,references:[...outside.values()].sort((a,b)=>compare(a.id,b.id))});
}
