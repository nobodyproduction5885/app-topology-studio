const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const path=require('node:path');const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'../..'),load=p=>require(path.join(root,'dist/compiled/src',p));
const W=load('ui/worker-task.js'),C=load('ui/worker-compute.js'),M=load('core/model.js'),L=load('core/layout.js'),J=load('core/json.js');
const fixture=()=>JSON.parse(fs.readFileSync(path.join(root,'fixtures/scale-500-2500.json'),'utf8'));
const token=(w,kind='analysis')=>({kind,requestId:'request:a',workspaceId:w.workspace.id,workspaceRevision:w.workspace.revision,scenarioId:'current',...(kind==='layout'?{mode:'connections'}:{})});
test('native scale fixture is exact, deterministic, source-bound and fully visible',async()=>{
 const {scaleBytes}=await import('../../scripts/scale-fixture.mjs');const bytes=fs.readFileSync(path.join(root,'fixtures/scale-500-2500.json'));
 assert.equal(bytes.toString(),scaleBytes());const hash=createHash('sha256').update(bytes).digest('hex');
 assert.equal(hash,fs.readFileSync(path.join(root,'fixtures/scale-500-2500.sha256'),'utf8').trim());
 const w=fixture();assert.deepEqual(await M.validateWorkspace(w),[]);assert.equal(w.model.items.length,500);assert.equal(w.model.relations.length,2500);
 assert.equal(new Set(w.model.items.map(i=>i.id)).size,500);assert.equal(new Set(w.model.relations.map(i=>i.id)).size,2500);
 assert.equal(L.visibleItems(w,'connections').length,500);assert.equal(w.model.assignments.length,0);assert.ok(w.model.relations.every(r=>r.kind!=='contains'));
 const next=structuredClone(w),groups=w.model.items.filter(i=>i.kind==='group'&&!i.parentId).map(i=>i.id);next.views[1].collapsedIds=groups;
 const visible=L.visibleItems(next,'connections',groups),ids=new Set(visible.map(i=>i.id));assert.equal(visible.length,10);assert.ok(w.model.relations.filter(r=>ids.has(r.from.itemId)&&ids.has(r.to.itemId)).length<2500);
 assert.equal(await J.semanticDigest(w),await J.semanticDigest(next));assert.equal(L.visibleItems(next,'connections',[]).length,500);
});
for(const kind of ['analysis','layout'])test(`${kind} worker echoes exact token and uses the existing core`,async()=>{
 const w=fixture(),t=token(w,kind),r=await C.computeWorkerReply(kind,{token:t,workspace:w});assert.equal(r.ok,true);assert.deepEqual(r.token,t);
 if(kind==='layout')assert.deepEqual(r.result,L.layoutWorkspace(w,'connections',false).views[1].positions);else {assert.equal(r.result.metrics.items,500);assert.equal(r.result.metrics.relations,2500);}
 assert.equal(w.workspace.revision,0);
 for(const patch of [{workspaceRevision:1},{workspaceId:'wrong'},{kind:'wrong'},...(kind==='layout'?[{mode:'wrong'},{scenarioId:'target'}]:[])])assert.equal((await C.computeWorkerReply(kind,{token:{...t,...patch},workspace:w})).ok,false);
});
function boundary(t){
 const saved={Worker:global.Worker,setTimeout:global.setTimeout,clearTimeout:global.clearTimeout};let worker,timeout;const output=[];let current=true;
 global.Worker=class{constructor(){worker=this;}postMessage(value){this.request=value;}terminate(){this.terminated=true;}};
 global.setTimeout=fn=>{timeout=fn;return 1;};global.clearTimeout=()=>{};
 const cancel=W.startWorkerTask({token:t,workspace:fixture(),isCurrent:()=>current,onResult:x=>output.push(x),onError:x=>output.push('ERROR:'+x)});
 return {get worker(){return worker;},output,cancel,expire:()=>timeout(),supersede:()=>{current=false;},restore:()=>Object.assign(global,saved)};
}
for(const kind of ['analysis','layout'])for(const changed of ['requestId','workspaceId','workspaceRevision','scenarioId',...(kind==='layout'?['mode']:[])])test(`${kind} rejects mismatched ${changed} then accepts the current reply`,()=>{
 const t=token(fixture(),kind),b=boundary(t);try{b.worker.onmessage({data:{token:{...t,[changed]:changed==='workspaceRevision'?99:'wrong'},ok:true,result:'OLD'}});assert.deepEqual(b.output,[]);b.worker.onmessage({data:{token:t,ok:true,result:'CURRENT'}});assert.deepEqual(b.output,['CURRENT']);assert.equal(b.worker.terminated,true);}finally{b.restore();}
});
for(const kind of ['analysis','layout'])for(const cancelled of [false,true])test(`${kind} suppresses stale success, error and timeout ${cancelled?'after cancellation':'without relying on termination'}`,()=>{
 const t=token(fixture(),kind),b=boundary(t);try{b.supersede();if(cancelled)b.cancel();b.worker.onmessage({data:{token:t,ok:true,result:'OLD'}});b.worker.onerror();b.worker.onmessageerror();b.expire();assert.deepEqual(b.output,[]);assert.equal(b.worker.terminated,true);}finally{b.restore();}
});
for(const kind of ['analysis','layout'])for(const failure of ['reply','error','decode','timeout'])test(`${kind} current ${failure} is reported once and cannot erase later success`,()=>{
 const t=token(fixture(),kind),b=boundary(t);try{if(failure==='reply')b.worker.onmessage({data:{token:t,ok:false,error:'failed'}});if(failure==='error')b.worker.onerror();if(failure==='decode')b.worker.onmessageerror();if(failure==='timeout')b.expire();assert.equal(b.output.length,1);assert.match(b.output[0],/^ERROR:/);b.worker.onmessage({data:{token:t,ok:true,result:'LATE'}});assert.equal(b.output.length,1);assert.equal(b.worker.terminated,true);}finally{b.restore();}
});
test('complete saved positions and missing-position fallback retain layout semantics',()=>{const w=fixture();assert.deepEqual([...L.positionMap(w,'connections').values()],w.views[1].positions);const first=w.views[1].positions.shift();const p=L.positionMap(w,'connections');assert.deepEqual(p.get(first.itemId),L.computeLayout(w,'connections').find(p=>p.itemId===first.itemId));assert.deepEqual(p.get(w.views[1].positions[0].itemId),w.views[1].positions[0]);});
for(const kind of ['analysis','layout'])for(const failure of ['reply','error','decode','timeout'])test(`${kind} independently rejects stale ${failure} before cleanup`,()=>{
 const t=token(fixture(),kind),b=boundary(t);try{b.supersede();assert.equal(b.worker.terminated,undefined);if(failure==='reply')b.worker.onmessage({data:{token:t,ok:false,error:'STALE'}});if(failure==='error')b.worker.onerror();if(failure==='decode')b.worker.onmessageerror();if(failure==='timeout')b.expire();assert.deepEqual(b.output,[]);assert.equal(b.worker.terminated,true);}finally{b.restore();}
});
test('worker construction failure reports only to a current baseline',()=>{
 const prior=global.Worker;try{global.Worker=class{constructor(){throw new Error('unavailable');}};for(const current of [false,true]){const output=[];const cancel=W.startWorkerTask({token:token(fixture()),workspace:fixture(),isCurrent:()=>current,onResult:r=>output.push(r),onError:e=>output.push(e)});cancel();assert.deepEqual(output,current?['unavailable']:[]);}}finally{global.Worker=prior;}
});
