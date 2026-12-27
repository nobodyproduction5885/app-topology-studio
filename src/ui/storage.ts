import {Workspace,TopologyError} from '../core/types.js';
import {assertWorkspace} from '../core/model.js';
import {clone,canonical,plain} from '../core/json.js';

/** Database schema, storage envelope and native document versions are independent. */
export interface StoredWorkspace {id:string;document:Workspace;undo:Workspace[];redo:Workspace[];storageRevision:number;storageVersion?:1}
export interface WorkspaceSummary {id:string;name:string;revision:number;recoveryRequired:boolean}
const DB_NAME='nobodyworld-topology-studio-v1',STORE='workspaces';
const HISTORY_COUNT=80,HISTORY_BYTES=8*1024*1024;
// History has its own byte/count bounds. The native parser's per-document value
// budget must not accidentally become a much smaller aggregate history budget.
const historySize=(rows:Workspace[])=>new TextEncoder().encode(JSON.stringify(rows,null,2)+'\n').byteLength;
const recordIdentity=(row:StoredWorkspace)=>canonical({...row,document:canonical(row.document),undo:row.undo.map(w=>canonical(w)),redo:row.redo.map(w=>canonical(w))});

function storageError(error:unknown,write=false):TopologyError{
  if(error instanceof TopologyError)return error;
  const name=error instanceof Error?error.name:'';
  if(name==='QuotaExceededError')return new TopologyError('STORAGE_QUOTA','Browser storage quota prevented the save. Export the unsaved candidate, then reload committed data before retrying.',5);
  if(!write||['SecurityError','NotAllowedError','InvalidStateError','VersionError'].includes(name))return new TopologyError('STORAGE_UNAVAILABLE','Browser storage is unavailable or blocked. Export any unsaved candidate and reopen or reload committed data when storage is available.',5);
  return new TopologyError('STORAGE_WRITE_FAILED',`The storage transaction did not commit${name==='AbortError'?' (aborted)':''}. Export the unsaved candidate, then reload committed data before retrying.`,5);
}
function corrupt():never{throw new TopologyError('STORAGE_CORRUPT','Stored document, history or generation is invalid. The original row is preserved; export the raw stored record or open another workspace.');}
function unsupported():never{throw new TopologyError('STORAGE_UNSUPPORTED','This stored record requires an unsupported format version. The original row is preserved and can be exported as raw recovery evidence.');}

async function validateRecord(value:unknown,id?:string):Promise<StoredWorkspace>{
  if(!plain(value))corrupt();
  if(typeof value.storageVersion==='number'&&value.storageVersion>1)unsupported();
  if(value.storageVersion!==undefined&&value.storageVersion!==1)corrupt();
  if(Object.keys(value).some(k=>!['id','document','undo','redo','storageRevision','storageVersion'].includes(k)))corrupt();
  if(typeof value.id!=='string'||!value.id||id!==undefined&&value.id!==id||!Number.isSafeInteger(value.storageRevision)||(value.storageRevision as number)<1)corrupt();
  if(!Array.isArray(value.undo)||!Array.isArray(value.redo)||value.undo.length>HISTORY_COUNT||value.redo.length>HISTORY_COUNT)corrupt();
  const row=value as unknown as StoredWorkspace;
  try{
    if(historySize(row.undo)>HISTORY_BYTES||historySize(row.redo)>HISTORY_BYTES)corrupt();
    for(const document of [row.document,...row.undo,...row.redo]){
      if(plain(document)&&typeof document.formatVersion==='number'&&document.formatVersion>1)unsupported();
      await assertWorkspace(document);
      if(document.workspace.id!==row.id)corrupt();
    }
  }catch(e){if(e instanceof TopologyError&&e.code==='STORAGE_UNSUPPORTED')throw e;corrupt();}
  return row;
}

