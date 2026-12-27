import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { decodeJSON, canonical } from '../core/json.js';
import { MAX_BYTES, TopologyError } from '../core/types.js';
/** No input is ever interpreted as an executable or implicitly discovered workspace. */
export async function safePath(input:string,allowMissingLeaf=false):Promise<string>{
  const full=path.resolve(input);const parts=full.slice(path.parse(full).root.length).split(path.sep).filter(Boolean);let at=path.parse(full).root;
  for(let i=0;i<parts.length;i++){at=path.join(at,parts[i]);let stat;try{stat=await fs.lstat(at);}catch(e){if(allowMissingLeaf&&i===parts.length-1&&(e as NodeJS.ErrnoException).code==='ENOENT')return full;throw new TopologyError('PATH_MISSING',`Path is unavailable: ${at}`,5);}
    if(stat.isSymbolicLink())throw new TopologyError('LINK_PATH','Symbolic links and junction paths are refused.',2);
    if(i<parts.length-1&&!stat.isDirectory())throw new TopologyError('PATH_PARENT','An ancestor is not a directory.',5);
  }return full;
}
export async function readText(input:string):Promise<string>{
  let data:Buffer;
  if(input==='-'){const chunks:Buffer[]=[];let size=0;for await(const c of process.stdin){const b=Buffer.isBuffer(c)?c:Buffer.from(c);size+=b.length;if(size>MAX_BYTES)throw new TopologyError('INPUT_LIMIT','Input exceeds 4 MiB.');chunks.push(b);}data=Buffer.concat(chunks);}
  else{const full=await safePath(input);const handle=await fs.open(full,constants.O_RDONLY|(constants.O_NOFOLLOW??0));try{const stat=await handle.stat();if(!stat.isFile()||stat.size>MAX_BYTES)throw new TopologyError('INPUT_LIMIT','Expected a regular file of at most 4 MiB.');data=await handle.readFile();}finally{await handle.close();}}
  if(data.length>MAX_BYTES)throw new TopologyError('INPUT_LIMIT','Input exceeds 4 MiB.');try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data);}catch{throw new TopologyError('ENCODING','Expected UTF-8 input.');}
}
export async function readJSON(input:string):Promise<unknown>{return decodeJSON(new TextEncoder().encode(await readText(input)));}
export async function writeNew(output:string,text:string):Promise<void>{
  const full=await safePath(output,true);try{await fs.lstat(full);throw new TopologyError('OUTPUT_EXISTS','Output already exists; choose a new path.',4);}catch(e){if(e instanceof TopologyError)throw e;if((e as NodeJS.ErrnoException).code!=='ENOENT')throw e;}
  const temp=path.join(path.dirname(full),`.topology-${randomUUID()}.tmp`);const data=Buffer.from(text,'utf8');if(data.length>MAX_BYTES*2)throw new TopologyError('OUTPUT_LIMIT','Output exceeds the bounded delivery limit.');
  let handle;try{handle=await fs.open(temp,'wx',0o600);await handle.writeFile(data);await handle.sync();await handle.close();handle=undefined;await safePath(path.dirname(full));await fs.link(temp,full);}catch(e){if((e as NodeJS.ErrnoException).code==='EEXIST')throw new TopologyError('OUTPUT_EXISTS','Output was created by another writer.',4);throw e;}finally{if(handle)await handle.close();await fs.unlink(temp).catch(()=>{});}
}
