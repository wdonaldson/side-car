/** @prdash/mock-github: a stateful, scenario-seeded GitHub REST and GraphQL mock (ADR-0022, #144). */
export { createFixedClock } from './clock.js';
export type { FixedClock, MockClock } from './clock.js';
export { FAULT_KINDS, FaultSet, parseFaultHeader } from './faults.js';
export type { Fault, FaultKind } from './faults.js';
export { ScenarioError, ScenarioSchema, parseScenario } from './scenario.js';
export type { Scenario, ScenarioPr, ScenarioRepo } from './scenario.js';
export { checkQuery, githubSchema } from './graphql-schema.js';
export type { GraphqlProblem } from './graphql-schema.js';
export { createMockGithub } from './server.js';
export type { MockGithub, MockGithubOptions } from './server.js';
export { buildWorld } from './world.js';
export type { World } from './world.js';
