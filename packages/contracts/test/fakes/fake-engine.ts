// A minimal in-memory ReviewEngine: proves the contract kit can pass, and is the template for
// the fake engine the runner tests use.

import {
  REVIEW_ENGINE_CONTRACT_VERSION,
  type ReviewEngine,
  type RunOutcome,
  type Usage,
} from '../../src/review-engine.js';
import type { EngineUnderTest } from '../../src/review-engine.kit.js';

const TURNS = 3;
const STEP_MS = 5;

export function createFakeEngine(options: { metered?: boolean } = {}): EngineUnderTest {
  const metered = options.metered ?? true;

  const usage = (turns: number): Usage => ({
    byModel: { 'fake-model': { in: 100 * turns, out: 10 * turns, cacheRead: 0, cacheWrite: 0, micros: metered ? 1000 * turns : null } },
    turns,
    wallMs: STEP_MS * turns,
    apiMs: null,
    costMicros: metered ? 1000 * turns : null,
    costBasis: metered ? 'computed-list-price' : 'none',
    billing: metered ? 'api-key' : 'local-compute',
  });

  const engine: ReviewEngine = {
    id: 'fake',
    contract: 'review-engine',
    contractVersion: REVIEW_ENGINE_CONTRACT_VERSION,
    describe: () => ({
      displayName: 'Fake engine',
      meters: { tokens: metered, dollars: metered, turns: true },
      sandbox: { readOnlyTools: true, ignoresRepoConfig: true, toolNetwork: 'none' },
      readsWorkspace: false,
    }),
    probe: () => Promise.resolve({ installed: true, version: '0.0.0', billing: metered ? 'api-key' : 'local-compute', flagsOk: true, detail: 'fake' }),
    estimate: () =>
      Promise.resolve({
        p50Micros: metered ? 2000 : null,
        p90Micros: metered ? 4000 : null,
        turnsP90: TURNS,
        wallMsP90: STEP_MS * TURNS * 2,
        basis: 'heuristic',
        sampleSize: 0,
        billing: metered ? 'api-key' : 'local-compute',
      }),
    async run(_input, limits, emit, signal): Promise<RunOutcome> {
      const cancelled = (turns: number): RunOutcome => ({ kind: 'error', transient: true, message: 'cancelled', usage: usage(turns) });
      for (let turn = 1; turn <= Math.min(TURNS, limits.maxTurns); turn++) {
        if (signal.aborted) return cancelled(turn - 1);
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, STEP_MS);
          signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
        if (signal.aborted) return cancelled(turn - 1);
        emit({ t: 'turn', n: turn });
      }
      return { kind: 'ok', findings: [], usage: usage(TURNS), raw: '[]' };
    },
    canary: () => Promise.resolve({ passed: true, checks: [] }),
  };
  return { engine };
}
