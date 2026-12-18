// Public surface of `criteria` (ADR-0006, ADR-0014): the engine, the fact catalogue, the floors, and the schema and pack
// validators. The compiler, evaluator, explainer and operators are the engine's internals; ask the engine.
export { AI_QUARANTINED, CRITERION_KINDS, LIMITS, RISK_TIERS, SORTS, URGENCIES, WRITE_KEYS, factsUsed, validateCriterion } from './domain/schema.js';
export type { Catalogue } from './domain/schema.js';
export { validatePack } from './domain/pack.js';
export type { Pack, PackReport } from './domain/pack.js';
export { FACT_CATALOGUE, FACT_CATALOG_VERSION, catalogueIds, factDefinition } from './domain/catalogue.js';
export { GUARDED_KINDS, bulkEligibility, floors } from './domain/floors.js';
export type { FloorInfo } from './domain/floors.js';
export { createCriteriaEngine } from './domain/engine.js';
export type { CriteriaEngineDeps, Engine } from './domain/engine.js';
export { BUILTIN_PACK_FILE, loadBuiltinPack, readBuiltinPack } from './app/builtin.js';
export { assemblePack, readPackFolder, sourceProblems } from './app/builtin-source.js';
export type { RawBuiltinPack } from './app/builtin-source.js';
export type { BuiltinPack } from './app/builtin.js';
export { CRITERIA_KEY, CriterionItemSchema, overrideProblems, registerCriteriaSettings, resolveCriteria } from './app/settings.js';
export type { ResolveDeps, ResolvedCriterion } from './app/settings.js';
export { CRITERIA_SCHEMA, CRITERIA_TABLES } from './domain/history-schema.js';
export { createMemoryCriteriaHistoryStore } from './adapters/memory-history-store.js';
export { DEFAULT_REPOSITORIES, activityAndEvent, createCriteriaService } from './app/service.js';
export type { ChangeRecorder, CriteriaChange, CriteriaService, CriteriaServiceDeps, Refusal, Saved } from './app/service.js';
export { criteriaHandlers } from './api/handlers.js';
export type { CriteriaHandlerDeps } from './api/handlers.js';
export { createCriteria } from './app/compose.js';
export type { Criteria } from './app/compose.js';
export { traceLines } from './domain/explain.js';
export type { CriteriaMatcher, MatchReport, MatchedPr } from './api/matcher.js';
