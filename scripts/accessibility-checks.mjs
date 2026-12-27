import assert from 'node:assert/strict';

// Product-owned checks, run against the rendered production document in installed Edge.
export async function auditAccessibility(page,context,evidence,state){
  const dom=await page.evaluate(()=>{
    const modal=document.querySelector('dialog[open]'),root=modal??document;
    const visible=el=>el.checkVisibility()&&el.getClientRects().length>0&&getComputedStyle(el).visibility!=='hidden'&&!el.closest('[inert]');
    const name=el=>{
      const refs=el.getAttribute('aria-labelledby');if(refs)return refs.split(/\s+/).map(id=>document.getElementById(id)?.textContent??'').join(' ').trim();
      return (el.getAttribute('aria-label')||Array.from(el.labels??[]).map(label=>label.textContent).join(' ')||
        (el.matches('button,summary,a,[role=button]')?el.textContent:'')||el.getAttribute('title')||
        (el.matches('input[type=button],input[type=submit]')?el.value:'')||'').trim();
    };
    const controls=Array.from(root.querySelectorAll('button,input:not([type=hidden]),select,textarea,a[href],summary,[role=button]')).filter(visible);
    const ids=Array.from(root.querySelectorAll('[id]')).filter(visible).map(el=>el.id);
    return {controls:controls.length,forms:controls.filter(el=>el.matches('input,select,textarea')).length,
      unnamed:controls.filter(el=>!name(el)).map(el=>el.outerHTML.slice(0,250)),
      unlabeled:controls.filter(el=>el.matches('input,select,textarea')&&!el.getAttribute('aria-label')&&!el.getAttribute('aria-labelledby')&&!el.labels?.length).map(el=>el.outerHTML.slice(0,250)),
      positiveTabindex:Array.from(document.querySelectorAll('[tabindex]')).filter(el=>el.tabIndex>0).map(el=>el.outerHTML.slice(0,150)),
      duplicateIds:ids.filter((id,i)=>ids.indexOf(id)!==i),
      unnamedDialogs:Array.from(document.querySelectorAll('dialog[open]')).filter(el=>!name(el)).map(el=>el.outerHTML.slice(0,100)),
      active:document.activeElement?.tagName,modal:modal?.getAttribute('aria-label')??null};
  });
  for(const key of ['unnamed','unlabeled','positiveTabindex','duplicateIds','unnamedDialogs'])assert.deepEqual(dom[key],[],`${state}: ${key}: ${JSON.stringify(dom[key])}`);
  const session=await context.newCDPSession(page);
  let ax;
  try{const tree=await session.send('Accessibility.getFullAXTree');const interactive=tree.nodes.filter(node=>!node.ignored&&['button','textbox','combobox','checkbox','link','DisclosureTriangle','dialog'].includes(node.role?.value));
    const unnamed=interactive.filter(node=>!node.name?.value?.trim()).map(node=>({role:node.role?.value,id:node.backendDOMNodeId}));
    assert.deepEqual(unnamed,[],`${state}: accessible tree has unnamed controls`);ax={interactive:interactive.length,unnamed:0};
  }finally{await session.detach();}
  evidence.audits.push({state,...dom,ax,status:'PASS'});
}

export async function focusVisible(page,evidence,state){
  const result=await page.evaluate(()=>{
    let el=document.activeElement;if(el?.matches('input[type=file]'))el=el.closest('.file-drop');
    if(!el)return null;const style=getComputedStyle(el),rect=el.getBoundingClientRect();
    return {tag:el.tagName,name:el.getAttribute('aria-label')||el.textContent?.trim().slice(0,90),outline:style.outlineStyle,width:parseFloat(style.outlineWidth),color:style.outlineColor,visible:rect.width>0&&rect.height>0&&rect.top<innerHeight&&rect.bottom>0&&rect.left<innerWidth&&rect.right>0};
  });
  assert.ok(result?.visible,`${state}: focused control must be in view`);
  assert.ok(result.width>=2&&!['none','hidden'].includes(result.outline)&&!['transparent','rgba(0, 0, 0, 0)'].includes(result.color),`${state}: no visible computed focus outline: ${JSON.stringify(result)}`);
  evidence.focusIndicators.push({state,...result,status:'PASS'});
}

