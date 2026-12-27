/** Focus restoration is used only after an explicit navigation/dialog action. */
export function available(element:HTMLElement|null):element is HTMLElement {
  return !!element?.isConnected && !element.matches(':disabled') &&
    !element.closest('[inert]') && element.checkVisibility() && element.getClientRects().length>0 &&
    getComputedStyle(element).visibility!=='hidden';
}

export function focusInspector(){
  requestAnimationFrame(()=>document.getElementById('inspector-heading')?.focus());
}

export function restoreFocus(opener:HTMLElement|null,onlyIfLost=false){
  const signature=(el:HTMLElement)=>[el.tagName,el.getAttribute('aria-label'),el.getAttribute('title'),el.textContent?.trim()].join('|');
  const key=opener?signature(opener):'';
  requestAnimationFrame(()=>{
    // A replacement dialog owns focus. Never pull focus out of it.
    if(!document.hasFocus()||document.querySelector('dialog[open]'))return;
    if(onlyIfLost&&document.activeElement!==document.body&&available(document.activeElement as HTMLElement|null))return;
    const replacement=Array.from(document.querySelectorAll<HTMLElement>('button,input,select,textarea,summary'))
      .find(el=>available(el)&&signature(el)===key);
    const target=available(opener)?opener:replacement??
      document.querySelector<HTMLElement>('[data-recovery-reload]')??document.getElementById('inspector-heading')??document.getElementById('list-toggle');
    if(available(target))target.focus();
  });
}

export function dialogTabStops(dialog:HTMLDialogElement){
  return Array.from(dialog.querySelectorAll<HTMLElement>('button,input,select,textarea,a[href],summary,[tabindex]'))
    .filter(el=>available(el)&&el.tabIndex>=0);
}

/** A pending user action may disable/remove its own control. Restore only lost
 * focus; analysis, storage notifications and another user navigation never win. */
export function resumeActionFocus(opener:HTMLElement|null){
  requestAnimationFrame(()=>{
    if(!document.hasFocus())return;
    const active=document.activeElement as HTMLElement|null;
    if(active&&active!==document.body&&available(active))return;
    const dialog=document.querySelector<HTMLDialogElement>('dialog[open]');
    if(dialog){
      const target=opener&&dialog.contains(opener)&&available(opener)?opener:dialogTabStops(dialog)[0]??dialog;
      target.focus();
    }else restoreFocus(opener,true);
  });
}
