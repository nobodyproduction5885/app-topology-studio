import { parseJSON, plain, sha256 } from './json.js';
import { TopologyError } from './types.js';

export interface PredictiveSketchbookObservation {
  format: 'nobodyworld.topology.predictive-sketchbook-observation';
  formatVersion: 1;
  sourceKey: 'product:predictive-sketchbook';
  inputSHA256: string;
  observedAt: string;
  resource: {
    stableId: 'product:predictive-sketchbook';
    label: 'Predictive Sketchbook';
    resourceType: 'system';
    observedRevision: string;
    version: string;
    roles: string[];
    capabilities: string[];
    inputs: string[];
    outputs: string[];
    requirements: { id: string; dependencies: string[]; requiredFor: string[] }[];
    acceptedEvidence: { issue: number; implementationRevision: string; evidencePath: string };
    readiness: 'unknown';
    generationQuality: 'not-benchmarked' | 'benchmarked-supported' | 'benchmarked-not-supported';
    organizationSelected: false;
    authority: 'observed-product-evidence';
  };
  relations: [];
  warnings: string[];
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!plain(value)) throw new TopologyError('SKETCHBOOK_INTEGRATION', `Expected ${label} object.`);
  return value;
}
function exactKeys(value: Record<string, unknown>, expected: string[], label: string): void {
  const actual=Object.keys(value).sort(), wanted=[...expected].sort();
  if(actual.length!==wanted.length || actual.some((key,i)=>key!==wanted[i])) {
    throw new TopologyError('SKETCHBOOK_INTEGRATION', `Unsupported ${label} fields.`);
  }
}
function strings(value: unknown, label: string, max=256): string[] {
  if(!Array.isArray(value) || value.length>max || !value.every(v=>typeof v==='string' && v.length>0 && v.length<=1000)) {
    throw new TopologyError('SKETCHBOOK_INTEGRATION', `Expected bounded ${label} string array.`);
  }
  return value as string[];
}
function hex(value: unknown, length: number, label: string): string {
  if(typeof value!=='string' || !new RegExp(`^[0-9a-f]{${length}}$`).test(value)) {
    throw new TopologyError('SKETCHBOOK_INTEGRATION', `Invalid ${label} identity.`);
  }
  return value;
}
function isoUtc(value: string): string {
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new TopologyError('OBSERVED_AT','observedAt must be an explicit UTC second timestamp.');
  }
  return value;
}
function quality(value: unknown): PredictiveSketchbookObservation['resource']['generationQuality'] {
  if(!['not-benchmarked','benchmarked-supported','benchmarked-not-supported'].includes(String(value))) {
    throw new TopologyError('SKETCHBOOK_QUALITY','Unsupported generation-quality status.');
  }
  return value as PredictiveSketchbookObservation['resource']['generationQuality'];
}

