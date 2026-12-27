import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const inv=JSON.parse(await fs.readFile(path.join(root,'TOOLCHAIN-INVENTORY.json'),'utf8'));
const sources={'tooling/typescript':'typescript','tooling/node-types/node':'@types/node','tooling/node-types/undici-types':'undici-types'};
const pending=[];
for(const {path:key,sha256,bytes} of inv.files){
  if(key.startsWith('vendor/')) continue;
  const prefix=Object.keys(sources).find(p=>key.startsWith(p+'/'));
  if(!prefix || /\\|:|\.\./.test(key)) throw new Error('Invalid tool path');
  const data=await fs.readFile(path.join(root,'node_modules',sources[prefix],key.slice(prefix.length+1)));
  if(data.length!==bytes || createHash('sha256').update(data).digest('hex')!==sha256) throw new Error('Tool mismatch '+key);
  pending.push([key,data]);
}
for(const [key,data] of pending){
  const dest=path.join(root,key);
  await fs.mkdir(path.dirname(dest),{recursive:true});
  if(await fs.realpath(path.dirname(dest))!==path.dirname(dest)) throw new Error('Linked tool directory');
  try{await fs.writeFile(dest,data,{flag:'wx'});}
  catch(e){if(e.code!=='EEXIST'||!(await fs.readFile(dest)).equals(data))throw e;}
}
console.log('Verified tool files',pending.length);
