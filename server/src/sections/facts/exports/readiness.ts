// The public surface of `facts` for readiness (ADR-0025: one file per feature; `../index.ts` is generated from this folder).
export { readinessOf, UNKNOWN_CAUSE_TEXT } from '../domain/readiness.js';
export type { LineId, LineState, Readiness, ReadinessCheck, ReadinessContext, ReadinessLine, ReadinessReviewer, UnknownCause } from '../domain/readiness.js';
export { READINESS_FACT_IDS, READINESS_PROVIDER_ID, createReadinessFactProvider } from '../app/readiness-provider.js';
export type { ReadinessFactsDeps } from '../app/readiness-provider.js';
export { readinessFacts, requiredChecksOf } from '../domain/readiness-facts.js';
export type { ReadinessFactValue, RequiredChecks } from '../domain/readiness-facts.js';
export { countReadiness } from '../domain/readiness-log.js';
export type { ReadinessCounts } from '../domain/readiness-log.js';
