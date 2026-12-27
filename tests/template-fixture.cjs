'use strict';
const path=require('node:path'),root=path.resolve(__dirname,'..'),load=n=>require(path.join(root,'dist/compiled/src/core',n+'.js'));
const J=load('json'),M=load('model'),T=load('templates');
const item=(id,label,kind='task')=>({id,label,kind,sourceRefs:[],...(kind==='job'?{outcome:'A verified reusable result'}:{}),...(kind==='resource'?{resourceType:'tool'}:{})});
async function seal(t){t.digest='';t.digest=await J.hashRecord(t);return t;}
async function baseTemplate(){
 const model=M.emptyModel();model.items=[item('job:work','Reusable job','job'),item('task:incoming','Incoming work'),item('task:override','Local work'),item('task:conflict','Shared work'),item('task:remove','Retired work'),item('provider:tool','Template tool','resource')];
 model.assignments=[{id:'assignment:tool',workItemId:'job:work',providerId:'provider:tool',roles:['current'],readiness:'unknown',scope:'Synthetic review',conditionQuestionIds:[],evidenceRefs:[],sourceRefs:[]}];
 model.requirements=[{id:'requirement:result',workItemId:'job:work',kind:'acceptance',description:'Retain the required result',sourceRefs:[]}];
 return seal({format:'nobodyworld.topology.template',formatVersion:1,id:'template:reconcile',revision:1,label:'Reusable process',model,sources:[],sourceWorkspaceId:'workspace:producer',digest:''});
}
async function fixture(){
 const base=await baseTemplate(),w=await T.instantiateTemplate(M.newWorkspace('Template reconciliation','workspace:reconcile'),base,'instance:test'),incoming=J.clone(base);incoming.revision=2;
 incoming.model.items.find(r=>r.id==='task:incoming').label='Incoming work v2';incoming.model.items.find(r=>r.id==='task:conflict').label='Candidate shared work';
 incoming.model.items=incoming.model.items.filter(r=>r.id!=='task:remove');incoming.model.items.push(item('task:added','New work'));
 const map=w.extensions['nobodyworld.template-instances'][0].recordMap,id=key=>map.find(m=>m.templateRecordId===key).instanceRecordId;
 w.model.items.find(r=>r.id===id('task:override')).label='Intentional local name';w.model.items.find(r=>r.id===id('task:conflict')).label='Local shared work';
 w.model.assignments[0].roles=['current','preferred'];
 return{w,base,incoming:await seal(incoming),id};
}
module.exports={load,J,M,T,item,seal,baseTemplate,fixture};
