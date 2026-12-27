import { Workspace, Item, ModelRecord, Source, Json, RelationKind, TopologyError, MODEL_COLLECTIONS, Model, PortfolioResource, PortfolioImportSummary } from './types.js';
import { parseJSON, plain, canonical, sha256, clone, equal, jsonValue, freshId, hashRecord, identity } from './json.js';
import { newWorkspace, assertWorkspace, emptyModel } from './model.js';
import { validateOrgContext } from './standards.js';
import { inspectUserSchema, validateSchema } from './schema.js';
import { diffWorkspaces } from './diff.js';
import { validatePortfolioSnapshot, projectPortfolio, PortfolioProjection } from './portfolio.js';
export type Adapter='auto'|'native'|'hierarchy'|'nested'|'flat'|'graph'|'csv'|'standards'|'portfolio';
export interface Mapping {rootPath?:string;idField?:string;labelField?:string;parentField?:string;childrenField?:string;kindField?:string;sourceField?:string;targetField?:string;outcomeField?:string}
export interface ImportOptions {adapter?:Adapter;namespace?:string;name?:string;mapping?:Mapping;base?:Workspace;mode?:'new'|'append'|'update';schema?:unknown}
export interface ImportConflict {collection:string;id:string;field:string;local:unknown;incoming:unknown}
export interface ImportResult {workspace:Workspace;adapter:Adapter;inputSHA256:string;namespace:string;warnings:string[];conflicts:ImportConflict[];changes:ReturnType<typeof diffWorkspaces>;receiptSHA256:string;unstableIds:boolean;portfolio?:PortfolioImportSummary}
function str(v:unknown):string|undefined{return typeof v==='string'?v:typeof v==='number'&&Number.isSafeInteger(v)?String(v):undefined;}
function needString(v:unknown,what:string):string{const s=str(v);if(!s?.trim())throw new TopologyError('IMPORT_FIELD',`Missing or invalid ${what}.`);return s;}
function path(obj:unknown,p:string):unknown{if(p.length>240||!p.split('.').every(x=>/^[A-Za-z0-9_-]+$/.test(x)))throw new TopologyError('MAPPING_PATH','Mappings use bounded dot-separated property names, not expressions.');let x=obj;for(const k of p.split('.')){if(!plain(x))return undefined;x=x[k];}return x;}
export function parseDelimited(text:string):Record<string,string>[] {
  const delimiter=text.split(/\r?\n/,1)[0].includes('\t')?'\t':',';const rows:string[][]=[];let row:string[]=[],cell='',quoted=false,closed=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(quoted){if(c==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;closed=true;}}else cell+=c;}
    else if(c==='"'){if(cell||closed)throw new TopologyError('CSV','Unexpected quote.');quoted=true;}
    else if(c===delimiter){row.push(cell);cell='';closed=false;}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(cell);if(row.some(x=>x.length))rows.push(row);row=[];cell='';closed=false;}
    else{if(closed&&!/\s/.test(c))throw new TopologyError('CSV','Text after a closing quote.');cell+=c;}}
  if(quoted)throw new TopologyError('CSV','Unterminated quoted cell.');if(cell||row.length){row.push(cell);rows.push(row);}
  if(rows.length<1)throw new TopologyError('CSV','Expected a header.');const header=rows.shift()!.map(x=>x.trim());
  if(new Set(header).size!==header.length||header.some(x=>!x||['__proto__','constructor','prototype'].includes(x)))throw new TopologyError('CSV','Duplicate, empty or unsafe column names.');
  if(rows.length>25000)throw new TopologyError('INPUT_LIMIT','Too many tabular records.');
  return rows.map((r,n)=>{if(r.length!==header.length)throw new TopologyError('CSV',`Row ${n+2} has ${r.length} cells; expected ${header.length}.`);return Object.fromEntries(header.map((k,i)=>[k,r[i]]));});
}
function extensionCache(w:Workspace):Record<string,unknown>{const x=w.extensions['nobodyworld.imports'];return plain(x)?x:{};}
export async function prepareImport(text:string,options:ImportOptions={}):Promise<ImportResult>{
  const hash=await sha256(text);let adapter=options.adapter??'auto';
  if(new TextEncoder().encode(text).byteLength>4*1024*1024)throw new TopologyError('INPUT_LIMIT','Import exceeds 4 MiB.');
  const isCsv=adapter==='csv';const raw=isCsv?parseDelimited(text):parseJSON(text);const mapping=options.mapping??{};
  const keys=['rootPath','idField','labelField','parentField','childrenField','kindField','sourceField','targetField','outcomeField'];
  if(Object.keys(mapping).some(k=>!keys.includes(k))||Object.values(mapping).some(v=>typeof v!=='string'))throw new TopologyError('MAPPING','Unsupported field mapping.');
  if(options.schema!==undefined){inspectUserSchema(options.schema);const errors=validateSchema(options.schema,raw);if(errors.length)throw new TopologyError('SOURCE_SCHEMA','Source data does not satisfy the supplied schema.',2,errors);}
  if(plain(raw)&&raw.format==='nobodyworld.topology.context')throw new TopologyError('EXCERPT_NOT_WORKSPACE','Review packets are excerpts, not full replacement workspaces. Import a native workspace instead.');
  if(adapter==='auto')adapter=plain(raw)&&raw.format==='nobodyworld.topology.portfolio-snapshot'?'portfolio':plain(raw)&&raw.format==='nobodyworld.topology'?'native':plain(raw)&&raw.format==='nobodyworld-standards-context-v1'?'standards':plain(raw)&&raw.formatVersion===1&&Array.isArray(raw.nodes)?'hierarchy':plain(raw)&&Array.isArray(raw.nodes)&&Array.isArray(raw.edges)?'graph':Array.isArray(raw)?'flat':'nested';
  if(adapter==='hierarchy'&&(!plain(raw)||raw.formatVersion!==1||!Array.isArray(raw.nodes)))throw new TopologyError('HIERARCHY_VERSION','Native Hierarchy Board import supports formatVersion 1 with nodes. Use flat/nested adapters for other structures.');
  const warnings:string[]=[],conflicts:ImportConflict[]=[];let unstableIds=false;
  const portfolio=adapter==='portfolio'?validatePortfolioSnapshot(raw):undefined;
  if(portfolio&&options.namespace!==undefined&&options.namespace!==portfolio.snapshot.sourceKey)throw new TopologyError('SOURCE_KEY','Portfolio namespace must equal the snapshot sourceKey.');
  if(portfolio&&Object.keys(mapping).length)throw new TopologyError('MAPPING','Portfolio snapshots use their versioned contract and do not accept field mappings.');
  const originalKey=portfolio?.snapshot.sourceKey??options.namespace??(plain(raw)?str(raw.id)??(plain(raw.workspace)?str(raw.workspace.id):undefined):undefined)??(adapter==='standards'?'Nobodyworld-registry':undefined);
  const namespace=originalKey??`import-${hash.slice(0,16)}`;if(namespace.length>160)throw new TopologyError('SOURCE_KEY','Source key is too long.');
  const ns=(await sha256(namespace)).slice(0,16),sourceId=`source:import:${ns}:${hash.slice(0,12)}`;
  let out=newWorkspace(options.name??(plain(raw)?str(raw.name):undefined)??(adapter==='standards'?'Organization reference':'Imported workspace'),`workspace:import:${ns}`);
  out.sources.push({id:sourceId,kind:adapter==='standards'?'registry':'file',title:options.name??`Imported ${adapter}`,scope:'Explicit file snapshot; incomplete coverage unless independently established. No inferred runtime readiness.',byteSHA256:hash});
  const metadata:Record<string,unknown>={};const identityMap:Record<string,string>={};
  const mode=options.mode??'new';
  const previousCache=options.base&&mode!=='new'?extensionCache(options.base)[namespace]:undefined;
  const previous=plain(previousCache)?previousCache:undefined;
  if(portfolio&&previous&&previous.adapter!=='portfolio')throw new TopologyError('SOURCE_KEY','This sourceKey already belongs to a different adapter.');
  let projection:PortfolioProjection|undefined;
  const priorMetadata=portfolio&&plain(previous?.metadata)?previous.metadata as Record<string,PortfolioResource>:{};
  async function mappedId(id:string,prefix='item'):Promise<string>{const key=prefix+':'+id;if(identityMap[key])return identityMap[key];const normalized=/^[A-Za-z0-9:._-]{1,100}$/.test(id)?id:(await sha256(id)).slice(0,32);return identityMap[key]=`${prefix}:import:${ns}:${normalized}`;}
  if(plain(raw)&&typeof raw.format==='string'&&raw.format.startsWith('nobodyworld.topology')&&raw.format!=='nobodyworld.topology'&&!portfolio)throw new TopologyError('FORMAT_VERSION','Unsupported Topology document format.');
  if(adapter==='native'){out=clone(await assertWorkspace(raw));if(!options.base||(options.mode??'new')==='new'){const result:ImportResult={workspace:out,adapter,inputSHA256:hash,namespace,warnings,conflicts,changes:[],receiptSHA256:'',unstableIds:false};result.receiptSHA256=await hashRecord({...result,receiptSHA256:''});return result;}}
  else if(portfolio){
    const priorPortfolio=plain(previous?.portfolio)?previous.portfolio:{};
    const retainedManual=Array.isArray(priorPortfolio.manualContext)?priorPortfolio.manualContext as typeof portfolio.manualContext:[];
    const manual=new Map(retainedManual.map(r=>[r.id,r]));for(const r of portfolio.manualContext)manual.set(r.id,r);
    projection=await projectPortfolio({...portfolio,manualContext:[...manual.values()]},out,mappedId,priorMetadata);Object.assign(metadata,projection.metadata);
    Object.assign(out.sources[1],{title:'Portfolio snapshot observation',sourceRecordId:await mappedId(portfolio.snapshot.id,'snapshot'),observedAt:portfolio.snapshot.observedAt});
    warnings.push('Read-only portfolio observation. Hashes identify bytes and records; they do not authenticate an author, approve policy or qualify a provider.','Coverage is a collector assertion. Missing resources, named ends and relations never imply deletion.','Only explicit relationships are projected. Manual grouping remains separately identified context; no containment or dependency is inferred.');
  }
  else if(adapter==='standards'){
    const context=await validateOrgContext(raw);
    warnings.push('Read-only registry review data. Record status is retained; policy adoption and installed-runtime readiness are not inferred.','snapshot_sha256 identifies the registry snapshot, not these exported bytes. Missing records never imply deletion.');
    for(const f of context.findings)warnings.push(`${f.code}: ${f.message}${f.records.some(id=>!context.records.some(r=>r.id===id))?' [includes records outside this excerpt]':''}`);
    const comps=context.records.filter(r=>r.kind==='component');
    for(const r of context.records){const rid=r.id as string;const sid=(await mappedId(rid,'source'))+':'+hash.slice(0,12);out.sources.push({id:sid,kind:'registry',title:(r.title as string).slice(0,240),scope:(r.summary as string).slice(0,1000),sourceRecordId:rid,status:r.status as Source['status'],recordSHA256:await hashRecord(r),byteSHA256:hash});
      if(r.kind==='component')out.model.items.push({id:await mappedId(rid),kind:'resource',resourceType:'repository',label:(r.title as string).slice(0,240),notes:`${r.summary}\n\nOwns: ${(r.owns as string[]).join('; ')}\nDoes not own: ${(r.does_not_own as string[]).join('; ')}\nClassification: ${r.primary_class} (${r.classification_status}).`.slice(0,16000),lifecycle:'unknown',sourceRefs:[sid]});
    }
    for(const r of context.records){if(r.kind==='command'&&comps.some(c=>c.id===r.owner_component))out.model.ports.push({id:await mappedId(r.id as string,'port'),itemId:await mappedId(r.owner_component as string),label:(r.name as string).slice(0,240),direction:'bidirectional',kind:'cli',contractRef:`org-standards:${r.id}`,sourceRefs:[(await mappedId(r.id as string,'source'))+':'+hash.slice(0,12)]});
      if(r.kind==='relation'&&comps.some(c=>c.id===r.from_ref)&&comps.some(c=>c.id===r.to_ref)){
        if(['owns','contains','proposes_to'].includes(r.relation as string)){warnings.push(`Retained ${r.id} ownership/proposal reference without imposing a universal hierarchy.`);continue;}
        out.model.relations.push({id:await mappedId(r.id as string,'edge'),kind:(r.relation==='depends_on'?'depends-on':r.relation) as RelationKind,from:{itemId:await mappedId(r.from_ref as string)},to:{itemId:await mappedId(r.to_ref as string)},label:(r.meaning as string).slice(0,240),sourceRefs:[(await mappedId(r.id as string,'source'))+':'+hash.slice(0,12)]});}
    }
    out.extensions['nobodyworld.org-standards']=jsonValue(context);
  }else{
    let root=raw;if(mapping.rootPath)root=path(raw,mapping.rootPath);
    const idField=mapping.idField??'id',labelField=mapping.labelField??'name',parentField=mapping.parentField??'parentId',childrenField=mapping.childrenField??'children',kindField=mapping.kindField??'kind';
    const rows:{raw:Record<string,unknown>;id:string;parent?:string|null;position?:{x:number;y:number}}[]=[];
    const rawNodes=plain(root)&&Array.isArray(root.nodes)?root.nodes:root;
    let counter=0;
    const walk=(entry:unknown,parent?:string|null,depth=0):void=>{
      if(depth>32||rows.length>=5000)throw new TopologyError('INPUT_LIMIT','Hierarchy exceeds its depth/node limit.');
      const r=typeof entry==='string'?{name:entry}:entry;if(!plain(r))throw new TopologyError('IMPORT_RECORD','Expected an object or a list of names.');
      let id=str(r[idField]);if(!id){id=`positional-${++counter}`;unstableIds=true;}
      const explicit=str(r[parentField]);if(parent&&explicit&&parent!==explicit)throw new TopologyError('PARENT_CONFLICT','Nested and explicit parent declarations disagree.');rows.push({raw:r,id,parent:parent??explicit??null});
      const children=r[childrenField];if(children!==undefined){if(!Array.isArray(children))throw new TopologyError('IMPORT_CHILDREN','children must be an array.');for(const child of children)walk(child,id,depth+1);}
    };
    // Relationship-only tables reference existing records. No invented endpoints.
    const edgeTable=adapter==='csv'&&Array.isArray(rawNodes)&&rawNodes.length&&plain(rawNodes[0])&&Object.prototype.hasOwnProperty.call(rawNodes[0],mapping.sourceField??'source');
    if(!edgeTable){if(Array.isArray(rawNodes))rawNodes.forEach(r=>walk(r));else if(plain(rawNodes))walk(rawNodes);else throw new TopologyError('IMPORT_ROOT','No records were found at the selected root.');}
    const seen=new Set<string>();for(const row of rows){if(seen.has(row.id))throw new TopologyError('DUPLICATE_ID',`Duplicate source ID ${row.id}.`);seen.add(row.id);}
    const parents=new Set(rows.map(r=>r.parent).filter(Boolean));
    for(const row of rows){const r=row.raw;const label=needString(r[labelField]??r.label??r.name??row.id,'label');const kind=str(r[kindField]);const nodeKind:Item['kind']=kind==='container'||kind==='group'||parents.has(row.id)?'group':kind&&['job','task','decision','join'].includes(kind)?kind as Item['kind']:'resource';
      const item:Item={id:await mappedId(row.id),kind:nodeKind,label:label.slice(0,240),sourceRefs:[sourceId]};
      if(label.length>240)warnings.push(`Label ${row.id} shortened for display; original is preserved.`);
      if(row.parent){if(!seen.has(row.parent))throw new TopologyError('MISSING_PARENT',`Missing parent ${row.parent}.`);item.parentId=await mappedId(row.parent);}
      if(item.kind==='resource')item.resourceType='unknown';if(item.kind==='job')item.outcome=needString(r[mapping.outcomeField??'outcome'],'job outcome');if(item.kind==='join'){if(r.joinPolicy!=='all'&&r.joinPolicy!=='any')throw new TopologyError('JOIN_POLICY','Join imports require an explicit all/any policy.');item.joinPolicy=r.joinPolicy;}
      if(typeof r.notes==='string')item.notes=r.notes.slice(0,16000);if(Array.isArray(r.tags)&&r.tags.every(t=>typeof t==='string'))item.tags=(r.tags as string[]).slice(0,100);
      out.model.items.push(item);const preserved={...r};delete preserved[childrenField];metadata[item.id]=preserved;
      const layout=plain(raw)&&plain(raw.layout)?raw.layout[row.id]:undefined;
      if(plain(layout)&&typeof layout.x==='number'&&typeof layout.y==='number')out.views[1].positions.push({itemId:item.id,x:layout.x,y:layout.y,pinned:true});
    }
    let rawEdges:unknown[]=plain(root)&&Array.isArray(root.edges)?root.edges:edgeTable?rawNodes as unknown[]:[];
    if(edgeTable){if(!options.base)throw new TopologyError('EDGE_IMPORT_BASE','Relationship tables need an existing workspace.');out.model.items=clone(options.base.model.items);out.sources=clone(options.base.sources);out.sources.push({id:sourceId,kind:'file',title:'Relationship table',scope:'Explicit tabular relationships; no inferred endpoints.',byteSHA256:hash});}
    for(let n=0;n<rawEdges.length;n++){const r=rawEdges[n];if(!plain(r))throw new TopologyError('IMPORT_EDGE','Edges must be objects.');const from=needString(r[mapping.sourceField??'source']??r.from,'edge source'),to=needString(r[mapping.targetField??'target']??r.to,'edge target');
      const fromId=edgeTable?from:await mappedId(from),toId=edgeTable?to:await mappedId(to);
      if(!out.model.items.some(i=>i.id===fromId)||!out.model.items.some(i=>i.id===toId))throw new TopologyError('IMPORT_EDGE','An edge endpoint is missing.');
      const kind=(str(r.kind)??'transfers') as RelationKind;if(!['sequence','rework','depends-on','transfers','provides','consumes','implements','contains'].includes(kind))throw new TopologyError('RELATION_KIND','Unrecognized relationship kind.');
      out.model.relations.push({id:await mappedId(str(r.id)??`edge-${n}`,'edge'),kind,from:{itemId:fromId},to:{itemId:toId},...(typeof r.label==='string'?{label:r.label.slice(0,240)}:{}),sourceRefs:[sourceId]});
    }
    if(adapter==='hierarchy'&&plain(raw)){out.extensions['nobodyworld.hierarchy-source']=jsonValue(raw);const layout=plain(raw.layout)?raw.layout:{};for(const p of out.views[1].positions){const row=rows.find(r=>identityMap['item:'+r.id]===p.itemId);let parent=row?.parent;const seenParents=new Set<string>();while(parent&&!seenParents.has(parent)){seenParents.add(parent);const xy=layout[parent];if(plain(xy)&&typeof xy.x==='number'&&typeof xy.y==='number'){p.x+=xy.x;p.y+=xy.y;}parent=rows.find(r=>r.id===parent)?.parent;} }warnings.push('Native board parent-relative positions are projected into global map coordinates; full original board data is retained as an inert source extension.');}
    if(unstableIds)warnings.push('Some IDs are positional. Updating reordered input is unsafe; repeat updates require stable source IDs.');
    if(!originalKey)warnings.push('No stable source key supplied. This is a standalone snapshot; supply a source key for repeat refreshes.');
    warnings.push('Hierarchy and field mappings do not infer process order, readiness, repository type or policy authority.');
  }
  // Portfolio relations may explicitly reference a previously observed resource outside
  // this partial input. Validate the combined candidate below, after the same merger.
  let incoming=portfolio?out:await assertWorkspace(out);const importedModel=clone(incoming.model);const importedSources=clone(incoming.sources);
  if(options.base&&mode!=='new'){
    const base=await assertWorkspace(options.base);const next=clone(base);
    if(mode==='update'&&(unstableIds||!originalKey)&&adapter!=='native')throw new TopologyError('UNSTABLE_REFRESH','A refresh requires explicit source identity and stable item IDs.');
    const previousModel=previous?.model as Model|undefined;
    const previousConflicts=portfolio&&Array.isArray(previous?.conflicts)?previous.conflicts as ImportConflict[]:[];
    if(portfolio)for(const conflict of previousConflicts){
      const records=incoming.model[conflict.collection as keyof Model] as ModelRecord[]|undefined;
      if(!records?.some(r=>r.id===conflict.id)){
        const local=(next.model[conflict.collection as keyof Model] as ModelRecord[]|undefined)?.find(r=>r.id===conflict.id);
        const value=conflict.field==='record'?local:(local as unknown as Record<string,unknown>|undefined)?.[conflict.field];
        if(local&&!equal(value??null,conflict.incoming))conflicts.push({...clone(conflict),local:clone(value??null)});
      }
    }
    for(const collection of MODEL_COLLECTIONS){const target=next.model[collection] as ModelRecord[];for(const record of incoming.model[collection] as ModelRecord[]){const existing=target.find(r=>r.id===record.id);
      if(!existing){target.push(clone(record));continue;}
      if(mode==='append'&&!equal(existing,record))throw new TopologyError('APPEND_CONFLICT',`Append conflicts with existing ID ${record.id}.`);
      if(equal(existing,record))continue;
      // A collision without a prior source baseline stays a whole-record conflict
      // until explicitly reconciled; a repeated observation cannot reinterpret it.
      if(portfolio&&previousConflicts.some(c=>c.collection===collection&&c.id===record.id&&c.field==='record')){conflicts.push({collection,id:record.id,field:'record',local:clone(existing),incoming:clone(record)});continue;}
      const prior=(previousModel?.[collection] as ModelRecord[]|undefined)?.find(r=>r.id===record.id);
      if(!prior&&adapter!=='native'){conflicts.push({collection,id:record.id,field:'record',local:clone(existing),incoming:clone(record)});continue;}
      const combined=clone(record) as unknown as Record<string,unknown>;const old=prior as unknown as Record<string,unknown>|undefined;const local=existing as unknown as Record<string,unknown>;
      for(const field of new Set([...Object.keys(local),...Object.keys(combined)])){
        const a=local[field],b=combined[field],p=old?.[field];const eq=(x:unknown,y:unknown)=>x===undefined||y===undefined?x===y:equal(x,y);
        if(portfolio&&field==='sourceRefs'&&Array.isArray(a)&&Array.isArray(b)){
          const priorRefs=Array.isArray(p)?p:[];combined[field]=[...new Set([...b,...a.filter(ref=>!priorRefs.includes(ref))])];continue;
        }
        if(old&&!eq(a,p)&&field!=='sourceRefs'){
          const unresolved=portfolio&&previousConflicts.some(c=>c.collection===collection&&c.id===record.id&&(c.field===field||c.field==='record'));
          if((!eq(b,p)||unresolved)&&!eq(a,b))conflicts.push({collection,id:record.id,field,local:a??null,incoming:b??null});
          if(a===undefined)delete combined[field];else combined[field]=clone(a);
        }
      }
      target[target.indexOf(existing)]=combined as unknown as ModelRecord;
    }}
    const ids=new Set(next.sources.map(s=>s.id));for(const s of incoming.sources)if(!ids.has(s.id)){next.sources.push(clone(s));ids.add(s.id);}
    if(adapter==='native')for(const s of incoming.scenarios)if(!next.scenarios.some(x=>x.id===s.id)&&s.kind!=='current')next.scenarios.push(clone(s));
    next.extensions={...next.extensions,...incoming.extensions};incoming=next;
    warnings.push('Records absent from this import are retained. No authoritative deletion was inferred.');
  }
  let portfolioCache:Record<string,unknown>|undefined;
  let notRefreshedIds:string[]=[];
  if(portfolio&&projection){
    const present=new Set(portfolio.resources.map(r=>r.stableId));notRefreshedIds=Object.values(priorMetadata).map(r=>r.stableId).filter(id=>!present.has(id)).sort();
    const priorModel=previous?.model as Model|undefined;
    if(priorModel)for(const collection of MODEL_COLLECTIONS){const records=importedModel[collection] as ModelRecord[];for(const record of priorModel[collection] as ModelRecord[]){if(!records.some(r=>r.id===record.id))records.push(clone(record));}}
    Object.assign(metadata,{...priorMetadata,...metadata});
    const priorMap=plain(previous?.identityMap)?previous.identityMap:{};Object.assign(identityMap,{...priorMap,...identityMap});
    const priorPortfolio=plain(previous?.portfolio)?previous.portfolio:{};
    const priorRecords=Array.isArray(priorPortfolio.records)?priorPortfolio.records as PortfolioImportSummary['records']:[];
    const records=new Map(priorRecords.map(r=>[r.stableId,r]));for(const r of projection.records)records.set(r.stableId,r);
    const priorManual=Array.isArray(priorPortfolio.manualContext)?priorPortfolio.manualContext as typeof portfolio.manualContext:[];
    const manual=new Map(priorManual.map(r=>[r.id,r]));for(const r of portfolio.manualContext)manual.set(r.id,r);
    const priorRelations=Array.isArray(priorPortfolio.relations)?priorPortfolio.relations as typeof portfolio.relations:[];
    const relations=new Map(priorRelations.map(r=>[r.id,r]));for(const r of portfolio.relations)relations.set(r.id,r);
    portfolioCache={snapshot:portfolio.snapshot,snapshotSHA256:hash,records:[...records.values()],manualContext:[...manual.values()],relations:[...relations.values()],notRefreshedIds};
    if(notRefreshedIds.length)warnings.push(`${notRefreshedIds.length} known resource(s) not refreshed / outside observed coverage; retained without deletion. Rename continuity is never guessed.`);
  }
  const cache={...extensionCache(incoming)};cache[namespace]={adapter,inputSHA256:hash,unstableIds,coverage:portfolio?.snapshot.coverage??'snapshot-not-authoritative-replacement',model:importedModel,sources:importedSources,metadata,identityMap,conflicts,...(portfolioCache?{portfolio:portfolioCache}:{})};
  incoming.extensions['nobodyworld.imports']=jsonValue(cache);
  if(options.base&&mode!=='new'){
    const before=clone(options.base);before.workspace.revision=0;const after=clone(incoming);after.workspace.revision=0;
    incoming.workspace.revision=options.base.workspace.revision+(equal(before,after)?0:1);
  }
  await assertWorkspace(incoming);
  const result:ImportResult={workspace:incoming,adapter,inputSHA256:hash,namespace,warnings,conflicts,changes:options.base?diffWorkspaces(options.base,incoming,true):[],receiptSHA256:'',unstableIds};
  if(portfolio&&projection){
    const priorByStable=new Map(Object.values(priorMetadata).map(r=>[r.stableId,r]));
    const conflictedResources=new Set<string>();
    for(const conflict of conflicts){
      if(conflict.collection==='items')conflictedResources.add(conflict.id);
      if(conflict.collection==='ports'){const port=importedModel.ports.find(p=>p.id===conflict.id);if(port)conflictedResources.add(port.itemId);}
      if(conflict.collection==='relations'){const relation=importedModel.relations.find(r=>r.id===conflict.id);if(relation){conflictedResources.add(relation.from.itemId);conflictedResources.add(relation.to.itemId);}}
    }
    result.portfolio={sourceKey:namespace,snapshotId:portfolio.snapshot.id,observedAt:portfolio.snapshot.observedAt,coverage:portfolio.snapshot.coverage,snapshotSHA256:hash,
      added:portfolio.resources.filter(r=>!priorByStable.has(r.stableId)).length,updated:portfolio.resources.filter(r=>priorByStable.has(r.stableId)&&!equal(priorByStable.get(r.stableId),r)).length,
      conflicted:conflictedResources.size,notRefreshed:notRefreshedIds.length,notRefreshedIds,records:projection.records,identity:await identity(incoming)};
  }
  result.receiptSHA256=await hashRecord({...result,receiptSHA256:''});return result;
}
