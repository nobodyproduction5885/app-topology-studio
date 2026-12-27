import { parseJSON, plain, sha256 } from './json.js';
import { TopologyError } from './types.js';

export interface AiVideoObservation {
  format: 'nobodyworld.topology.ai-video-observation';
  formatVersion: 1;
  sourceKey: 'product:ai-video';
  inputSHA256: string;
  observedAt: string;
  resource: {
    stableId: 'product:ai-video';
    label: 'ai-video';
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
    organizationSelected: false;
    authority: 'observed-product-evidence';
  };
  relations: [];
  warnings: string[];
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!plain(value)) throw new TopologyError('AI_VIDEO_INTEGRATION', `Expected ${label} object.`);
  return value;
}
function strings(value: unknown, label: string, max = 256): string[] {
  if (!Array.isArray(value) || value.length > max || !value.every(v => typeof v === 'string' && v.length > 0 && v.length <= 1000)) {
    throw new TopologyError('AI_VIDEO_INTEGRATION', `Expected bounded ${label} string array.`);
  }
  return value as string[];
}
function exactKeys(value: Record<string, unknown>, expected: string[], label: string): void {
  const actual = Object.keys(value).sort(), wanted = [...expected].sort();
  if (actual.length !== wanted.length || actual.some((key, i) => key !== wanted[i])) {
    throw new TopologyError('AI_VIDEO_INTEGRATION', `Unsupported ${label} fields.`);
  }
}
function hex(value: unknown, length: number, label: string): string {
  if (typeof value !== 'string' || !new RegExp(`^[0-9a-f]{${length}}$`).test(value)) {
    throw new TopologyError('AI_VIDEO_INTEGRATION', `Invalid ${label} identity.`);
  }
  return value;
}
function boolFalse(value: unknown, label: string): void {
  if (value !== false) throw new TopologyError('AI_VIDEO_AUTHORITY', `${label} must remain false.`);
}
function isoUtc(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new TopologyError('OBSERVED_AT', 'observedAt must be an explicit UTC second timestamp.');
  }
  return value;
}

