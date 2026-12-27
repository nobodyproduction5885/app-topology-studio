import React from 'react';
import {PortfolioLensProjection} from '../core/types.js';
import {canonical} from '../core/json.js';

/** Presentation only: all facts and review states come from the shared projection. */
export function PortfolioReview({projection:p,onSelect}:{projection:PortfolioLensProjection;onSelect:(ids:string[])=>void}){
 const label=(id:string)=>p.items.find(i=>i.id===id)?.label??p.references.find(r=>r.id===id)?.label??id;
 return <section className="portfolio-review" aria-label="Portfolio lens review">
  <div className="portfolio-review-heading"><h2>{p.label}</h2><span>{p.items.filter(i=>i.kind==='resource').length} resources · {p.ends.length} named ends · {p.relations.length} explicit relations</span></div>
  <p className="muted-text">No modeled consumer does not mean no real consumer exists. Outside this excerpt does not mean outside the organization.</p>
  {!p.items.length?<p>No modeled resources match this preset.</p>:null}
  <table aria-label="Repository ends"><thead><tr><th>Resource / named end</th><th>Review state</th><th>Declared contract</th></tr></thead><tbody>{p.ends.map(end=><tr key={end.portId} data-end-state={end.state} data-item-id={end.itemId}><td><button className="text-button" onClick={()=>onSelect([end.itemId])}>{label(end.itemId)}</button><div>{end.label} · {end.direction}</div></td><td><span className="end-state">{end.state}</span><small>{end.detail}</small></td><td>{end.contractRef??'Unknown'}</td></tr>)}</tbody></table>
  {p.relations.length?<details><summary>Explicit relations ({p.relations.length})</summary><ul>{p.relations.map(r=><li key={r.id}>{label(r.from.itemId)} → {label(r.to.itemId)}: {r.label||r.kind}</li>)}</ul></details>:null}
  <details><summary>Coverage and source evidence</summary>{p.coverage.map(c=><div className="portfolio-evidence" key={c.sourceKey}><strong>{c.sourceKey} · {c.coverage}</strong><p>{c.detail}</p>{c.snapshotId?<p>Snapshot: {c.snapshotId} · {c.observedAt}</p>:null}{c.snapshotSHA256?<p className="hash-line">Snapshot bytes SHA-256: {c.snapshotSHA256}</p>:null}</div>)}{p.provenance.map(v=><div className="portfolio-evidence" key={v.itemId}><strong>{label(v.itemId)}{v.notRefreshed?' · not-refreshed':''}</strong><p>{v.stableId??v.itemId}</p><p>Observed revision: {v.observedRevision??'Unknown'} · {v.observedAt??'Time not recorded'}</p><p className="hash-line">Source record: {v.sourceRecordId??'Not recorded'}</p><p className="hash-line">Record SHA-256: {v.recordSHA256??'Not recorded'}</p><p className="hash-line">Snapshot SHA-256: {v.snapshotSHA256??'Not recorded'}</p></div>)}<ul>{p.limitations.map((l,i)=><li key={i}>{l}</li>)}</ul></details>
  {p.conflicts.length?<details><summary>Source/local conflicts ({p.conflicts.length})</summary>{p.conflicts.map((c,i)=><div className="portfolio-evidence" key={i}><strong>{c.id} · {c.field}</strong><p>Local: <code>{canonical(c.local)}</code></p><p>Incoming source: <code>{canonical(c.incoming)}</code></p></div>)}</details>:null}
  {p.references.length?<details><summary>Outside-scope references ({p.references.length})</summary><ul>{p.references.map(r=><li key={r.id}>{r.label} · {r.id} · {r.reason}</li>)}</ul></details>:null}
  {p.findings.length?<details><summary>Existing review findings ({p.findings.length})</summary><ul>{p.findings.map(f=><li key={f.id}>{f.title}: {f.detail}</li>)}</ul></details>:null}
 </section>;
}
