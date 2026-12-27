/** The portable model is independent of the renderer, CLI, and storage adapters. */
export type Id = string;
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type Status = 'observed' | 'proposed' | 'accepted' | 'deprecated' | 'superseded' | 'unknown';
export type Readiness = 'unknown' | 'declared-usable' | 'qualified-for-scope' | 'unavailable';
export type Role = 'current' | 'preferred' | 'alternative';
export type ItemKind = 'job' | 'task' | 'decision' | 'join' | 'resource' | 'group';
export type ResourceType = 'system' | 'repository' | 'tool' | 'human' | 'agent' | 'service' | 'artifact' | 'dataset' | 'audience' | 'unknown';
export type RelationKind = 'sequence' | 'rework' | 'depends-on' | 'transfers' | 'provides' | 'consumes' | 'implements' | 'contains';
export interface Boundary { ownership: 'nobodyworld' | 'third-party' | 'unknown'; location: 'local' | 'internal' | 'external' | 'unknown'; audience: 'internal' | 'collaborator' | 'public' | 'unknown' }
export interface Item {
  id: Id; kind: ItemKind; label: string; sourceRefs: Id[]; notes?: string; tags?: string[]; parentId?: Id | null;
  outcome?: string; resourceType?: ResourceType; lifecycle?: 'active' | 'planned' | 'frozen' | 'deprecated' | 'unknown';
  capabilities?: Id[]; joinPolicy?: 'any' | 'all'; decisionPolicy?: 'exclusive' | 'inclusive'; terminal?: boolean; boundary?: Boundary;
}
export interface Port { id: Id; itemId: Id; label: string; direction: 'in' | 'out' | 'bidirectional'; kind: 'file' | 'data' | 'artifact' | 'cli' | 'api' | 'event' | 'library' | 'human' | 'publication' | 'unknown'; contractRef?: string; sourceRefs: Id[] }
export type Answer = boolean | string | null;
export type Condition = { questionId: Id; equals: Answer } | { all: Condition[] } | { any: Condition[] };
export interface Relation { id: Id; kind: RelationKind; from: { itemId: Id; portId?: Id }; to: { itemId: Id; portId?: Id }; label?: string; condition?: Condition; sourceRefs: Id[] }
export interface Assignment {
  id: Id; workItemId: Id; providerId: Id; roles: Role[]; readiness: Readiness; scope: string;
  conditionQuestionIds: Id[]; evidenceRefs: Id[]; sourceRefs: Id[];
  temporary?: { reason: string; replacementCondition: string; reviewTrigger: string };
}
export interface Requirement { id: Id; workItemId: Id; kind: 'input' | 'output' | 'acceptance'; description: string; sourceRefs: Id[] }
export interface Question { id: Id; workItemId: Id; prompt: string; valueType: 'boolean' | 'enum'; answer: Answer; options?: string[]; sourceRefs: Id[] }
export interface Template { id: Id; revision: number; label: string; itemIds: Id[]; relationIds: Id[]; requirementIds: Id[]; sourceRefs: Id[] }
export interface Source {
  id: Id; kind: 'synthetic' | 'manual' | 'file' | 'github' | 'registry'; title: string; scope: string;
  uri?: string; sourceRecordId?: Id; status?: Status; observedAt?: string; byteSHA256?: string; commitSHA?: string; recordSHA256?: string;
  evidenceFor?: { providerId: Id; workItemId: Id; scope: string; requirementsSHA256: string; result: 'PASS'; version: string };
}
export interface Model { items: Item[]; ports: Port[]; relations: Relation[]; assignments: Assignment[]; requirements: Requirement[]; questions: Question[]; templates: Template[] }
export interface Position { itemId: Id; x: number; y: number; pinned: boolean }
export interface View { id: Id; label: string; mode: 'process' | 'connections'; positions: Position[]; collapsedIds: Id[] }
export interface Scenario { id: Id; label: string; kind: 'current' | 'target' | 'what-if'; assumptions: string[]; operations: Operation[]; sourceRefs: Id[] }
export interface Workspace { format: 'nobodyworld.topology'; formatVersion: 1; workspace: { id: Id; name: string; revision: number; purpose: string }; model: Model; sources: Source[]; scenarios: Scenario[]; views: View[]; extensions: Record<string, Json> }
/** Product-owned observation input; it confers no execution, approval or deletion authority. */
export interface PortfolioResource {
  stableId: string; label: string; resourceType: 'repository' | 'system' | 'tool'; description?: string;
  observedRevision: string; sourceUri: string; sourceClass: 'github' | 'file' | 'synthetic'; evidenceRefs: string[];
  capabilities: string[]; ends: { id: string; label: string; direction: Port['direction']; kind: Port['kind']; contractRef?: string }[];
  lifecycle?: Item['lifecycle'];
}
export interface PortfolioSnapshot {
  format: 'nobodyworld.topology.portfolio-snapshot'; formatVersion: 1;
  snapshot: { id: string; sourceKey: string; observedAt: string; coverage: 'partial' | 'complete-observation' };
  resources: PortfolioResource[];
  relations: { id: string; kind: RelationKind; from: { resourceId: string; endId?: string }; to: { resourceId: string; endId?: string }; label?: string; evidenceRefs: string[] }[];
  manualContext: { id: string; resourceId: string; notes: string; group?: string; lifecycle?: Item['lifecycle']; evidenceRefs: string[] }[];
}
export interface PortfolioImportSummary {
  sourceKey: string; snapshotId: string; observedAt: string; coverage: PortfolioSnapshot['snapshot']['coverage']; snapshotSHA256: string;
  added: number; updated: number; conflicted: number; notRefreshed: number; notRefreshedIds: string[];
  records: { stableId: string; resourceId: string; observedRevision: string; recordSHA256: string; sourceRecordId: string }[];
  identity: BaseIdentity;
}
export type Collection = keyof Model | 'scenarios' | 'sources';
export type ModelRecord = Item | Port | Relation | Assignment | Requirement | Question | Template | Scenario | Source;
export type Operation =
  | { type: 'question.answer'; questionId: Id; expected: Answer; answer: Answer }
  | { type: 'assignment.roles'; assignmentId: Id; expected: Role[]; roles: Role[] }
  | { type: 'item.rename'; itemId: Id; expected: string; label: string }
  | { type: 'item.add'; item: Item }
  | { type: 'relation.add'; relation: Relation }
  | { type: 'item.remove'; itemId: Id; expectedSHA256: string }
  | { type: 'relation.remove'; relationId: Id; expectedSHA256: string }
  | { type: 'layout.position'; viewId: Id; itemId: Id; x: number; y: number }
  | { type: 'record.put'; collection: Collection; record: ModelRecord; expectedSHA256: string | 'absent' }
  | { type: 'record.remove'; collection: Collection; id: Id; expectedSHA256: string };
