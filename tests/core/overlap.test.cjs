'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const load=n=>require(path.join(root,'dist/compiled/src/core',n+'.js'));
const O=load('overlap'),E=load('context'),I=load('import'),J=load('json'),M=load('model'),S=load('schema');
const native=()=>JSON.parse(fs.readFileSync(path.join(root,'examples/nobodyworld-portfolio.topology.json'),'utf8'));
const names=['dev-error-scoreboard','dev-dependency-governor','demo-command-tools','demo-workflow'];
const realIds=names.map(n=>'repo:'+n);
const key='synthetic:overlap-review';
const freeze=value=>{if(value&&typeof value==='object'){Object.freeze(value);Object.values(value).forEach(freeze);}return value;};
async function synthetic(count=2){
  const snapshot={format:'nobodyworld.topology.portfolio-snapshot',formatVersion:1,snapshot:{id:'synthetic:overlap:complete',sourceKey:key,observedAt:'2026-09-30T00:00:00Z',coverage:'complete-observation'},resources:Array.from({length:count},(_,n)=>({stableId:`synthetic:provider:${n}`,label:`Synthetic provider ${n}`,resourceType:'repository',observedRevision:'synthetic-v1',sourceUri:`urn:synthetic:overlap:${n}`,sourceClass:'synthetic',evidenceRefs:[],lifecycle:'active',capabilities:['capability:shared',`capability:unique-${n}`],ends:[]})),relations:[],manualContext:[]};
  const w=(await I.prepareImport(JSON.stringify(snapshot))).workspace;
  const ids=Object.entries(w.extensions['nobodyworld.imports'][key].metadata).sort(([,a],[,b])=>a.stableId.localeCompare(b.stableId)).map(([id])=>id);
  return {w,ids};
}
const review=(w,ids)=>O.projectOverlapReview(w,{selectedIds:ids});
function contract(w,ids){for(const [n,itemId] of ids.entries())w.model.ports.push({id:`port:synthetic:${n}`,itemId,label:`Separate display ${n}`,direction:'out',kind:'data',contractRef:'urn:contract:shared-v1',sourceRefs:[...w.model.items.find(i=>i.id===itemId).sourceRefs]});}
function work(w){w.model.items.push({id:'work:synthetic',kind:'job',label:'Synthetic shared work',outcome:'Review a synthetic recorded outcome',sourceRefs:[]});return 'work:synthetic';}
function assign(w,id,providerId,roles,temporary){w.model.assignments.push({id,workItemId:'work:synthetic',providerId,roles,readiness:'unknown',scope:'Synthetic design evidence only',conditionQuestionIds:[],evidenceRefs:[],sourceRefs:[],...(temporary?{temporary}:{})});}

test('overlap projection is deterministic across selection order and leaves frozen source bytes and semantic identity unchanged',async()=>{
  const {w,ids:realIds}=await synthetic(4),before=J.canonical(w),identity=await J.identity(w);freeze(w);
  const a=review(w,realIds),b=review(w,[...realIds].reverse());assert.equal(J.canonical(a),J.canonical(b));assert.equal(J.canonical(w),before);assert.deepEqual(await J.identity(w),identity);
  assert.equal(a.readOnly,true);assert.equal(a.decision,'not-made');assert.match(a.decisionBoundary,/does not select providers/);
});

test('repository name similarity never supplies capability, interface or operational overlap',async()=>{
  const {w,ids}=await synthetic();for(const [n,id] of ids.entries()){const item=w.model.items.find(i=>i.id===id);item.label='almost-identical-repository';item.capabilities=[`capability:distinct-${n}`];}
  const result=review(w,ids);assert.equal(result.classification,'unknown/incomplete');assert.deepEqual(result.sharedCapabilities,[]);assert.equal(result.pairs[0].evidenceClassification,'unknown/incomplete');assert.match(result.pairs[0].explanation,/labels are not overlap evidence/);
});

