#!/usr/bin/env node
import { Workspace, TopologyError, VERSION, Operation, MODEL_COLLECTIONS, PortfolioLensId } from '../core/types.js';
import { parseJSON, canonical, hashRecord, identity, semanticDigest, clone, sha256 } from '../core/json.js';
import { assertWorkspace, newWorkspace, jobCard, validateWorkspace } from '../core/model.js';
import { analyze, tracePaths, flowCoverage } from '../core/analysis.js';
import { effectiveScenario, draftProposal, draftScenarioAdoption, draftTemplateAdoption, operationIds, reviewChanges, applyPlan } from '../core/changes.js';
import {compareTemplate} from '../core/template-reconciliation.js';
import { compareScenario, createProviderScenario } from '../core/scenarios.js';
import { applyOperations, putOperation } from '../core/changes.js';
import { layoutWorkspace } from '../core/layout.js';
import { exportContext, exportScenarioContext, exportTemplateContext, contextMarkdown } from '../core/context.js';
import { PORTFOLIO_LENSES, projectPortfolioLens } from '../core/portfolio-lenses.js';
import { projectOverlapReview } from '../core/overlap.js';
import { prepareImport, Adapter, Mapping } from '../core/import.js';
import { diffWorkspaces } from '../core/diff.js';
import { captureTemplate, instantiateTemplate } from '../core/templates.js';
import { SCHEMAS } from '../core/schema.js';
import { readJSON, readText, writeNew } from './io.js';
import example from '../../fixtures/asset-process.json';
const HELP={name:'Topology Studio',version:VERSION,scope:'Local modeling only. No depicted job is executed.',commands:['info','doctor','schema --name workspace|changes|context|core','workspace init --name NAME --out NEW.json [--example asset]','import --input FILE --adapter auto|native|hierarchy|nested|flat|graph|csv|standards|portfolio (--out NEW.json | --preview) [--namespace KEY --base FILE --mode append|update --mapping FILE --schema FILE]','validate --input FILE','inspect --input FILE [--select ID[,ID]] [--lens LENS --scenario ID]','inspect --input FILE --overlap --select ID,ID [--scenario ID]','analyze --input FILE [--scenario ID --fail-on warning]','trace --input FILE --select ID [--scenario ID]','layout --input FILE --out NEW.json [--mode process|connections]','export --input FILE --out NEW.json','export-context --input FILE [--select ID,ID --mode whole|selection|impact --question TEXT --format json|markdown --scenario ID --out NEW.json] [--lens LENS]','export-context --input FILE --overlap --select ID,ID [--question TEXT --format json|markdown --scenario ID --out NEW.json]','diff --before FILE --after FILE [--layout]','changes draft --input FILE --operations FILE --rationale TEXT --out NEW.json','changes review --input FILE --proposal FILE --out NEW.plan.json','changes apply --input FILE --plan FILE --expected-plan-sha256 HASH --out NEW.json','template capture --input FILE --select ID --name NAME --out NEW.json','template instantiate --input FILE --template FILE --out NEW.json [--instance-id ID]'],portfolioLenses:PORTFOLIO_LENSES,exitCodes:{success:0,internal:1,invalid:2,semanticGate:3,staleConflict:4,prerequisiteIO:5},input:'UTF-8 files up to 4 MiB; --input - reads stdin. New explicit output paths only.'};
const OPTIONS:Record<string,string[]>={info:[],doctor:[],schema:['name'],'workspace init':['name','out','example','id'],import:['input','out','adapter','namespace','name','base','mode','mapping','schema','preview'],validate:['input'],inspect:['input','select','lens','scenario','overlap'],analyze:['input','scenario','fail-on'],trace:['input','select','scenario'],layout:['input','out','mode'],export:['input','out','format'],'export-context':['input','out','select','mode','question','format','scenario','lens','overlap'],diff:['before','after','layout'],'changes draft':['input','operations','rationale','out','id'],'changes review':['input','proposal','out'],'changes apply':['input','plan','expected-plan-sha256','out'],'template capture':['input','select','name','out'],'template instantiate':['input','template','out','instance-id']};
async function main():Promise<void>{
  OPTIONS['template compare']=['input','instance-id','template','out'];OPTIONS['template adopt']=['input','instance-id','template','select','rationale','id','out'];
  OPTIONS['template context']=['input','instance-id','template','select','out'];HELP.commands.push('template context --input FILE --instance-id ID --template FILE [--select COLLECTION/TEMPLATE_RECORD_ID --out NEW.json]');
  HELP.commands.push('template compare --input FILE --instance-id ID --template FILE [--out NEW.json]','template adopt --input FILE --instance-id ID --template FILE --select COLLECTION/TEMPLATE_RECORD_ID[,COLLECTION/TEMPLATE_RECORD_ID] --out NEW.changes.json [--rationale TEXT --id ID]');
  OPTIONS['scenario compare']=['input','scenario','out'];OPTIONS['scenario adopt']=['input','scenario','select','rationale','id','out'];OPTIONS['scenario context']=['input','scenario','select','out'];
  OPTIONS['scenario create']=['input','name','kind','assumption','work','provider','role','id','out'];
  HELP.commands.push('scenario create --input FILE --name NAME --kind target|what-if --assumption TEXT --work ID --provider ID --role current|preferred --out NEW.json [--id ID]');
  HELP.commands.push('scenario compare --input FILE --scenario ID [--out NEW.json]','scenario adopt --input FILE --scenario ID --select COLLECTION/ID[,COLLECTION/ID] --out NEW.changes.json [--rationale TEXT --id ID]','scenario context --input FILE --scenario ID [--select COLLECTION/ID[,COLLECTION/ID] --out NEW.json]');
  let args=process.argv.slice(2);if(args.length===0||args.includes('--help')||args[0]==='help'){process.stdout.write(canonical({protocolVersion:1,ok:true,command:'help',result:HELP}));return;}
  let cmd=args.shift()!;if(['workspace','changes','template','scenario'].includes(cmd))cmd+=' '+(args.shift()??'');const allowed=OPTIONS[cmd];if(!allowed)throw new TopologyError('COMMAND','Unknown command. Use --help.');
  const opts:Record<string,string>={};for(let i=0;i<args.length;i++){const key=args[i];if(!key.startsWith('--'))throw new TopologyError('ARGUMENT','Unexpected positional argument.');const name=key.slice(2);if(Object.prototype.hasOwnProperty.call(opts,name))throw new TopologyError('ARGUMENT','Duplicate option.');if(![...allowed,'json'].includes(name))throw new TopologyError('ARGUMENT',`Unsupported option --${name}.`);if(name==='json'||name==='layout'||name==='preview'||name==='overlap'){opts[name]='true';continue;}if(!args[i+1]||args[i+1].startsWith('--'))throw new TopologyError('ARGUMENT',`Missing value for --${name}.`);opts[name]=args[++i];}
  const need=(key:string)=>{if(!opts[key])throw new TopologyError('ARGUMENT',`--${key} is required.`);return opts[key];};
  if(Number(process.versions.node.split('.')[0])!==24)throw new TopologyError('NODE_VERSION','This artifact requires Node 24.x. No tool will be installed.',5);
  let result:unknown;let textOut:string|undefined;let warnings:string[]=[];let gate=false;
  const input=async()=>assertWorkspace(await readJSON(need('input')));
  switch(cmd){
    case'template compare':result=await compareTemplate(await input(),need('instance-id'),await readJSON(need('template')));break;
    case'template context':result=await exportTemplateContext(await input(),need('instance-id'),await readJSON(need('template')),opts.select?.split(','));break;
    case'template adopt':{const p=await draftTemplateAdoption(await input(),need('instance-id'),await readJSON(need('template')),need('select').split(','),opts.rationale,opts.id);need('out');result=p;textOut=canonical(p);break;}
    case'scenario create':{const w=await input();const s=await createProviderScenario(w,{label:need('name'),kind:need('kind') as 'target'|'what-if',assumption:need('assumption'),workItemId:need('work'),providerId:need('provider'),role:need('role') as 'current'|'preferred',id:opts.id});if(w.scenarios.some(prior=>prior.id===s.id))throw new TopologyError('TARGET_EXISTS','Scenario ID already exists.',4);const next=await applyOperations(w,[await putOperation(w,'scenarios',s)]);need('out');textOut=canonical(next);result={identity:await identity(next),scenario:s};break;}
    case'scenario compare':{const comparison=await compareScenario(await input(),need('scenario'));if(comparison.status==='stale'){const message='Scenario replay failed; adoption is disabled. Original operations and diagnostics are retained.';process.stdout.write(canonical({protocolVersion:1,ok:false,command:cmd,result:comparison,error:{code:'SCENARIO_STALE',message,issues:comparison.diagnostics.flatMap(d=>d.issues)}}));process.stderr.write(`SCENARIO_STALE: ${message}\n`);process.exitCode=4;return;}result=comparison;break;}
    case'scenario adopt':{const p=await draftScenarioAdoption(await input(),need('scenario'),need('select').split(','),opts.rationale,opts.id);need('out');result=p;textOut=canonical(p);break;}
    case'scenario context':result=await exportScenarioContext(await input(),need('scenario'),opts.select?.split(','));break;
    case'info':result={...HELP,reactRuntime:'18.2.0',construction:'verified nwbuild custom-source; offline edition',capabilities:{commands:Object.keys(OPTIONS),network:false,jobExecution:false},runtime:process.versions.node};break;
    case'doctor':result={node:process.versions.node,platform:process.platform,arch:process.arch,crypto:!!globalThis.crypto?.subtle,networkRequired:false,headlessRequiresBrowser:false};break;
    case'schema':{const name=opts.name??'workspace';if(!['workspace','changes','context','core'].includes(name))throw new TopologyError('SCHEMA_NAME','Unknown schema.');result=SCHEMAS[name+'.schema.json'];break;}
    case'workspace init':{let w=opts.example==='asset'?clone(example) as Workspace:newWorkspace(need('name'),opts.id);if(opts.example&&opts.example!=='asset')throw new TopologyError('EXAMPLE','Unknown example.');if(opts.name)w.workspace.name=opts.name;await assertWorkspace(w);result=w;textOut=canonical(w);break;}
    case'import':{
      const adapter=(opts.adapter??'auto') as Adapter;
      if(!['auto','native','hierarchy','nested','flat','graph','csv','standards','portfolio'].includes(adapter))throw new TopologyError('ADAPTER','Unknown adapter.');
      if(opts.mode&&!['new','append','update'].includes(opts.mode))throw new TopologyError('IMPORT_MODE','Unknown import mode.');
      if(opts.mode&&opts.mode!=='new'&&!opts.base)throw new TopologyError('IMPORT_BASE','Refresh or append requires --base.');
      if(opts.preview&&opts.out)throw new TopologyError('ARGUMENT','--preview does not accept --out.');
      const r=await prepareImport(await readText(need('input')),{adapter,namespace:opts.namespace,name:opts.name,base:opts.base?await assertWorkspace(await readJSON(opts.base)):undefined,mode:opts.mode as 'new'|'append'|'update'|undefined,mapping:opts.mapping?await readJSON(opts.mapping) as Mapping:undefined,schema:opts.schema?await readJSON(opts.schema):undefined});
      warnings=r.warnings;
      result={adapter:r.adapter,sourceKey:r.namespace,inputSHA256:r.inputSHA256,identity:await identity(r.workspace),changes:r.changes.length,warnings:r.warnings,conflicts:r.conflicts,...(r.portfolio?{portfolio:r.portfolio}:{})};
      if(r.conflicts.length){
        const message='Conflicting local/source changes require UI review; no file was written.';
        process.stdout.write(canonical({protocolVersion:1,ok:false,command:cmd,result,warnings,error:{code:'IMPORT_CONFLICT',message,issues:r.conflicts.map(c=>({code:'IMPORT_CONFLICT',path:`${c.collection}/${c.id}/${c.field}`,message:'Local and incoming values differ.'}))}}));
        process.stderr.write(`IMPORT_CONFLICT: ${message}\n`);process.exitCode=4;return;
      }
      if(!opts.preview)textOut=canonical(r.workspace);break;
    }
    case'validate':{const w=await input();result={valid:true,identity:await identity(w),items:w.model.items.length};break;}
    case'inspect':{
      const w=await input();
      if(opts.overlap){if(opts.lens)throw new TopologyError('OVERLAP_SCOPE','Overlap review cannot be combined with a portfolio lens.');const scenario=opts.scenario??'current';result={identity:await identity(w),scenario,review:projectOverlapReview(await effectiveScenario(w,scenario),{selectedIds:opts.select?.split(',')??[]})};}
      else if(opts.lens){const scenario=opts.scenario??'current';result={identity:await identity(w),scenario,projection:projectPortfolioLens(await effectiveScenario(w,scenario),{lens:opts.lens as PortfolioLensId,selectedIds:opts.select?.split(',')})};}
      else{if(opts.scenario)throw new TopologyError('LENS_SCENARIO','inspect --scenario requires --lens or --overlap.');if(opts.select){const i=w.model.items.find(i=>i.id===opts.select);if(!i)throw new TopologyError('NOT_FOUND','Selected item not found.');result={identity:await identity(w),item:i,card:jobCard(w,i.id),ports:w.model.ports.filter(p=>p.itemId===i.id),requirements:w.model.requirements.filter(r=>r.workItemId===i.id),assignments:w.model.assignments.filter(a=>a.workItemId===i.id),questions:w.model.questions.filter(q=>q.workItemId===i.id)};}else result={identity:await identity(w),items:w.model.items,scenarios:w.scenarios,views:w.views};}break;
    }
    case'analyze':{const r=await analyze(await input(),opts.scenario??'current');result=r;if(opts['fail-on']){if(opts['fail-on']!=='warning')throw new TopologyError('FINDINGS_GATE','Only --fail-on warning is supported.');gate=r.findings.some(f=>f.severity==='warning');}break;}
    case'trace':{const w=await effectiveScenario(await input(),opts.scenario??'current');result={paths:tracePaths(w,need('select')),coverage:flowCoverage(w)};break;}
    case'layout':{const mode=opts.mode??'process';if(mode!=='process'&&mode!=='connections')throw new TopologyError('VIEW_MODE','Expected process or connections.');const w=layoutWorkspace(await input(),mode);result=await identity(w);textOut=canonical(w);break;}
    case'export':{if(opts.format&&opts.format!=='native')throw new TopologyError('EXPORT_FORMAT','Only full-fidelity native workspace export is supported.');const w=await input();textOut=canonical(w);result=await identity(w);break;}
    case'export-context':{const mode=opts.mode as 'whole'|'selection'|'impact'|undefined;if(mode&&!['whole','selection','impact'].includes(mode))throw new TopologyError('CONTEXT_MODE','Invalid context scope.');const c=await exportContext(await input(),{selectedIds:opts.select?.split(','),mode,question:opts.question,scenario:opts.scenario,lens:opts.lens as PortfolioLensId|undefined,overlap:!!opts.overlap});if(opts.format&&opts.format!=='json'&&opts.format!=='markdown')throw new TopologyError('CONTEXT_FORMAT','Expected json or markdown.');result=c;textOut=opts.format==='markdown'?contextMarkdown(c):canonical(c);break;}
    case'diff':result=diffWorkspaces(await assertWorkspace(await readJSON(need('before'))),await assertWorkspace(await readJSON(need('after'))),!!opts.layout);break;
    case'changes draft':{const w=await input(),ops=await readJSON(need('operations'));if(!Array.isArray(ops))throw new TopologyError('OPERATIONS','Expected an array of operations.');const p=await draftProposal(w,ops as Operation[],(ops as Operation[]).flatMap(operationIds),need('rationale'),opts.id);await reviewChanges(w,p);result=p;textOut=canonical(p);break;}
    case'changes review':{const p=await reviewChanges(await input(),await readJSON(need('proposal')));result={planSHA256:p.planSHA256,changes:p.changes,base:p.base};textOut=canonical(p);break;}
    case'changes apply':{const w=await applyPlan(await input(),await readJSON(need('plan')),need('expected-plan-sha256'));result=await identity(w);textOut=canonical(w);break;}
    case'template capture':{const t=await captureTemplate(await input(),need('select').split(','),need('name'));result=t;textOut=canonical(t);break;}
    case'template instantiate':{const w=await instantiateTemplate(await input(),await readJSON(need('template')),opts['instance-id']);result=await identity(w);textOut=canonical(w);break;}
  }
  const mutates=['workspace init','import','layout','export','changes draft','changes review','changes apply','template capture','template instantiate'].includes(cmd);
  if(mutates&&!opts.out&&!(cmd==='import'&&opts.preview))need('out');if(opts.out){await writeNew(opts.out,textOut??canonical(result));result={result,output:{path:opts.out,sha256:await sha256(textOut??canonical(result))}};}
  if(cmd==='export-context'&&opts.format==='markdown'&&!opts.out){process.stdout.write(textOut!);return;}
  process.stdout.write(canonical({protocolVersion:1,ok:!gate,command:cmd,result,warnings,...(gate?{error:{code:'FINDINGS_GATE',message:'Warnings met the requested failure threshold.'}}:{})}));if(gate)process.exitCode=3;
}
main().catch(e=>{const err=e instanceof TopologyError?e:new TopologyError((e as NodeJS.ErrnoException).code??'INTERNAL',e instanceof Error?e.message:String(e),(e as NodeJS.ErrnoException).code?5:1);process.stdout.write(canonical({protocolVersion:1,ok:false,error:{code:err.code,message:err.message,issues:err.issues}}));process.stderr.write(`${err.code}: ${err.message}\n`);process.exitCode=err.exitCode;});
