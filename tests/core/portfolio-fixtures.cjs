'use strict';
const {newWorkspace}=require('../../dist/compiled/src/core/model.js');

// Use demo preset identities only. No owner exports or network requests.
const names=['demo-score','demo-rules','demo-command-tools','demo-workflow','demo-build-packages',
  'demo-packages','demo-world','demo-entities','demo-models','demo-characters'];
const stable=name=>'github:Nobodyworld/'+name;
const uri=name=>'https://github.com/Nobodyworld/'+name;
const scope='Synthetic lifecycle note, not GitHub archive state';
const frozen=name=>['demo-score','demo-rules'].includes(name);

function native(){
  const w=newWorkspace('Synthetic portfolio','workspace:demo');
  w.sources.push({id:'source:synthetic-note',kind:'manual',title:'Lifecycle',scope});
  for(const name of names){
    const id='source:'+name;
    w.sources.push({id,kind:'github',title:name,scope:'Demo observation',uri:uri(name),commitSHA:'a'.repeat(40)});
    w.model.items.push({id:'repo:'+name,label:name,kind:'resource',resourceType:'repository',
      lifecycle:frozen(name)?'frozen':'active',sourceRefs:frozen(name)?[id,'source:synthetic-note']:[id],
      capabilities:[1,2,3,4].map(i=>'capability:'+name+'-'+i)});
  }
  function port(name,key,direction,contractRef){
    const portId='port:'+key,itemId='repo:demo-'+name;
    w.model.ports.push({id:portId,itemId,label:key,direction,kind:'data',contractRef,sourceRefs:[]});
    return {itemId,portId};
  }
  for(const name of ['command-tools','workflow','build-packages','packages']){
    port(name,name,'out','contract:'+name);
  }
  port('workflow','input','in','contract:input');
  w.model.relations.push(
    {id:'relation:world',kind:'transfers',label:'Read-only world metadata',sourceRefs:[],
      from:port('world','planet:pmworld','out','contract:world'),to:port('entities','entity:pmworld','in','contract:world')},
    {id:'relation:assets',kind:'transfers',label:'Read-only asset build metadata',sourceRefs:[],
      from:port('models','assets','out','contract:assets'),to:port('characters','build','in','contract:assets')}
  );
  return w;
}

function snapshot(version){
  if(!['a','b','conflict','partial'].includes(version))throw new Error('Unknown demo snapshot');
  const {items,ports,relations}=native().model;
  const partial=version==='partial';
  const resources=items.filter(i=>!partial||i.label==='demo-workflow').map(i=>({
    stableId:stable(i.label),label:i.label,resourceType:'repository',sourceClass:'github',sourceUri:uri(i.label),
    observedRevision:(version==='a'?'a':'b').repeat(40),capabilities:i.capabilities,evidenceRefs:[],
    description:version==='conflict'&&i.label==='demo-packages'?'Revised package description':'Initial description',
    ends:ports.filter(p=>p.itemId===i.id).map(({id,label,direction,kind,contractRef})=>({id,label,direction,kind,contractRef}))
  }));
  const endpoint=p=>({resourceId:stable(p.itemId.slice('repo:'.length)),endId:p.portId});
  return JSON.stringify({
    format:'nobodyworld.topology.portfolio-snapshot',formatVersion:1,
    snapshot:{id:'snapshot:'+version,sourceKey:'synthetic:portfolio',observedAt:'2026-01-01T00:00:00Z',coverage:'partial'},
    resources,
    relations:partial?[]:relations.map(({id,label,kind,from,to})=>({id,label,kind,from:endpoint(from),to:endpoint(to),evidenceRefs:[]})),
    manualContext:resources.filter(r=>frozen(r.label)).map(r=>({id:'note:'+r.label,resourceId:r.stableId,
      notes:scope,lifecycle:'frozen',evidenceRefs:[]}))
  });
}
module.exports={native,snapshot};
