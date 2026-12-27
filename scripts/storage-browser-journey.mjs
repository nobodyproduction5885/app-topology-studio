import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';

export const storageChecks=['storage-two-page-cas-reload','storage-write-failure','storage-quota-boundary-assessment','storage-corrupt-row-recovery','storage-future-data-recovery','storage-interrupted-save-reopen','storage-normal-save-reload-undo'];

function decodeEvidence(value){
 if(value.format!=='nobodyworld.topology.raw-storage-evidence')return value;
 const nodes=value.nodes.map(n=>n.type==='Array'?new Array(n.length):{});
 function decode(v){if(v===null||typeof v!=='object')return v;if('ref'in v)return nodes[v.ref];if(v.type==='number')return v.value==='-0'?-0:Number(v.value);throw new Error('Unexpected recovery evidence tag');}
 value.nodes.forEach((n,i)=>{assert.ok(['Object','Array'].includes(n.type));for(const [key,v]of n.entries)Object.defineProperty(nodes[i],key,{value:decode(v),enumerable:true,writable:true,configurable:true});});return decode(value.root);
}

// Only the IndexedDB boundary is inspected/injected. Product changes use real controls.
async function stored(page,id,value){return page.evaluate(async({id,value})=>{
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('nobodyworld-topology-studio-v1',1);r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 try{return await new Promise((resolve,reject)=>{const tx=db.transaction('workspaces',value===undefined?'readonly':'readwrite'),store=tx.objectStore('workspaces');let result;const r=value===undefined?store.get(id):store.put(value);r.onsuccess=()=>{result=r.result;};tx.oncomplete=()=>resolve(result);tx.onabort=()=>reject(tx.error);});}finally{db.close();}
},{id,value});}

async function armWriteFault(page,mode){await page.evaluate(mode=>{
 const put=IDBObjectStore.prototype.put;
 window.storageBoundaryEvidence={mode,putSucceeded:false,aborted:false,completed:false};
 IDBObjectStore.prototype.put=function(...args){
  if(this.name!=='workspaces'||this.transaction.db.name!=='nobodyworld-topology-studio-v1')return put.apply(this,args);
  IDBObjectStore.prototype.put=put;
  if(mode==='throw')throw new DOMException('Deliberate storage-boundary write rejection','DataCloneError');
  const tx=this.transaction,request=put.apply(this,args);
  tx.addEventListener('complete',()=>{window.storageBoundaryEvidence.completed=true;});
  tx.addEventListener('abort',()=>{window.storageBoundaryEvidence.aborted=true;});
  request.addEventListener('success',()=>{window.storageBoundaryEvidence.putSucceeded=true;window.storageBoundaryEvidence.statusAtPut=document.querySelector('.save-status')?.textContent;tx.abort();});
  return request;
 };
},mode);}

