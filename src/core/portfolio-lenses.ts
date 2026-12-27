import { Workspace, PortfolioLensId, PortfolioLensProjection, PortfolioEndReview, PortfolioProvenance, PortfolioCoverage, PortfolioConflict, TopologyError, Json, MODEL_COLLECTIONS } from './types.js';
import { clone, plain } from './json.js';
import { analyzeEffective } from './analysis.js';

export const PORTFOLIO_LENSES:readonly {id:PortfolioLensId;label:string;description:string}[] = [
  {id:'all-connections',label:'All Connections',description:'All recorded items and explicit connections.'},
  {id:'ops-backbone',label:'Ops Backbone',description:'The four recorded shared providers and their named ends.'},
  {id:'game-creative',label:'Game / Creative',description:'The recorded game-production repositories and explicit metadata transfers.'},
  {id:'repository-ends',label:'Repository Ends',description:'Named repository ends and their recorded wiring and contracts.'},
  {id:'unknown-wiring',label:'Unknown Wiring',description:'Unwired ends, source conflicts and incomplete observation coverage.'}
];
const ops = new Set(['demo-command-tools','demo-packages','demo-build-packages','demo-workflow'].map(n=>'github:nobodyworld/'+n));
const game = new Set(['demo-world','demo-models','demo-entities','demo-characters'].map(n=>'github:nobodyworld/'+n));
const strings=(v:unknown):string[]=>Array.isArray(v)?v.filter((x):x is string=>typeof x==='string'):[];
const text=(v:unknown):string|undefined=>typeof v==='string'?v:undefined;
const sha=(v:unknown):string|undefined=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)?v:undefined;
const ordered=(ids:Iterable<string>)=>[...new Set(ids)].sort();
function sourceIdentity(uri?:string):string|undefined {
  const match=uri?.match(/^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)(?:\/|$)/);
  return match?`github:${match[1]}/${match[2]}`:undefined;
}
function relatedItems(w:Workspace,collection:string,id:string):string[] {
  if(collection==='sources')return ordered(MODEL_COLLECTIONS.flatMap(k=>w.model[k].filter(r=>r.sourceRefs.includes(id)).flatMap(r=>relatedItems(w,k,r.id))));
  if(!MODEL_COLLECTIONS.includes(collection as keyof Workspace['model']))return [];
  if(collection==='items')return w.model.items.some(i=>i.id===id)?[id]:[];
  const record=(w.model[collection as keyof Workspace['model']] as unknown[]|undefined)?.find(r=>plain(r)&&r.id===id);
  if(!plain(record))return [];
  return ordered([record.itemId,record.workItemId,record.providerId,...strings(record.itemIds),...(plain(record.from)?[record.from.itemId]:[]),...(plain(record.to)?[record.to.itemId]:[])].filter((x):x is string=>typeof x==='string'));
}

