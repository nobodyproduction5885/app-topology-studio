import fs from 'node:fs/promises';import path from 'node:path';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';import {createHash} from 'node:crypto';import {createRequire} from 'node:module';import {fileURLToPath} from 'node:url';
import {installWorkerBoundary} from './scale-worker-boundary.mjs';
const root=fileURLToPath(new URL('../',import.meta.url)),require=createRequire(import.meta.url);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
export const scaleChecks=['scale-expanded-measurements','scale-collapse-restore-identity','scale-stale-analysis','scale-stale-layout'];
const viewport={width:1600,height:1040};
function git(...args){const r=spawnSync('git',args,{cwd:root,encoding:'utf8'});assert.equal(r.status,0,r.stderr);return r.stdout.trim();}
function referenceHost(browser){
 const script="$os=Get-CimInstance Win32_OperatingSystem;$cpu=Get-CimInstance Win32_Processor;$system=Get-CimInstance Win32_ComputerSystem;[ordered]@{windows=[ordered]@{caption=$os.Caption;version=$os.Version;build=$os.BuildNumber};cpu=@($cpu|ForEach-Object{[ordered]@{model=$_.Name;logicalCores=$_.NumberOfLogicalProcessors}});ramBytes=[double]$system.TotalPhysicalMemory}|ConvertTo-Json -Depth 5 -Compress";
 const r=spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],{encoding:'utf8',timeout:15000});assert.equal(r.status,0,r.stderr);
 return {...JSON.parse(r.stdout),node:process.versions.node,edge:browser.version(),architecture:process.arch,viewport,headless:true};
}
function installProbe(){
 let probe=null;const supported=PerformanceObserver.supportedEntryTypes.includes('longtask');
 if(supported)new PerformanceObserver(list=>{if(probe)for(const entry of list.getEntries())if(entry.startTime>=probe.start&&probe.tasks.length<1000)probe.tasks.push(entry.duration);}).observe({type:'longtask',buffered:false});
 function frame(now){if(probe){if(probe.last!==null)probe.maxFrameGapMs=Math.max(probe.maxFrameGapMs,now-probe.last);probe.last=now;probe.frames++;}requestAnimationFrame(frame);}requestAnimationFrame(frame);
 window.scaleProbe={start:()=>{probe={start:performance.now(),last:performance.now(),maxFrameGapMs:0,frames:0,tasks:[]};},stop:()=>{const p=probe;probe=null;return {elapsedMs:performance.now()-p.start,maxFrameGapMs:p.maxFrameGapMs,frames:p.frames,longTasks:supported?'PASS':'NOT_RUN',maxLongTaskMs:supported?Math.max(0,...p.tasks):null,longTaskCount:supported?p.tasks.length:null};}};
}
async function painted(page){await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));}
async function measure(page,action){await page.evaluate(()=>window.scaleProbe.start());await action();await painted(page);return page.evaluate(()=>window.scaleProbe.stop());}
async function counts(page){return page.evaluate(()=>{
 const cards=[...document.querySelectorAll('.map-card')],paths=[...document.querySelectorAll('.wire[data-relation-origin="explicit"] > path')],visible=el=>{const s=getComputedStyle(el);return s.display!=='none'&&s.visibility==='visible'&&Number(s.opacity)>0;};
 return {cards:cards.length,uniqueCards:new Set(cards.map(el=>el.dataset.itemId)).size,displayedCards:cards.filter(visible).length,explicitGeometries:paths.length,uniqueRelations:new Set(paths.map(el=>el.parentElement.dataset.relationId)).size,displayedGeometries:paths.filter(el=>visible(el)&&el.getTotalLength()>0).length,assignmentGeometries:document.querySelectorAll('.wire[data-relation-origin="assignment"] > path').length,domElements:document.querySelectorAll('*').length,mutedCards:document.querySelectorAll('.map-card.muted').length,filter:document.querySelector('#map-search').value,cardIds:cards.map(el=>el.dataset.itemId),relationIds:paths.map(el=>el.parentElement.dataset.relationId)};
 });}
