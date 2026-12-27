'use strict';
// Deterministic unit boundary only. Actual IndexedDB/Edge acceptance is separate.
const copy=value=>value===undefined?undefined:structuredClone(value);
exports.storageBoundary=function storageBoundary(){
 const rows=new Map(),transactions=[];let active=false;
 const control={rows,fault:null,openFault:null,completions:0,aborts:0,closed:0,versions:[]};
 function drain(){if(active||!transactions.length)return;active=true;transactions.shift()();}
 const database={close(){control.closed++;},createObjectStore(){},transaction(_store,mode){
  if(control.fault==='transaction-throw'){control.fault=null;throw new DOMException('Unavailable','InvalidStateError');}
  let staged,done=false,pending=0,started=false;const requests=[];
  const tx={error:null,oncomplete:null,onabort:null,onerror:null,
   abort(){if(done)return;done=true;control.aborts++;setImmediate(()=>{tx.onabort?.();active=false;drain();});},
   objectStore(){return{get:key=>request(()=>copy(staged.get(key))),getAll:()=>request(()=>[...staged.values()].map(copy)),put(value){
    if(control.fault==='put-throw'){control.fault=null;throw new DOMException('Cannot clone','DataCloneError');}
    return request(()=>{staged.set(value.id,copy(value));return value.id;},true);
   }};
  }};
  function finish(){setImmediate(()=>{if(done||pending)return;
   if(mode==='readwrite'&&control.fault==='abort-after-put'||mode==='readonly'&&control.fault==='abort-after-read'){control.fault=null;tx.abort();return;}
   done=true;if(mode==='readwrite'){rows.clear();for(const [k,v]of staged)rows.set(k,v);}control.completions++;tx.oncomplete?.();active=false;drain();
  });}
  function request(fn,write=false){const r={result:undefined,error:null,onsuccess:null,onerror:null};pending++;
   const run=()=>setImmediate(()=>{if(done)return;
    if((write&&['request-error','quota'].includes(control.fault))||control.fault==='read-error'){
     const name=control.fault==='quota'?'QuotaExceededError':'UnknownError';control.fault=null;r.error=tx.error=new DOMException('Induced storage boundary failure',name);r.onerror?.();tx.onerror?.();tx.abort();return;
    }
    try{r.result=fn();r.onsuccess?.();}catch(e){tx.error=e;tx.abort();return;}
    pending--;finish();
   });
   if(started)run();else requests.push(run);return r;
  }
  transactions.push(()=>{staged=new Map([...rows].map(([k,v])=>[k,copy(v)]));started=true;requests.forEach(run=>run());finish();});setImmediate(drain);return tx;
 }};
 control.indexedDB={open(_name,version){control.versions.push(version);const r={result:database,error:null};setImmediate(()=>{if(control.openFault==='blocked'){r.onblocked?.();setImmediate(()=>r.onsuccess?.());}else if(control.openFault){r.error=new DOMException('Induced open failure',control.openFault);r.onerror?.();}else r.onsuccess?.();});return r;}};
 return control;
};
