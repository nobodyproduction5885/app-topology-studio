/** Bounded non-gating algorithm experiment. Never release/browser qualification. */
import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
if(!process.argv.includes('--child')){
 const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'--child'],{encoding:'utf8',timeout:30000,maxBuffer:1024*1024});
 const result={scope:'experimental / non-gating / NOT release-qualified; headless algorithms only',status:child.status===0?'PASS':child.error?.code==='ETIMEDOUT'?'BLOCKED':'FAIL',timeoutMs:30000,exitCode:child.status,signal:child.signal,error:child.error?.message,output:child.stdout,stderr:child.stderr};console.log(JSON.stringify(result,null,2));process.exitCode=child.status===0?0:child.error?.code==='ETIMEDOUT'?5:1;
}else{
 const require=createRequire(import.meta.url),{scaleBytes}=await import('./scale-fixture.mjs'),M=require('../dist/compiled/src/core/model.js'),A=require('../dist/compiled/src/core/analysis.js'),L=require('../dist/compiled/src/core/layout.js'),J=require('../dist/compiled/src/core/json.js');
 const bytes=scaleBytes(2500,15000),w=JSON.parse(bytes);
 // Identity is retained even when a later validation/computation stage fails.
 console.log(JSON.stringify({items:w.model.items.length,relations:w.model.relations.length,bytes:Buffer.byteLength(bytes),fixtureSHA256:createHash('sha256').update(bytes).digest('hex'),identity:await J.identity(w)}));
 try{const start=performance.now();await M.assertWorkspace(w);const validated=performance.now();const a=A.analyzeEffective(w),analyzed=performance.now(),positions=L.computeLayout(w,'connections');
  console.log(JSON.stringify({status:'PASS',validationMs:validated-start,analysisMs:analyzed-validated,layoutMs:performance.now()-analyzed,positions:positions.length,metrics:a.metrics}));
 }catch(error){console.log(JSON.stringify({status:'FAIL',code:error.code,message:error.message,issues:error.details,analysis:'NOT_RUN',layout:'NOT_RUN'}));process.exitCode=1;}
}