test('shared capability IDs alone remain weak similarity and retain each unique capability',async()=>{
  const {w,ids}=await synthetic(),result=review(w,ids);assert.equal(result.classification,'capability-only-similarity');assert.equal(result.sharedCapabilities[0].capabilityId,'capability:shared');assert.equal(result.uniqueCapabilities.length,2);assert.deepEqual(result.uniqueCapabilities.flatMap(p=>p.capabilityIds).sort(),['capability:unique-0','capability:unique-1']);assert.match(result.pairs[0].explanation,/weak evidence/);assert.deepEqual(result.consumers,[]);
});

test('active overlap requires shared capabilities plus an exact declared interface role, not equal end labels',async()=>{
  const {w,ids}=await synthetic();contract(w,ids);let result=review(w,ids);assert.equal(result.classification,'active-overlap');assert.equal(result.pairs[0].sharedInterfaces[0].contractRef,'urn:contract:shared-v1');
  w.model.ports[1].contractRef='urn:contract:different';w.model.ports[1].label=w.model.ports[0].label;result=review(w,ids);assert.equal(result.classification,'capability-only-similarity');assert.deepEqual(result.pairs[0].sharedInterfaces,[]);
  w.model.ports[1].contractRef=w.model.ports[0].contractRef;w.model.ports[1].direction='in';assert.equal(review(w,ids).classification,'capability-only-similarity');
  w.model.ports[1].direction='out';w.model.items.find(i=>i.id===ids[1]).capabilities=['capability:different'];assert.equal(review(w,ids).classification,'unknown/incomplete');
});

test('explicit same consumers and produced artifact/data roles provide stronger evidence without inventing connections',async()=>{
  const {w,ids}=await synthetic();w.model.items.push({id:'artifact:shared',kind:'resource',resourceType:'artifact',label:'Recorded artifact',sourceRefs:[]});
  for(const [n,id] of ids.entries())w.model.relations.push({id:`relation:produces:${n}`,kind:'provides',from:{itemId:id},to:{itemId:'artifact:shared'},sourceRefs:[]});
  const before=J.canonical(w),result=review(w,ids);assert.equal(result.classification,'active-overlap');assert.deepEqual(result.pairs[0].sameConsumerIds,['artifact:shared']);assert.deepEqual(result.pairs[0].producedRoleIds,['artifact:shared']);assert.equal(result.consumers.length,2);assert.equal(J.canonical(w),before);assert.ok(result.references.some(r=>r.id==='artifact:shared'));
});

test('consumer-to-provider dependencies preserve direction while containment supplies no consumer evidence',async()=>{
  const {w,ids}=await synthetic();work(w);for(const [n,id] of ids.entries())w.model.relations.push({id:`relation:consumer:${n}`,kind:'depends-on',from:{itemId:'work:synthetic'},to:{itemId:id},sourceRefs:[]});
  assert.equal(review(w,ids).classification,'active-overlap');assert.deepEqual(review(w,ids).pairs[0].sameConsumerIds,['work:synthetic']);
  for(const relation of w.model.relations)relation.kind='contains';const result=review(w,ids);assert.equal(result.classification,'capability-only-similarity');assert.deepEqual(result.consumers,[]);
});

test('explicit current/preferred and current/alternative roles identify intentional alternatives for the same work',async()=>{
  for(const role of ['preferred','alternative']){const {w,ids}=await synthetic();work(w);assign(w,'assignment:a',ids[0],['current']);assign(w,'assignment:b',ids[1],[role]);w.model.items.find(i=>i.id===ids[1]).capabilities=['capability:unique-other'];
    const result=review(w,ids);assert.equal(result.classification,'intentional-alternative');assert.deepEqual(result.pairs[0].sameWorkIds,['work:synthetic']);assert.deepEqual(result.sharedCapabilities,[]);assert.equal(result.assignments.length,2);assert.ok(result.references.some(r=>r.id==='work:synthetic'));assert.match(result.pairs[0].explanation,/not provider qualification/);}
});

test('temporary fallback evidence remains explicit and cannot select or execute a provider',async()=>{
  const {w,ids}=await synthetic();work(w);const temporary={reason:'Fallback while migration is evaluated',replacementCondition:'Owner review completed',reviewTrigger:'Next recorded review'};assign(w,'assignment:a',ids[0],['current'],temporary);assign(w,'assignment:b',ids[1],['preferred']);
  const result=review(w,ids);assert.equal(result.classification,'intentional-alternative');assert.deepEqual(result.assignments.find(a=>a.id==='assignment:a').temporary,temporary);assert.equal(result.decision,'not-made');assert.ok(result.assignments.every(a=>a.readiness==='unknown'));
});