export async function adaptPredictiveSketchbookIntegration(
  text: string, observedAt: string
): Promise<PredictiveSketchbookObservation> {
  const raw=object(parseJSON(text),'integration manifest');
  exactKeys(raw,[
    'schema','product','source_identity','contracts','capabilities','provider_profiles',
    'outputs','dependencies','acceptance','non_goals'
  ],'integration manifest');
  if(raw.schema!=='predictive-sketchbook-integration/v1') {
    throw new TopologyError('SKETCHBOOK_SCHEMA','Unsupported Predictive Sketchbook integration schema.');
  }

  const product=object(raw.product,'product');
  exactKeys(product,['name','package','version','role','boundary_status','generation_quality_status'],'product');
  if(
    product.name!=='Predictive Sketchbook' ||
    product.package!=='predictive-sketchbook' ||
    product.role!=='visual-asset-review-publication' ||
    product.boundary_status!=='supported-by-provider-free-stage-a' ||
    typeof product.version!=='string' || !/^\d+\.\d+\.\d+$/.test(product.version)
  ) throw new TopologyError('SKETCHBOOK_PRODUCT','Unexpected product identity or role.');
  const generationQuality=quality(product.generation_quality_status);

  const source=object(raw.source_identity,'source identity');
  exactKeys(source,['kind','algorithm','sha256','manifest_schema_sha256','files'],'source identity');
  if(source.kind!=='integration-relevant-source/v1' || source.algorithm!=='sha256') {
    throw new TopologyError('SKETCHBOOK_SOURCE','Unsupported source-identity profile.');
  }
  const observedRevision=hex(source.sha256,64,'source');
  hex(source.manifest_schema_sha256,64,'manifest schema');
  if(!Array.isArray(source.files) || source.files.length<1 || source.files.length>128) {
    throw new TopologyError('SKETCHBOOK_SOURCE','Expected bounded source file identities.');
  }
  const sourcePaths=new Set<string>();
  for(const entry of source.files) {
    const file=object(entry,'source file');
    exactKeys(file,['path','sha256'],'source file');
    if(
      typeof file.path!=='string' ||
      !/^[A-Za-z0-9_./-]{1,200}$/.test(file.path) ||
      file.path.startsWith('/') || file.path.includes('..') || sourcePaths.has(file.path)
    ) throw new TopologyError('SKETCHBOOK_SOURCE','Invalid or duplicate source file path.');
    sourcePaths.add(file.path);
    hex(file.sha256,64,'source file');
  }

  if(!Array.isArray(raw.contracts) || raw.contracts.length<1 || raw.contracts.length>64) {
    throw new TopologyError('SKETCHBOOK_CONTRACTS','Expected bounded contract index.');
  }
  const contractNames=new Set<string>(), inputs:string[]=[], contractOutputs:string[]=[];
  for(const entry of raw.contracts) {
    const contract=object(entry,'contract');
    exactKeys(contract,['name','direction','status','schema_path','schema_sha256'],'contract');
    if(typeof contract.name!=='string' || contractNames.has(contract.name)) {
      throw new TopologyError('SKETCHBOOK_CONTRACTS','Invalid or duplicate contract name.');
    }
    contractNames.add(contract.name);
    if(!['input','output','output-metadata'].includes(String(contract.direction)) || typeof contract.status!=='string') {
      throw new TopologyError('SKETCHBOOK_CONTRACTS','Invalid contract direction/status.');
    }
    if(contract.schema_path===null) {
      if(contract.schema_sha256!==null) throw new TopologyError('SKETCHBOOK_CONTRACTS','Schema path/hash must be paired.');
    } else {
      if(typeof contract.schema_path!=='string' || !/^[A-Za-z0-9_./-]{1,200}$/.test(contract.schema_path)) {
        throw new TopologyError('SKETCHBOOK_CONTRACTS','Invalid schema path.');
      }
      hex(contract.schema_sha256,64,'contract schema');
    }
    if(contract.direction==='input') inputs.push(contract.name);
    else contractOutputs.push(contract.name);
  }
  if(!contractNames.has('asset-package/v1') || !contractNames.has('work-order/v1') || !contractNames.has('asset-readiness/v1')) {
    throw new TopologyError('SKETCHBOOK_CONTRACTS','Required Sketchbook contracts are missing.');
  }

  if(!Array.isArray(raw.capabilities) || raw.capabilities.length<1 || raw.capabilities.length>128) {
    throw new TopologyError('SKETCHBOOK_CAPABILITIES','Expected bounded capability list.');
  }
  const capabilities:string[]=[], capabilityNames=new Set<string>();
  for(const entry of raw.capabilities) {
    const capability=object(entry,'capability');
    exactKeys(capability,['id','status','requires'],'capability');
    if(
      typeof capability.id!=='string' ||
      !/^[a-z][a-z0-9._-]{0,119}$/.test(capability.id) ||
      capabilityNames.has(capability.id) ||
      !['accepted','implemented','implemented-unbenchmarked'].includes(String(capability.status))
    ) throw new TopologyError('SKETCHBOOK_CAPABILITIES','Invalid or duplicate capability.');
    capabilityNames.add(capability.id); capabilities.push(capability.id);
    strings(capability.requires,'capability requirements',32);
  }

  if(!Array.isArray(raw.provider_profiles) || raw.provider_profiles.length>32) {
    throw new TopologyError('SKETCHBOOK_PROVIDERS','Expected bounded provider profiles.');
  }
  for(const entry of raw.provider_profiles) {
    const provider=object(entry,'provider profile');
    exactKeys(provider,['id','kind','scope','required','quality_status'],'provider profile');
    if(
      typeof provider.id!=='string' ||
      !['external','local-service'].includes(String(provider.kind)) ||
      provider.required!==false
    ) throw new TopologyError('SKETCHBOOK_PROVIDERS','Provider profiles must remain optional and bounded.');
    strings(provider.scope,'provider scope',32);
    quality(provider.quality_status);
  }

  if(!Array.isArray(raw.outputs) || raw.outputs.length<1 || raw.outputs.length>64) {
    throw new TopologyError('SKETCHBOOK_OUTPUTS','Expected bounded output list.');
  }
  const outputIds:string[]=[];
  for(const entry of raw.outputs) {
    const output=object(entry,'output');
    exactKeys(output,['id','format','status'],'output');
    if(typeof output.id!=='string' || typeof output.format!=='string' || typeof output.status!=='string') {
      throw new TopologyError('SKETCHBOOK_OUTPUTS','Invalid output record.');
    }
    outputIds.push(output.id);
  }

  const dependencies=object(raw.dependencies,'dependencies');
  exactKeys(dependencies,['core','optional','organization_runtime'],'dependencies');
  const coreDependencies=strings(dependencies.core,'core dependencies',64);
  const optionalDependencies=strings(dependencies.optional,'optional dependencies',64);
  if(!Array.isArray(dependencies.organization_runtime) || dependencies.organization_runtime.length!==0) {
    throw new TopologyError('SKETCHBOOK_AUTHORITY','Organization runtime dependencies must remain empty.');
  }

  if(!Array.isArray(raw.acceptance) || raw.acceptance.length<1 || raw.acceptance.length>32) {
    throw new TopologyError('SKETCHBOOK_EVIDENCE','Expected bounded acceptance records.');
  }
  let stageARevision:string|undefined, stageBStatus:string|undefined;
  for(const entry of raw.acceptance) {
    const evidence=object(entry,'acceptance record');
    exactKeys(evidence,['id','status','identity','scope'],'acceptance record');
    if(typeof evidence.id!=='string' || !['accepted','not-run'].includes(String(evidence.status)) || typeof evidence.scope!=='string') {
      throw new TopologyError('SKETCHBOOK_EVIDENCE','Invalid acceptance record.');
    }
    if(evidence.identity!==null) hex(evidence.identity,40,'acceptance revision');
    if(evidence.id==='provider-free-value-stage-a') {
      if(evidence.status!=='accepted' || typeof evidence.identity!=='string') {
        throw new TopologyError('SKETCHBOOK_EVIDENCE','Stage A product-boundary evidence is not accepted.');
      }
      stageARevision=evidence.identity;
    }
    if(evidence.id==='live-generation-stage-b') stageBStatus=String(evidence.status);
  }
  if(!stageARevision || !stageBStatus) throw new TopologyError('SKETCHBOOK_EVIDENCE','Required Stage A/Stage B evidence state is missing.');

  strings(raw.non_goals,'non-goals',64);

  const outputs=[...new Set([...contractOutputs,...outputIds])];
  return {
    format:'nobodyworld.topology.predictive-sketchbook-observation',
    formatVersion:1,
    sourceKey:'product:predictive-sketchbook',
    inputSHA256:await sha256(text),
    observedAt:isoUtc(observedAt),
    resource:{
      stableId:'product:predictive-sketchbook',
      label:'Predictive Sketchbook',
      resourceType:'system',
      observedRevision,
      version:product.version,
      roles:[product.role],
      capabilities,
      inputs:[...new Set(inputs)],
      outputs,
      requirements:[
        {id:'core',dependencies:coreDependencies,requiredFor:['product-runtime']},
        {id:'optional',dependencies:optionalDependencies,requiredFor:['optional-capabilities']}
      ],
      acceptedEvidence:{
        issue:4,
        implementationRevision:stageARevision,
        evidencePath:'evidence/VALUE_BENCHMARK_STAGE_A_2026-09-30.md'
      },
      readiness:'unknown',
      generationQuality,
      organizationSelected:false,
      authority:'observed-product-evidence'
    },
    relations:[],
    warnings:[
      'Predictive Sketchbook integration data is product evidence, not organization provider selection or execution authority.',
      'No relationships are inferred from shared contracts, capabilities, inputs or outputs.',
      `Live generation quality status is ${generationQuality}; Topology does not promote it to readiness.`,
      `Stage B acceptance status observed as ${stageBStatus}.`
    ]
  };
}
