import { Workspace, Difference, MODEL_COLLECTIONS } from './types.js';
import { equal } from './json.js';
export function diffWorkspaces(before:Workspace, after:Workspace, includeLayout=false):Difference[] {
  const result:Difference[]=[];
  const compare=(collection:string,a:{id:string}[],b:{id:string}[])=>{
    const old=new Map(a.map(r=>[r.id,r])),now=new Map(b.map(r=>[r.id,r]));
    for(const id of [...new Set([...old.keys(),...now.keys()])].sort()){
      const x=old.get(id),y=now.get(id);
      if(!x)result.push({collection,id,change:'added',after:y});else if(!y)result.push({collection,id,change:'removed',before:x});else if(!equal(x,y))result.push({collection,id,change:'changed',before:x,after:y});
    }
  };
  for(const c of MODEL_COLLECTIONS)compare(c,before.model[c],after.model[c]);
  compare('sources',before.sources,after.sources);compare('scenarios',before.scenarios,after.scenarios);
  if(includeLayout)compare('views',before.views,after.views);
  for(const k of ['id','name','purpose'] as const)if(before.workspace[k]!==after.workspace[k])result.push({collection:'workspace',id:k,change:'changed',before:before.workspace[k],after:after.workspace[k]});
  if(!equal(before.extensions,after.extensions))result.push({collection:'extensions',id:'extensions',change:'changed',before:before.extensions,after:after.extensions});
  return result;
}