test('temporary metadata alone does not declare another provider to be an intentional fallback',async()=>{
  const {w,ids}=await synthetic();work(w);contract(w,ids);assign(w,'assignment:a',ids[0],['preferred'],{reason:'Temporary review record',replacementCondition:'Unspecified replacement',reviewTrigger:'Next review'});assert.deepEqual(await M.validateWorkspace(w),[]);
  const result=review(w,ids);assert.equal(result.classification,'active-overlap');assert.notEqual(result.pairs[0].evidenceClassification,'intentional-alternative');assert.ok(result.assignments[0].temporary);
});

test('explicit conditional consumer evidence retains the complete condition in review and Copy',async()=>{
  const {w,ids}=await synthetic();work(w);w.model.questions.push({id:'question:condition',workItemId:'work:synthetic',prompt:'Synthetic route enabled?',valueType:'boolean',answer:null,sourceRefs:[]});const condition={questionId:'question:condition',equals:true};
  for(const [n,id] of ids.entries())w.model.relations.push({id:`relation:conditional:${n}`,kind:'provides',from:{itemId:id},to:{itemId:'work:synthetic'},condition,sourceRefs:[]});
  const result=review(w,ids),packet=await E.exportContext(w,{overlap:true,selectedIds:ids});assert.ok(result.consumers.every(c=>J.canonical(c.condition)===J.canonical(condition)));assert.deepEqual(packet.overlapReview.consumers,result.consumers);assert.ok(packet.model.questions.some(q=>q.id==='question:condition'));assert.deepEqual(S.validateShape('context',packet),[]);assert.ok(result.limitations.some(l=>l.includes('not proof of present execution')));
});

test('frozen/deprecated plus shared capabilities classifies historical overlap without implying deletion safety',async()=>{
  for(const lifecycle of ['frozen','deprecated']){const {w,ids}=await synthetic();w.model.items.find(i=>i.id===ids[0]).lifecycle=lifecycle;const result=review(w,ids);assert.equal(result.classification,'historical/frozen-overlap');assert.match(result.pairs[0].explanation,/not proof of safe deletion/);assert.equal(result.uniqueCapabilities.flatMap(p=>p.capabilityIds).length,2);}
});

test('partial/unknown coverage, missing source evidence, not-refreshed and conflicts downgrade active evidence',async()=>{
  for(const gap of ['partial','unknown','missing-source','not-refreshed','conflict']){const {w,ids}=await synthetic();contract(w,ids);const cache=w.extensions['nobodyworld.imports'][key];
    if(gap==='partial')cache.portfolio.snapshot.coverage='partial';if(gap==='unknown')delete w.extensions['nobodyworld.imports'];if(gap==='missing-source')w.model.items.find(i=>i.id===ids[0]).sourceRefs=[];if(gap==='not-refreshed')cache.portfolio.notRefreshedIds.push(cache.metadata[ids[0]].stableId);if(gap==='conflict')cache.conflicts.push({collection:'items',id:ids[0],field:'notes',local:'Owner value',incoming:'Source value'});
    const result=review(w,ids);assert.equal(result.classification,'unknown/incomplete',gap);assert.equal(result.pairs[0].evidenceClassification,'active-overlap',gap);assert.match(result.pairs[0].explanation,/reduces the final classification/);if(gap==='conflict'){assert.equal(result.conflicts[0].local,'Owner value');assert.equal(result.conflicts[0].incoming,'Source value');}}
});

test('uncertainty also downgrades alternative, historical and capability-only evidence instead of strengthening conclusions',async()=>{
  for(const kind of ['intentional-alternative','historical/frozen-overlap','capability-only-similarity']){const {w,ids}=await synthetic();if(kind==='intentional-alternative'){work(w);assign(w,'assignment:a',ids[0],['current']);assign(w,'assignment:b',ids[1],['alternative']);}if(kind==='historical/frozen-overlap')w.model.items.find(i=>i.id===ids[0]).lifecycle='frozen';
    w.extensions['nobodyworld.imports'][key].portfolio.snapshot.coverage='partial';const result=review(w,ids);assert.equal(result.classification,'unknown/incomplete');assert.equal(result.pairs[0].evidenceClassification,kind);}
});

