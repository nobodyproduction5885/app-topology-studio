import React,{useState} from 'react';
import {Workspace,Operation,Relation,Port,WORK_KINDS} from '../core/types.js';
import {freshId,clone} from '../core/json.js';
import {putOperation} from '../core/changes.js';
import {Modal,ErrorLine,useAttempt} from './Dialogs.js';
import {Button} from './icons.js';

function defaultRelation(workspace:Workspace):Relation{
  const from=workspace.model.items[0],to=workspace.model.items[1];
  const kind:Relation['kind']=from&&to&&WORK_KINDS.has(from.kind)&&WORK_KINDS.has(to.kind)?'sequence':from?.kind==='resource'&&to&&WORK_KINDS.has(to.kind)?'provides':'transfers';
  return{id:freshId('relation'),kind,label:'',from:{itemId:from?.id??''},to:{itemId:to?.id??''},sourceRefs:['source:manual']};
}
/** Form surfaces use the same records and operation validators as every other editor. */
export function RelationDialog({workspace,record,onClose,onOperations}:{workspace:Workspace;record?:Relation;onClose:()=>void;onOperations:(ops:Operation[])=>Promise<void>}){
  const [value,setValue]=useState<Relation>(()=>record?clone(record):defaultRelation(workspace));
  const {error,busy,attempt}=useAttempt();
  const questionId=value.condition&&'questionId'in value.condition?value.condition.questionId:undefined,question=workspace.model.questions.find(q=>q.id===questionId);
  const fromItem=workspace.model.items.find(i=>i.id===value.from.itemId),toItem=workspace.model.items.find(i=>i.id===value.to.itemId);
  const architectureClaim=fromItem?.kind==='resource'&&toItem?.kind==='resource',unbound=architectureClaim&&(!value.from.portId||!value.to.portId);
  const compatiblePorts=(end:'from'|'to')=>workspace.model.ports.filter(port=>port.itemId===value[end].itemId&&port.direction!==(end==='from'?'in':'out'));
  return <Modal title={record?'Edit relationship':'Connect two items'} onClose={onClose} busy={busy}>
    <div className="modal-content">
      <p className="notice">{architectureClaim?'Resource-to-resource connections are architecture claims. Bind exact named endpoints when evidence supports them; an unbound relation remains explicitly repository-level.':'Choose the relationship that describes the recorded model fact. Process sequence is for work flow, not a generic repository dependency.'}</p>
      <label>Relationship<select value={value.kind} onChange={(e:Event)=>setValue({...value,kind:(e.target as HTMLSelectElement).value as Relation['kind']})}>{['sequence','rework','depends-on','transfers','provides','consumes','implements','contains'].map(kind=><option key={kind}>{kind}</option>)}</select></label>
      <label>Label<input value={value.label??''} placeholder={architectureClaim?'Describe the evidence-backed handoff or dependency':'Optional relationship label'} onChange={(e:Event)=>setValue({...value,label:(e.target as HTMLInputElement).value})}/></label>
      {(['from','to'] as const).map(end=><fieldset key={end}><legend>{end==='from'?'Source':'Target'}</legend>
        <label>{end==='from'?'From':'To'}<select aria-label={end==='from'?'From':'To'} value={value[end].itemId} onChange={(e:Event)=>{const itemId=(e.target as HTMLSelectElement).value;setValue({...value,[end]:{itemId}});}}>{workspace.model.items.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
        <label>{end==='from'?'Source endpoint':'Target endpoint'}<select aria-label={end==='from'?'Source port':'Target port'} value={value[end].portId??''} onChange={(e:Event)=>{const portId=(e.target as HTMLSelectElement).value;setValue({...value,[end]:{itemId:value[end].itemId,...(portId?{portId}:{})}});}}><option value="">Repository/item-level — no exact named endpoint</option>{compatiblePorts(end).map(port=><option key={port.id} value={port.id}>{port.label} · {port.kind} · {port.contractRef??'Contract not specified'}</option>)}</select></label>
      </fieldset>)}
      {unbound?<p className="notice">This will remain an unbound repository-level assertion. It will not prove that any named input/output is connected.</p>:null}
      <label>Route condition<select aria-label="Route condition" value={value.condition?('questionId'in value.condition?value.condition.questionId:'__compound'):''} onChange={(e:Event)=>{const id=(e.target as HTMLSelectElement).value;if(id==='__compound')return;const next=clone(value),q=workspace.model.questions.find(q=>q.id===id);if(q)next.condition={questionId:q.id,equals:q.valueType==='boolean'?true:q.options?.[0]??null};else delete next.condition;setValue(next);}}><option value="">Always / no condition</option>{value.condition&&!('questionId'in value.condition)?<option value="__compound">Keep recorded compound condition</option>:null}{workspace.model.questions.map(q=><option key={q.id} value={q.id}>{q.prompt}</option>)}</select></label>
      {question&&value.condition&&'questionId'in value.condition?<label>Match answer<select aria-label="Match answer" value={JSON.stringify(value.condition.equals)} onChange={(e:Event)=>setValue({...value,condition:{questionId:question.id,equals:JSON.parse((e.target as HTMLSelectElement).value)}})}><option value="null">Explicit unknown</option>{(question.valueType==='boolean'?[true,false]:question.options??[]).map(answer=><option key={String(answer)} value={JSON.stringify(answer)}>{String(answer)}</option>)}</select></label>:null}
      {value.condition&&!('questionId'in value.condition)?<p className="notice">Recorded condition: {JSON.stringify(value.condition)}. Retained unless you explicitly choose a replacement.</p>:null}
      <ErrorLine message={error}/>
    </div><footer><Button disabled={busy} onClick={onClose}>Cancel</Button><Button kind="primary" disabled={busy||!value.from.itemId||!value.to.itemId||value.from.itemId===value.to.itemId||architectureClaim&&unbound&&!value.label?.trim()} onClick={()=>void attempt(async()=>{const relation=clone(value);if(!relation.label?.trim())delete relation.label;await onOperations(record?[await putOperation(workspace,'relations',relation)]:[{type:'relation.add',relation}]);onClose();})}>{record?'Validate & save':'Add reviewed relation'}</Button></footer>
  </Modal>;
}

export function PortDialog({workspace,record,onClose,onOperations}:{workspace:Workspace;record:Port;onClose:()=>void;onOperations:(ops:Operation[])=>Promise<void>}){
  const [value,setValue]=useState(()=>clone(record));const {error,busy,attempt}=useAttempt();
  return <Modal title="Edit ports record" onClose={onClose} busy={busy}><div className="modal-content">
    <p>Named end on {workspace.model.items.find(item=>item.id===value.itemId)?.label}. Its stable identity is preserved.</p>
    <label>Port name<input value={value.label} onChange={(e:Event)=>setValue({...value,label:(e.target as HTMLInputElement).value})}/></label>
    <label>Direction<select aria-label="Direction" value={value.direction} onChange={(e:Event)=>setValue({...value,direction:(e.target as HTMLSelectElement).value as Port['direction']})}>{['in','out','bidirectional'].map(direction=><option key={direction}>{direction}</option>)}</select></label>
    <label>Port kind<select aria-label="Port kind" value={value.kind} onChange={(e:Event)=>setValue({...value,kind:(e.target as HTMLSelectElement).value as Port['kind']})}>{['file','data','artifact','cli','api','event','library','human','publication','unknown'].map(kind=><option key={kind}>{kind}</option>)}</select></label>
    <label>Contract reference<input value={value.contractRef??''} onChange={(e:Event)=>{const next=clone(value),contract=(e.target as HTMLInputElement).value;if(contract)next.contractRef=contract;else delete next.contractRef;setValue(next);}}/></label>
    <ErrorLine message={error}/>
  </div><footer><Button disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy||!value.label.trim()} kind="primary" onClick={()=>void attempt(async()=>{await onOperations([await putOperation(workspace,'ports',{...value,label:value.label.trim()})]);onClose();})}>Validate & save</Button></footer></Modal>;
}