export interface BaseIdentity { workspaceId: Id; revision: number; semanticSHA256: string }
export interface ScenarioAdoptionBinding { scenarioId: Id; scenarioSHA256: string; baselineSHA256: string; selectedDifferenceKeys: string[]; affectedIds: Id[] }
export interface ProcessTemplate { format:'nobodyworld.topology.template'; formatVersion:1; id:Id; revision:number; label:string; model:Model; sources:Source[]; sourceWorkspaceId:Id; digest:string }
export interface TemplateRecordIdentity { collection:keyof Model|'sources'; templateRecordId:Id; instanceRecordId:Id; sourceSHA256?:string }
export interface TemplateInstanceReceipt { id:Id; templateId:Id; revision:number; digest:string; recordMap?:TemplateRecordIdentity[] }
export type TemplateDifferenceState = 'incoming-change'|'local-override'|'already-matches-candidate'|'conflict'|'incoming-addition'|'incoming-removal';
export interface TemplateDifference {
  key:string; collection:keyof Model|'sources'; templateRecordId:Id; instanceRecordId:Id;
  state:TemplateDifferenceState; eligible:boolean; base:ModelRecord|null; local:ModelRecord|null; incoming:ModelRecord|null;
  affectedIds:Id[]; sourceRefs:Id[]; qualificationStripped:boolean;
}
export interface TemplateComparison {
  instanceId:Id; templateId:Id; baseRevision:number; baseDigest:string; candidateRevision:number; candidateDigest:string;
  baseline:BaseIdentity; baselineSHA256:string; receiptSHA256:string; mapping:TemplateRecordIdentity[];
  groups:{id:string; label:string; differences:TemplateDifference[]}[];
  localOverrides:string[]; conflicts:string[]; affectedIds:Id[]; sources:Source[]; candidateSources:Source[]; limitations:string[];
}
export interface TemplateAdoptionBinding {
  instanceId:Id; templateId:Id; baseRevision:number; baseDigest:string; candidate:ProcessTemplate;
  baselineSHA256:string; receiptSHA256:string; selectedDifferenceKeys:string[]; affectedIds:Id[];
}
export interface TemplateReconciliationReceipt {
  instanceId:Id; templateId:Id; baseRevision:number; baseDigest:string; candidateRevision:number; candidateDigest:string;
  baselineSHA256:string; receiptSHA256:string; appliedRevision:number; selectedDifferenceKeys:string[]; affectedIds:Id[];
  status:'partial-adoption'; alignment:'not-claimed'; recordMap:TemplateRecordIdentity[];
  localOverrides:TemplateDifference[]; conflicts:TemplateDifference[]; remainingDifferenceKeys:string[]; sourceRefs:Id[];
}
export interface Proposal { format: 'nobodyworld.topology.changes'; formatVersion: 1; id: Id; base: BaseIdentity; scopeIds: Id[]; rationale: string; operations: Operation[]; recommendations: { id: Id; text: string; targetRefs: string[] }[]; scenarioAdoption?: ScenarioAdoptionBinding; templateAdoption?:TemplateAdoptionBinding }
export interface ChangePlan { format: 'nobodyworld.topology.plan'; formatVersion: 1; base: BaseIdentity; baselineSHA256: string; proposal: Proposal; proposalSHA256: string; resultSemanticSHA256: string; changes: Difference[]; planSHA256: string }
export interface Difference { collection: string; id: Id; change: 'added' | 'removed' | 'changed'; before?: unknown; after?: unknown }
export interface ScenarioDifference extends Difference { key: string; affectedIds: Id[]; sourceRefs: Id[] }
export interface ScenarioComparison {
  scenario: Scenario; scenarioSHA256: string; baseline: BaseIdentity; baselineSHA256: string;
  projectedIdentity: BaseIdentity | null; status: 'current' | 'ready' | 'stale'; statement: string;
  groups: { id: string; label: string; differences: ScenarioDifference[] }[];
  affectedIds: Id[]; sourceRefs: Id[]; sources: Source[];
  diagnostics: { code: string; message: string; issues: Issue[]; operationIndex?: number; operation?: Operation }[];
  limitations: string[];
}
export interface ScenarioReview extends ScenarioComparison { selectedDifferenceKeys: string[]; references: ContextPacket['references'] }
export interface Issue { code: string; path: string; message: string; ids?: Id[] }
export interface Finding { id: string; code: string; severity: 'info' | 'warning'; title: string; detail: string; itemIds: Id[]; sourceRefs: Id[]; scope: string }
export interface Analysis { scenarioId: Id; findings: Finding[]; metrics: { items: number; relations: number; jobs: number; resources: number; unresolved: number; temporary: number; components: number; boundaryCrossings: number }; degrees: Record<Id, { incoming: number; outgoing: number }>; scope: string; limitations: string[] }
export type PortfolioLensId = 'all-connections' | 'ops-backbone' | 'game-creative' | 'repository-ends' | 'unknown-wiring';
export interface PortfolioEndReview {
  portId: Id; itemId: Id; label: string; direction: Port['direction']; kind: Port['kind'];
  state: 'connected' | 'outside-scope' | 'unknown/unwired' | 'contract-review';
  relationIds: Id[]; otherItemIds: Id[]; contractRef?: string; detail: string;
}
export interface PortfolioProvenance {
  itemId: Id; stableId?: string; sourceRefs: Id[]; sourceKey?: string; sourceRecordId?: string; observedRevision?: string;
  recordSHA256?: string; snapshotSHA256?: string; observedAt?: string; notRefreshed: boolean;
}
export interface PortfolioCoverage {
  sourceKey: string; coverage: 'partial' | 'complete-observation' | 'unknown'; snapshotId?: string;
  observedAt?: string; snapshotSHA256?: string; itemIds: Id[]; notRefreshedItemIds: Id[]; detail: string;
}
export interface PortfolioConflict { collection: string; id: Id; field: string; itemIds: Id[]; local: Json; incoming: Json }
export interface PortfolioReview {
  lens: PortfolioLensId; label: string; ends: PortfolioEndReview[]; provenance: PortfolioProvenance[];
  coverage: PortfolioCoverage[]; conflicts: PortfolioConflict[]; findings: Finding[]; limitations: string[];
}
export interface PortfolioLensProjection extends PortfolioReview {
  itemIds: Id[]; items: Item[]; ports: Port[]; relations: Relation[]; references: ContextPacket['references'];
}
export type OverlapClassification = 'intentional-alternative' | 'active-overlap' | 'historical/frozen-overlap' | 'capability-only-similarity' | 'unknown/incomplete';
export interface OverlapProvider {
  id: Id; label: string; lifecycle: NonNullable<Item['lifecycle']>; capabilities: Id[]; sourceRefs: Id[];
  manualContext: {sourceId: Id; kind: 'manual'; scope: string}[]; lifecycleDetail: string;
}
export interface OverlapConsumer { providerId: Id; consumerId: Id; relationId: Id; kind: RelationKind; sourceRefs: Id[]; condition?: Condition }
export interface OverlapPair {
  providerIds: [Id, Id]; sharedCapabilities: Id[];
  sharedInterfaces: {contractRef: string; kind: Port['kind']; direction: Port['direction']; portIds: Id[]}[];
  sameWorkIds: Id[]; sameConsumerIds: Id[]; producedRoleIds: Id[];
  classification: OverlapClassification; evidenceClassification: OverlapClassification;
  explanation: string; limitations: string[];
}
export interface OverlapReview {
  readOnly: true; decision: 'not-made'; decisionBoundary: string; providerIds: Id[]; providers: OverlapProvider[];
  sharedCapabilities: {capabilityId: Id; providerIds: Id[]}[]; uniqueCapabilities: {providerId: Id; capabilityIds: Id[]}[];
  interfaces: Port[]; assignments: Assignment[]; consumers: OverlapConsumer[];
  provenance: PortfolioProvenance[]; coverage: PortfolioCoverage[]; conflicts: PortfolioConflict[];
  pairs: OverlapPair[]; classification: OverlapClassification; explanation: string; limitations: string[];
  references: ContextPacket['references'];
}
export interface ContextPacket {
  format: 'nobodyworld.topology.context'; formatVersion: 1; readOnly: true; audience: 'private-owner-review'; base: BaseIdentity;
  scope: { mode: 'whole' | 'selection' | 'impact'; selectedIds: Id[]; coverage: 'whole-workspace' | 'excerpt'; reviewQuestion: string };
  model: Model; sources: Source[]; references: { id: Id; label: string; reason: 'outside-excerpt' }[];
  omissions: { kind: 'privacy' | 'size' | 'unselected' | 'unsupported'; count: number; description: string }[];
  portfolioReview?: PortfolioReview;
  overlapReview?: OverlapReview;
  scenarioReview?: ScenarioReview;
  templateReview?: TemplateComparison & {selectedDifferenceKeys:string[]};
}
export class TopologyError extends Error {
  constructor(public readonly code: string, message: string, public readonly exitCode = 2, public readonly issues: Issue[] = []) { super(message); this.name = 'TopologyError'; }
}
export const WORK_KINDS = new Set<ItemKind>(['job', 'task', 'decision', 'join']);
export const MODEL_COLLECTIONS: (keyof Model)[] = ['items', 'ports', 'relations', 'assignments', 'requirements', 'questions', 'templates'];
export const VERSION = '0.1.0';
export const MAX_BYTES = 4 * 1024 * 1024;
