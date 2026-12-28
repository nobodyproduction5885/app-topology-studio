const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const M=require(path.join(root,'dist/compiled/src/core/model.js'));
const J=require(path.join(root,'dist/compiled/src/core/json.js'));

function countItemReads(workspace){
 let reads=0;
 workspace.model.items=new Proxy(workspace.model.items,{get(target,key,receiver){
  if(typeof key==='string'&&/^(0|[1-9]\d*)$/.test(key))reads++;
  return Reflect.get(target,key,receiver);
 }});
 return ()=>reads;
}
function resource(id){return{id,kind:'resource',resourceType:'repository',label:id,sourceRefs:['source:manual']};}

test('boundary lookup does no item-array search for items with no parent',()=>{
 const w=M.newWorkspace(),items=Array.from({length:500},(_,i)=>resource('item:'+i));
 items[0].parentId=null;
 w.model.items=items;const reads=countItemReads(w);
 for(const item of items)assert.equal(M.inheritedBoundary(w,item),undefined);
 assert.equal(reads(),0,'A missing parent cannot refer to an item; do not scan the item collection.');
});

test('a card without provider assignments only searches for its own item',()=>{
 const w=M.newWorkspace();w.model.items=Array.from({length:500},(_,i)=>resource('item:'+i));
 const reads=countItemReads(w),card=M.jobCard(w,'item:0');
 assert.deepEqual(card,{jobId:'item:0',title:'item:0',currentProvider:null,preferredProvider:null,
  unresolvedQuestions:0,readinessText:'No unresolved readiness questions',provenance:'manual'});
 assert.equal(reads(),1,'Absent assignments must not cause two full provider-item scans.');
 assert.throws(()=>M.jobCard(w,'missing'),error=>error.code==='NOT_FOUND');
});

test('provider absence, separate roles, missing references and current facts remain distinct',()=>{
 const w=M.newWorkspace(),job={id:'job',kind:'job',label:'Job',outcome:'Output',sourceRefs:['source:manual']};
 w.model.items=[job,resource('current'),resource('preferred')];
 w.model.questions=[{id:'q',workItemId:'job',label:'Ready?',valueType:'boolean',answer:null,sourceRefs:['source:manual']}];
 const assignment=(id,providerId,roles)=>({id,workItemId:'job',providerId,roles,readiness:'unknown',scope:'test',conditionQuestionIds:[],evidenceRefs:[],sourceRefs:['source:manual']});
 w.model.assignments=[assignment('a','current',['current'])];
 assert.equal(M.jobCard(w,'job').currentProvider,'current');
 assert.equal(M.jobCard(w,'job').preferredProvider,null);
 w.model.assignments.push(assignment('b','preferred',['preferred']));
 assert.equal(M.jobCard(w,'job').preferredProvider,'preferred');
 w.model.items[2].label='New preferred label';w.model.questions[0].answer=false;
 assert.equal(M.jobCard(w,'job').preferredProvider,'New preferred label');
 assert.equal(M.jobCard(w,'job').unresolvedQuestions,0);
 w.model.assignments[0].providerId='missing';
 assert.equal(M.jobCard(w,'job').currentProvider,null);
 assert.equal(M.jobCard(w,'job').preferredProvider,'New preferred label');
});

test('boundary lookup retains nearest inheritance, orphan handling and the 33-item bound',()=>{
 const w=M.newWorkspace(),boundary={ownership:'nobodyworld',location:'local',audience:'internal'};
 w.model.items=Array.from({length:34},(_,i)=>({...resource('item:'+i),...(i<33?{parentId:'item:'+(i+1)}:{})}));
 const first=w.model.items[0];
 w.model.items[32].boundary=boundary;
 assert.deepEqual(M.inheritedBoundary(w,first),boundary);
 delete w.model.items[32].boundary;w.model.items[33].boundary=boundary;
 assert.equal(M.inheritedBoundary(w,first),undefined,'The 34th item stays outside the inherited boundary depth limit.');
 first.boundary={...boundary,audience:'public'};
 assert.deepEqual(M.inheritedBoundary(w,first),first.boundary);
 delete first.boundary;first.parentId='missing';
 assert.equal(M.inheritedBoundary(w,first),undefined);
 first.parentId=first.id;
 assert.equal(M.inheritedBoundary(w,first),undefined,'A cycle remains bounded.');
});

test('real 500/2500 scale fixture card and boundary facts preserve native identity',async()=>{
 const bytes=fs.readFileSync(path.join(root,'fixtures/scale-500-2500.json')),w=JSON.parse(bytes);
 const before=await J.identity(w);
 assert.equal(w.model.items.length,500);assert.equal(w.model.relations.length,2500);
 for(const item of w.model.items){
  const card=M.jobCard(w,item.id);
  assert.equal(card.title,item.label);assert.equal(card.jobId,item.id);
  assert.equal(card.currentProvider,null);assert.equal(card.preferredProvider,null);
  assert.equal(card.unresolvedQuestions,0);assert.equal(card.provenance,'synthetic');
  assert.equal(M.inheritedBoundary(w,item),undefined);
 }
 assert.deepEqual(await J.identity(w),before);
 assert.equal(before.semanticSHA256,'13758c003b4fa043fa243c7ffaff89461cb764ffd279742d30e86d2976d99c10');
 assert.equal(J.canonical(w),J.canonical(JSON.parse(bytes)));
});