test('unknown lifecycle cannot become active overlap and mixed pair evidence cannot become a whole-group verdict',async()=>{
  const {w,ids}=await synthetic(3);contract(w,ids.slice(0,2));w.model.items.find(i=>i.id===ids[2]).capabilities=['capability:unrelated'];const result=review(w,ids);assert.equal(result.classification,'unknown/incomplete');assert.ok(result.pairs.some(p=>p.classification==='active-overlap'));assert.ok(result.pairs.some(p=>p.classification==='unknown/incomplete'));assert.match(result.explanation,/different evidence classifications/);
  w.model.items.find(i=>i.id===ids[0]).lifecycle='unknown';assert.equal(review(w,ids.slice(0,2)).classification,'unknown/incomplete');
});

test('real Scoreboard/Governor/Toolkit/W reference preserves manual frozen provenance, all16 unique capabilities and unknown wiring',async()=>{
  const w=native(),result=review(w,realIds);assert.equal(result.providers.length,4);assert.equal(result.pairs.length,6);assert.equal(result.classification,'unknown/incomplete');assert.deepEqual(result.sharedCapabilities,[]);assert.equal(result.uniqueCapabilities.flatMap(p=>p.capabilityIds).length,16);assert.equal(result.interfaces.length,3);assert.deepEqual(result.consumers,[]);assert.deepEqual(result.assignments,[]);
  for(const name of names.slice(0,2)){const p=result.providers.find(p=>p.label===name);assert.equal(p.lifecycle,'frozen');assert.equal(p.manualContext[0].sourceId,'source:owner-portfolio-2026-09-29');assert.match(p.manualContext[0].scope,/not GitHub archive state/);assert.match(p.lifecycleDetail,/not GitHub archive-state evidence/);assert.ok(result.provenance.some(v=>v.itemId===p.id&&v.stableId==='github:Nobodyworld/'+name&&v.observedRevision));}
  assert.ok(result.pairs.every(p=>p.evidenceClassification==='unknown/incomplete'));assert.equal(w.model.relations.length,2);
});

test('real imported snapshot retains stable provenance, partial coverage and manual frozen sources in bounded Copy',async()=>{
  const snapshot=fs.readFileSync(path.join(root,'fixtures/portfolio/snapshot-b.json'),'utf8'),w=(await I.prepareImport(snapshot)).workspace;
  const ids=w.model.items.filter(i=>names.includes(i.label)).map(i=>i.id),packet=await E.exportContext(w,{overlap:true,selectedIds:ids,question:'What remains uniquely supported?'});
  assert.equal(packet.model.items.length,4);assert.equal(packet.overlapReview.classification,'unknown/incomplete');assert.equal(packet.overlapReview.uniqueCapabilities.flatMap(p=>p.capabilityIds).length,16);assert.ok(packet.overlapReview.coverage.every(c=>c.coverage==='partial'));
  for(const name of names.slice(0,2)){const provider=packet.overlapReview.providers.find(p=>p.label===name);assert.equal(provider.lifecycle,'frozen');assert.ok(provider.manualContext.some(s=>s.scope.includes('not GitHub archive state')));assert.ok(packet.sources.some(s=>s.kind==='manual'&&provider.sourceRefs.includes(s.id)));}
  assert.deepEqual(S.validateShape('context',packet),[]);assert.equal(packet.scope.reviewQuestion,'What remains uniquely supported?');assert.equal(packet.overlapReview.decision,'not-made');assert.match(E.contextMarkdown(packet),/No shared capability IDs recorded/);
});

