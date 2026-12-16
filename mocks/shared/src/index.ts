/** @prdash/mock-shared: the small pieces every mock server shares (ADR-0022). */
export { createFixedClock } from './clock.js';
export type { FixedClock, MockClock } from './clock.js';
export { FaultSet } from './faultset.js';
export type { FaultScope } from './faultset.js';
export { ScenarioError } from './scenario-error.js';
export { resolveListen } from './listen.js';
export type { ListenOptions } from './listen.js';