export async function adaptAiVideoIntegration(text: string, observedAt: string): Promise<AiVideoObservation> {
  const raw = object(parseJSON(text), 'integration manifest');
  exactKeys(raw, [
    'schema','product','engine','integration_schema_sha256','capabilities','contracts','operations',
    'interfaces','dependencies','portability','accepted_evidence','organization_boundary'
  ], 'integration manifest');
  if (raw.schema !== 'ai-video-integration/v1') {
    throw new TopologyError('AI_VIDEO_SCHEMA', 'Unsupported ai-video integration schema.');
  }

  const product = object(raw.product, 'product');
  exactKeys(product, ['id','name','roles','authority'], 'product');
  if (
    product.id !== 'ai-video' ||
    product.name !== 'ai-video' ||
    product.authority !== 'product-owned capability evidence; not organization policy'
  ) throw new TopologyError('AI_VIDEO_AUTHORITY', 'Product identity/authority declaration is invalid.');
  const roles = strings(product.roles, 'product roles', 16);

  const engine = object(raw.engine, 'engine');
  exactKeys(engine, ['version','source_sha256','files','environment'], 'engine');
  const observedRevision = hex(engine.source_sha256, 64, 'engine source');
  if (typeof engine.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(engine.version)) {
    throw new TopologyError('AI_VIDEO_VERSION', 'Invalid ai-video version.');
  }
  const engineFiles = object(engine.files, 'engine files');
  if (
    Object.keys(engineFiles).length < 1 ||
    Object.keys(engineFiles).length > 256 ||
    Object.entries(engineFiles).some(([name, value]) =>
      !/^[A-Za-z0-9_./-]{1,200}$/.test(name) ||
      typeof value !== 'string' ||
      !/^[0-9a-f]{64}$/.test(value)
    )
  ) throw new TopologyError('AI_VIDEO_ENGINE', 'Invalid engine file identity map.');
  const environment = object(engine.environment, 'engine environment');
  if (
    Object.keys(environment).length < 1 ||
    Object.keys(environment).length > 32 ||
    Object.values(environment).some(value => typeof value !== 'string' || value.length > 200)
  ) throw new TopologyError('AI_VIDEO_ENGINE', 'Invalid engine environment identity.');

  const integrationSchemaSHA256 = hex(raw.integration_schema_sha256, 64, 'integration schema');
  object(raw.capabilities, 'capabilities');

  if (!Array.isArray(raw.contracts) || raw.contracts.length < 1 || raw.contracts.length > 64) {
    throw new TopologyError('AI_VIDEO_CONTRACTS', 'Expected bounded contract index.');
  }
  const contractNames = new Set<string>();
  let indexedIntegrationSchema: string | undefined;
  for (const entry of raw.contracts) {
    const contract = object(entry, 'contract');
    exactKeys(contract, ['id','filename','kind','sha256','bytes','source'], 'contract');
    if (
      typeof contract.id !== 'string' ||
      typeof contract.filename !== 'string' ||
      !/^[a-z0-9][a-z0-9._-]{0,119}$/.test(contract.filename) ||
      !['schema','snapshot'].includes(String(contract.kind)) ||
      contract.source !== 'runtime-derived' ||
      !Number.isSafeInteger(contract.bytes) ||
      (contract.bytes as number) < 1
    ) throw new TopologyError('AI_VIDEO_CONTRACTS', 'Invalid contract index record.');
    const contractSHA256 = hex(contract.sha256, 64, 'contract');
    if (contractNames.has(contract.filename)) throw new TopologyError('AI_VIDEO_CONTRACTS', 'Duplicate contract filename.');
    contractNames.add(contract.filename);
    if (contract.filename === 'integration-v1.schema.json') indexedIntegrationSchema = contractSHA256;
  }
  if (!contractNames.has('integration-v1.schema.json') || indexedIntegrationSchema !== integrationSchemaSHA256) {
    throw new TopologyError(
      'AI_VIDEO_CONTRACTS',
      'Integration schema is missing or its declared/indexed identities disagree.'
    );
  }

  if (!Array.isArray(raw.operations) || raw.operations.length < 1 || raw.operations.length > 64) {
    throw new TopologyError('AI_VIDEO_OPERATIONS', 'Expected bounded operation list.');
  }
  const commands: string[] = [], seenCommands = new Set<string>();
  for (const entry of raw.operations) {
    const operation = object(entry, 'operation');
    exactKeys(operation, ['command','purpose','mutation'], 'operation');
    if (
      typeof operation.command !== 'string' ||
      !/^[a-z][a-z0-9-]{0,79}$/.test(operation.command) ||
      typeof operation.purpose !== 'string' ||
      !['read-only','new-output'].includes(String(operation.mutation))
    ) throw new TopologyError('AI_VIDEO_OPERATIONS', 'Invalid operation record.');
    if (seenCommands.has(operation.command)) throw new TopologyError('AI_VIDEO_OPERATIONS', 'Duplicate operation command.');
    seenCommands.add(operation.command); commands.push(operation.command);
  }

  const interfaces = object(raw.interfaces, 'interfaces');
  exactKeys(interfaces, ['inputs','outputs'], 'interfaces');
  const inputs = strings(interfaces.inputs, 'inputs', 128);
  const outputs = strings(interfaces.outputs, 'outputs', 128);

  if (!Array.isArray(raw.dependencies) || raw.dependencies.length > 32) {
    throw new TopologyError('AI_VIDEO_DEPENDENCIES', 'Expected bounded dependency profiles.');
  }
  const requirements = raw.dependencies.map((entry, index) => {
    const profile = object(entry, 'dependency profile');
    exactKeys(profile, ['id','required_for','dependencies','network_required'], 'dependency profile');
    if (profile.network_required !== false || typeof profile.id !== 'string') {
      throw new TopologyError('AI_VIDEO_DEPENDENCIES', 'Dependency profile cannot require network.');
    }
    return {
      id: profile.id || `dependency-${index}`,
      dependencies: strings(profile.dependencies, 'dependencies', 64),
      requiredFor: strings(profile.required_for, 'required-for', 64)
    };
  });

  const portability = object(raw.portability, 'portability');
  exactKeys(portability, [
    'compiled_playback_requires_authoring_sources','network_required','model_provider_required',
    'topology_required','org_standards_required','build_packages_required',
    'powershell_toolkit_required','shared_database_required','runtime_mp4_decoder_required',
    'source_only_inputs'
  ], 'portability');
  for (const key of [
    'compiled_playback_requires_authoring_sources','network_required','model_provider_required',
    'topology_required','org_standards_required','build_packages_required',
    'powershell_toolkit_required','shared_database_required','runtime_mp4_decoder_required'
  ]) boolFalse(portability[key], `portability.${key}`);
  strings(portability.source_only_inputs, 'source-only inputs', 64);

  const evidence = object(raw.accepted_evidence, 'accepted evidence');
  exactKeys(
    evidence,
    ['label','issue','implementation_revision','evidence_path','scope','limitation'],
    'accepted evidence'
  );
  if (
    evidence.label !== 'windows-media-baseline-0.10.0' ||
    evidence.issue !== 10 ||
    evidence.evidence_path !== 'evidence/FOOTAGE_BASELINE.md'
  ) {
    throw new TopologyError('AI_VIDEO_EVIDENCE', 'Unexpected accepted evidence record.');
  }
  const acceptedRevision = hex(evidence.implementation_revision, 40, 'accepted implementation revision');
  strings(evidence.scope, 'evidence scope', 64);
  if (typeof evidence.limitation !== 'string') throw new TopologyError('AI_VIDEO_EVIDENCE', 'Missing evidence limitation.');

  const boundary = object(raw.organization_boundary, 'organization boundary');
  exactKeys(
    boundary,
    ['organization_authority','registry_mutation','network_discovery','consumer_adapter_owner','standards_status'],
    'organization boundary'
  );
  boolFalse(boundary.organization_authority, 'organization authority');
  boolFalse(boundary.registry_mutation, 'registry mutation');
  boolFalse(boundary.network_discovery, 'network discovery');
  if (
    boundary.consumer_adapter_owner !== 'consumer' ||
    boundary.standards_status !== 'product evidence only; shared vocabulary requires normal org acceptance'
  ) {
    throw new TopologyError(
      'AI_VIDEO_AUTHORITY',
      'Consumer adapter ownership and standards boundary must remain consumer-owned/non-authoritative.'
    );
  }

  return {
    format: 'nobodyworld.topology.ai-video-observation',
    formatVersion: 1,
    sourceKey: 'product:ai-video',
    inputSHA256: await sha256(text),
    observedAt: isoUtc(observedAt),
    resource: {
      stableId: 'product:ai-video',
      label: 'ai-video',
      resourceType: 'system',
      observedRevision,
      version: engine.version,
      roles,
      capabilities: commands,
      inputs,
      outputs,
      requirements,
      acceptedEvidence: {
        issue: 10,
        implementationRevision: acceptedRevision,
        evidencePath: evidence.evidence_path
      },
      readiness: 'unknown',
      organizationSelected: false,
      authority: 'observed-product-evidence'
    },
    relations: [],
    warnings: [
      'ai-video integration data is product evidence, not organization provider selection or execution authority.',
      'No relationships are inferred from roles, capabilities, inputs, outputs or shared contract names.',
      'The accepted evidence revision may differ from the currently observed engine source revision.'
    ]
  };
}
