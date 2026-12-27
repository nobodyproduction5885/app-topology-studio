#!/usr/bin/env node
import fs from 'node:fs/promises';import path from 'node:path';import {fileURLToPath} from 'node:url';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';
import {verifyArtifact} from './artifact-identity.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');const args=process.argv.slice(2);if(args.some(x=>!['--engineering','--accept'].includes(x))||args.length>1){console.error('Usage: node scripts/checkpoint.mjs [--engineering|--accept]');process.exit(2);}
await fs.mkdir(path.join(root,'.artifacts'),{recursive:true});const out=await fs.mkdtemp(path.join(root,'.artifacts','checkpoint-'));const report={format:'topology-checkpoint',version:1,status:'NOT_RUN',node:process.versions.node,platform:process.platform,scope:args[0]??'complete-required',stages:[],limitations:[]};
function execute(id,argv){const r=spawnSync(process.execPath,argv,{cwd:root,encoding:'utf8',timeout:id==='browser'?300000:180000,maxBuffer:8*1024*1024});const text=(r.stdout??'')+'\nSTDERR:\n'+(r.stderr??'');return {id,status:r.status===0?'PASS':'FAIL',exitCode:r.status,signal:r.signal,stdout:r.stdout??'',stderr:r.stderr??'',error:r.error?.message,text};}
async function stage(id,argv){const s=execute(id,argv);await fs.writeFile(path.join(out,id+'.log'),s.text);const count=/(?:#|ℹ) tests (\d+)/.exec(s.stdout)?.[1];const fails=/(?:#|ℹ) fail (\d+)/.exec(s.stdout)?.[1];const skips=/(?:#|ℹ) skipped (\d+)/.exec(s.stdout)?.[1];report.stages.push({id,status:s.status,exitCode:s.exitCode,signal:s.signal,scenarios:count?Number(count):undefined,failures:fails?Number(fails):undefined,skipped:skips?Number(skips):undefined,error:s.error});return s;}
try{
 if(Number(process.versions.node.split('.')[0])!==24){report.status='BLOCKED';report.limitations.push('Node 24.x required. No tools installed.');}
 else{
  let engineering=true;if(!args.includes('--accept')){const build=await stage('build',['scripts/build.mjs']);engineering=build.status==='PASS';if(engineering){const files=[];for(const d of ['tests/core','tests/cli'])for(const f of(await fs.readdir(path.join(root,d))).sort())if(f.endsWith('.test.cjs'))files.push(d+'/'+f);const tests=await stage('core-cli-tests',['--test','--test-reporter=tap',...files]);engineering=tests.status==='PASS'&&/\n# tests [1-9]/.test(tests.stdout)&&/\n# skipped 0/.test(tests.stdout);}}
  if(!engineering)report.status='FAIL';else if(args.includes('--engineering'))report.status='PASS';else{
   if(args.includes('--accept')){await verifyArtifact(root);const files=(await fs.readdir(path.join(root,'tests/cli'))).filter(f=>f.endsWith('.test.cjs')).map(f=>'tests/cli/'+f);const cli=await stage('cli-acceptance',['--test','--test-reporter=tap',...files]);if(cli.status!=='PASS')throw new Error('CLI acceptance failed.');}
   await fs.access(path.join(root,'dist/build-record.json'));const browser=await stage('browser',['scripts/browser-accept.mjs','--out',path.join(out,'browser'),'--profile',process.platform==='win32'?'windows-edge':'chromium']);const child=JSON.parse(await fs.readFile(path.join(out,'browser/report.json'),'utf8'));report.stages.at(-1).status=browser.exitCode===0?child.status:child.status==='BLOCKED'?'BLOCKED':'FAIL';report.stages.at(-1).scenarios=child.checks.length;
   report.status=report.stages.at(-1).status;
   const scale=await stage('rendered-scale',['scripts/browser-accept.mjs','--out',path.join(out,'scale'),'--profile','windows-edge','--suite','scale','--scale-phase','qualify']);
   const scaleChild=JSON.parse(await fs.readFile(path.join(out,'scale/report.json'),'utf8'));
   const scaleStatus=scale.exitCode===0?scaleChild.status:scaleChild.status==='BLOCKED'?'BLOCKED':'FAIL';
   Object.assign(report.stages.at(-1),{status:scaleStatus,scenarios:scaleChild.checks.length,required:true});
   if(scaleStatus==='FAIL'||report.status==='PASS')report.status=scaleStatus;
   if(process.platform!=='win32'){report.stages.push({id:'windows-edge',status:'BLOCKED',scenarios:0});report.limitations.push('Actual Windows/Edge profile unavailable on this host. Linux evidence does not substitute.');if(report.status==='PASS')report.status='BLOCKED';}
   report.stages.push({id:'ecosystem-compatibility',status:'NOT_RUN',scenarios:0,required:false});report.limitations.push('React19/Vite/React Flow/ELK and private UI-package composition remain an optional compatibility/evolution track. They do not block standalone product acceptance.');
  }
 }
}catch(e){report.status='FAIL';report.error=e.message;}
try{const record=JSON.parse(await fs.readFile(path.join(root,'dist/build-record.json'),'utf8'));report.buildSourceDigest=record.sourceDigest;report.buildRecordSHA256=createHash('sha256').update(await fs.readFile(path.join(root,'dist/build-record.json'))).digest('hex');}catch{}
await fs.writeFile(path.join(out,'report.json'),JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify({...report,evidence:out},null,2));process.exitCode=report.status==='PASS'?0:report.status==='BLOCKED'?5:1;
