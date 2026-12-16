import { FaultSet as SharedFaultSet, type FaultScope } from '@prdash/mock-shared';
import type { EngineFailure } from './scenario.js';

/**
 * Faults a test or a dev session injects at run time, on top of the scenario's scripts.
 * `pathPrefix` matches the `repo#number` of the run; `probe` and `canary` faults ignore it.
 */
export type EngineFault = FaultScope &
  (
    | { kind: 'fail'; failure: EngineFailure }
    | { kind: 'not-installed' }
    | { kind: 'canary-fail' }
  );

export class EngineFaultSet extends SharedFaultSet<EngineFault> {}