/** Read the existing import receipt; this is not a reconciliation or identity inference engine. */
function observationEvidence(w:Workspace) {
  const provenance:PortfolioProvenance[]=[],coverage:PortfolioCoverage[]=[],conflicts:PortfolioConflict[]=[];
  const imports=w.extensions['nobodyworld.imports'];
  if(plain(imports))for(const [sourceKey,cache] of Object.entries(imports)){
    if(!plain(cache)||cache.adapter!=='portfolio'||!plain(cache.portfolio))continue;
    const p=cache.portfolio,snapshot=plain(p.snapshot)?p.snapshot:{},metadata=plain(cache.metadata)?cache.metadata:{};
    const records=Array.isArray(p.records)?(p.records as unknown[]).filter(plain):[],notRefreshed=new Set(strings(p.notRefreshedIds));
    const itemIds:string[]=[],notRefreshedItemIds:string[]=[];
    for(const item of w.model.items){
      const raw=metadata[item.id];if(!plain(raw)||typeof raw.stableId!=='string')continue;
      const record=records.find(r=>r.resourceId===item.id),stale=notRefreshed.has(raw.stableId);itemIds.push(item.id);if(stale)notRefreshedItemIds.push(item.id);
      provenance.push({itemId:item.id,stableId:raw.stableId,sourceRefs:[...item.sourceRefs],sourceKey,notRefreshed:stale,
        ...(text(record?.observedRevision??raw.observedRevision)?{observedRevision:text(record?.observedRevision??raw.observedRevision)}:{}),
        ...(sha(record?.recordSHA256)?{recordSHA256:sha(record?.recordSHA256)}:{}),
        ...(text(record?.sourceRecordId)?{sourceRecordId:text(record?.sourceRecordId)}:{}),
        ...(!stale&&sha(p.snapshotSHA256)?{snapshotSHA256:sha(p.snapshotSHA256)}:{}),
        ...(!stale&&text(snapshot.observedAt)?{observedAt:text(snapshot.observedAt)}:{})});
    }
    const kind=snapshot.coverage==='partial'||snapshot.coverage==='complete-observation'?snapshot.coverage:'unknown';
    coverage.push({sourceKey,coverage:kind,itemIds:ordered(itemIds),notRefreshedItemIds:ordered(notRefreshedItemIds),
      ...(text(snapshot.id)?{snapshotId:text(snapshot.id)}:{}),...(text(snapshot.observedAt)?{observedAt:text(snapshot.observedAt)}:{}),...(sha(p.snapshotSHA256)?{snapshotSHA256:sha(p.snapshotSHA256)}:{}),
      detail:kind==='complete-observation'?'Collector-declared complete observation of this source scope; not an organization-wide inventory or proof of runtime use.':'Observation coverage is partial or unknown. Absent records are retained, not deleted; missing wiring is not a defect score.'});
    if(Array.isArray(cache.conflicts))for(const raw of cache.conflicts){
      if(!plain(raw)||typeof raw.collection!=='string'||(raw.collection!=='sources'&&!MODEL_COLLECTIONS.includes(raw.collection as keyof Workspace['model']))||typeof raw.id!=='string'||typeof raw.field!=='string')continue;
      conflicts.push({collection:raw.collection,id:raw.id,field:raw.field,itemIds:relatedItems(w,raw.collection,raw.id),local:clone(raw.local??null) as Json,incoming:clone(raw.incoming??null) as Json});
    }
  }
  const covered=new Set(provenance.map(p=>p.itemId)),uncovered=w.model.items.filter(i=>i.kind==='resource'&&!covered.has(i.id));
  for(const item of uncovered){
    const sources=w.sources.filter(s=>item.sourceRefs.includes(s.id)),github=sources.find(s=>s.kind==='github'&&sourceIdentity(s.uri)),source=github??sources[0],stableId=sourceIdentity(github?.uri);
    provenance.push({itemId:item.id,sourceRefs:[...item.sourceRefs],notRefreshed:false,...(stableId?{stableId}:{}),...(source?.commitSHA?{observedRevision:source.commitSHA}:{}),...(source?.recordSHA256?{recordSHA256:source.recordSHA256}:{}),...(source?.observedAt?{observedAt:source.observedAt}:{})});
  }
  if(uncovered.length)coverage.push({sourceKey:w.workspace.id,coverage:'unknown',itemIds:uncovered.map(i=>i.id).sort(),notRefreshedItemIds:[],detail:'Native reference records have no portfolio refresh receipt. Their source evidence is retained; freshness and complete coverage are not established.'});
  return {provenance,coverage,conflicts};
}

function reviewEnds(w:Workspace,included:Set<string>):PortfolioEndReview[] {
  const byPort=new Map(w.model.ports.map(p=>[p.id,p]));
  return w.model.ports.filter(p=>included.has(p.itemId)).map(p=>{
    const relations=w.model.relations.filter(r=>r.from.portId===p.id||r.to.portId===p.id);
    const others=relations.map(r=>r.from.portId===p.id?r.to:r.from);
    const outside=others.some(e=>!included.has(e.itemId));
    const uncertain=relations.length>0&&(!p.contractRef||others.some(e=>!e.portId||!byPort.get(e.portId)?.contractRef||byPort.get(e.portId)?.contractRef!==p.contractRef));
    const state:PortfolioEndReview['state']=!relations.length?'unknown/unwired':outside?'outside-scope':uncertain?'contract-review':'connected';
    const detail=state==='unknown/unwired'?'No explicit connection uses this named end. No modeled consumer/provider does not mean no real consumer/provider exists.':state==='outside-scope'?'An explicit relation reaches a known endpoint outside this scope; its reference is retained. Contract compatibility is not established by scope.':state==='contract-review'?'An explicit connection exists, but the declared endpoint contract identities differ or are unknown.':'An explicit connection uses this end and declared contract identities match. This is not compatibility, readiness or runtime proof.';
    return {portId:p.id,itemId:p.itemId,label:p.label,direction:p.direction,kind:p.kind,state,relationIds:ordered(relations.map(r=>r.id)),otherItemIds:ordered(others.map(e=>e.itemId)),...(p.contractRef?{contractRef:p.contractRef}:{}),detail};
  });
}