function db():Promise<IDBDatabase>{return new Promise((resolve,reject)=>{
  let settled=false;
  const fail=(error:unknown)=>{if(settled)return;settled=true;clearTimeout(timer);reject(storageError(error));};
  const timer=setTimeout(()=>fail(new Error('Storage open timed out')),5000);
  try{
    const request=indexedDB.open(DB_NAME,1);
    request.onupgradeneeded=()=>{if(!request.result.objectStoreNames.contains(STORE))request.result.createObjectStore(STORE,{keyPath:'id'});};
    request.onsuccess=()=>{if(settled){request.result.close();return;}settled=true;clearTimeout(timer);request.result.onversionchange=()=>request.result.close();resolve(request.result);};
    request.onerror=()=>fail(request.error);
    request.onblocked=()=>fail(new Error('Storage setup blocked'));
  }catch(e){fail(e);}
});}

/** Settle reads on completion too: request success alone is not transaction success. */
async function read(all:boolean,id?:string):Promise<unknown>{
  const database=await db();
  try{return await new Promise((resolve,reject)=>{
    const tx=database.transaction(STORE,'readonly');let result:unknown,failure:unknown;
    tx.oncomplete=()=>resolve(result);
    tx.onabort=()=>reject(storageError(failure??tx.error));
    tx.onerror=()=>{failure??=tx.error;};
    const request=all?tx.objectStore(STORE).getAll():tx.objectStore(STORE).get(id!);
    request.onsuccess=()=>{result=request.result;};request.onerror=()=>{failure=request.error;};
  });}catch(e){throw storageError(e);}finally{database.close();}
}
export async function listWorkspaces():Promise<WorkspaceSummary[]>{
  const rows=await read(true) as StoredWorkspace[];
  return Promise.all(rows.map(async row=>{try{const valid=await validateRecord(row);return{id:valid.id,name:valid.document.workspace.name,revision:valid.document.workspace.revision,recoveryRequired:false};}catch{return{id:row.id,name:`Recovery required (${String(row.id).slice(0,80)})`,revision:0,recoveryRequired:true};}}));
}
export async function rawWorkspace(id:string):Promise<unknown>{return read(false,id);}
/** Ordinary rows export unchanged JSON. Corruption may contain values JSON loses
 * (NaN, undefined, cycles or binary data), so those use explicitly tagged evidence.
 * This transport is intentionally never accepted by the native workspace importer. */
export async function rawRecoveryText(value:unknown):Promise<string>{
  const seen=new Set<object>();
  function jsonSafe(v:unknown):boolean{
    if(v===null||typeof v==='string'||typeof v==='boolean')return true;
    if(typeof v==='number')return Number.isFinite(v)&&!Object.is(v,-0);
    if(typeof v!=='object'||seen.has(v))return false;seen.add(v);
    if(Array.isArray(v))return Object.keys(v).length===v.length&&Array.from(v).every(jsonSafe);
    return plain(v)&&Object.values(v).every(jsonSafe);
  }
  if(jsonSafe(value))return JSON.stringify(value,null,2)+'\n';
  const nodes:unknown[]=[],ids=new Map<object,number>();
  function base64(buffer:ArrayBuffer){const bytes=new Uint8Array(buffer);let text='';for(let i=0;i<bytes.length;i+=32768)text+=String.fromCharCode(...bytes.subarray(i,i+32768));return btoa(text);}
  async function encode(v:unknown):Promise<unknown>{
    if(v===null||typeof v==='string'||typeof v==='boolean')return v;
    if(typeof v==='number')return Number.isFinite(v)&&!Object.is(v,-0)?v:{type:'number',value:Object.is(v,-0)?'-0':String(v)};
    if(v===undefined)return{type:'undefined'};
    if(typeof v==='bigint')return{type:'bigint',value:String(v)};
    if(typeof v!=='object')throw new TopologyError('STORAGE_RECOVERY_EXPORT','This value is not supported by IndexedDB recovery export.');
    if(ids.has(v))return{ref:ids.get(v)};const id=nodes.length;ids.set(v,id);nodes.push(null);
    let node:unknown;
    if(Array.isArray(v)||plain(v)){const entries=[];for(const [key,item]of Object.entries(v))entries.push([key,await encode(item)]);node={type:Array.isArray(v)?'Array':'Object',...(Array.isArray(v)?{length:v.length}:{}),entries};}
    else if(v instanceof Date)node={type:'Date',value:await encode(v.getTime())};
    else if(v instanceof RegExp)node={type:'RegExp',source:v.source,flags:v.flags};
    else if(v instanceof Map){const entries=[];for(const [key,item]of v)entries.push([await encode(key),await encode(item)]);node={type:'Map',entries};}
    else if(v instanceof Set){const entries=[];for(const item of v)entries.push(await encode(item));node={type:'Set',entries};}
    else if(v instanceof ArrayBuffer)node={type:'ArrayBuffer',base64:base64(v)};
    else if(ArrayBuffer.isView(v))node={type:v.constructor.name,buffer:await encode(v.buffer),byteOffset:v.byteOffset,byteLength:v.byteLength};
    else if(v instanceof Blob)node={type:typeof File!=='undefined'&&v instanceof File?'File':'Blob',mimeType:v.type,...(typeof File!=='undefined'&&v instanceof File?{name:v.name,lastModified:v.lastModified}:{}),base64:base64(await v.arrayBuffer())};
    else if(v instanceof Error)node={type:'Error',name:v.name,message:v.message,stack:v.stack,cause:await encode(v.cause)};
    else throw new TopologyError('STORAGE_RECOVERY_EXPORT','This browser record contains an unsupported recovery value; the original row remains untouched.');
    nodes[id]=node;return{ref:id};
  }
  const root=await encode(value);
  return JSON.stringify({format:'nobodyworld.topology.raw-storage-evidence',formatVersion:1,encoding:'tagged-object-graph',root,nodes},null,2)+'\n';
}
export async function loadWorkspace(id:string):Promise<StoredWorkspace>{
  const row=await rawWorkspace(id);
  if(row===undefined)throw new TopologyError('WORKSPACE_MISSING','Workspace not found.');
  return validateRecord(row,id);
}
function boundHistory(rows:Workspace[]):Workspace[]{const out=rows.slice(-HISTORY_COUNT);while(out.length&&historySize(out)>HISTORY_BYTES)out.shift();return out;}

