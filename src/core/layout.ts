import { Workspace, Position, Item } from './types.js';
import { clone } from './json.js';
import { stronglyConnected } from './analysis.js';
export const NODE_WIDTH=280,NODE_GAP_X=84,NODE_GAP_Y=44;
const COMPONENT_GAP_X=140,COMPONENT_GAP_Y=120,COMPONENT_INSET_X=36,COMPONENT_INSET_Y=28;
export function nodeHeight(item:Item,w:Workspace):number{return item.kind==='job'?188:item.kind==='decision'?146:item.kind==='group'?92:w.model.assignments.some(a=>a.workItemId===item.id)?152:108;}
export function visibleItems(w:Workspace,mode:'process'|'connections',collapsedIds:string[]=[]):Item[]{
  const byId=new Map(w.model.items.map(i=>[i.id,i]));const collapsed=new Set(collapsedIds);
  return w.model.items.filter(i=>{
    let p=i.parentId;for(let d=0;p&&d<33;d++){if(collapsed.has(p))return false;p=byId.get(p)?.parentId;}
    if(mode==='connections')return true;
    return i.kind!=='resource'||i.resourceType==='audience'||w.model.relations.some(r=>(r.from.itemId===i.id||r.to.itemId===i.id)&&r.kind==='transfers');
  });
}
function layoutEdges(w:Workspace,mode:'process'|'connections',ids:Set<string>):{from:string;to:string}[]{
  const edges=w.model.relations.filter(r=>ids.has(r.from.itemId)&&ids.has(r.to.itemId)&&r.kind!=='rework'&&r.kind!=='contains').map(r=>({from:r.kind==='depends-on'?r.to.itemId:r.from.itemId,to:r.kind==='depends-on'?r.from.itemId:r.to.itemId}));
  if(mode==='connections')for(const a of w.model.assignments)if(ids.has(a.providerId)&&ids.has(a.workItemId))edges.push({from:a.providerId,to:a.workItemId});
  return edges;
}
function weakComponents(items:Item[],edges:{from:string;to:string}[]):string[][]{
  const adjacency=new Map(items.map(i=>[i.id,new Set<string>()]));
  for(const e of edges){adjacency.get(e.from)?.add(e.to);adjacency.get(e.to)?.add(e.from);}
  const visited=new Set<string>(),components:string[][]=[];
  for(const id of [...adjacency.keys()].sort()){
    if(visited.has(id))continue;const component:string[]=[],queue=[id];visited.add(id);
    for(let q=0;q<queue.length;q++){const current=queue[q];component.push(current);for(const next of [...(adjacency.get(current)??[])].sort())if(!visited.has(next)){visited.add(next);queue.push(next);}}
    components.push(component.sort());
  }
  return components.sort((a,b)=>b.length-a.length||a[0].localeCompare(b[0]));
}
function layoutComponent(ids:string[],itemsById:Map<string,Item>,edges:{from:string;to:string}[],w:Workspace):{positions:Position[];width:number;height:number}{
  const idSet=new Set(ids),localEdges=edges.filter(e=>idSet.has(e.from)&&idSet.has(e.to));
  const groups=stronglyConnected(ids,localEdges),groupOf=new Map<string,number>();groups.forEach((g,n)=>g.forEach(id=>groupOf.set(id,n)));
  const successors=groups.map(()=>new Set<number>()),indegree=groups.map(()=>0),level=groups.map(()=>0);
  for(const e of localEdges){const a=groupOf.get(e.from)!,b=groupOf.get(e.to)!;if(a!==b&&!successors[a].has(b)){successors[a].add(b);indegree[b]++;}}
  const queue=indegree.map((n,i)=>n===0?i:-1).filter(i=>i>=0);for(let q=0;q<queue.length;q++){const g=queue[q];for(const to of successors[g]){level[to]=Math.max(level[to],level[g]+1);if(--indegree[to]===0)queue.push(to);}}
  const lanes=new Map<number,Item[]>();for(const id of ids){const item=itemsById.get(id)!;const l=level[groupOf.get(id)!];if(!lanes.has(l))lanes.set(l,[]);lanes.get(l)!.push(item);}
  const positions:Position[]=[];let maxX=0,maxY=0;
  for(const[l,items]of [...lanes].sort((a,b)=>a[0]-b[0])){let y=COMPONENT_INSET_Y;for(const item of items.sort((a,b)=>a.kind==='group'?-1:b.kind==='group'?1:a.id.localeCompare(b.id))){const x=COMPONENT_INSET_X+l*(NODE_WIDTH+NODE_GAP_X);positions.push({itemId:item.id,x,y,pinned:false});maxX=Math.max(maxX,x+NODE_WIDTH+COMPONENT_INSET_X);maxY=Math.max(maxY,y+nodeHeight(item,w)+COMPONENT_INSET_Y);y+=nodeHeight(item,w)+NODE_GAP_Y;}}
  return{positions,width:Math.max(NODE_WIDTH+COMPONENT_INSET_X*2,maxX),height:Math.max(108+COMPONENT_INSET_Y*2,maxY)};
}
export function computeLayout(w:Workspace,mode:'process'|'connections'):Position[]{
  const all=visibleItems(w,mode),ids=new Set(all.map(i=>i.id)),edges=layoutEdges(w,mode,ids),byId=new Map(all.map(i=>[i.id,i]));
  const components=weakComponents(all,edges).map(ids=>({ids,...layoutComponent(ids,byId,edges,w)}));
  // Isolated nodes have no inter-component edges to route through the gutters.
  const isolated=components.every(component=>component.positions.length===1);
  const gapX=isolated?NODE_GAP_X:COMPONENT_GAP_X;
  const gapY=isolated?NODE_GAP_Y:COMPONENT_GAP_Y;
  const totalArea=components.reduce((sum,c)=>sum+(c.width+gapX)*(c.height+gapY),0);
  const targetWidth=Math.max(1200,Math.min(4200,Math.ceil(Math.sqrt(Math.max(totalArea,1))*1.45)));
  const output:Position[]=[];let x=72,y=80,rowHeight=0;
  for(const component of components){
    if(x>72&&x+component.width>targetWidth){x=72;y+=rowHeight+gapY;rowHeight=0;}
    for(const p of component.positions)output.push({...p,x:p.x+x,y:p.y+y});
    x+=component.width+gapX;rowHeight=Math.max(rowHeight,component.height);
  }
  const view=w.views.find(v=>v.mode===mode);for(const p of view?.positions??[]){const i=output.findIndex(q=>q.itemId===p.itemId);if(p.pinned&&i>=0)output[i]=clone(p);}
  return output;
}
export function layoutWorkspace(w:Workspace,mode:'process'|'connections',preservePins=true):Workspace{
  const next=clone(w);let v=next.views.find(v=>v.mode===mode);if(!v){v={id:`view:${mode}`,label:mode==='process'?'Process':'Connections',mode,positions:[],collapsedIds:[]};next.views.push(v);}
  if(!preservePins)v.positions=[];v.positions=computeLayout(next,mode);next.workspace.revision++;return next;
}
export function positionMap(w:Workspace,mode:'process'|'connections'):Map<string,Position>{
  const saved=w.views.find(v=>v.mode===mode)?.positions??[];
  const result=new Map(saved.map(p=>[p.itemId,p]));
  if(visibleItems(w,mode).some(item=>!result.has(item.id))){
    for(const p of computeLayout(w,mode))if(!result.has(p.itemId))result.set(p.itemId,p);
  }
  return result;
}