export async function storageJourney({page,context,url,out,cli,report,eventually,check}){
 const evidence=report.storage={boundary:'Actual installed Edge; two pages in one isolated browser context; real IndexedDB; no React state injection',checks:[],quota:{status:'NOT_RUN'}};
 let count=0,other;
 async function download(target,button,label,native=true){
  const wait=target.waitForEvent('download');await target.getByRole('button',{name:button,exact:true}).click();const file=path.join(out,`storage-${++count}-${label}.json`);await(await wait).saveAs(file);const value=JSON.parse(await fs.readFile(file,'utf8'));if(native)assert.equal(cli(['validate','--input',file]).result.valid,true);return value;
 }
 const exported=(target,label)=>download(target,'Export',label);
 async function saved(target){await eventually(async()=>await target.locator('.save-status').innerText()==='Saved locally','Save did not complete');}
 async function failure(target,code){await eventually(async()=>(await target.locator('.error-banner').allTextContents()).join(' ').includes(code),`Missing ${code} recovery`);assert.ok(!(await target.locator('.save-status').innerText()).includes('Saved'));assert.equal(await target.locator('.toast').count(),0);assert.ok(await target.getByRole('button',{name:'Add work',exact:true}).isDisabled());assert.ok(await target.getByRole('button',{name:'Arrange',exact:true}).isDisabled());}
 async function reload(target){await target.getByRole('button',{name:'Reload committed data',exact:true}).click();await saved(target);assert.equal(await target.getByRole('button',{name:'Export unsaved candidate',exact:true}).count(),0);}
 async function add(target,label){await target.getByRole('button',{name:'Add work',exact:true}).click();await target.getByRole('dialog').getByLabel('Label',{exact:true}).fill(label);await target.getByLabel('Required outcome',{exact:true}).fill('Storage acceptance candidate');await target.getByRole('button',{name:'Add to map',exact:true}).click();}
 async function openOther(){other=await context.newPage();await other.goto(url,{waitUntil:'networkidle'});await saved(other);return other;}
 await saved(page);const initial=await exported(page,'initial'),id=initial.workspace.id;
 const selectInitial=async()=>{await page.locator('.workspace-link').filter({hasText:initial.workspace.name}).first().click();await saved(page);assert.equal((await exported(page,'selected')).workspace.id,id);};
 try{
  await check(storageChecks[0],async()=>{
   const before=await stored(page,id);await openOther();assert.deepEqual(await exported(other,'tab-b-loaded'),initial);
   assert.equal((await stored(other,id)).storageRevision,before.storageRevision);
   await page.getByRole('button',{name:'Arrange',exact:true}).click();await saved(page);const committed=await stored(page,id);assert.equal(committed.storageRevision,before.storageRevision+1);
   await add(other,'Stale tab candidate');await failure(other,'STALE_STORAGE');assert.deepEqual(await stored(other,id),committed);
   const candidate=await download(other,'Export unsaved candidate','stale-candidate');assert.ok(candidate.model.items.some(i=>i.label==='Stale tab candidate'));assert.ok(!committed.document.model.items.some(i=>i.label==='Stale tab candidate'));
   assert.ok(await other.getByRole('button',{name:'Undo (Ctrl+Z)',exact:true}).isDisabled());await other.keyboard.press('Control+z');assert.deepEqual(await stored(other,id),committed);assert.deepEqual(await download(other,'Export unsaved candidate','candidate-after-blocked-undo'),candidate);
   await other.screenshot({path:path.join(out,'storage-stale-recovery.png'),fullPage:true});
   await reload(other);assert.deepEqual(await exported(other,'after-explicit-reload'),committed.document);await add(other,'After explicit reload');await saved(other);const retry=await stored(other,id);assert.equal(retry.storageRevision,committed.storageRevision+1);assert.ok(retry.document.model.items.some(i=>i.label==='After explicit reload'));
   evidence.cas={status:'PASS',loadedGeneration:before.storageRevision,firstCommit:committed.storageRevision,retryGeneration:retry.storageRevision,staleCode:'STALE_STORAGE',candidateExport:'native validated by CLI',committedRowPreserved:true,editLock:true};await other.close();other=null;await page.reload({waitUntil:'networkidle'});await saved(page);
  });
  await check(storageChecks[1],async()=>{
   const before=await stored(page,id);await armWriteFault(page,'throw');await page.getByRole('button',{name:'Arrange',exact:true}).click();await failure(page,'STORAGE_WRITE_FAILED');assert.deepEqual(await stored(page,id),before);
   const candidate=await download(page,'Export unsaved candidate','write-failure-candidate');assert.equal(candidate.workspace.revision,before.document.workspace.revision+1);await page.screenshot({path:path.join(out,'storage-write-recovery.png'),fullPage:true});
   await reload(page);await page.getByRole('button',{name:'Arrange',exact:true}).click();await saved(page);assert.equal((await stored(page,id)).storageRevision,before.storageRevision+1);evidence.writeFailure={status:'PASS',fault:'synchronous IndexedDB put failure',committedGenerationPreserved:true,noSavedOrToast:true,candidateExport:true,retryAfterReload:true};
  });
  await check(storageChecks[2],async()=>{
   const session=await context.newCDPSession(page),before=await stored(page,id);let enabled=false;
   try{
    try{await session.send('Storage.overrideQuotaForOrigin',{origin:url,quotaSize:1});enabled=true;evidence.quota.control=await session.send('Storage.getUsageAndQuota',{origin:url});}catch(e){evidence.quota={status:'NOT_RUN',reason:'Installed Edge did not expose deterministic CDP quota control',diagnostic:e.message.slice(0,300)};return;}
    if(!evidence.quota.control.overrideActive){evidence.quota.status='NOT_RUN';evidence.quota.reason='CDP did not confirm an active quota override';return;}
    await page.getByRole('button',{name:'Arrange',exact:true}).click();await eventually(async()=>(await page.locator('.error-banner').allTextContents()).join(' ').includes('STORAGE_')||(await stored(page,id)).storageRevision!==before.storageRevision,'Quota attempt did not settle');
    const message=(await page.locator('.error-banner').allTextContents()).join(' ');
    if(message.includes('STORAGE_QUOTA')){await failure(page,'STORAGE_QUOTA');assert.deepEqual(await stored(page,id),before);await download(page,'Export unsaved candidate','quota-candidate');evidence.quota.status='PASS';evidence.quota.previousCompleteRowPreserved=true;await page.screenshot({path:path.join(out,'storage-quota-recovery.png'),fullPage:true});}
    else if(!message){
     // Edge may grant an existing database spare capacity. A bounded, incompressible
     // portable import exercises actual allocation through the product's normal UI.
     await saved(page);const latest=await stored(page,id),probe=structuredClone(latest.document);probe.workspace.id='workspace:quota-probe';probe.workspace.name='Quota allocation probe';probe.extensions['acceptance.quota']=randomBytes(1536*1024).toString('base64');
     const file=path.join(out,'storage-quota-input.json');await fs.writeFile(file,JSON.stringify(probe));
     await page.getByRole('button',{name:'Import',exact:true}).click();await page.getByLabel('Choose JSON, CSV or TSV').setInputFiles(file);await page.getByRole('button',{name:'Validate & preview',exact:true}).click();await page.getByRole('button',{name:'Import reviewed data',exact:true}).click();
     await eventually(async()=>(await page.locator('.error-banner').allTextContents()).join(' ').includes('STORAGE_')||(await stored(page,probe.workspace.id))!==undefined,'Quota allocation did not settle');
     const allocationMessage=(await page.locator('.error-banner').allTextContents()).join(' ');
     if(allocationMessage.includes('STORAGE_QUOTA')){await failure(page,'STORAGE_QUOTA');assert.deepEqual(await stored(page,id),latest);assert.equal(await stored(page,probe.workspace.id),undefined);assert.deepEqual(await download(page,'Export unsaved candidate','quota-import-candidate'),probe);evidence.quota.status='PASS';evidence.quota.method='CDP one-byte quota plus bounded incompressible native import';evidence.quota.previousCompleteRowPreserved=true;evidence.quota.failedNewRowAbsent=true;await page.screenshot({path:path.join(out,'storage-quota-recovery.png'),fullPage:true});}
     else{evidence.quota.status='NOT_RUN';evidence.quota.reason='Active CDP quota override did not deterministically yield QuotaExceededError even for a bounded allocation';evidence.quota.observedMessage=allocationMessage.slice(0,300);}
    }else{evidence.quota.status='NOT_RUN';evidence.quota.reason='Edge returned a different storage error under the quota override';evidence.quota.observedMessage=message.slice(0,300);}
   }finally{if(enabled)await session.send('Storage.overrideQuotaForOrigin',{origin:url});await session.detach();}
   await selectInitial();
  });
  const seed=await stored(page,id);
  const variants=[['invalid-document',r=>r.document.model.items.push({id:'broken'}),'STORAGE_CORRUPT'],['invalid-undo',r=>r.undo=[{}],'STORAGE_CORRUPT'],['invalid-redo',r=>r.redo=[{}],'STORAGE_CORRUPT'],['invalid-generation',r=>r.storageRevision=-1,'STORAGE_CORRUPT'],['nonfinite-generation',r=>r.storageRevision=NaN,'STORAGE_CORRUPT'],['future-native',r=>r.document.formatVersion=2,'STORAGE_UNSUPPORTED'],['future-storage',r=>r.storageVersion=2,'STORAGE_UNSUPPORTED']];
  for(const [checkId,group]of [[storageChecks[3],variants.slice(0,5)],[storageChecks[4],variants.slice(5)]])await check(checkId,async()=>{
   for(const [name,damage,code]of group){
    const bad=structuredClone(seed);bad.id=`workspace:storage-${name}`;bad.document.workspace.id=bad.id;for(const snapshot of [...bad.undo,...bad.redo])snapshot.workspace.id=bad.id;
    if(name==='invalid-document'){bad.document.workspace.name='Startup corruption test';await stored(page,bad.id,bad);await page.reload({waitUntil:'networkidle'});await saved(page);await page.getByRole('button',{name:'Startup corruption test',exact:true}).click();await saved(page);}
    damage(bad);await stored(page,bad.id,bad);await page.reload({waitUntil:'networkidle'});
    if(name!=='invalid-document'){await saved(page);await page.getByRole('button',{name:`Recovery required (${bad.id})`,exact:true}).click();}await failure(page,code);
    assert.deepEqual(await stored(page,bad.id),bad);assert.deepEqual(decodeEvidence(await download(page,'Export raw stored record',name,false)),bad);assert.equal(await page.locator('.canvas-card').count(),0);assert.ok(await page.getByRole('button',{name:'Import',exact:true}).isEnabled());
    await page.screenshot({path:path.join(out,`storage-${name}.png`),fullPage:true});
    if(name==='future-storage'){
     await page.getByRole('button',{name:'Open portable workspace',exact:true}).click();const portable=structuredClone(seed.document);portable.workspace.id=bad.id;await page.getByLabel('Or paste your data',{exact:true}).fill(JSON.stringify(portable));await page.getByRole('button',{name:'Validate & preview',exact:true}).click();await page.getByRole('button',{name:'Import reviewed data',exact:true}).click();await saved(page);const recovered=await exported(page,'portable-recovery');assert.notEqual(recovered.workspace.id,bad.id);assert.deepEqual(await stored(page,bad.id),bad);evidence.portableRecovery={status:'PASS',newWorkspace:true,originalFutureRowPreserved:true};
    }
    await selectInitial();assert.deepEqual(await exported(page,`${name}-sibling`),(await stored(page,id)).document);assert.deepEqual(await stored(page,bad.id),bad);evidence.checks.push({id:name,status:'PASS',normalEditingRefused:true,rawRowExportEqual:true,siblingUsable:true});
   }
  });
  await check(storageChecks[5],async()=>{
   const before=await stored(page,id);await armWriteFault(page,'abort');await page.getByRole('button',{name:'Arrange',exact:true}).click();await failure(page,'STORAGE_WRITE_FAILED');
   const observed=await page.evaluate(()=>window.storageBoundaryEvidence);assert.equal(observed.putSucceeded,true);assert.equal(observed.aborted,true);assert.equal(observed.completed,false);assert.ok(!observed.statusAtPut.includes('Saved'));assert.deepEqual(await stored(page,id),before);
   await download(page,'Export unsaved candidate','aborted-candidate');await openOther();assert.deepEqual(await exported(other,'reopened-after-abort'),before.document);assert.deepEqual(await stored(other,id),before);await other.close();other=null;
   await reload(page);await page.getByRole('button',{name:'Arrange',exact:true}).click();await saved(page);const committed=await stored(page,id);assert.equal(committed.storageRevision,before.storageRevision+1);assert.deepEqual(committed.undo,[...before.undo,before.document]);assert.deepEqual(committed.redo,[]);evidence.interrupted={status:'PASS',...observed,reopenedCompleteOldRow:true,retryCompleteNewRow:true};
  });
  await check(storageChecks[6],async()=>{
   const before=await stored(page,id);await add(page,'Storage normal regression');await saved(page);const committed=await stored(page,id);await page.reload({waitUntil:'networkidle'});await saved(page);assert.deepEqual(await exported(page,'normal-reloaded'),committed.document);
   await page.getByRole('button',{name:'Undo (Ctrl+Z)',exact:true}).click();await saved(page);const undone=await stored(page,id);assert.equal(undone.storageRevision,committed.storageRevision+1);assert.equal(undone.document.workspace.revision,committed.document.workspace.revision+1);assert.deepEqual({...undone.document,workspace:before.document.workspace},before.document);
   await page.getByRole('button',{name:'Redo (Ctrl+Shift+Z)',exact:true}).click();await saved(page);const redone=await stored(page,id);assert.equal(redone.storageRevision,undone.storageRevision+1);assert.equal(redone.document.workspace.revision,undone.document.workspace.revision+1);assert.deepEqual({...redone.document,workspace:committed.document.workspace},committed.document);await page.reload({waitUntil:'networkidle'});await saved(page);assert.deepEqual(await stored(page,id),redone);evidence.history={status:'PASS',storageGenerations:[before,committed,undone,redone].map(r=>r.storageRevision),documentRevisions:[before,committed,undone,redone].map(r=>r.document.workspace.revision),boundedHistory:redone.undo.length<=80&&redone.redo.length<=80};
  });
 }finally{if(other)await other.close();}
}