/** A detached presentation projection over an already-effective workspace. No facts or views are written. */
export function projectPortfolioLens(w:Workspace,options:{lens:PortfolioLensId;selectedIds?:string[]}):PortfolioLensProjection {
  const preset=PORTFOLIO_LENSES.find(p=>p.id===options.lens);if(!preset)throw new TopologyError('LENS_UNKNOWN','Unknown portfolio lens.');
  const evidence=observationEvidence(w),identities=new Map<string,Set<string>>();
  for(const p of evidence.provenance)if(p.stableId){if(!identities.has(p.itemId))identities.set(p.itemId,new Set());identities.get(p.itemId)!.add(p.stableId.toLowerCase());}
  const fullIds=new Set(w.model.items.map(i=>i.id)),allEnds=reviewEnds(w,fullIds);
  const uncertainIds=new Set([...evidence.provenance.filter(p=>p.notRefreshed).map(p=>p.itemId),...evidence.conflicts.flatMap(c=>c.itemIds),...allEnds.filter(e=>e.state!=='connected').map(e=>e.itemId),...evidence.coverage.filter(c=>c.coverage!=='complete-observation').flatMap(c=>c.itemIds)]);
  const candidates=w.model.items.filter(i=>options.lens==='all-connections'||(options.lens==='repository-ends'?i.kind==='resource'&&i.resourceType==='repository':options.lens==='unknown-wiring'?uncertainIds.has(i.id):i.kind==='resource'&&[...(identities.get(i.id)??[])].some(id=>(options.lens==='ops-backbone'?ops:game).has(id))));
  const candidateIds=new Set(candidates.map(i=>i.id));
  if(options.selectedIds!==undefined){if(!options.selectedIds.length)throw new TopologyError('EMPTY_SELECTION','Select at least one item.');for(const id of options.selectedIds){if(!fullIds.has(id))throw new TopologyError('SELECTION_MISSING',`Unknown selected item ${id}.`);if(!candidateIds.has(id))throw new TopologyError('LENS_SELECTION',`Selected item ${id} is outside the portfolio lens.`);}}
  const included=new Set(options.selectedIds??candidateIds),items=candidates.filter(i=>included.has(i.id)),ports=w.model.ports.filter(p=>included.has(p.itemId)),relations=w.model.relations.filter(r=>included.has(r.from.itemId)||included.has(r.to.itemId));
  const outside=new Set<string>(),portIds=new Set(ports.map(p=>p.id));for(const i of items)if(i.parentId&&!included.has(i.parentId))outside.add(i.parentId);
  for(const r of relations)for(const e of [r.from,r.to]){if(!included.has(e.itemId))outside.add(e.itemId);if(e.portId&&!portIds.has(e.portId))outside.add(e.portId);}
  const analysis=analyzeEffective(w,'supplied effective model'),findings=analysis.findings.filter(f=>f.itemIds.length?f.itemIds.some(id=>included.has(id)):included.size>0);
  for(const f of findings)for(const id of f.itemIds)if(!included.has(id))outside.add(id);
  const byId=new Map([...w.model.items,...w.model.ports].map(r=>[r.id,r.label]));
  return clone({lens:preset.id,label:preset.label,itemIds:items.map(i=>i.id),items,ports,relations,
    references:ordered(outside).map(id=>({id,label:byId.get(id)??id,reason:'outside-excerpt' as const})),ends:reviewEnds(w,included),
    provenance:evidence.provenance.filter(p=>included.has(p.itemId)),coverage:evidence.coverage.filter(c=>c.itemIds.some(id=>included.has(id))).map(c=>({...c,itemIds:c.itemIds.filter(id=>included.has(id)),notRefreshedItemIds:c.notRefreshedItemIds.filter(id=>included.has(id))})),
    conflicts:evidence.conflicts.filter(c=>c.itemIds.some(id=>included.has(id))),findings,
    limitations:[...analysis.limitations,'Only explicit model relations are retained; shared names, groups, languages and capabilities never create consumer edges.','No modeled consumer is not proof that no real consumer exists. Outside excerpt is not outside organization.','Hashes identify records and bytes; they do not authenticate, approve policy or qualify providers.','Not-refreshed records retain their last record/revision evidence. Their historical snapshot bytes/time are unavailable in the current receipt; latest coverage is reported separately.','Lens scope changes presentation only; Current/Target semantics, readiness and local overlays remain unchanged.']});
}
