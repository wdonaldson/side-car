/** @prdash/mock-ado: a stateful, scenario-seeded Azure DevOps REST mock (ADR-0022, #144). */
export { createFixedClock } from './clock.js';
export type { FixedClock, MockClock } from './clock.js';
export { FAULT_KINDS, FaultSet, parseFaultHeader } from './faults.js';
export type { Fault, FaultKind } from './faults.js';
export { ScenarioError, parseAdoScenario } from './scenario.js';
export type { AdoScenario } from './scenario.js';
export { createMockAdo } from './server.js';
export type { Flavor, MockAdo, MockAdoOptions } from './server.js';
export { buildWorld } from './world.js';
export type { World } from './world.js';
