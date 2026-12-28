'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const load=n=>require(path.join(root,'dist/compiled/src/core',n+'.js'));
const L=load('portfolio-lenses'),E=load('context'),I=load('import'),J=load('json'),M=load('model'),S=load('schema');
const native=()=>JSON.parse(fs.readFileSync(path.join(root,'examples/nobodyworld-portfolio.topology.json'),'utf8'));
const snapshot=n=>fs.readFileSync(path.join(root,`fixtures/portfolio/snapshot-${n}.json`),'utf8');
const ops=['demo-workflow','demo-command-tools','demo-build-packages','demo-packages'];
const key=JSON.parse(snapshot('a')).snapshot.sourceKey;
const stable=n=>'github:Nobodyworld/'+n;
const itemId=(w,name)=>Object.entries(w.extensions['nobodyworld.imports'][key].metadata).find(([,v])=>v.stableId===stable(name))[0];
const freeze=value=>{if(value&&typeof value==='object'){Object.freeze(value);Object.values(value).forEach(freeze);}return value;};

test('all five pure lenses leave complete workspace bytes, revision and semantic digest unchanged',async()=>{
  const w=native(),before=J.canonical(w),identity=await J.identity(w);freeze(w);
  for(const {id} of L.PORTFOLIO_LENSES){const view=L.projectPortfolioLens(w,{lens:id});assert.equal(view.lens,id);await E.exportContext(w,{lens:id});}
  assert.equal(J.canonical(w),before);assert.deepEqual(await J.identity(w),identity);
});

test('Ops preset finds exactly four native repositories from source identity and invents no consumer relations',()=>{
  const view=L.projectPortfolioLens(native(),{lens:'ops-backbone'});
  assert.deepEqual(view.items.map(i=>i.label).sort(),ops);assert.equal(view.ports.length,5);assert.deepEqual(view.relations,[]);
  assert.ok(view.ends.every(e=>e.state==='unknown/unwired'));assert.ok(view.findings.filter(f=>f.code==='UNUSED_OUTPUT').every(f=>f.severity==='info'));
  assert.ok(view.provenance.every(p=>p.stableId&&p.observedRevision));
});

test('Ops membership survives local labels and observed commit changes and ignores lookalike names/groups',async()=>{
  const a=await I.prepareImport(snapshot('a')),b=await I.prepareImport(snapshot('b'),{base:a.workspace,mode:'update'}),id=itemId(b.workspace,'demo-packages');
  b.workspace.model.items.find(i=>i.id===id).label='Owner display label';
  b.workspace.model.items.push({id:'resource:lookalike',kind:'resource',resourceType:'repository',label:'demo-command-tools',sourceRefs:[],capabilities:['capability:powershell']});
  const view=L.projectPortfolioLens(b.workspace,{lens:'ops-backbone'});
  assert.equal(view.items.length,4);assert.ok(view.itemIds.includes(id));assert.ok(!view.itemIds.includes('resource:lookalike'));assert.equal(view.relations.length,0);
});

test('Game preset retains only the two documented explicit metadata transfers for native and Phase 2 input',async()=>{
  for(const w of [native(),(await I.prepareImport(snapshot('b'))).workspace]){
    const view=L.projectPortfolioLens(w,{lens:'game-creative'});assert.equal(view.items.length,4);assert.equal(view.relations.length,2);
    assert.ok(view.relations.every(r=>r.kind==='transfers'));assert.deepEqual(view.relations.map(r=>r.label).sort(),['Read-only asset build metadata','Read-only world metadata']);
    assert.deepEqual(view.relations,w.model.relations);assert.equal(view.ends.filter(e=>e.state==='connected').length,4);
  }
});

test('Repository Ends distinguishes named connected ends from five unknown/unwired ends',()=>{
  const view=L.projectPortfolioLens(native(),{lens:'repository-ends'});
  assert.equal(view.items.length,10);assert.equal(view.ends.length,9);assert.equal(view.ends.filter(e=>e.state==='connected').length,4);assert.equal(view.ends.filter(e=>e.state==='unknown/unwired').length,5);
});

test('known crossing endpoint and its named port stay outside-scope references in a bounded selection',async()=>{
  const w=native(),view=L.projectPortfolioLens(w,{lens:'game-creative',selectedIds:['repo:demo-world']});
  assert.deepEqual(view.itemIds,['repo:demo-world']);assert.equal(view.ends[0].state,'outside-scope');assert.equal(view.relations.length,1);
  for(const id of ['repo:demo-entities','port:entity:pmworld'])assert.ok(view.references.some(r=>r.id===id&&r.reason==='outside-excerpt'));
  const packet=await E.exportContext(w,{lens:'game-creative',selectedIds:['repo:demo-world'],question:'Review the metadata boundary.'});
  assert.equal(packet.readOnly,true);assert.equal(packet.scope.reviewQuestion,'Review the metadata boundary.');assert.deepEqual(packet.model.relations,view.relations);
  assert.deepEqual(packet.portfolioReview.ends,view.ends);assert.ok(packet.sources.some(s=>s.commitSHA));assert.ok(packet.references.some(r=>r.id==='port:entity:pmworld'));assert.deepEqual(S.validateShape('context',packet),[]);
});