export async function dialogFocus(page,evidence,name){
  const dialog=page.getByRole('dialog',{name,exact:true});await dialog.waitFor();
  // Opening and action restoration settle after React's commit, on the next frame.
  for(let i=0;i<50&&!await dialog.evaluate(el=>el.contains(document.activeElement));i++)await page.waitForTimeout(20);
  assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true,`${name}: focus entry`);
  const count=await dialog.evaluate(el=>Array.from(el.querySelectorAll('button,input,select,textarea,summary,a[href],[tabindex]')).filter(el=>el.tabIndex>=0&&!el.matches(':disabled')&&el.checkVisibility()&&el.getClientRects().length>0).length);
  for(const key of ['Tab','Shift+Tab'])for(let i=0;i<count+2;i++){
    await page.keyboard.press(key);assert.equal(await dialog.evaluate(el=>el.contains(document.activeElement)),true,`${name}: ${key} escaped into background/chrome`);
  }
  evidence.dialogs.push({name,entry:'PASS',forwardContainment:'PASS',reverseContainment:'PASS',backgroundExcluded:'PASS',tabStops:count});
  return dialog;
}

export function keyboardDriver(page,evidence){
  const button=name=>page.getByRole('button',{name,exact:true});
  async function reach(target){
    await target.waitFor({state:'visible'});
    assert.equal(await target.count(),1,'Keyboard target must be unique');
    for(let n=0;n<260;n++){
      if(await target.evaluate(el=>el===document.activeElement))return;
      await page.keyboard.press('Tab');evidence.keyActions++;
    }
    throw Error('Not reachable by Tab: '+await target.evaluate(el=>el.outerHTML.slice(0,300)));
  }
  async function activate(target,key='Enter'){await reach(target);await page.keyboard.press(key);evidence.keyActions++;}
  async function type(target,value){await reach(target);await page.keyboard.press('Control+a');await page.keyboard.insertText(value);evidence.keyActions+=2;}
  async function choose(target,value){
    await reach(target);const options=await target.locator('option').evaluateAll(nodes=>nodes.map(node=>({value:node.value,disabled:node.disabled})));const index=options.findIndex(option=>option.value===value);assert.ok(index>=0,'Missing option '+value);assert.equal(options[index].disabled,false);
    // Native popup selection commits once, on Enter, even for autosaving fields.
    await page.keyboard.press('Alt+ArrowDown');await page.keyboard.press('Home');
    for(let i=0;i<index;i++)await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');evidence.keyActions+=index+3;
    for(let i=0;i<125&&await target.inputValue()!==value;i++)await page.waitForTimeout(40);
    assert.equal(await target.inputValue(),value,'Keyboard selection did not settle: '+await target.getAttribute('aria-label'));
  }
  async function returned(name,opener,method='Apply'){
    for(let i=0;i<50&&!await opener.evaluate(el=>el===document.activeElement);i++)await page.waitForTimeout(20);
    assert.equal(await opener.evaluate(el=>el===document.activeElement),true,`${name}: focus return`);
    evidence.dialogReturns.push({name,method,status:'PASS'});
  }
  async function close(name,opener,escape=false){
    if(escape===true){await page.keyboard.press('Escape');evidence.keyActions++;}else await activate(page.getByRole('dialog',{name,exact:true}).getByRole('button',{name:escape==='Cancel'?'Cancel':'Close dialog',exact:true}));
    await page.getByRole('dialog',{name,exact:true}).waitFor({state:'hidden'});
    await page.waitForFunction(()=>document.activeElement!==document.body);
    // Restoration runs on the next rendered frame, after the closing React commit.
    await page.waitForFunction(()=>!document.querySelector('dialog[open]'));
    await returned(name,opener,escape===true?'Escape':escape==='Cancel'?'Cancel':'Close');
  }
  return {button,reach,activate,type,choose,close,returned};
}
