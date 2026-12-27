import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';

/** Kept separate from the guarded pointer-free keyboard journeys. */
export async function pointerJourney({browser,url,out,cli,report,eventually}){
  const context=await browser.newContext({viewport:{width:1600,height:1040},acceptDownloads:true});
  const evidence=report.pointerRegression={status:'NOT_RUN',cleanup:'NOT_RUN'};
  let page;
  try{
    await context.tracing.start({screenshots:true,snapshots:true,sources:true});page=await context.newPage();
    page.on('console',m=>{if(['warning','error'].includes(m.type()))report.console.push({type:m.type(),text:m.text(),journey:'pointer-regression'});});page.on('pageerror',e=>report.console.push({type:'pageerror',text:e.message,journey:'pointer-regression'}));
    await page.goto(url,{waitUntil:'networkidle'});
    const saved=()=>eventually(async()=>await page.locator('.save-status').innerText()==='Saved locally','Pointer action did not save');await saved();
    async function native(name){const pending=page.waitForEvent('download');await page.getByRole('button',{name:'Export',exact:true}).click();const file=path.join(out,name);await(await pending).saveAs(file);return{value:JSON.parse(await fs.readFile(file,'utf8')),identity:cli(['validate','--input',file]).result.identity};}
    const before=await native('pointer-before.json'),source=before.value.model.items.find(i=>i.id==='job:asset'),target=before.value.model.items.find(i=>i.id==='task:validate');
    const card=page.getByRole('button',{name:'Select '+source.label,exact:true}),box=await card.boundingBox();assert.ok(box);
    await page.mouse.move(box.x+box.width/2,box.y+35);await page.mouse.down();await page.mouse.move(box.x+box.width/2+65,box.y+70,{steps:8});await page.mouse.up();await saved();
    const dragged=await native('pointer-dragged.json');assert.notDeepEqual(dragged.value.views,before.value.views);assert.equal(dragged.identity.semanticSHA256,before.identity.semanticSHA256);assert.equal(await card.getAttribute('aria-pressed'),'true');
    await page.getByRole('button',{name:'Connect from '+source.label,exact:true}).click();await page.locator('.connect-hint').waitFor();
    await page.getByRole('button',{name:'Select '+target.label,exact:true}).click();
    await eventually(async()=>(await page.locator('.workspace-footer').innerText()).includes('revision '+(dragged.value.workspace.revision+1)),'Pointer connection did not commit: '+await page.locator('.error-banner').allTextContents());await saved();
    const connected=await native('pointer-connected.json');assert.equal(connected.value.model.relations.length,before.value.model.relations.length+1);const added=connected.value.model.relations.find(r=>!before.value.model.relations.some(p=>p.id===r.id));assert.equal(added.from.itemId,source.id);assert.equal(added.to.itemId,target.id);assert.equal(added.kind,'sequence');
    await page.getByRole('button',{name:'Undo (Ctrl+Z)',exact:true}).click();await saved();await page.getByRole('button',{name:'Undo (Ctrl+Z)',exact:true}).click();await saved();const restored=await native('pointer-restored.json');const normalized=structuredClone(restored.value);normalized.workspace.revision=before.value.workspace.revision;assert.deepEqual(normalized,before.value);assert.ok(restored.value.workspace.revision>connected.value.workspace.revision);
    await page.screenshot({path:path.join(out,'pointer-canvas.png'),fullPage:true});evidence.status='PASS';evidence.drag='PASS';evidence.connector='PASS';evidence.selection='PASS';evidence.monotonicUndo='PASS';
  }catch(e){evidence.status='FAIL';evidence.error=e.message;if(page){evidence.alerts=await page.locator('.error-banner').allTextContents();await page.screenshot({path:path.join(out,'pointer-failure.png'),fullPage:true});}throw e;}
  finally{await context.tracing.stop({path:path.join(out,'pointer-trace.zip')});await context.close();evidence.cleanup='PASS';}
}
