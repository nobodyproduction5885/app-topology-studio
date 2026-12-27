/** Fixed synthetic native data; no dates, random IDs, external inventory or authority. */
import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {newWorkspace}=require('../dist/compiled/src/core/model.js');
const {canonical}=require('../dist/compiled/src/core/json.js');

export function scaleFixture(items=500,relations=2500){
 if(![500,2500].includes(items)||relations!==(items===500?2500:15000))throw new Error('Only the fixed qualification and experimental sizes are supported.');
 const w=newWorkspace(`Synthetic scale ${items} / ${relations}`,`workspace:scale-${items}-${relations}-v1`);
 w.workspace.purpose='Deterministic synthetic rendered-scale evidence. No real providers or qualification claims.';
 w.sources=[{id:'source:scale-v1',kind:'synthetic',title:'Scale fixture v1',scope:'Product-owned deterministic fixture; proposed synthetic data only.',status:'proposed'}];
 w.scenarios[0].sourceRefs=['source:scale-v1'];
 const id=n=>`scale:item:${String(n).padStart(4,'0')}`;
 for(let i=0;i<items;i++){
  const offset=i%50,base=i-offset,group=offset===0||offset===1||offset===25;
  w.model.items.push({id:id(i),kind:group?'group':'resource',...(group?{}:{resourceType:'repository',lifecycle:'active'}),
   label:group?`${offset===0?'Group':'Subgroup'} ${String(i).padStart(4,'0')}`:`Repository ${String(i).padStart(4,'0')}`,
   ...(offset===0?{}:{parentId:id(offset===1||offset===25?base:offset<25?base+1:base+25)}),
   notes:'Synthetic explicit dependency portfolio.',sourceRefs:['source:scale-v1']});
 }
 for(let i=0;i<relations;i++){
  const from=i%items,step=1+Math.floor(i/items),base=from-from%50;
  const to=step===5&&from%50===49&&base+50<items?base+50:base+(from%50+step)%50;
  w.model.relations.push({id:`scale:relation:${String(i).padStart(5,'0')}`,kind:'depends-on',from:{itemId:id(from)},to:{itemId:id(to)},sourceRefs:['source:scale-v1']});
 }
 for(const view of w.views)view.positions=w.model.items.map((item,i)=>({itemId:item.id,x:72+(i%25)*364,y:80+Math.floor(i/25)*180,pinned:false}));
 w.scenarios.push({id:'scenario:scale-what-if',label:'Scale what-if',kind:'what-if',assumptions:['Synthetic rename only; no provider qualification.'],sourceRefs:['source:scale-v1'],operations:[{type:'item.rename',itemId:id(2),expected:'Repository 0002',label:'Projected repository 0002'}]});
 return w;
}
export const scaleBytes=(items=500,relations=2500)=>canonical(scaleFixture(items,relations));
if(process.argv[1]===fileURLToPath(import.meta.url)){
 if(process.argv[2]!=='--write'||process.argv.length!==3)throw new Error('Usage: node scripts/scale-fixture.mjs --write');
 await fs.writeFile(new URL('../fixtures/scale-500-2500.json',import.meta.url),scaleBytes(),{flag:'wx'});
}
