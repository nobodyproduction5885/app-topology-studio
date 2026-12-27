import action from '../../contracts/org-standards/action.schema.json';
import binding from '../../contracts/org-standards/binding.schema.json';
import command from '../../contracts/org-standards/command.schema.json';
import component from '../../contracts/org-standards/component.schema.json';
import conflict from '../../contracts/org-standards/conflict.schema.json';
import decision from '../../contracts/org-standards/decision.schema.json';
import prefix from '../../contracts/org-standards/prefix.schema.json';
import relation from '../../contracts/org-standards/relation.schema.json';
import source from '../../contracts/org-standards/source.schema.json';
import standard from '../../contracts/org-standards/standard.schema.json';
import term from '../../contracts/org-standards/term.schema.json';
import context from '../../contracts/org-standards/context.schema.json';
import { TopologyError } from './types.js';
import { validateSchema } from './schema.js';
import { plain, clone, hashRecord } from './json.js';
export const ORG_SCHEMAS:Record<string,unknown>={action,binding,command,component,conflict,decision,prefix,relation,source,standard,term};
export interface OrgContext {schema_version:1;format:'nobodyworld-standards-context-v1';snapshot_sha256:string;scope:string;records:Record<string,unknown>[];findings:{code:string;message:string;records:string[];severity:'warning'|'error'}[];effective_standard_ids:string[];include_proposals:boolean;requested_kinds:string[];read_only:true;audience:'private-owner-review';authority:string}
export async function validateOrgContext(value:unknown):Promise<OrgContext>{
  const wrapper=validateSchema(context,value,{trusted:true});if(wrapper.length)throw new TopologyError('ORG_CONTEXT',wrapper[0].message,2,wrapper);
  const d=value as OrgContext,ids=new Set<string>();
  for(const r of d.records){const k=r.kind;if(typeof k!=='string'||!ORG_SCHEMAS[k])throw new TopologyError('ORG_KIND',`Unknown registry record kind ${String(k)}.`);
    const errors=validateSchema(ORG_SCHEMAS[k],r,{trusted:true});if(errors.length)throw new TopologyError('ORG_RECORD',`Invalid ${String(r.id)}: ${errors[0].message}`,2,errors);
    if(ids.has(r.id as string))throw new TopologyError('DUPLICATE_ID','Duplicate registry record ID.');ids.add(r.id as string);
    if(['accepted','deprecated','superseded'].includes(r.status as string)){
      if(!plain(r.acceptance)||r.acceptance.actor!==r.owner)throw new TopologyError('ORG_ACCEPTANCE','A retirement/accepted status needs an exact owner-attributed payload receipt.');
      const payload=clone(r);delete payload.acceptance;if(await hashRecord(payload)!==r.acceptance.payload_sha256)throw new TopologyError('ORG_ACCEPTANCE','Registry acceptance payload digest does not match.');
    }else if(r.acceptance!==undefined)throw new TopologyError('ORG_ACCEPTANCE','Observed/proposed records cannot carry accepted authority.');
  }
  for(const r of d.records){const refs=[...(r.refs as string[]),...(r.sources as string[])];for(const f of ['owner_component','action_ref','from_ref','to_ref'])if(typeof r[f]==='string')refs.push(r[f] as string);
    for(const id of refs)if(!ids.has(id))throw new TopologyError('ORG_REFERENCE',`Record ${r.id} has unresolved required reference ${id}.`);}
  const accepted=d.records.filter(r=>r.kind==='standard'&&r.status==='accepted').map(r=>r.id as string).sort();
  if(new Set(d.effective_standard_ids).size!==d.effective_standard_ids.length||JSON.stringify([...d.effective_standard_ids].sort())!==JSON.stringify(accepted))throw new TopologyError('ORG_EFFECTIVE','effective_standard_ids disagrees with included accepted standard records.');
  // Findings can legitimately mention the other end of an out-of-scope conflict. Preserve them, do not fabricate missing records.
  return d;
}
