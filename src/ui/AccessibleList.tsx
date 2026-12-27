import React from 'react';
import {Workspace,WORK_KINDS} from '../core/types.js';
import {jobCard,inheritedBoundary} from '../core/model.js';

export function AccessibleList({workspace,selection,visibleIds,search,onSelect,projection=false}:{workspace:Workspace;selection:string[];visibleIds?:string[];search:string;onSelect:(ids:string[])=>void;projection?:boolean}){
  const items=workspace.model.items.filter(i=>(!visibleIds||visibleIds.includes(i.id))&&i.label.toLowerCase().includes(search.toLowerCase()));
  return <div className="accessible-list" role="region" aria-label="Accessible model list">
    <p className="muted-text">Open a record to focus its inspector. Tab continues into the editors; Connections lists directed relations and named contracts.</p>
    <table><caption>Work and resources · {items.length} records</caption><thead><tr><th scope="col">Record</th><th scope="col">Context</th><th scope="col">Providers and readiness</th><th scope="col">Boundaries</th></tr></thead><tbody>
      {items.map(item=>{const card=jobCard(workspace,item.id),boundary=inheritedBoundary(workspace,item),work=WORK_KINDS.has(item.kind);return <tr key={item.id} className={selection.includes(item.id)?'selected':''}>
        <td><button aria-pressed={selection.includes(item.id)} onClick={()=>onSelect([item.id])}>{item.label}</button><small>{item.kind}{item.resourceType?` / ${item.resourceType}`:''}</small><small>{selection.includes(item.id)?'Selected':'Not selected'}</small></td>
        <td><small>Parent / group: {workspace.model.items.find(i=>i.id===item.parentId)?.label??'None'}</small><span>Outcome / type: {item.outcome??item.resourceType??item.kind}</span></td>
        <td>{work?<><span>{projection?'Projected':'Current'} provider: {card.currentProvider??'Unassigned'}</span><small>Preferred provider: {card.preferredProvider??'Not specified'}</small><small>Unresolved readiness: {card.unresolvedQuestions}</small></>:<span>Provider resource / context</span>}</td>
        <td><span>Ownership: {boundary?.ownership??'unknown'}</span><small>Location: {boundary?.location??'unknown'}</small><small>Audience: {boundary?.audience??'unknown'}</small></td>
      </tr>;})}
    </tbody></table>{!items.length?<p>No matching records. Add work or a resource, or clear the search.</p>:null}
  </div>;
}