test('contract review requires matching known endpoint identities and item-only wiring cannot connect a named end',()=>{
  for(const changed of ['different',undefined]){const w=native();w.model.ports.find(p=>p.id==='port:entity:pmworld').contractRef=changed;const view=L.projectPortfolioLens(w,{lens:'repository-ends'});assert.equal(view.ends.find(e=>e.portId==='port:planet:pmworld').state,'contract-review');}
  const w=native();delete w.model.relations[0].from.portId;const view=L.projectPortfolioLens(w,{lens:'repository-ends'});assert.equal(view.ends.find(e=>e.portId==='port:planet:pmworld').state,'unknown/unwired');assert.equal(view.ends.find(e=>e.portId==='port:entity:pmworld').state,'contract-review');
});

test('Unknown Wiring carries real partial retention, both conflict values and coverage into subsystem Copy',async()=>{
  let w=(await I.prepareImport(snapshot('a'))).workspace;w=(await I.prepareImport(snapshot('b'),{base:w,mode:'update'})).workspace;
  const packages=itemId(w,'demo-packages'),toolkit=itemId(w,'demo-command-tools');w.model.items.find(i=>i.id===packages).notes='Owner local description';
  w=(await I.prepareImport(snapshot('conflict'),{base:w,mode:'update'})).workspace;
  w=(await I.prepareImport(snapshot('partial'),{base:w,mode:'update'})).workspace;
  const view=L.projectPortfolioLens(w,{lens:'unknown-wiring'}),packet=await E.exportContext(w,{lens:'unknown-wiring'});
  assert.ok(view.itemIds.includes(toolkit));assert.ok(view.itemIds.includes(packages));
  const old=view.provenance.find(p=>p.itemId===toolkit);assert.equal(old.notRefreshed,true);assert.ok(old.observedRevision&&old.recordSHA256);assert.equal(old.snapshotSHA256,undefined);assert.equal(old.observedAt,undefined);
  const scope=view.coverage.find(c=>c.sourceKey===key);assert.equal(scope.coverage,'partial');assert.ok(scope.snapshotSHA256&&scope.observedAt);assert.ok(scope.notRefreshedItemIds.includes(toolkit));
  const conflict=view.conflicts.find(c=>c.id===packages&&c.field==='notes');assert.equal(conflict.local,'Owner local description');assert.notEqual(conflict.incoming,conflict.local);
  assert.deepEqual(packet.portfolioReview.conflicts,view.conflicts);assert.deepEqual(packet.portfolioReview.coverage,view.coverage);assert.ok(packet.portfolioReview.limitations.some(l=>l.includes('historical snapshot')));assert.deepEqual(S.validateShape('context',packet),[]);
});

test('detached lens and context results cannot mutate source facts, readiness, assignments or local overlays',async()=>{
  const w=native(),before=J.canonical(w),view=L.projectPortfolioLens(w,{lens:'all-connections'}),packet=await E.exportContext(w,{lens:'all-connections'});
  view.items[0].label='Mutated';view.items[0].sourceRefs.push('source:fake');view.ports[0].label='Mutated';view.relations[0].from.itemId='resource:fake';view.provenance[0].sourceRefs.push('source:fake');packet.model.items[0].label='Mutated';packet.portfolioReview.ends[0].relationIds.push('relation:fake');
  assert.equal(J.canonical(w),before);assert.deepEqual(await M.validateWorkspace(w),[]);
});

test('lens subsystem export never expands descendants or provider closure beyond selected IDs',async()=>{
  const w=JSON.parse(fs.readFileSync(path.join(root,'fixtures/asset-process.json'),'utf8')),selected=w.model.assignments[0].workItemId,packet=await E.exportContext(w,{lens:'all-connections',selectedIds:[selected]});
  assert.deepEqual(packet.model.items.map(i=>i.id),[selected]);assert.ok(packet.references.some(r=>r.id===w.model.assignments[0].providerId));assert.equal(packet.scope.coverage,'excerpt');
});

test('empty bounded preset stays empty instead of silently exporting the workspace',async()=>{
  const w=M.newWorkspace('Empty preset');w.model.items.push({id:'resource:unrelated',kind:'resource',resourceType:'repository',label:'Unrelated',sourceRefs:[]});
  const view=L.projectPortfolioLens(w,{lens:'ops-backbone'}),packet=await E.exportContext(w,{lens:'ops-backbone'});
  assert.deepEqual(view.items,[]);assert.deepEqual(packet.model.items,[]);assert.equal(packet.scope.coverage,'excerpt');assert.deepEqual(S.validateShape('context',packet),[]);
});

