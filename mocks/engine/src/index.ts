/** @prdash/mock-engine: a scripted, deterministic ReviewEngine for tests and `npm run dev:mock` (ADR-0022, #146). */
export { createMockEngine, readScenarioFile } from './engine.js';
export type { MockEngine, MockEngineOptions } from './engine.js';
export { EngineFaultSet } from './faults.js';
export type { EngineFault } from './faults.js';
export { ENGINE_FAILURES, ScenarioError, parseEngineScenario, parseTarget, targetKey, targetLine } from './scenario.js';
export type { EngineFailure, EngineScenario, Finding, Script } from './scenario.js';