function expanded(c,w){for(const key of ['cards','uniqueCards','displayedCards'])assert.equal(c[key],500,key);for(const key of ['explicitGeometries','uniqueRelations','displayedGeometries'])assert.equal(c[key],2500,key);assert.equal(c.assignmentGeometries,0);assert.equal(c.mutedCards,0);assert.equal(c.filter,'');assert.deepEqual(c.cardIds.slice().sort(),w.model.items.map(i=>i.id).sort());assert.deepEqual(c.relationIds.slice().sort(),w.model.relations.map(i=>i.id).sort());}

export async function scaleJourney({browser,url,out,cli,report,eventually,check,phase='discovery'}){
 const J=require('../dist/compiled/src/core/json.js');
 assert.equal(process.platform,'win32');assert.equal(report.profile,'windows-edge');assert.ok(['discovery','qualify'].includes(phase));
 const bytes=await fs.readFile(path.join(root,'fixtures/scale-500-2500.json')),fixture=JSON.parse(bytes),fixtureSHA256=sha(bytes);
 assert.equal(fixtureSHA256,(await fs.readFile(path.join(root,'fixtures/scale-500-2500.sha256'),'utf8')).trim());
 const evidence=report.scale={phase,startedAt:new Date().toISOString(),status:'RUNNING',releaseScope:'Only fixed 500/2500 fixture and measured surfaces on this exact candidate/reference host; discovery is not qualification',head:git('rev-parse','HEAD'),tree:git('rev-parse','HEAD^{tree}'),workingTree:git('status','--porcelain=v1'),referenceHost:referenceHost(browser),fixture:{sha256:fixtureSHA256,items:500,relations:2500,identity:await J.identity(fixture)},samples:[],cleanup:[],workers:[]};
 let budgets;
 if(phase==='qualify'){
  assert.equal(evidence.workingTree,'','Qualification requires a clean committed candidate');
  const text=await fs.readFile(path.join(root,'docs/scale-budgets.json'),'utf8');assert.equal(text.trim(),git('show','HEAD:docs/scale-budgets.json'),'Budgets must be committed before qualification');budgets=JSON.parse(text);
  assert.equal(budgets.fixtureSHA256,fixtureSHA256);assert.deepEqual(budgets.referenceHost,evidence.referenceHost,'Reference host changed; do fresh discovery');assert.equal(budgets.sourceDigest,report.sourceDigest,'Discovery must describe the same product and harness source');
  evidence.budgets={...budgets,sha256:sha(text),commit:git('log','-1','--format=%H','--','docs/scale-budgets.json')};
 }
 async function contextRun(name,action,boundary=false){
  const context=await browser.newContext({viewport,acceptDownloads:true});let page;const workerLifecycle={started:0,closed:0};
  try{await context.addInitScript(installProbe);if(boundary)await context.addInitScript(installWorkerBoundary);page=await context.newPage();page.on('worker',worker=>{workerLifecycle.started++;worker.on('close',()=>workerLifecycle.closed++);});page.setDefaultTimeout(15000);
   page.on('console',m=>{if(['warning','error'].includes(m.type()))report.console.push({type:m.type(),text:m.text(),journey:name});});page.on('pageerror',e=>report.console.push({type:'pageerror',text:e.message,journey:name}));
   await page.goto(url,{waitUntil:'networkidle'});assert.equal(await page.title(),'Topology Studio');await action(page);
  }catch(error){if(page)await page.screenshot({path:path.join(out,name+'-failure.png'),fullPage:true}).catch(()=>{});throw error;}
  finally{await context.close();await eventually(async()=>workerLifecycle.started===workerLifecycle.closed,'Owned workers did not close');evidence.cleanup.push({context:name,status:'PASS',workers:workerLifecycle});}
 }
 async function importPreview(page){
  await page.getByRole('button',{name:/^Connections/}).click();await page.getByRole('button',{name:'Import',exact:true}).click();await page.getByLabel('Choose JSON, CSV or TSV').setInputFiles(path.join(root,'fixtures/scale-500-2500.json'));await page.getByRole('button',{name:'Validate & preview',exact:true}).click();await page.getByRole('button',{name:'Import reviewed data',exact:true}).waitFor();
 }
 async function importReady(page){await importPreview(page);await page.getByRole('button',{name:'Import reviewed data',exact:true}).click();await eventually(async()=>await page.locator('.map-card').count()===500,'Expanded import did not mount 500 cards');await ready(page);}
 async function ready(page,scenario='current',items=500){await eventually(async()=>page.locator('[data-analysis-state="complete"]').evaluateAll((els,{scenario,items})=>els.some(el=>{const t=JSON.parse(el.dataset.analysisToken);return t.scenarioId===scenario&&el.textContent.includes(`${items} items`);}),{scenario,items}),'Current analysis did not complete');}
 async function native(page,name){const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export',exact:true}).click();const file=path.join(out,name+'.json');await(await download).saveAs(file);const bytes=await fs.readFile(file),workspace=JSON.parse(bytes);assert.equal(cli(['validate','--input',file]).result.valid,true);return {workspace,identity:await J.identity(workspace),sha256:sha(bytes)};}
 async function revision(page){return Number((await page.locator('.workspace-footer').innerText()).match(/revision (\d+)/)[1]);}
 async function status(page){return page.evaluate(()=>({token:document.querySelector('[data-analysis-token]')?.dataset.analysisToken,status:document.querySelector('[data-analysis-state]')?.textContent,metrics:document.querySelector('.metric-list')?.textContent,findings:[...document.querySelectorAll('.finding')].map(el=>el.textContent),errors:[...document.querySelectorAll('[role="alert"]')].map(el=>el.textContent),layout:document.querySelector('[data-layout-state]')?.textContent}));}
 async function addWork(page){await page.getByRole('button',{name:'Add work',exact:true}).click();const d=page.getByRole('dialog',{name:'Add work',exact:true});await d.getByLabel('Label',{exact:true}).fill('New revision work');await d.getByLabel('Required outcome',{exact:true}).fill('Worker baseline changes');await d.getByRole('button',{name:'Add to map',exact:true}).click();await d.waitFor({state:'hidden'});}

 await check(scaleChecks[0],async()=>{
  for(let sample=0;sample<3;sample++)await contextRun('scale-sample-'+sample,async page=>{
   const result={sample,operations:{}};evidence.samples.push(result);await importPreview(page);
   result.operations.initialRender=await measure(page,async()=>{await page.getByRole('button',{name:'Import reviewed data',exact:true}).click();await eventually(async()=>await page.locator('.map-card').count()===500&&await page.locator('.wire[data-relation-origin="explicit"] > path').count()===2500&&await page.getByRole('button',{name:'Arrange',exact:true}).isEnabled(),'Expanded render or usable toolbar missing');});
   await ready(page);result.expanded=await counts(page);expanded(result.expanded,fixture);
   assert.equal(await page.getByLabel('Portfolio lens',{exact:true}).inputValue(),'all-connections');
   await page.screenshot({path:path.join(out,`scale-expanded-${sample}.png`),fullPage:true});
   const before=await native(page,`scale-before-${sample}`);assert.deepEqual(before.workspace,fixture);
   const rev=await revision(page);result.operations.arrange=await measure(page,async()=>{await page.getByRole('button',{name:'Arrange',exact:true}).click();await eventually(async()=>await revision(page)===rev+1&&await page.locator('.save-status').innerText()==='Saved locally','Arrange did not commit a fresh view');});await ready(page);
   const arranged=await native(page,`scale-arranged-${sample}`);assert.equal(arranged.identity.semanticSHA256,before.identity.semanticSHA256);assert.equal(arranged.identity.revision,rev+1);
   const world=page.locator('.canvas-world'),canvas=page.getByRole('region',{name:'Topology canvas',exact:true}),box=await canvas.boundingBox();await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
   const transform=await world.getAttribute('style');result.operations.pan=await measure(page,async()=>{for(let i=0;i<8;i++){const prior=await world.getAttribute('style');await page.mouse.wheel(i%2?40:-25,i%2?90:-60);await eventually(async()=>await world.getAttribute('style')!==prior,'Pan did not update camera');}});assert.notEqual(await world.getAttribute('style'),transform);
   result.operations.zoom=await measure(page,async()=>{for(let i=0;i<6;i++){const prior=await page.locator('.zoom-controls span').innerText();await page.getByRole('button',{name:i%2?'Zoom out':'Zoom in',exact:true}).click();await eventually(async()=>await page.locator('.zoom-controls span').innerText()!==prior,'Zoom did not update');}});
   await page.getByRole('button',{name:'Fit map',exact:true}).click();const zoom=parseInt(await page.locator('.zoom-controls span').innerText(),10);assert.ok(zoom>=20&&zoom<=200);
   await page.getByLabel('Find in map',{exact:true}).fill('Repository 000');result.operations.search=await measure(page,async()=>{await page.getByLabel('Find in map',{exact:true}).press('2');await eventually(async()=>await page.locator('.map-card:not(.muted)').count()===1,'Search did not mute nonmatches');});await page.getByLabel('Find in map',{exact:true}).fill('');await painted(page);
   result.operations.findings=await measure(page,async()=>{await page.getByLabel('Scenario',{exact:true}).selectOption('scenario:scale-what-if');await ready(page,'scenario:scale-what-if');});await page.getByLabel('Scenario',{exact:true}).selectOption('current');await ready(page);
   await page.getByRole('button',{name:'Show accessible list',exact:true}).click();assert.equal(await page.locator('.accessible-list tbody tr').count(),500);await page.getByRole('region',{name:'Accessible model list',exact:true}).getByRole('button',{name:'Repository 0002',exact:true}).click();await page.getByRole('button',{name:'Show canvas',exact:true}).click();assert.equal(await page.locator('[data-item-id="scale:item:0002"]').getAttribute('aria-pressed'),'true');
   // Relations remain inspectable through the selected endpoint after camera/search actions.
   await page.locator('.inspector-tabs').getByRole('button',{name:'connections',exact:true}).click();assert.ok(await page.getByRole('button',{name:'Edit relationship / condition',exact:true}).count()>0);
   const after=await native(page,`scale-after-${sample}`);assert.deepEqual(after.workspace,arranged.workspace);result.identity={before:before.identity,after:after.identity,viewActionsUnchanged:true};expanded(await counts(page),fixture);
   for(const [name,value] of Object.entries(result.operations)){
    assert.ok(value.maxFrameGapMs<5000,'Five-second UI deadlock');
    if(budgets)for(const key of ['elapsedMs','maxFrameGapMs','maxLongTaskMs']){assert.notEqual(value[key],null,`${name} ${key} unavailable`);assert.ok(value[key]<=budgets.operations[name][key],`${name}.${key}: ${value[key]} > ${budgets.operations[name][key]}`);}
   }
  });
 });
 await check(scaleChecks[1],()=>contextRun('scale-collapse',async page=>{
  await importReady(page);const before=await native(page,'collapse-before');await page.getByRole('button',{name:'Collapse groups',exact:true}).click();await eventually(async()=>await page.locator('.map-card').count()===10,'Collapse did not reduce to ten groups');const collapsed=await counts(page);assert.equal(collapsed.explicitGeometries,0);
  await page.screenshot({path:path.join(out,'scale-collapsed.png'),fullPage:true});await page.getByRole('button',{name:'Show accessible list',exact:true}).click();assert.equal(await page.locator('.accessible-list tbody tr').count(),500);await page.getByRole('region',{name:'Accessible model list',exact:true}).getByRole('button',{name:'Repository 0002',exact:true}).click();assert.match(await page.locator('.inspector').innerText(),/Repository 0002/);await page.getByRole('button',{name:'Show canvas',exact:true}).click();
  const reduced=await native(page,'collapse-reduced');assert.equal(reduced.identity.semanticSHA256,before.identity.semanticSHA256);await page.getByRole('button',{name:'Expand groups',exact:true}).click();await eventually(async()=>await page.locator('.map-card').count()===500,'Expand did not restore full view');expanded(await counts(page),fixture);const after=await native(page,'collapse-after');assert.equal(after.identity.semanticSHA256,before.identity.semanticSHA256);assert.equal(after.identity.revision,before.identity.revision+2);assert.deepEqual(after.workspace.model,before.workspace.model);evidence.collapse={collapsed,before:before.identity,after:after.identity,accessibleRecords:500,restore:{cards:500,relations:2500},status:'PASS'};
 }));
 await check(scaleChecks[2],()=>contextRun('scale-stale-analysis',async page=>{
  await page.evaluate(()=>window.scaleWorkers.arm('analysis'));await importPreview(page);await page.getByRole('button',{name:'Import reviewed data',exact:true}).click();await eventually(async()=>await page.evaluate(()=>window.scaleWorkers.held('analysis').length===1),'Analysis A was not held');
  const a=await page.evaluate(()=>window.scaleWorkers.held('analysis')[0]);await addWork(page);await ready(page,'current',501);await page.getByLabel('Scenario',{exact:true}).selectOption('scenario:scale-what-if');await ready(page,'scenario:scale-what-if',501);const before=await status(page),b=JSON.parse(before.token);assert.equal(b.workspaceRevision,a.workspaceRevision+1);assert.notEqual(a.requestId,b.requestId);assert.notEqual(a.scenarioId,b.scenarioId);
  const nativeBefore=await native(page,'stale-analysis-before');await page.evaluate(()=>window.scaleWorkers.release('analysis'));await painted(page);assert.deepEqual(await status(page),before);assert.deepEqual((await native(page,'stale-analysis-after')).workspace,nativeBefore.workspace);const boundary=await page.evaluate(()=>window.scaleWorkers.snapshot());assert.ok(boundary.workers.every(w=>w.terminated));evidence.workers.push({kind:'analysis',a,b,status:'PASS',observed:before,boundary});await page.screenshot({path:path.join(out,'scale-stale-analysis.png'),fullPage:true});
 },true));
 await check(scaleChecks[3],()=>contextRun('scale-stale-layout',async page=>{
  await importReady(page);await page.evaluate(()=>window.scaleWorkers.arm('layout'));await page.getByRole('button',{name:'Arrange',exact:true}).click();await eventually(async()=>await page.evaluate(()=>window.scaleWorkers.held('layout').length===1),'Layout A was not held');const a=await page.evaluate(()=>window.scaleWorkers.held('layout')[0]);
  assert.match(await page.locator('[data-layout-state]').innerText(),/background/);assert.ok(await page.getByRole('button',{name:'Cancel arrangement',exact:true}).isEnabled());await addWork(page);await ready(page,'current',501);
  // Mode also changes, in addition to the document revision, before B is requested.
  await page.getByRole('button',{name:/^Process \d+$/}).click();const rev=await revision(page);await page.getByRole('button',{name:'Arrange',exact:true}).click();await eventually(async()=>await revision(page)===rev+1,'Layout B did not win');await ready(page,'current',501);
  const boundaryBefore=await page.evaluate(()=>window.scaleWorkers.snapshot()),b=boundaryBefore.events.filter(e=>e.event==='started'&&e.token.kind==='layout').at(-1).token;assert.notEqual(a.mode,b.mode);assert.equal(b.workspaceRevision,a.workspaceRevision+1);const before=await native(page,'stale-layout-before'),visible=await status(page);
  await page.evaluate(()=>window.scaleWorkers.release('layout'));await painted(page);const after=await native(page,'stale-layout-after');assert.deepEqual(after.workspace,before.workspace);assert.deepEqual(await status(page),visible);const boundaryAfter=await page.evaluate(()=>window.scaleWorkers.snapshot());assert.ok(boundaryAfter.workers.every(w=>w.terminated));await page.reload({waitUntil:'networkidle'});const persisted=await native(page,'stale-layout-reloaded');assert.deepEqual(persisted.workspace,before.workspace);
  // Retain all delayed deliveries before reload replaces the boundary recorder.
  evidence.workers.push({kind:'layout',a,b,status:'PASS',before:before.identity,after:after.identity,persisted:persisted.identity,boundary:boundaryAfter,staleResultErrorTimeoutDiscarded:true});
 },true));
 evidence.finishedAt=new Date().toISOString();evidence.status=phase==='discovery'?'DISCOVERY':'PASS';assert.equal(report.console.length,0);
}