test('invalid lenses, missing/outside IDs, empty explicit selection and widening modes fail closed',async()=>{
  const w=native();assert.throws(()=>L.projectPortfolioLens(w,{lens:'invented'}),e=>e.code==='LENS_UNKNOWN');
  assert.throws(()=>L.projectPortfolioLens(w,{lens:'ops-backbone',selectedIds:['resource:missing']}),e=>e.code==='SELECTION_MISSING');
  assert.throws(()=>L.projectPortfolioLens(w,{lens:'ops-backbone',selectedIds:['repo:demo-world']}),e=>e.code==='LENS_SELECTION');
  assert.throws(()=>L.projectPortfolioLens(w,{lens:'ops-backbone',selectedIds:[]}),e=>e.code==='EMPTY_SELECTION');
  for(const mode of ['whole','selection','impact'])await assert.rejects(E.exportContext(w,{lens:'ops-backbone',mode}),e=>e.code==='LENS_MODE');
});

test('context privacy also removes source locations from preserved conflict evidence',async()=>{
  const w=(await I.prepareImport(snapshot('a'))).workspace,id=itemId(w,'demo-packages'),cache=w.extensions['nobodyworld.imports'][key];
  cache.conflicts.push({collection:'items',id,field:'record',local:{uri:'C:\\private\\owner.txt',label:'Owner'},incoming:{uri:'https://example.invalid/data?token=secret',label:'Incoming'}});
  const packet=await E.exportContext(w,{lens:'unknown-wiring'}),review=packet.portfolioReview.conflicts[0];
  assert.equal(review.local.uri,'[private source location omitted]');assert.equal(review.incoming.uri,'[private source location omitted]');assert.equal(review.local.label,'Owner');assert.equal(review.incoming.label,'Incoming');
  assert.ok(packet.omissions.some(o=>o.kind==='privacy'&&o.description.includes('both conflict sides')));assert.ok(!J.canonical(packet).includes('token=secret'));
});

test('optional context lens schema rejects authority payloads and invented states without changing native workspace v1',async()=>{
  const packet=await E.exportContext(native(),{lens:'ops-backbone'}),bad=J.clone(packet);bad.portfolioReview.execute=true;assert.ok(S.validateShape('context',bad).length);
  const badState=J.clone(packet);badState.portfolioReview.ends[0].state='approved';assert.ok(S.validateShape('context',badState).length);
  const badLens=J.clone(packet);badLens.portfolioReview.lens='new-engine';assert.ok(S.validateShape('context',badLens).length);
  assert.equal(native().formatVersion,1);assert.ok(!Object.hasOwn(native(),'portfolioReview'));
});

test('inert malformed cache entries cannot become model-property lookups or actionable conflicts',async()=>{
  const w=(await I.prepareImport(snapshot('a'))).workspace,cache=w.extensions['nobodyworld.imports'][key];
  cache.conflicts.push(null,'unrelated',{collection:'constructor',id:'resource:unknown',field:'record',local:null,incoming:null},{collection:'unrecognized',id:'resource:unknown',field:'record',local:null,incoming:null});
  const before=J.canonical(w),view=L.projectPortfolioLens(w,{lens:'unknown-wiring'});assert.deepEqual(view.conflicts,[]);assert.equal(view.items.length,10);assert.equal(J.canonical(w),before);
  assert.deepEqual(S.validateShape('context',await E.exportContext(w,{lens:'unknown-wiring'})),[]);
});

test('lens context reuses an existing target projection and retains baseline identity and scenario labeling',async()=>{
  const w=native();w.scenarios.push({id:'scenario:lens-target',label:'Existing target',kind:'target',assumptions:['Synthetic local review label only.'],sourceRefs:[],operations:[{type:'item.rename',itemId:'repo:demo-world',expected:'demo-world',label:'Target review name'}]});
  const before=J.canonical(w),base=await J.identity(w),packet=await E.exportContext(w,{lens:'game-creative',scenario:'scenario:lens-target',question:'Review the target boundary.'});
  assert.equal(packet.model.items.find(i=>i.id==='repo:demo-world').label,'Target review name');assert.equal(packet.model.relations.length,2);
  assert.deepEqual(packet.base,base);assert.match(packet.scope.reviewQuestion,/SCENARIO PROJECTION \(scenario:lens-target\); not current facts/);assert.match(packet.scope.reviewQuestion,/Review the target boundary/);assert.equal(J.canonical(w),before);assert.deepEqual(S.validateShape('context',packet),[]);
  assert.ok(packet.portfolioReview.findings.every(f=>f.scope.startsWith('supplied effective model;')&&!f.scope.includes('scenario:current')));
});
