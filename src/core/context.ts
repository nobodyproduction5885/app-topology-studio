import { Workspace, ContextPacket, TopologyError, MODEL_COLLECTIONS, PortfolioLensId, PortfolioReview, OverlapReview, Json, ScenarioReview, ModelRecord } from './types.js';
import { identity, clone, canonical } from './json.js';
import { emptyModel, referencesForCondition, allRecords } from './model.js';
import { compareScenario, scenarioRecordRefs } from './scenarios.js';
import { analyzeEffective } from './analysis.js';
import { effectiveScenario } from './changes.js';
import { projectPortfolioLens } from './portfolio-lenses.js';
import { projectOverlapReview } from './overlap.js';
import {compareTemplate} from './template-reconciliation.js';
function privateUri(uri:string):boolean{return /^(?:file:|[a-z]:[\\/]|\\\\|\/Users\/|\/home\/|\/mnt\/)/i.test(uri)||/[?&](?:token|key|secret|password|access_token)=/i.test(uri);}
export async function exportContext(w:Workspace,options:{selectedIds?:string[];mode?:'whole'|'selection'|'impact';question?:string;privacy?:boolean;scenario?:string;lens?:PortfolioLensId;overlap?:boolean}={}):Promise<ContextPacket>{
  // Base identity always names the editable baseline. A target projection cannot masquerade as current.
  const d=options.scenario&&options.scenario!=='current'?await effectiveScenario(w,options.scenario):w;
  if(options.overlap&&(options.lens!==undefined||options.mode!==undefined))throw new TopologyError('OVERLAP_SCOPE','Overlap review has a bounded provider selection; lens and mode cannot widen or replace it.');
  if(options.lens!==undefined&&options.mode!==undefined)throw new TopologyError('LENS_MODE','A portfolio lens already defines the scope; mode cannot widen or replace it.');
  const overlap=options.overlap?projectOverlapReview(d,{selectedIds:options.selectedIds??[]}):undefined;
  const projection=overlap?projectPortfolioLens(d,{lens:'all-connections',selectedIds:overlap.providerIds}):options.lens!==undefined?projectPortfolioLens(d,{lens:options.lens,selectedIds:options.selectedIds}):undefined;
  const mode=projection?(projection.lens==='all-connections'&&options.selectedIds===undefined?'whole':'selection'):options.mode??(options.selectedIds?.length?'selection':'whole');const roots=projection?projection.itemIds:options.selectedIds??[];
  if(!projection&&mode!=='whole'&&!roots.length)throw new TopologyError('EMPTY_SELECTION','Select at least one item.');
  const byId=new Map(d.model.items.map(i=>[i.id,i]));for(const id of roots)if(!byId.has(id))throw new TopologyError('SELECTION_MISSING',`Unknown selected item ${id}.`);
  const included=new Set(projection?projection.itemIds:mode==='whole'?d.model.items.map(i=>i.id):roots);let changed=!projection;
  while(changed){changed=false;for(const i of d.model.items)if(i.parentId&&included.has(i.parentId)&&!included.has(i.id)){included.add(i.id);changed=true;}}
  if(mode==='impact')for(let depth=0;depth<2;depth++){const next=new Set(included);for(const r of d.model.relations)if(included.has(r.from.itemId)||included.has(r.to.itemId)){next.add(r.from.itemId);next.add(r.to.itemId);}for(const id of next)included.add(id);}
  // Provider closure makes a selected job intelligible, but does not recursively copy the whole portfolio.
  if(!projection)for(const a of d.model.assignments)if(included.has(a.workItemId))included.add(a.providerId);
  const model=emptyModel();model.items=clone(d.model.items.filter(i=>included.has(i.id)));
  model.ports=clone(d.model.ports.filter(p=>included.has(p.itemId)));
  model.relations=clone(d.model.relations.filter(r=>included.has(r.from.itemId)||included.has(r.to.itemId)));
  model.assignments=clone(d.model.assignments.filter(a=>included.has(a.workItemId)||included.has(a.providerId)));
  model.requirements=clone(d.model.requirements.filter(r=>included.has(r.workItemId)));
  const questionIds=new Set([...model.assignments.flatMap(a=>a.conditionQuestionIds),...model.relations.flatMap(r=>referencesForCondition(r.condition))]);
  model.questions=clone(d.model.questions.filter(q=>included.has(q.workItemId)||questionIds.has(q.id)));
  model.templates=clone(d.model.templates.filter(t=>t.itemIds.every(id=>included.has(id))));
  const outside=new Set<string>();const need=(id?:string|null)=>{if(id&&!included.has(id))outside.add(id);};
  for(const i of model.items)need(i.parentId);for(const r of model.relations){need(r.from.itemId);need(r.to.itemId);for(const id of [r.from.portId,r.to.portId])if(id&&!model.ports.some(p=>p.id===id))outside.add(id);}
  for(const a of model.assignments){need(a.workItemId);need(a.providerId);}for(const q of model.questions)need(q.workItemId);
  if(projection)for(const ref of projection.references)outside.add(ref.id);
  if(overlap)for(const ref of overlap.references)outside.add(ref.id);
  const sourceIds=new Set(MODEL_COLLECTIONS.flatMap(k=>model[k].flatMap(r=>r.sourceRefs)));
  for(const a of model.assignments)for(const id of a.evidenceRefs)sourceIds.add(id);
  if(projection){for(const p of projection.provenance)for(const id of p.sourceRefs)sourceIds.add(id);for(const f of projection.findings)for(const id of f.sourceRefs)sourceIds.add(id);}
  const sources=clone(d.sources.filter(s=>sourceIds.has(s.id)));const omissions:ContextPacket['omissions']=[];
  if(options.privacy!==false){let removed=0;for(const s of sources)if(s.uri&&privateUri(s.uri)){delete s.uri;removed++;}if(removed)omissions.push({kind:'privacy',count:removed,description:'Local or credential-bearing source locations were excluded. Notes remain reviewable text; inspect the preview before sharing.'});}
  if(d.model.items.length>model.items.length)omissions.push({kind:'unselected',count:d.model.items.length-model.items.length,description:'Items outside the selected scope are not included; crossing references remain explicit.'});
  if(Object.keys(d.extensions).length)omissions.push({kind:'privacy',count:Object.keys(d.extensions).length,description:'Raw source extensions are omitted from review packets. Full native exports retain them.'});
  let question=options.question??'';if(options.scenario&&options.scenario!=='current')question=`SCENARIO PROJECTION (${options.scenario}); not current facts. ${question}`;
  const packet:ContextPacket={format:'nobodyworld.topology.context',formatVersion:1,readOnly:true,audience:'private-owner-review',base:await identity(w),scope:{mode,selectedIds:[...roots].sort(),coverage:mode==='whole'?'whole-workspace':'excerpt',reviewQuestion:question},model,sources,references:[...outside].sort().map(id=>({id,label:byId.get(id)?.label??d.model.ports.find(p=>p.id===id)?.label??id,reason:'outside-excerpt'})),omissions};
  if(projection&&!overlap){
    const {lens,label,ends,provenance,coverage,conflicts,findings,limitations}=projection;
    let review:PortfolioReview={lens,label,ends,provenance,coverage,conflicts,findings,limitations};
    if(options.privacy!==false){
      let removed=0;
      const redact=(value:Json):Json=>{if(typeof value==='string'&&privateUri(value)){removed++;return '[private source location omitted]';}if(Array.isArray(value))return value.map(redact);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,redact(v)]));return value;};
      review=redact(review as unknown as Json) as unknown as PortfolioReview;
      if(removed)omissions.push({kind:'privacy',count:removed,description:'Local or credential-bearing locations in portfolio review evidence were excluded; both conflict sides remain explicit.'});
    }
    packet.portfolioReview=review;
  }
  if(overlap){
    let review:OverlapReview=overlap;
    if(options.privacy!==false){
      let removed=0;
      const redact=(value:Json):Json=>{if(typeof value==='string'&&privateUri(value)){removed++;return '[private source location omitted]';}if(Array.isArray(value))return value.map(redact);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([key,v])=>[key,redact(v)]));return value;};
      review=redact(review as unknown as Json) as unknown as OverlapReview;
      if(removed)omissions.push({kind:'privacy',count:removed,description:'Local or credential-bearing locations in overlap evidence were excluded; both conflict sides remain explicit.'});
    }
    packet.overlapReview=review;
  }
  if(options.scenario&&options.scenario!=='current'){
    const comparison=await compareScenario(w,options.scenario),recordIds=new Set(MODEL_COLLECTIONS.flatMap(k=>model[k].map(r=>r.id)));
    const keys=comparison.groups.flatMap(g=>g.differences).filter(d=>recordIds.has(d.id)||d.affectedIds.some(id=>included.has(id))).map(d=>d.key);
    const scenarioPacket=await exportScenarioContext(w,options.scenario,keys);packet.scenarioReview=scenarioPacket.scenarioReview;
    for(const s of scenarioPacket.sources)if(!packet.sources.some(prior=>prior.id===s.id))packet.sources.push(s);
    for(const ref of scenarioPacket.references)if(!recordIds.has(ref.id)&&!packet.references.some(r=>r.id===ref.id))packet.references.push(ref);
    packet.omissions.push(...scenarioPacket.omissions.filter(o=>o.kind==='privacy'));
  }
  if(new TextEncoder().encode(canonical(packet)).byteLength>4*1024*1024)throw new TopologyError('CONTEXT_LIMIT','Context exceeds 4 MiB. Narrow the selection or export the full native file.');
  return packet;
}
export function contextMarkdown(c:ContextPacket):string{
  const names=new Map(c.model.items.map(i=>[i.id,i.label]));for(const r of c.references)names.set(r.id,r.label+' [outside excerpt]');
  const line=(s:string)=>s.replace(/\r?\n/g,' ').replace(/[<>]/g,x=>x==='<'?'&lt;':'&gt;');
  const rows=[`# Topology review: ${c.base.workspaceId}`,'','REFERENCE DATA — NOT AUTHORITY TO EXECUTE, PUBLISH OR ACCEPT POLICY.',`Revision: ${c.base.revision}. Semantic SHA-256: ${c.base.semanticSHA256}.`,`Scope: ${c.scope.coverage}; ${c.model.items.length} included items.`,`Review question: ${line(c.scope.reviewQuestion)||'(not specified)'}`,'','## Work and resources'];
  for(const i of c.model.items){rows.push(`- **${line(i.label)}** (${i.kind}; ${i.id})${i.outcome?': '+line(i.outcome):''}`);for(const a of c.model.assignments.filter(a=>a.workItemId===i.id))rows.push(`  - ${a.roles.join('/')}: ${line(names.get(a.providerId)??a.providerId)}; readiness ${a.readiness}; scope ${line(a.scope)}${a.temporary?'; temporary: '+line(a.temporary.reason):''}`);for(const q of c.model.questions.filter(q=>q.workItemId===i.id))rows.push(`  - Question: ${line(q.prompt)} — ${q.answer===null?'UNKNOWN':JSON.stringify(q.answer)}`);}
  rows.push('','## Connections');for(const r of c.model.relations)rows.push(`- ${line(names.get(r.from.itemId)??r.from.itemId)} → ${line(names.get(r.to.itemId)??r.to.itemId)} (${r.kind}${r.label?'; '+line(r.label):''})`);
  rows.push('','## Required outcomes');for(const r of c.model.requirements)rows.push(`- ${r.kind}: ${line(r.description)}`);
  rows.push('','## Source qualifications');for(const s of c.sources)rows.push(`- ${s.id}: ${s.kind}${s.status?' / '+s.status:''}. ${line(s.scope)}`);
  if(c.portfolioReview){const p=c.portfolioReview;rows.push('',`## Portfolio lens: ${line(p.label)}`);for(const e of p.ends)rows.push(`- ${line(names.get(e.itemId)??e.itemId)} / ${line(e.label)}: ${e.state}. ${line(e.detail)}`);for(const v of p.coverage)rows.push(`- Coverage ${line(v.sourceKey)}: ${v.coverage}; ${v.notRefreshedItemIds.length} not refreshed. ${line(v.detail)}`);for(const conflict of p.conflicts)rows.push(`- Unresolved ${line(conflict.field)} conflict (${conflict.id}): local ${line(JSON.stringify(conflict.local))}; incoming ${line(JSON.stringify(conflict.incoming))}.`);for(const f of p.findings)rows.push(`- ${line(f.title)}: ${line(f.detail)}`);for(const limitation of p.limitations)rows.push(`- ${line(limitation)}`);}
  if(c.overlapReview){const p=c.overlapReview;rows.push('','## Overlap review',line(p.decisionBoundary),`Classification: ${p.classification}. ${line(p.explanation)}`);for(const provider of p.providers){rows.push(`- ${line(provider.label)}: lifecycle ${provider.lifecycle}. ${line(provider.lifecycleDetail)}`);for(const s of provider.manualContext)rows.push(`  - Manual context (${s.sourceId}): ${line(s.scope)}`);}rows.push('','### Shared and unique capabilities');for(const shared of p.sharedCapabilities)rows.push(`- Shared ${shared.capabilityId}: ${shared.providerIds.map(id=>line(names.get(id)??id)).join(', ')}`);if(!p.sharedCapabilities.length)rows.push('- No shared capability IDs recorded.');for(const unique of p.uniqueCapabilities)rows.push(`- Unique to ${line(names.get(unique.providerId)??unique.providerId)}: ${unique.capabilityIds.join(', ')||'(none recorded)'}`);for(const pair of p.pairs){rows.push(`- ${pair.providerIds.map(id=>line(names.get(id)??id)).join(' / ')}: ${pair.classification}. ${line(pair.explanation)}`);for(const limit of pair.limitations)rows.push(`  - ${line(limit)}`);}for(const limit of p.limitations)rows.push(`- ${line(limit)}`);}
  if(c.omissions.length){rows.push('','## Omissions');for(const o of c.omissions)rows.push(`- ${o.count} ${o.kind}: ${line(o.description)}`);}
  if(c.scenarioReview){const s=c.scenarioReview;rows.push('','## Scenario comparison',s.statement,`Scenario: ${s.scenario.label} (${s.scenario.kind}; ${s.scenario.id}). Replay: ${s.status}.`,`Selected differences: ${s.selectedDifferenceKeys.join(', ')||'(none)'}`,...s.scenario.assumptions.map(a=>'Assumption: '+line(a)));for(const g of s.groups)if(g.differences.length)rows.push(g.label+': '+g.differences.map(d=>d.key).join(', '));for(const d of s.diagnostics)rows.push(d.code+': '+line(d.message));}
  if(c.templateReview){const t=c.templateReview;rows.push('','## Template revision comparison',`Instance ${t.instanceId}; template ${t.templateId}; immutable base ${t.baseRevision} → proposed candidate ${t.candidateRevision}.`,`Selected differences: ${t.selectedDifferenceKeys.join(', ')}`,`Local overrides: ${t.localOverrides.join(', ')||'none in excerpt'}. Conflicts: ${t.conflicts.join(', ')||'none in excerpt'}.`,...t.limitations.map(line));}
  rows.push('','## Structured review context','```json',canonical(c).trimEnd(),'```','');return rows.join('\n');
}
/** A bounded record-difference excerpt, also available when replay is stale. */
export async function exportScenarioContext(w:Workspace,scenarioId:string,selectedDifferenceKeys?:string[]):Promise<ContextPacket>{
  const comparison=await compareScenario(w,scenarioId),differences=comparison.groups.flatMap(g=>g.differences);
  const keys=selectedDifferenceKeys??differences.map(d=>d.key);
  if(new Set(keys).size!==keys.length||keys.some(k=>!differences.some(d=>d.key===k)))throw new TopologyError('SCENARIO_SELECTION','Context selection must name distinct available differences.');
  const review:ScenarioReview={...comparison,groups:comparison.groups.map(g=>({...g,differences:g.differences.filter(d=>keys.includes(d.key))})),selectedDifferenceKeys:[...keys].sort(),references:[]};
  const selected=review.groups.flatMap(g=>g.differences),records=selected.flatMap(d=>[d.before,d.after].filter(Boolean) as ModelRecord[]),ids=new Set(selected.map(d=>d.id));
  const refs=[...new Set(comparison.status==='stale'?comparison.affectedIds:records.flatMap(scenarioRecordRefs))].filter(id=>!ids.has(id)&&!w.sources.some(s=>s.id===id)).sort();
  const all=allRecords(w);review.references=refs.map(id=>({id,label:(all.find(r=>r.id===id) as {label?:string}|undefined)?.label??id,reason:'outside-excerpt'}));
  const sourceIds=new Set([...(comparison.status==='stale'?comparison.sourceRefs:review.scenario.sourceRefs),...records.flatMap(r=>'sourceRefs'in r?r.sourceRefs:[]),...records.flatMap(r=>'evidenceRefs'in r?r.evidenceRefs:[])]);
  review.sources=review.sources.filter(s=>sourceIds.has(s.id));review.sourceRefs=[...sourceIds].sort();review.affectedIds=comparison.status==='stale'?comparison.affectedIds:[...new Set(selected.flatMap(d=>d.affectedIds))].sort();
  let removed=0;
  const redact=(v:Json):Json=>{if(typeof v==='string'&&privateUri(v)){removed++;return '[private source location omitted]';}if(Array.isArray(v))return v.map(redact);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).filter(([k,x])=>{if(k==='uri'&&typeof x==='string'&&privateUri(x)){removed++;return false;}return true;}).map(([k,x])=>[k,redact(x)]));return v;};
  const safe=redact(review as unknown as Json) as unknown as ScenarioReview;
  const packet:ContextPacket={format:'nobodyworld.topology.context',formatVersion:1,readOnly:true,audience:'private-owner-review',base:comparison.baseline,scope:{mode:'selection',selectedIds:[...ids].sort(),coverage:'excerpt',reviewQuestion:comparison.statement},model:emptyModel(),sources:clone(safe.sources),references:clone(safe.references),omissions:[{kind:'unselected',count:differences.length-selected.length,description:'Only explicitly selected record differences are included. References outside the excerpt are not outside the organization.'},{kind:'privacy',count:Object.keys(w.extensions).length,description:'Raw workspace extensions are excluded. Inspect free text before sharing.'}],scenarioReview:safe};
  if(removed)packet.omissions.push({kind:'privacy',count:removed,description:'Local or credential-bearing source locations were omitted from scenario review data.'});
  packet.omissions=packet.omissions.filter(o=>o.count>0);
  if(new TextEncoder().encode(canonical(packet)).byteLength>4*1024*1024)throw new TopologyError('CONTEXT_LIMIT','Scenario review exceeds 4 MiB. Narrow the selection.');
  return packet;
}
/** Same read-only context transport, bounded to explicitly requested template records. */
export async function exportTemplateContext(w:Workspace,instanceId:string,candidate:unknown,selectedDifferenceKeys?:string[]):Promise<ContextPacket>{
  const comparison=await compareTemplate(w,instanceId,candidate),differences=comparison.groups.flatMap(g=>g.differences),keys=selectedDifferenceKeys??differences.map(d=>d.key);
  if(new Set(keys).size!==keys.length||keys.some(k=>!differences.some(d=>d.key===k)))throw new TopologyError('TEMPLATE_SELECTION','Context selection must name distinct available differences.');
  const selected=differences.filter(d=>keys.includes(d.key)),ids=new Set(selected.map(d=>d.instanceRecordId)),affected=[...new Set(selected.flatMap(d=>d.affectedIds))].sort(),sources=new Set(selected.flatMap(d=>d.sourceRefs));
  const sourceMap=comparison.mapping.filter(m=>m.collection==='sources'&&(sources.has(m.instanceRecordId)||affected.includes(m.instanceRecordId)));
  const review:NonNullable<ContextPacket['templateReview']>={...comparison,selectedDifferenceKeys:[...keys].sort(),groups:comparison.groups.map(g=>({...g,differences:g.differences.filter(d=>keys.includes(d.key))})),mapping:comparison.mapping.filter(m=>ids.has(m.instanceRecordId)||sourceMap.includes(m)),localOverrides:comparison.localOverrides.filter(k=>keys.includes(k)),conflicts:comparison.conflicts.filter(k=>keys.includes(k)),affectedIds:affected,sources:comparison.sources.filter(s=>sources.has(s.id)||affected.includes(s.id)),candidateSources:comparison.candidateSources.filter(s=>sourceMap.some(m=>m.templateRecordId===s.id))};
  let removed=0;
  const redact=(v:Json):Json=>{if(typeof v==='string'&&privateUri(v)){removed++;return '[private source location omitted]';}if(Array.isArray(v))return v.map(redact);if(v&&typeof v==='object')return Object.fromEntries(Object.entries(v).map(([k,x])=>[k,redact(x)]));return v;};
  const safe=redact(review as unknown as Json) as unknown as typeof review,all=allRecords(w);
  const packet:ContextPacket={format:'nobodyworld.topology.context',formatVersion:1,readOnly:true,audience:'private-owner-review',base:comparison.baseline,scope:{mode:'selection',selectedIds:[...ids].sort(),coverage:'excerpt',reviewQuestion:'Review proposed template structure. No qualification or authority is transferred.'},model:emptyModel(),sources:safe.sources,references:affected.filter(id=>!ids.has(id)&&!safe.sources.some(s=>s.id===id)).map(id=>({id,label:(all.find(r=>r.id===id) as {label?:string}|undefined)?.label??id,reason:'outside-excerpt'})),omissions:[{kind:'unselected',count:differences.length-selected.length,description:'Only requested template differences are included.'},{kind:'privacy',count:removed+Object.keys(w.extensions).length,description:'Raw extensions and local/token source locations are excluded. Review free text before sharing.'}],templateReview:safe};
  packet.omissions=packet.omissions.filter(o=>o.count>0);
  if(new TextEncoder().encode(canonical(packet)).byteLength>4*1024*1024)throw new TopologyError('CONTEXT_LIMIT','Template review exceeds 4 MiB. Narrow the selection.');
  return packet;
}