export async function saveWorkspace(doc:Workspace,previous?:StoredWorkspace,history:'commit'|'undo'|'redo'='commit'):Promise<StoredWorkspace>{
  await assertWorkspace(doc);
  if(previous){await validateRecord(previous,doc.workspace.id);if(previous.storageRevision===Number.MAX_SAFE_INTEGER)throw new TopologyError('STORAGE_GENERATION_EXHAUSTED','Storage generation cannot advance safely. Export a portable native workspace and import it as a separate workspace.',5);}
  let undo=previous?clone(previous.undo):[],redo:Workspace[]=[];
  if(previous){if(history==='undo'){undo.pop();redo=boundHistory([...previous.redo,previous.document]);}else if(history==='redo'){redo=previous.redo.slice(0,-1);undo=boundHistory([...previous.undo,previous.document]);}else undo=boundHistory([...undo,previous.document]);}
  const record:StoredWorkspace={id:doc.workspace.id,document:clone(doc),undo,redo,storageRevision:(previous?.storageRevision??0)+1,storageVersion:1};
  // The exact validated row also guards against out-of-band corruption without a generation change.
  const expected=previous?recordIdentity(previous):undefined,database=await db();
  try{
    await new Promise<void>((resolve,reject)=>{
      const tx=database.transaction(STORE,'readwrite'),store=tx.objectStore(STORE);let failure:unknown;
      tx.oncomplete=()=>resolve();
      tx.onabort=()=>reject(storageError(failure??tx.error,true));
      // Keep the original request failure, but wait for the transaction's abort event.
      tx.onerror=()=>{failure??=tx.error;};
      const get=store.get(record.id);get.onerror=()=>{failure=get.error;};
      get.onsuccess=()=>{
        try{
          const existing=get.result as StoredWorkspace|undefined;
          let matches=false;try{matches=previous?existing?.storageRevision===previous.storageRevision&&recordIdentity(existing)===expected:existing===undefined;}catch{/* Malformed rows are never overwritten. */}
          if(!matches)throw new TopologyError('STALE_STORAGE','This workspace changed in storage. Export your unsaved candidate, then explicitly reload committed data before editing again.',4);
          const put=store.put(record);put.onerror=()=>{failure=put.error;};
        }catch(e){failure=e;tx.abort();}
      };
    });
    return record;
  }catch(e){throw storageError(e,true);}finally{database.close();}
}