test('bounded overlap Copy retains outside work/ports/consumers, source references and both conflict sides with privacy redaction',async()=>{
  const {w,ids}=await synthetic();work(w);assign(w,'assignment:a',ids[0],['current']);assign(w,'assignment:b',ids[1],['alternative']);
  w.model.items.push({id:'consumer:outside',kind:'resource',resourceType:'tool',label:'Outside consumer',sourceRefs:[]});w.model.ports.push({id:'port:outside',itemId:'consumer:outside',label:'Outside input',direction:'in',kind:'data',sourceRefs:[]});w.model.relations.push({id:'relation:outside',kind:'transfers',from:{itemId:ids[0]},to:{itemId:'consumer:outside',portId:'port:outside'},sourceRefs:[]});
  w.extensions['nobodyworld.imports'][key].conflicts.push({collection:'items',id:ids[0],field:'record',local:{uri:'C:\\private\\owner.json',label:'Owner'},incoming:{uri:'https://example.invalid/?token=secret',label:'Incoming'}});
  const packet=await E.exportContext(w,{overlap:true,selectedIds:ids});assert.deepEqual(packet.model.items.map(i=>i.id).sort(),[...ids].sort());assert.equal(packet.model.assignments.length,2);assert.equal(packet.overlapReview.assignments.length,2);
  for(const id of ['work:synthetic','consumer:outside','port:outside'])assert.ok(packet.references.some(r=>r.id===id));
  assert.equal(packet.overlapReview.conflicts[0].local.uri,'[private source location omitted]');assert.equal(packet.overlapReview.conflicts[0].incoming.uri,'[private source location omitted]');assert.equal(packet.overlapReview.conflicts[0].local.label,'Owner');assert.equal(packet.overlapReview.conflicts[0].incoming.label,'Incoming');assert.ok(!J.canonical(packet).includes('token=secret'));assert.deepEqual(S.validateShape('context',packet),[]);
});

test('detached overlap and Copy output cannot mutate providers, assignments, sources or workspace overlays',async()=>{
  const {w,ids}=await synthetic();work(w);assign(w,'assignment:a',ids[0],['current']);assign(w,'assignment:b',ids[1],['alternative']);const before=J.canonical(w),digest=await J.identity(w),result=review(w,ids),packet=await E.exportContext(w,{overlap:true,selectedIds:ids});
  result.providers[0].label='Mutated';result.providers[0].capabilities.push('capability:invented');result.assignments[0].roles.push('preferred');result.provenance[0].sourceRefs.push('source:invented');packet.model.items[0].label='Mutated';packet.overlapReview.assignments[0].scope='Mutated';packet.overlapReview.coverage[0].itemIds.push('item:invented');assert.equal(J.canonical(w),before);assert.deepEqual(await J.identity(w),digest);
});

test('invalid selections and widening scope combinations fail closed without changing the native v1 contract',async()=>{
  const {w,ids}=await synthetic();work(w);for(const selectedIds of [[],[ids[0]],[ids[0],ids[0]],Array.from({length:33},(_,n)=>'resource:'+n)])assert.throws(()=>review(w,selectedIds),e=>e.code==='OVERLAP_SELECTION');
  assert.throws(()=>review(w,[ids[0],'resource:missing']),e=>e.code==='SELECTION_MISSING');assert.throws(()=>review(w,[ids[0],'work:synthetic']),e=>e.code==='OVERLAP_PROVIDER');
  await assert.rejects(E.exportContext(w,{overlap:true}),e=>e.code==='OVERLAP_SELECTION');for(const mode of ['whole','selection','impact'])await assert.rejects(E.exportContext(w,{overlap:true,selectedIds:ids,mode}),e=>e.code==='OVERLAP_SCOPE');await assert.rejects(E.exportContext(w,{overlap:true,selectedIds:ids,lens:'all-connections'}),e=>e.code==='OVERLAP_SCOPE');assert.equal(w.formatVersion,1);assert.ok(!Object.hasOwn(w,'overlapReview'));
});

test('optional overlap packet schema rejects keep/delete authority, invented classifications and writable results',async()=>{
  const {w,ids}=await synthetic(4);const packet=await E.exportContext(w,{overlap:true,selectedIds:ids});assert.deepEqual(S.validateShape('context',packet),[]);
  for(const change of [p=>p.overlapReview.execute=true,p=>p.overlapReview.decision='delete',p=>p.overlapReview.readOnly=false,p=>p.overlapReview.classification='duplicate-score',p=>p.overlapReview.pairs[0].classification='keep']){const bad=J.clone(packet);change(bad);assert.ok(S.validateShape('context',bad).length);}
});
