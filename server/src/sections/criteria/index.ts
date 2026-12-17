// Public surface of `criteria` (ADR-0006). F00 ships the schema and the validator for packs; the fact catalogue, the compiler
// and the evaluator arrive with F17 and extend this.
export { AI_QUARANTINED, CRITERION_KINDS, LIMITS, RISK_TIERS, SORTS, URGENCIES, WRITE_KEYS, factsUsed, validateCriterion } from './domain/schema.js';
export type { Catalogue } from './domain/schema.js';
export { validatePack } from './domain/pack.js';
export type { Pack, PackReport } from './domain/pack.js';
export { FACT_CATALOGUE, FACT_CATALOG_VERSION, catalogueIds, factDefinition } from './domain/catalogue.js';
export { renderCatalogueDoc } from './domain/catalogue-doc.js';
export { OPERATORS, operator, operatorNames, valueProblem } from './domain/operators.js';
export { CompileError, DEFAULT_BUSINESS_DAY_MS, compile, createCompiler } from './domain/compile.js';
export type { CompileContext, Compiled, Node } from './domain/compile.js';
export { evalNode, evaluate, matches } from './domain/evaluate.js';
export { DEFINES, defines, evaluationOrder, strataIssues, stratumOf } from './domain/strata.js';
export { describeValue, explain } from './domain/explain.js';
export type { ExplainContext } from './domain/explain.js';
export { GUARDED_KINDS, applyFloor, bulkEligibility, checkFloor, floorTier, floors, withFloor } from './domain/floors.js';
export type { FloorInfo, FloorOptions, FloorResult } from './domain/floors.js';
